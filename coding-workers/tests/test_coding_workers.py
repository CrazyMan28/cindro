"""Adapters, sessions and the coding environment against the fake CLIs.

env -u PYTHONPATH python3 -m pytest coding-workers/tests -q
"""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "fakes"))

from cindro_coding.adapters import ClaudeAdapter, CodexAdapter, CursorAdapter  # noqa: E402
from cindro_coding.agents import AgentCatalog  # noqa: E402
from cindro_coding.environment import CodingEnvironment, _fit  # noqa: E402
from cindro_coding.sessions import CodingError, SessionManager  # noqa: E402
import install_fakes  # noqa: E402


@pytest.fixture()
def fakes(tmp_path, monkeypatch):
    bin_dir = install_fakes.install(tmp_path / "bin")
    home = tmp_path / "home"
    (home / ".codex").mkdir(parents=True)
    (home / ".codex" / "auth.json").write_text("{}")
    (home / ".claude").mkdir()
    (home / ".claude" / ".credentials.json").write_text("{}")
    monkeypatch.setenv("CINDRO_CODING_PATH", str(bin_dir))
    monkeypatch.setenv("CINDRO_CODING_HOME", str(home))
    monkeypatch.setenv("CURSOR_API_KEY", "fake-for-tests")
    monkeypatch.setenv("FAKE_CLI_LOG", str(tmp_path / "cli.log"))
    return tmp_path


@pytest.fixture()
def repo(tmp_path):
    root = tmp_path / "src"
    project = root / "shop"
    project.mkdir(parents=True)
    run = lambda *a: subprocess.run(["git", *a], cwd=project, check=True, capture_output=True)  # noqa: E731
    run("init", "-q", "-b", "main")
    run("config", "user.email", "t@example.com")
    run("config", "user.name", "Test")
    (project / "README.md").write_text("# shop\n")
    run("add", ".")
    run("commit", "-qm", "init")
    return root


def events_of(collected, kind, session=None):
    return [e for e in collected if e.get("kind") == kind and (session is None or e.get("session_id") == session)]


