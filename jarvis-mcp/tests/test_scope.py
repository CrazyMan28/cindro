"""E24.05: a repo-A scoped token cannot read repo-B data."""

import asyncio

import pytest

from jarvis_mcp import scope, tools_jarvis


@pytest.fixture(autouse=True)
def _tmp_scope(tmp_path, monkeypatch):
    monkeypatch.setattr(scope, "SCOPED_FILE", tmp_path / "scoped.json")


def test_issue_lookup_expire_revoke():
    tok = scope.issue("laptop-claude", "cindro", ttl=60)
    rec = scope.lookup(tok)
    assert rec["agent"] == "laptop-claude" and rec["repo"] == "cindro"
    assert scope.lookup("jms_nope") is None and scope.lookup("") is None
    assert "jms_" not in (scope.SCOPED_FILE.read_text())  # only hashes on disk
    assert scope.revoke(tok) == 1 and scope.lookup(tok) is None
    old = scope.issue("a", "r", ttl=-1)
    assert scope.lookup(old) is None


def test_repo_a_token_cannot_read_repo_b(monkeypatch):
    mems = [{"id": "m1", "text": "A secret", "tags": ["repo:A"]},
            {"id": "m2", "text": "B secret", "tags": ["repo:B"]}]
    calls = []

    async def fake_call(method, params=None, timeout=60.0):
        calls.append((method, params))
        if method in ("memory.list", "memory.search"):
            return {"memories": [dict(m) for m in mems]}
        if method == "session.create":
            return {"session_id": "sess_new"}
        if method == "session.list":
            return {"sessions": [{"id": "sess_new"}, {"id": "sess_other"}]}
        return {"ok": True}

    monkeypatch.setattr(tools_jarvis, "_call", fake_call)
    from mcp.server.fastmcp import FastMCP

    mcp = FastMCP("t")
    tools_jarvis.register(mcp)
    tok = scope.issue("laptop-claude", "A")
    rec = scope.lookup(tok)

    async def run(name, args):
        token = scope.current.set(rec)
        try:
            out = await mcp.call_tool(name, args)
        finally:
            scope.current.reset(token)
        return out

    def text(out):
        import json
        blocks = out[0] if isinstance(out, tuple) else out
        return json.loads(blocks[0].text)

    got = text(asyncio.run(run("jarvis_memory_list", {})))
    assert [m["id"] for m in got["memories"]] == ["m1"]
    got = text(asyncio.run(run("jarvis_memory_search", {"q": "secret"})))
    assert [m["id"] for m in got["memories"]] == ["m1"]
    got = text(asyncio.run(run("jarvis_memory_remove", {"id": "m2"})))
    assert got["error"] == "forbidden"
    asyncio.run(run("jarvis_memory_add", {"text": "note"}))
    assert ("memory.add", {"text": "note", "tags": ["repo:A"]}) in calls
    asyncio.run(run("jarvis_start_session", {}))
    got = text(asyncio.run(run("jarvis_list_sessions", {})))
    assert [x["id"] for x in got["sessions"]] == ["sess_new"]
    got = text(asyncio.run(run("jarvis_session_history", {"session_id": "sess_other"})))
    assert got["error"] == "forbidden"
    # deny by default: owner-only tools refuse a scoped token
    for name, args in (("jarvis_session_events", {}), ("jarvis_skill_list", {}),
                       ("jarvis_queue_task", {"text": "x"}),
                       ("jarvis_approval_respond", {"session_id": "s", "approval_id": "a", "decision": "allow"})):
        got = text(asyncio.run(run(name, args)))
        assert got["error"] == "forbidden", name
    # sessions are pinned: never the real screen, never a caller-chosen cwd
    calls.clear()
    asyncio.run(run("jarvis_start_session", {"target": "real", "cwd": "/etc"}))
    create = [p for m, p in calls if m == "session.create"][0]
    assert create["target"] == "agent" and "cwd" not in create
