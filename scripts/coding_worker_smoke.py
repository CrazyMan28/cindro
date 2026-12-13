#!/usr/bin/env python3
"""CLI coding workers (docs/CODING_WORKERS.md) over the real Cindro protocols.

A real jarvisd (server role) and the laptop's coding provider (cindro_coding,
with the fake Claude Code / Codex / Cursor CLIs from coding-workers/fakes) are
paired, approved, granted and lent like a user would. Then the talker's own
gateway tools drive the CLIs as job workers:

- list_worker_sessions shows the laptop and its installed, signed-in agents;
- start_job{agent} starts a Claude Code session on the laptop and returns at
  once (the few-seconds rule for talker tools); its streamed events become job
  steps and its result ends the job and reaches the talker's event queue;
- a permission prompt makes the job needs_input; the talker cannot allow it
  without a user message, the user's Allow on the job card (jobs.respond) can;
- Codex and Cursor run through the same actions; resume_session continues a
  finished session;
- cancel_job stops the CLI on the laptop; the provider going offline marks
  the job "laptop offline" instead of failing it;
- a model-facing catalog never offers the coding environment;
- when a bot can't code yet (nothing shared, a CLI missing or signed out) the
  chat gets a coding setup card with the buttons, and no tool text sends the
  user to "the laptop's Cindro Settings";
- Settings' Install / Sign in (coding.install / coding.login) work from the
  desktop and the phone, never the engine token; the inline approval shows
  with and without a security reviewer, and the laptop's own name never ends
  up in the signed intent the reviewer reads.

env -u PYTHONPATH python3 scripts/coding_worker_smoke.py --jarvisd build/daemon/jarvisd
(needs websockets, cryptography; the repo's computer-use/ and coding-workers/ are put on sys.path)
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "computer-use"), str(ROOT / "coding-workers"), str(ROOT / "coding-workers" / "fakes"),
                str(ROOT / "scripts")]

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402

from computer_use_mcp.device_provider import ExecutionJournal, Identity, enroll, serve_connection  # noqa: E402
from cindro_coding.agents import AgentCatalog  # noqa: E402
from cindro_coding.environment import CodingEnvironment  # noqa: E402
from cindro_coding.provider import CodingProvider  # noqa: E402
from chat_widgets_smoke import mcp  # noqa: E402
from onboarding_smoke import turn  # noqa: E402
from judge_eval import active_fixture_reviewer  # noqa: E402
from smoke_lib import Daemon, admin_allow, approval_phone, control, find_jarvisd, finish, ok, wait_for  # noqa: E402
import cindro_coding.environment as coding_environment  # noqa: E402
import install_fakes  # noqa: E402

TALKER_TOOL_BUDGET_S = 5.0  # "if a call can take more than a few seconds, it belongs to a worker"


async def until(call, predicate, timeout=30.0, what="condition"):
    deadline = time.monotonic() + timeout
    result = None
    while time.monotonic() < deadline:
        result = await call()
        if predicate(result):
            return result
        await asyncio.sleep(0.2)
    raise AssertionError(f"timed out waiting for {what}: {json.dumps(result)[:1500]}")


async def call_tool(auth, name, arguments):
    started = time.monotonic()
    status, reply = await mcp(auth, "tools/call", {"name": name, "arguments": arguments})
    assert status == 200, reply
    result = reply["result"]
    return result["content"][0]["text"], bool(result.get("isError")), time.monotonic() - started


def coding_cards(rpc, sid):
    return [e["ev"] for e in rpc.session_events(sid)
            if e.get("ev", {}).get("kind") == "chat_card" and e["ev"].get("card_type") == "coding_setup"]


async def job(rpc, job_id):
    return (await rpc.call("jobs.get", {"id": job_id}))["job"]


async def setup_buttons(daemon, admin, sid, device_id, environment):
    """Settings' Install / Sign in buttons on any laptop: coding.install and
    coding.login run the laptop's coding_install / coding_login through Core,
    and progress comes back as coding.install events. When policy wants the
    user's OK (this daemon has no security reviewer), the reply and the event
    carry the approval id so the row can show that card. Only the user's apps
    may call them, never the engine token."""
    installs, opened = [], []
    real_steps = coding_environment.install_steps
    real_opener = environment._opener

    def fake_steps(agent):  # never run npm or a vendor installer in the smoke
        installs.append(agent)
        return [[sys.executable, "-c", "print('installed')"]]

    coding_environment.install_steps = fake_steps
    environment._opener = lambda argv: opened.append(argv) or True

    def events(start, agent):
        return [e["data"] for e in admin.events[start:]
                if e.get("event") == "coding.install" and e.get("data", {}).get("agent") == agent]

    try:
        start = len(admin.events)
        result = await admin.call("coding.install", {"device_id": device_id, "agent": "codex"})
        ok("__error__" not in result and result.get("started") is True, "coding.install starts an install on the laptop",
           result)
        await approve(admin, sid, result, lambda: events(start, "codex"))
        finished = await wait_for(lambda: [d for d in events(start, "codex") if d["state"] in ("done", "failed")], 20)
        ok(installs == ["codex"], "the laptop received coding_install for Codex", installs)
        ok(bool(finished) and finished[-1]["state"] == "done" and finished[-1]["device_id"] == device_id,
           "a coding.install event says the install finished", events(start, "codex"))
        ok(any(d["state"] == "running" for d in events(start, "codex")), "a coding.install event says it is running",
           events(start, "codex"))

        start = len(admin.events)
        result = await admin.call("coding.login", {"device_id": device_id, "agent": "claude_code"})
        ok("__error__" not in result and result.get("started") is True, "coding.login starts a sign-in on the laptop",
           result)
        await approve(admin, sid, result, lambda: events(start, "claude_code"))
        await wait_for(lambda: opened, 20)
        ok(len(opened) == 1 and "claude" in Path(opened[0][0]).name, "the laptop opened Claude Code's own sign-in",
           opened)
        signed = await wait_for(lambda: [d for d in events(start, "claude_code") if d["state"] in ("done", "failed")], 20)
        ok(bool(signed) and signed[-1]["state"] == "done" and signed[-1].get("action") == "login",
           "a coding.install event (action login) says the sign-in opened", events(start, "claude_code"))

        bad = await admin.call("coding.install", {"device_id": device_id, "agent": "vim"})
        ok(bad.get("__error__", {}).get("code") == "bad_request", "an unknown agent is refused", bad)
        missing = await admin.call("coding.login", {"device_id": "nope", "agent": "codex"})
        ok(missing.get("__error__", {}).get("code") == "not_found", "an unknown laptop is refused", missing)

        engine = await control(daemon, daemon.engine_token())
        try:
            for method in ("coding.install", "coding.login"):
                refused = await engine.call(method, {"device_id": device_id, "agent": "cursor"})
                ok("__error__" in refused, f"the engine token cannot call {method}", refused)
        finally:
            await engine.close()
        await asyncio.sleep(0.5)
        ok(installs == ["codex"] and len(opened) == 1, "nothing ran on the laptop for the engine token",
           {"installs": installs, "opened": opened})

    finally:
        coding_environment.install_steps = real_steps
        environment._opener = real_opener


async def phone_and_reviewer(daemon, admin, sid, device_id):
    """Last, because they change the daemon for good: a phone with approval
    keys, and an active security reviewer (later device calls would go to it)."""
    installs = []
    real_steps = coding_environment.install_steps
    coding_environment.install_steps = lambda agent: installs.append(agent) or [[sys.executable, "-c", "print(1)"]]

    def events(start, agent):
        return [e["data"] for e in admin.events[start:]
                if e.get("event") == "coding.install" and e.get("data", {}).get("agent") == agent]

    try:
        # ---- the phone's own Install button (Android) ---------------------
        phone = await approval_phone(daemon, admin, "coding-phone")
        start = len(admin.events)
        result = await phone.rpc.call("coding.install", {"device_id": device_id, "agent": "cursor"})
        ok("__error__" not in result and result.get("started") is True, "the paired phone can press Install", result)
        await approve(admin, sid, result, lambda: events(start, "cursor"), phone)
        await wait_for(lambda: [d for d in events(start, "cursor") if d["state"] in ("done", "failed")], 20)
        ok(installs == ["cursor"], "the laptop installed Cursor for the phone's click", installs)
        audit = (await admin.call("audit.list", {"limit": 400})).get("entries", [])
        callers = {e.get("actor") for e in audit if e.get("tool") in ("coding.install", "coding.login")}
        ok({"admin", f"device:{phone.device_id}"} <= callers, "the audit log names who pressed Install / Sign in",
           sorted(c for c in callers if c))

        # ---- with a security reviewer: the review finishes after the reply -
        async with active_fixture_reviewer(admin, phone) as reviewer:
            start, looked = len(admin.events), len(reviewer.payloads)
            result = await admin.call("coding.install", {"device_id": device_id, "agent": "claude_code"})
            ok("__error__" not in result and result.get("started") is True,
               "coding.install starts while the security reviewer looks", result)
            await approve(admin, sid, result, lambda: events(start, "claude_code"), phone, timeout=30)
            await wait_for(lambda: [d for d in events(start, "claude_code") if d["state"] in ("done", "failed")], 20)
            ok(installs[-1] == "claude_code", "the reviewed install ran after the user's OK", installs)
            reviewed = [json.dumps(p.get("intent", {})) for p in reviewer.payloads[looked:]]
            ok(bool(reviewed) and all("Victus" not in i for i in reviewed) and all("Claude Code" in i for i in reviewed),
               "the signed intent the reviewer reads names the agent, never the laptop's own name", reviewed[:1])
        await phone.rpc.close()
    finally:
        coding_environment.install_steps = real_steps


async def approve(admin, sid, result, seen, phone=None, timeout=20):
    """The user's OK on the card the Settings row shows. Policy here always
    asks (no reviewer = fail closed; the fixture reviewer escalates), so an
    approval id must reach the row: in the reply, or in a coding.install
    event once a security review finishes."""
    approval = result.get("approval_id")
    if not approval:
        named = await wait_for(lambda: [e for e in seen() if e.get("approval_id")], timeout)
        approval = named[0]["approval_id"] if named else ""
    ok(bool(approval), "the approval the row must show reaches it", {"result": result, "events": seen()})
    if not approval:
        return
    named = await wait_for(lambda: [e for e in seen() if e.get("approval_id") == approval and e["state"] == "running"], 5)
    ok(bool(named), "the running coding.install event names the approval the row shows", seen())
    allowed = await (phone.approve(approval, session_id=sid) if phone
                     else admin_allow(admin, {"session_id": sid, "approval_id": approval}))
    assert "__error__" not in allowed, allowed


def make_repo(root: Path) -> Path:
    project = root / "shop"
    project.mkdir(parents=True)
    run = lambda *a: subprocess.run(["git", *a], cwd=project, check=True, capture_output=True)  # noqa: E731
    run("init", "-q", "-b", "main")
    run("config", "user.email", "smoke@example.invalid")
    run("config", "user.name", "Smoke")
    (project / "README.md").write_text("# shop\n")
    run("add", ".")
    run("commit", "-qm", "init")
    return root


async def run(daemon):
    admin = await control(daemon)
    standing = await admin.call("bots.standing", {"id": "exec"})
    sid = standing["session_id"]
    await admin.call("session.subscribe", {"session_ids": [sid]})
    got = await admin.call("bots.architecture.get", {"id": "exec"})
    assert got.get("architecture") == "talker", got
    # Device calls ask in Ask mode (R-ask-device); Auto lets a provider that
    # enforces its own local consent run routine coding operations.
    assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Auto"})
    # One real talker turn: the conversation now has a task its device Actions bind to.
    await turn(admin, sid, "Hi! I will ask you to code on my laptop.", timeout=60)
    auth = await admin.call("mcp.gateway.token", {"session_id": sid})
    status, listed = await mcp(auth, "tools/list")
    names = {t["name"] for t in listed["result"]["tools"]}
    ok("list_worker_sessions" in names and "start_job" in names, "the talker has start_job and list_worker_sessions",
       sorted(names))
    lanes = {t["name"]: t.get("_meta", {}).get("cindro/lane") for t in listed["result"]["tools"]}
    ok(set(lanes.values()) == {"talker"}, "every talker tool is labelled lane: talker",
       {n: l for n, l in lanes.items() if l != "talker"})
    schema = next(t for t in listed["result"]["tools"] if t["name"] == "start_job")["inputSchema"]["properties"]
    ok({"agent", "repo", "mode", "device", "resume_session"} <= set(schema), "start_job takes the coding-agent fields")
    stale = [f"{path.name}: {phrase}" for path in (ROOT / "daemon" / "src").glob("*.cpp")
             for phrase in ("laptop's Cindro Settings", "Cindro Settings →", "Install from")
             if phrase in path.read_text(encoding="utf-8")]
    ok(not stale, "no tool text sends the user to the laptop's own Cindro Settings", stale)
    text, err, _ = await call_tool(auth, "list_worker_sessions", {})
    ok("No laptop" in text and "Cindro Settings" not in text and "card" in text,
       "without a laptop, list_worker_sessions says so and points to the card", text)
    card = await wait_for(lambda: coding_cards(admin, sid), 5)
    ok(bool(card) and card[-1]["card"].get("need") == "share", "the chat shows a coding setup card", card)

    # ---- the laptop: fake CLIs, a shared repo, the coding provider ----------
    laptop = Path(daemon.home, "laptop")
    bin_dir = install_fakes.install(laptop / "bin")
    home = laptop / "home"
    (home / ".codex").mkdir(parents=True)
    (home / ".codex" / "auth.json").write_text("{}")
    (home / ".claude").mkdir()
    (home / ".claude" / ".credentials.json").write_text("{}")
    os.environ.update(CINDRO_CODING_PATH=str(bin_dir), CINDRO_CODING_HOME=str(home),
                      CURSOR_API_KEY="fake-for-smoke", FAKE_CLI_LOG=str(laptop / "cli.log"))
    roots = make_repo(laptop / "src")
    environment = CodingEnvironment(laptop / "state", policy=lambda: (True, 1), roots=lambda: [str(roots)],
                                    catalog=AgentCatalog())
    provider = CodingProvider(environment)

    pair = await admin.call("mcp.provider.pair_start")
    identity = Identity(Ed25519PrivateKey.generate(), pair["provider_fingerprint"])
    device_id = await enroll(daemon.device_url(), identity,
                             {"name": "Victus", "platform": "linux", "kind": "laptop", "pair_code": pair["code"]})
    journal = ExecutionJournal(laptop / "journal.sqlite")

    async def studio():
        data = await admin.call("mcp.studio.devices")
        return next(item for item in data["devices"] if item["device_id"] == device_id)

    def launch():
        return asyncio.create_task(serve_connection(daemon.device_url(), identity, provider, journal))

    task = launch()
    try:
        status = await until(studio, lambda d: d["state"] == "online", 15, "the provider online")
        envs = [e["id"] for e in status.get("environments", [])]
        ok("coding" in envs, "the provider reports a native coding environment", envs)
        unshared = await admin.call("coding.agents")
        row = next((d for d in unshared.get("devices", []) if d["device_id"] == device_id), {})
        ok(row.get("shared") is False and "exec" in {b["id"] for b in unshared.get("bots", [])},
           "coding.agents says the laptop isn't shared yet and lists the bots to pick", unshared)
        for method, params in [
            ("mcp.provider.approve", {"device_id": device_id, "manifest_hash": status["manifest_hash"]}),
            ("grants.set_agent", {"agent": "exec", "group": f"device.{device_id}", "mode": "y"}),
            ("devices.lend.set", {"device_id": device_id, "patch": {"provider_environments": {"coding": "on"}}}),
        ]:
            result = await admin.call(method, params)
            assert "__error__" not in result, (method, result)

        agents = await until(lambda: admin.call("coding.agents"),
                             lambda r: any(d["device_id"] == device_id and d["online"] and d["agents"]
                                           for d in r.get("devices", [])), 15, "the agents snapshot")
        laptop_row = next(d for d in agents["devices"] if d["device_id"] == device_id)
        ok(laptop_row.get("shared") is True, "once lent and granted, coding.agents says it is shared", laptop_row)
        installed = {a["agent"] for a in laptop_row["agents"] if a["installed"] and a["signed_in"]}
        ok(installed == {"claude_code", "codex", "cursor"},
           "coding.agents shows Claude Code, Codex and Cursor installed and signed in on the laptop", laptop_row["agents"])
        text, err, took = await call_tool(auth, "list_worker_sessions", {})
        ok(not err and "Victus" in text and "claude_code" in text and took < TALKER_TOOL_BUDGET_S,
           "list_worker_sessions lists the laptop instantly", text[:300])

        await setup_buttons(daemon, admin, sid, device_id, environment)

        # ---- a signed-out CLI: the bot gets the card, not "go to Settings" --
        (home / ".codex" / "auth.json").unlink()
        environment.catalog.invalidate()
        environment.push_agents(force=True)
        await until(lambda: admin.call("coding.agents"), lambda r: any(
            a["agent"] == "codex" and a["signed_in"] is False
            for d in r.get("devices", []) if d["device_id"] == device_id for a in d["agents"]), 15, "codex signed out")
        before = len(coding_cards(admin, sid))
        text, err, _ = await call_tool(auth, "start_job", {"title": "x", "agent": "codex", "repo": "shop",
                                                          "instructions": "Say hello."})
        ok(err and "not signed in" in text and "Cindro Settings" not in text and "card" in text,
           "a signed-out CLI points the bot to the in-chat card", text)
        card = await wait_for(lambda: coding_cards(admin, sid)[before:], 5)
        ok(bool(card) and card[-1]["card"] == {**card[-1]["card"], "need": "login", "device_id": device_id,
                                                 "agent": "codex"}, "the card offers Codex's sign-in on that laptop",
           card)
        (home / ".codex" / "auth.json").write_text("{}")
        environment.catalog.invalidate()
        environment.push_agents(force=True)
        await until(lambda: admin.call("coding.agents"), lambda r: all(
            a["signed_in"] for d in r.get("devices", []) if d["device_id"] == device_id for a in d["agents"]),
            15, "codex signed in again")

        # ---- a first start: on a hang, show where the laptop call is stuck --
        try:
            text, err, took = await call_tool(auth, "start_job", {
                "title": "Probe", "agent": "claude_code", "repo": "shop", "mode": "edit",
                "instructions": "Say hello."})
        except Exception:
            actions = await admin.call("action.list", {"session_id": sid})
            print("ACTIONS", json.dumps(actions)[:4000])
            print("JOBS", json.dumps(await admin.call("jobs.list", {"session_id": sid}))[:2000])
            raise
        ok(not err, "a plain Claude Code job starts", text)

        # ---- Claude Code end to end, with a permission prompt --------------
        text, err, took = await call_tool(auth, "start_job", {
            "title": "Fix the README", "agent": "claude_code", "repo": "shop", "mode": "ask",
            "instructions": "Add a usage section to README.md. PERMISSION"})
        ok(not err and took < TALKER_TOOL_BUDGET_S, f"start_job(agent=claude_code) returns in {took:.1f}s", text)
        started = json.loads(text)
        job_id, cs = started["job_id"], started["session_id"]
        ok(started["laptop"] == "Victus" and cs.startswith("cs_"), "the job runs on the laptop in a CLI session", started)
        waiting = await until(lambda: job(admin, job_id), lambda j: j["state"] == "needs_input", 20, "the permission prompt")
        ok(waiting.get("permission", {}).get("summary") and waiting["options"] == ["Allow", "Deny"]
           and waiting["agent"] == "claude_code" and waiting["device_online"] is True,
           "Claude Code's permission prompt makes the job needs_input with Allow/Deny", waiting)
        text, err, _ = await call_tool(auth, "message_job", {"job_id": job_id, "text": "Allow"})
        ok(err and "Ask the user first" in text, "the talker cannot allow a prompt without the user's own answer", text)
        # A reply chip such as "Not now" is a user message, but it is not consent.
        assert "__error__" not in await admin.call("session.send", {"session_id": sid, "text": "Not now"})
        text, err, _ = await call_tool(auth, "message_job", {"job_id": job_id, "text": "Allow"})
        ok(err and "Ask the user first" in text, "a user message that is not a yes cannot allow the prompt", text)
        respond = await admin.call("jobs.respond", {"id": job_id, "allow": True})
        assert "__error__" not in respond, respond
        done = await until(lambda: job(admin, job_id), lambda j: j["state"] == "done", 30, "the Claude Code job to finish")
        tools = [s["tool"] for s in done["steps"]]
        ok("message" in tools and any(t not in ("message",) for t in tools) and done["result"],
           "streamed steps and the final answer land on the job", {"tools": tools, "result": done["result"][:200]})
        ok(done["external_session"] == cs and done["worktree"], "the job records the CLI session and its worktree",
           {k: done[k] for k in ("external_session", "worktree", "repo")})

        # ---- "ok, but ..." is guidance, so it denies -----------------------
        text, err, _ = await call_tool(auth, "start_job", {
            "title": "Try a command", "agent": "claude_code", "repo": "shop", "mode": "ask",
            "instructions": "Run the tests. PERMISSION"})
        guided = json.loads(text)["job_id"]
        await until(lambda: job(admin, guided), lambda j: j["state"] == "needs_input", 20, "the second prompt")
        assert "__error__" not in await admin.call("jobs.message", {"id": guided, "text": "ok, but don't run that"})
        denied = await until(lambda: job(admin, guided), lambda j: j["state"] in ("done", "failed"), 30, "the denied job")
        ok("denied" in (denied.get("result") or "").lower(), "an answer that is not just an allow word denies the prompt",
           (denied.get("result") or "")[:200])

        # ---- the user's own "yes", relayed by the talker, allows ------------
        text, err, _ = await call_tool(auth, "start_job", {
            "title": "Relay a yes", "agent": "claude_code", "repo": "shop", "mode": "ask",
            "instructions": "Run the linter. PERMISSION"})
        relayed = json.loads(text)["job_id"]
        await until(lambda: job(admin, relayed), lambda j: j["state"] == "needs_input", 20, "the third prompt")
        # The talker relays from inside the turn the user's "yes" starts, so wait
        # for that turn: a relay racing the turn's start is bound to the old task.
        await turn(admin, sid, "yes", timeout=60)
        text, err, _ = await call_tool(auth, "message_job", {"job_id": relayed, "text": "Allow"})
        ok(not err, "the talker relays the user's own yes", text)
        allowed = await until(lambda: job(admin, relayed), lambda j: j["state"] in ("done", "failed"), 30, "the relayed job")
        ok(allowed["state"] == "done", "the job continues after the relayed yes", {"state": allowed["state"]})

        # ---- resume the finished session ------------------------------------
        text, err, took = await call_tool(auth, "start_job", {
            "title": "Follow up", "agent": "claude_code", "repo": "shop", "resume_session": cs,
            "instructions": "Now also add a license section."})
        ok(not err and json.loads(text)["session_id"] == cs and took < TALKER_TOOL_BUDGET_S,
           "resume_session continues the same Claude Code session", text)
        resumed = json.loads(text)["job_id"]
        await until(lambda: job(admin, resumed), lambda j: j["state"] == "done", 30, "the resumed job")

        # ---- a late Stop on a finished job leaves a newer job on its session alone
        text, err, _ = await call_tool(auth, "start_job", {
            "title": "Follow up again", "agent": "claude_code", "repo": "shop", "resume_session": cs,
            "instructions": "Keep going on the README. SLOW"})
        ok(not err and json.loads(text)["session_id"] == cs, "a newer job resumes the same session again", text)
        again = json.loads(text)["job_id"]
        await until(lambda: job(admin, again), lambda j: j["state"] == "running" and j.get("step_count", 0) > 0, 20,
                    "the newer job to start working")
        late = await admin.call("jobs.cancel", {"id": resumed})
        ok(late.get("cancelled") is False and late.get("state") == "done",
           "Stop on the older, finished job says it was not cancelled", late)
        await asyncio.sleep(2)
        row = await job(admin, again)
        ok(row["state"] == "running", "a late Stop on an older job does not stop the newer job on the same session",
           {k: row.get(k) for k in ("state", "error", "status")})
        ok(any(s["id"] == cs and s["state"] not in ("stopped", "done", "failed") for s in environment.sessions.list()),
           "the laptop keeps the shared session running", environment.sessions.list())
        text, err, _ = await call_tool(auth, "cancel_job", {"job_id": again})
        ok(not err, "the newer job can still be stopped itself", text)

        # ---- a job that fails on its own is not logged as a Stop -------------
        text, err, _ = await call_tool(auth, "start_job", {
            "title": "Stopped on the laptop", "agent": "claude_code", "repo": "shop", "mode": "edit",
            "instructions": "Work slowly. SLOW"})
        dropped = json.loads(text)["job_id"]
        running = await until(lambda: job(admin, dropped), lambda j: j["state"] == "running" and j.get("external_session"),
                              20, "the job to run on the laptop")
        await environment.sessions.stop(running["external_session"])  # stopped on the laptop, not through Cindro
        failed = await until(lambda: job(admin, dropped), lambda j: j["state"] in ("failed", "done", "cancelled"), 20,
                             "the job to fail")
        ok(failed["state"] == "failed", "a session stopped on the laptop fails its job", failed["state"])
        entries = (await admin.call("audit.list", {"limit": 500})).get("entries", [])
        ok(not [e for e in entries if e.get("tool") == "jobs.cancel" and dropped in e.get("summary", "")],
           "a job that failed on its own writes no jobs.cancel (Stop) audit entry",
           [e["summary"] for e in entries if dropped in e.get("summary", "")])
        ok([e for e in entries if e.get("tool") == "jobs.fail" and dropped in e.get("summary", "")],
           "the audit log records the failure as a failure", [e["summary"] for e in entries if dropped in e.get("summary", "")])

        # ---- Codex and Cursor through the same actions ----------------------
        for agent in ("codex", "cursor"):
            text, err, took = await call_tool(auth, "start_job", {
                "title": f"{agent} task", "agent": agent, "repo": "shop", "mode": "edit",
                "instructions": "Rename the heading in README.md."})
            ok(not err and took < TALKER_TOOL_BUDGET_S, f"start_job(agent={agent}) returns in {took:.1f}s", text)
            finished = await until(lambda: job(admin, json.loads(text)["job_id"]),
                                   lambda j: j["state"] in ("done", "failed"), 30, f"the {agent} job")
            ok(finished["state"] == "done" and finished["result"], f"{agent} runs end to end as a job worker",
               {"state": finished["state"], "error": finished.get("error")})

        # ---- message a running session, then stop it ------------------------
        text, err, _ = await call_tool(auth, "start_job", {
            "title": "Slow work", "agent": "claude_code", "repo": "shop", "mode": "edit",
            "instructions": "Refactor everything. SLOW"})
        slow = json.loads(text)["job_id"]
        await until(lambda: job(admin, slow), lambda j: j["state"] == "running" and j.get("step_count", 0) > 0, 20,
                    "the slow job to start working")
        text, err, took = await call_tool(auth, "message_job", {"job_id": slow, "text": "Also keep the old API."})
        ok(not err and took < TALKER_TOOL_BUDGET_S, "message_job passes a message to the running CLI", text)
        text, err, took = await call_tool(auth, "check_job", {"job_id": slow})
        checked = json.loads(text)[0]
        ok(checked["agent"] == "claude_code" and checked["laptop"] == "Victus" and checked["session_id"],
           "check_job shows the agent, laptop and session", checked)
        text, err, _ = await call_tool(auth, "cancel_job", {"job_id": slow})
        ok(not err, "cancel_job stops the job", text)
        slow_session = (await job(admin, slow))["external_session"]
        await until(lambda: asyncio.sleep(0, environment.sessions.list()),
                    lambda sessions: any(s["id"] == slow_session and s["state"] in ("stopped", "done", "failed")
                                         for s in sessions), 20, "the CLI to stop on the laptop")
        ok(True, "cancel_job also stopped the CLI session on the laptop")

        # ---- the laptop goes offline mid-job --------------------------------
        text, err, _ = await call_tool(auth, "start_job", {
            "title": "Offline test", "agent": "claude_code", "repo": "shop", "mode": "edit",
            "instructions": "Work slowly. SLOW"})
        offline_job = json.loads(text)["job_id"]
        await until(lambda: job(admin, offline_job), lambda j: j["state"] == "running", 20, "the job to run")
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        gone = await until(lambda: job(admin, offline_job), lambda j: j.get("device_online") is False, 20,
                           "the job to see the laptop offline")
        ok(gone["state"] == "running" and "offline" in gone["status"].lower(),
           "a laptop going offline marks the job, it does not fail it", {k: gone[k] for k in ("state", "status")})
        off = await admin.call("coding.install", {"device_id": device_id, "agent": "codex"})
        ok(off.get("__error__", {}).get("code") == "offline" and "Turn on Cindro on Victus" in
           off["__error__"].get("message", ""), "Install on an offline laptop says to turn Cindro on there", off)
        task = launch()
        await until(lambda: job(admin, offline_job), lambda j: j.get("device_online") is True, 20, "the laptop back")
        await call_tool(auth, "cancel_job", {"job_id": offline_job})

        # ---- models never see the coding environment ------------------------
        text, err, _ = await call_tool(auth, "start_job", {"title": "x", "agent": "claude_code", "repo": "nope",
                                                          "instructions": "x"})
        ok(err and ("shared" in text.lower() or "folder" in text.lower()), "a repo outside the shared folders is refused", text)
        second = (await admin.call("bots.hire", {"bot": {"name": "Classic fixture"}}))["bot"]["id"]
        await admin.call("bots.architecture.set", {"id": second, "architecture": "classic"})
        assert "__error__" not in await admin.call("grants.set_agent", {
            "agent": second, "group": f"device.{device_id}", "mode": "y"})
        second_sid = (await admin.call("bots.standing", {"id": second}))["session_id"]
        second_auth = await admin.call("mcp.gateway.token", {"session_id": second_sid})
        status, listed = await mcp(second_auth, "tools/list")
        names = {t["name"] for t in listed["result"]["tools"]}
        ok(not any("coding_" in n for n in names), "no model-facing catalog offers coding_* tools", sorted(names)[:40])

        # ---- two bots may use the laptop: Install always goes through the
        # executive (then the oldest bot), never whichever comes first by chance.
        mine = lambda s: admin.call("action.list", {"session_id": s})  # noqa: E731
        before = {a["action_id"] for a in (await mine(sid)).get("actions", [])}
        before2 = {a["action_id"] for a in (await mine(second_sid)).get("actions", [])}
        result = await admin.call("coding.install", {"device_id": device_id, "agent": "codex"})
        new = [a for a in (await mine(sid)).get("actions", []) if a["action_id"] not in before]
        new2 = [a for a in (await mine(second_sid)).get("actions", []) if a["action_id"] not in before2]
        ok("__error__" not in result and new and not new2, "Install picks the executive when two bots may code there",
           {"exec": len(new), "other": len(new2), "result": result})
        if result.get("approval_id"):
            await admin_allow(admin, {"session_id": sid, "approval_id": result["approval_id"], "decision": "deny"})

        # ---- Install through a bot that never had a turn (a fresh setup) ----
        # Only the new bot may use the laptop now; its standing conversation has
        # no task yet, so the user's click becomes that task.
        assert "__error__" not in await admin.call("grants.set_agent", {
            "agent": "exec", "group": f"device.{device_id}", "mode": "n"})
        fresh = []
        real_steps = coding_environment.install_steps
        coding_environment.install_steps = lambda agent: fresh.append(agent) or [[sys.executable, "-c", "print(1)"]]
        try:
            result = await admin.call("coding.install", {"device_id": device_id, "agent": "cursor"})
            ok("__error__" not in result, "coding.install works through a bot that never had a turn", result)
            if result.get("approval_id"):
                allowed = await admin_allow(admin, {"session_id": second_sid, "approval_id": result["approval_id"]})
                assert "__error__" not in allowed, allowed
            await wait_for(lambda: fresh, 20)
            ok(fresh == ["cursor"], "the laptop installed Cursor for that bot", fresh)
        finally:
            coding_environment.install_steps = real_steps

        assert "__error__" not in await admin.call("grants.set_agent", {
            "agent": "exec", "group": f"device.{device_id}", "mode": "y"})
        await phone_and_reviewer(daemon, admin, sid, device_id)
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        await environment.sessions.shutdown()
        await admin.close()


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", default=None)
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    daemon = Daemon(args.jarvisd or find_jarvisd(), "cindro-coding-",
                    extra_env={"JARVIS_ROLE": "server", "JARVIS_DEFAULT_BOT_ARCHITECTURE": "",
                               "JARVIS_DEVICE_HEARTBEAT_MS": "600",
                               **{k: os.environ[k] for k in ("QT_PLUGIN_PATH",) if k in os.environ}})
    daemon.start()
    try:
        await daemon.wait_ready()
        await run(daemon)
    finally:
        daemon.stop()
        daemon.log.close()
    return finish(daemon, args.keep)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