async def wait_for(predicate, timeout=10.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        await asyncio.sleep(0.02)
    raise AssertionError("timed out")


# --------------------------------------------------------------- adapters
def test_claude_parse_shapes():
    a = ClaudeAdapter()
    assert a.parse('{"type":"system","subtype":"init","session_id":"s1","model":"m"}') == [
        {"kind": "session_id", "id": "s1"}, {"kind": "model", "model": "m"}]
    step = a.parse('{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}')
    assert step == [{"kind": "step", "call_id": "t1", "tool": "Bash", "input": {"command": "ls"}}]
    res = a.parse('{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":[{"type":"text","text":"ok"}],"is_error":true}]}}')
    assert res == [{"kind": "step_result", "call_id": "t1", "ok": False, "output": "ok"}]
    perm = a.parse('{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"rm"}}}')
    assert perm[0]["kind"] == "permission" and perm[0]["request_id"] == "r1"
    assert a.parse("not json at all")[0]["kind"] == "raw"
    assert a.parse('{"type":"something_new"}')[0]["kind"] == "raw"
    assert a.parse("") == []


def test_claude_argv_picks_permission_flag():
    session = {"mode": "ask"}
    new = ClaudeAdapter("  --permission-prompts <target>").start_argv(session, "x")
    assert "--permission-prompts" in new and "host" in new and "--session-id" in new
    old = ClaudeAdapter("").start_argv({"mode": "edit"}, "x")
    assert old[old.index("--permission-prompt-tool") + 1] == "stdio"
    assert old[old.index("--permission-mode") + 1] == "acceptEdits"
    full = ClaudeAdapter("").start_argv({"mode": "full", "resume": "abc"}, "x")
    assert "--resume" in full and "--permission-prompt-tool" not in full and "bypassPermissions" in full


def test_codex_and_cursor_parse():
    c = CodexAdapter()
    assert c.parse('{"type":"thread.started","thread_id":"th"}') == [{"kind": "session_id", "id": "th"}]
    done = c.parse('{"type":"item.completed","item":{"id":"i","type":"command_execution","aggregated_output":"x","exit_code":2}}')
    assert done[0]["kind"] == "step_result" and done[0]["ok"] is False
    assert c.parse('{"type":"turn.failed","error":{"message":"boom"}}')[0] == {"kind": "result", "ok": False, "text": "boom"}
    argv = c.turn_argv({"external_id": "th", "mode": "plan"}, "next")
    assert argv[:2] == ["exec", "resume"] and 'sandbox_mode="read-only"' in argv and argv[-3:] == ["th", "--", "next"]
    k = CursorAdapter()
    started = k.parse('{"type":"tool_call","subtype":"started","call_id":"c","tool_call":{"readToolCall":{"args":{"path":"a"}}}}')
    assert started == [{"kind": "step", "call_id": "c", "tool": "Read", "input": {"path": "a"}}]
    assert "--force" in k.start_argv({"mode": "edit"}, "p") and "--force" not in k.start_argv({"mode": "ask"}, "p")


# --------------------------------------------------------------- sessions
def manager(tmp_path, repo, collected):
    m = SessionManager(tmp_path / "state", lambda: [str(repo)], AgentCatalog())
    m.emit = collected.append
    return m


def test_repo_must_be_inside_shared_folders(fakes, repo, tmp_path):
    m = manager(tmp_path, repo, [])
    assert m.resolve_repo("shop") == (repo / "shop").resolve()
    with pytest.raises(CodingError) as error:
        m.resolve_repo(str(tmp_path))
    assert error.value.code == "outside_folders"
    (repo / "escape").symlink_to(tmp_path)
    with pytest.raises(CodingError):
        m.resolve_repo(str(repo / "escape"))
    with pytest.raises(CodingError) as error:
        SessionManager(tmp_path / "s2", lambda: [], AgentCatalog()).resolve_repo("shop")
    assert error.value.code == "no_folders"


def test_claude_session_permission_and_followup(fakes, repo, tmp_path):
    collected = []

    async def scenario():
        m = manager(tmp_path, repo, collected)
        s = await m.start(agent="claude_code", repo="shop", task="Fix it PERMISSION", job_id="job_1")
        sid = s["id"]
        assert s["branch"].startswith("cindro/job_1") and Path(s["cwd"]).is_dir() and s["cwd"] != str(repo / "shop")
        await wait_for(lambda: events_of(collected, "permission", sid))
        perm = events_of(collected, "permission", sid)[0]
        assert perm["tool"] == "Bash" and "npm test" in perm["summary"]
        assert m.get(sid).record["state"] == "waiting"
        await m.answer(sid, perm["request_id"], True)
        await wait_for(lambda: events_of(collected, "result", sid))
        result = events_of(collected, "result", sid)[0]
        assert result["ok"] and "tests pass" in result["text"]
        await wait_for(lambda: m.get(sid).record["state"] == "idle")
        assert (Path(s["cwd"]) / "fake-claude.txt").is_file()
        steps = events_of(collected, "step", sid)
        assert [st["tool"] for st in steps] == ["Read", "Bash"]
        # A follow-up goes to the same long-lived process.
        assert (await m.send(sid, "one more thing"))["delivered"]
        await wait_for(lambda: len(events_of(collected, "result", sid)) == 2)
        assert m.get(sid).record["turns"] == 2
        await m.stop(sid)
        assert m.get(sid).record["state"] == "stopped"
        await m.shutdown()

    asyncio.run(scenario())


def test_claude_deny_and_interrupt(fakes, repo, tmp_path):
    collected = []

    async def scenario():
        m = manager(tmp_path, repo, collected)
        s = await m.start(agent="claude_code", repo="shop", task="PERMISSION", worktree=False)
        await wait_for(lambda: events_of(collected, "permission", s["id"]))
        perm = events_of(collected, "permission", s["id"])[0]
        await m.answer(s["id"], perm["request_id"], False, "no")
        await wait_for(lambda: events_of(collected, "result", s["id"]))
        assert "denied" in events_of(collected, "result", s["id"])[0]["text"]
        with pytest.raises(CodingError):
            await m.answer(s["id"], perm["request_id"], True)
        await m.shutdown()

    asyncio.run(scenario())


@pytest.mark.parametrize("agent", ["codex", "cursor"])
def test_per_turn_clis_resume_their_thread(fakes, repo, tmp_path, agent):
    collected = []

    async def scenario():
        m = manager(tmp_path, repo, collected)
        s = await m.start(agent=agent, repo="shop", task="Do it", job_id="job_x")
        sid = s["id"]
        await wait_for(lambda: m.get(sid).record["state"] == "idle")
        first = events_of(collected, "result", sid)[0]
        assert first["ok"] and m.get(sid).record["external_id"]
        external = m.get(sid).record["external_id"]
        assert events_of(collected, "step", sid) and events_of(collected, "step_result", sid)
        await m.send(sid, "again")
        await wait_for(lambda: len(events_of(collected, "result", sid)) == 2)
        log = [json.loads(line) for line in (fakes / "cli.log").read_text().splitlines()]
        last = [entry for entry in log if entry["cli"] == ("codex" if agent == "codex" else "cursor")][-1]
        assert external in last["argv"], last
        await m.shutdown()

    asyncio.run(scenario())


@pytest.mark.parametrize("agent", ["claude_code", "codex"])
def test_resume_by_cindro_id_uses_the_cli_session_id(fakes, repo, tmp_path, agent):
    collected = []

    async def scenario():
        m = manager(tmp_path, repo, collected)
        s = await m.start(agent=agent, repo="shop", task="Do it", worktree=False)
        sid = s["id"]
        await wait_for(lambda: events_of(collected, "result", sid))
        external = m.get(sid).record["external_id"]
        assert external and not external.startswith("cs_")
        await m.stop(sid)
        # Resume by Cindro's id with a new mode: a fresh process on the CLI's own id.
        again = await m.start(agent=agent, repo="", task="next", resume=sid, mode="plan")
        assert again["id"] != sid and m.get(again["id"]).record["external_id"] == external
        await wait_for(lambda: events_of(collected, "result", again["id"]))
        log = [json.loads(line) for line in (fakes / "cli.log").read_text().splitlines()]
        last = [e for e in log if e["cli"] == ("claude" if agent == "claude_code" else "codex")][-1]
        assert external in last["argv"] and sid not in last["argv"], last
        with pytest.raises(CodingError) as error:
            await m.start(agent=agent, repo="shop", task="x", resume="cs_unknown")
        assert error.value.code == "no_session"
        await m.shutdown()

    asyncio.run(scenario())


def test_resume_rechecks_shared_folders(fakes, repo, tmp_path):
    collected = []
    roots = [str(repo)]

    async def scenario():
        m = SessionManager(tmp_path / "s4", lambda: list(roots), AgentCatalog())
        m.emit = collected.append
        s = await m.start(agent="claude_code", repo="shop", task="Do it", worktree=False)
        await wait_for(lambda: events_of(collected, "result", s["id"]))
        roots.clear()
        with pytest.raises(CodingError) as error:
            await m.start(agent="claude_code", repo="", task="more", resume=s["id"])
        assert error.value.code == "no_folders"
        await m.shutdown()

    asyncio.run(scenario())


def test_stop_ends_a_slow_turn_and_failures_report(fakes, repo, tmp_path):
    collected = []

    async def scenario():
        m = manager(tmp_path, repo, collected)
        slow = await m.start(agent="codex", repo="shop", task="SLOW work", worktree=False)
        await asyncio.sleep(0.3)
        assert (await m.stop(slow["id"]))["stopped"]
        assert m.get(slow["id"]).record["state"] == "stopped"
        bad = await m.start(agent="cursor", repo="shop", task="FAIL please", worktree=False)
        await wait_for(lambda: events_of(collected, "result", bad["id"]))
        assert events_of(collected, "result", bad["id"])[0]["ok"] is False
        await m.shutdown()

    asyncio.run(scenario())


def test_missing_cli_and_cap(fakes, repo, tmp_path, monkeypatch):
    collected = []

    async def scenario():
        m = manager(tmp_path, repo, collected)
        m.caps["codex"] = 1
        await m.start(agent="codex", repo="shop", task="SLOW", worktree=False)
        with pytest.raises(CodingError) as error:
            await m.start(agent="codex", repo="shop", task="SLOW", worktree=False)
        assert error.value.code == "busy"
        await m.shutdown()
        monkeypatch.setenv("CINDRO_CODING_PATH", str(tmp_path / "nothing"))
        monkeypatch.setenv("PATH", "/usr/bin:/bin")
        m2 = SessionManager(tmp_path / "s3", lambda: [str(repo)], AgentCatalog())
        with pytest.raises(CodingError) as error:
            await m2.start(agent="cursor", repo="shop", task="x")
        assert error.value.code == "not_installed"

    asyncio.run(scenario())


def test_sessions_survive_a_provider_restart_as_resumable(fakes, repo, tmp_path):
    async def scenario():
        m = manager(tmp_path, repo, [])
        s = await m.start(agent="codex", repo="shop", task="SLOW", worktree=False)
        # Simulate the provider dying: the record on disk still says running.
        m._save()
        await m.shutdown()
        m.get(s["id"]).record["state"] = "running"
        m._save()
        again = SessionManager(tmp_path / "state", lambda: [str(repo)], AgentCatalog())
        assert again.get(s["id"]).record["state"] == "stopped"

    asyncio.run(scenario())


# --------------------------------------------------------------- environment
def auth(tool, arguments, revision=1):
    return {"args": {"environment": "coding", "tool": tool, "arguments": arguments,
                     "local_permission_revision": revision},
            "operation_expires": int(time.time() * 1000) + 30000, "bot_id": "exec"}


def test_environment_tools_and_events(fakes, repo, tmp_path):
    collected = []

    async def scenario():
        env = CodingEnvironment(tmp_path / "state", lambda: (True, 1), lambda: [str(repo)])
        report = env.report()
        assert report["id"] == "coding" and {t["name"] for t in report["tools"]} >= {
            "coding_agents", "coding_start", "coding_send", "coding_allow", "coding_deny", "coding_stop",
            "coding_install", "coding_sessions"}
        env.attach(collected.append)
        snapshot = events_of(collected, "agents")[0]
        assert {a["agent"]: a["installed"] for a in snapshot["agents"]} == {
            "claude_code": True, "codex": True, "cursor": True}
        bad = await env.invoke(auth("coding_start", {"agent": "codex", "repo": "shop", "task": "x", "extra": 1}))
        assert bad["ok"] is False and bad["error"]["code"] == "bad_arguments"
        started = await env.invoke(auth("coding_start", {"agent": "codex", "repo": "shop", "task": "go", "job_id": "job_9"}))
        assert started["ok"], started
        sid = started["session"]["id"]
        await wait_for(lambda: events_of(collected, "result", sid))
        assert all(e["job_id"] == "job_9" for e in events_of(collected, "step", sid))
        listed = await env.invoke(auth("coding_sessions", {}))
        assert listed["sessions"][0]["id"] == sid
        with pytest.raises(PermissionError):
            await env.invoke(auth("coding_sessions", {}, revision=7))
        missing = await env.invoke(auth("coding_send", {"session_id": "cs_nope", "text": "x"}))
        assert missing["error"]["code"] == "no_session"
        await env.shutdown()

    asyncio.run(scenario())


def test_disabled_sharing_withdraws_tools(fakes, repo, tmp_path):
    env = CodingEnvironment(tmp_path / "state", lambda: (False, 3), lambda: [str(repo)])
    assert not any(t["available"] for t in env.report()["tools"])
    with pytest.raises(PermissionError):
        asyncio.run(env.invoke(auth("coding_agents", {}, revision=3)))


def test_events_fit_the_frame_limit():
    big = {"kind": "text", "session_id": "cs_1", "text": "x" * 50000}
    fitted = _fit(big)
    assert len(json.dumps(fitted).encode()) <= 15 * 1024 and fitted["kind"] == "text"
