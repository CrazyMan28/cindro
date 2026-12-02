import asyncio
import threading
import time
from types import SimpleNamespace

import httpx
import pytest
from fastapi import FastAPI

from computer_use_mcp import desktop_control as control, server


@pytest.fixture(autouse=True)
def clear_control(monkeypatch):
    monkeypatch.delenv("JARVIS_AGENT_RUNTIME_DIR", raising=False)
    monkeypatch.setattr(control, "_held", False)
    monkeypatch.setattr(control, "_quiescing", False)
    monkeypatch.setattr(control, "_input_lock", asyncio.Lock())
    control._active.clear()


@pytest.mark.anyio
async def test_takeover_cancels_and_denies_model_operations_but_relays_private_input(monkeypatch):
    entered = asyncio.Event()

    async def tool(*args, **kwargs):
        entered.set()
        await asyncio.Event().wait()

    manager = SimpleNamespace(call_tool=tool)
    control.install_mcp_gate(SimpleNamespace(_tool_manager=manager))
    pending = asyncio.create_task(manager.call_tool("desktop_type", {"text": "bot"}))
    await entered.wait()
    assert (await control.control({"held": True}))["held"]
    with pytest.raises(PermissionError, match="user_control"):
        await pending
    with pytest.raises(PermissionError, match="user_control"):
        await manager.call_tool("inspect_desktop", {})

    events = []
    monkeypatch.setattr(control.session, "get_session", lambda which: SimpleNamespace(
        kind="agent", outputs=[1], bbox={"x": 0, "y": 0, "w": 1280, "h": 800}))

    def typed(text):
        control.assert_bot_access()  # human context must propagate to the thread
        events.append(text)

    monkeypatch.setattr(control.desktop_input, "type_text", typed)
    result = await control.relay_input({"kind": "type", "text": "private MFA"})
    assert result == {"ok": True} and events == ["private MFA"]
    assert "private MFA" not in repr(result)
    await control.control({"held": False})
    with pytest.raises(Exception) as exc:
        await control.relay_input({"kind": "type", "text": "outside lease"})
    assert exc.value.status_code == 409


@pytest.mark.anyio
async def test_transport_requires_bearer_and_valid_events(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_AGENT_RUNTIME_DIR", str(tmp_path))
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "fixture")
    monkeypatch.setattr(server.auth, "request_ok", lambda req: req.headers.get("authorization") == "Bearer test")
    app = FastAPI()
    app.middleware("http")(server.auth_middleware)
    server.install_agent_browser_routes(app)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as client:
        assert (await client.post("/desktop/control", json={"held": True})).status_code == 401
        client.headers["authorization"] = "Bearer test"
        for invalid in ({"held": "yes"}, {"held": 1}, {"held": True, "unknown": True}):
            assert (await client.post("/desktop/control", json=invalid)).status_code == 400
        assert (await client.post("/desktop/control", json={"held": True})).status_code == 200
        assert (await client.post("/mcp", json={})).status_code == 409
        assert (await client.post("/desktop/input", json={"kind": "shell", "text": "true"})).status_code in {400, 503}


def test_input_cannot_fall_back_to_host_keyboard(monkeypatch):
    monkeypatch.setattr(control.session, "get_session", lambda _: SimpleNamespace(kind="kde", outputs=[1]))
    monkeypatch.setattr(control.desktop_input, "key_press", lambda _: pytest.fail("host keyboard reached"))
    with pytest.raises(RuntimeError, match="unavailable"):
        control._inject({"kind": "key", "key": "enter"})


@pytest.mark.anyio
async def test_old_tool_context_stays_revoked_after_handback(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_AGENT_RUNTIME_DIR", str(tmp_path))
    token = control._generation.set(control.generation())
    try:
        await control.control({"held": True})
        await control.control({"held": False})
        # A canceled blocking worker cannot continue typing or return a late
        # capture merely because control was returned while it was finishing.
        with pytest.raises(PermissionError, match="user_control"):
            control.assert_bot_access()
    finally:
        control._generation.reset(token)


@pytest.mark.anyio
async def test_takeover_ack_waits_for_native_thread_and_no_late_input(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_AGENT_RUNTIME_DIR", str(tmp_path))
    entered = threading.Event()
    ended = threading.Event()
    events = []

    def typing():
        try:
            with control.input_guard():
                entered.set()
                for index in range(1000):
                    control.assert_bot_access()
                    events.append(index)
                    time.sleep(.005)
        except PermissionError:
            pass
        finally:
            ended.set()

    task = asyncio.create_task(asyncio.to_thread(typing))
    assert await asyncio.to_thread(entered.wait, 1)
    await control.control({"held": True})
    assert ended.is_set(), "Takeover was acknowledged while native input still ran"
    length = len(events)
    await control.control({"held": False})
    await task
    assert len(events) == length


@pytest.mark.anyio
async def test_uncertain_browser_quiesce_never_acknowledges_handback(monkeypatch):
    from computer_use_mcp.browser_bridge import bridge

    async def uncertain():
        return {"quiescent": False}

    monkeypatch.setattr(bridge, "quiesce", uncertain)
    with pytest.raises(Exception) as exc:
        await control.quiesce({})
    assert exc.value.status_code == 503
    with pytest.raises(PermissionError):
        control.assert_bot_access()


@pytest.mark.anyio
async def test_actual_fastmcp_sync_input_does_not_block_takeover_loop(monkeypatch, tmp_path):
    from mcp.server.fastmcp import FastMCP
    from computer_use_mcp import bg_jobs
    monkeypatch.setenv("CINDRO_ISOLATED_DESKTOP", "1")
    monkeypatch.setenv("JARVIS_AGENT_RUNTIME_DIR", str(tmp_path))
    monkeypatch.setattr(control.desktop_authorization, "authorize", lambda *args, **kwargs: None)
    monkeypatch.setattr(bg_jobs, "pause", lambda: {"verified": True})
    monkeypatch.setattr(bg_jobs, "resume", lambda: {"verified": True})
    entered, ended = threading.Event(), threading.Event()
    mcp = FastMCP("real-sync-dispatch-test")

    @mcp.tool()
    def native_input() -> str:
        try:
            with control.input_guard():
                entered.set()
                for _ in range(1000):
                    control.assert_bot_access()
                    time.sleep(.005)
        finally:
            ended.set()
        return "done"

    control.install_mcp_gate(mcp)
    assert mcp._tool_manager.get_tool("native_input").is_async
    task = asyncio.create_task(mcp._tool_manager.call_tool("native_input", {}))
    assert await asyncio.to_thread(entered.wait, 1)
    before = time.monotonic()
    await control.control({"held": True})
    assert time.monotonic() - before < 1 and ended.is_set()
    with pytest.raises(PermissionError, match="user_control"):
        await task
    await control.control({"held": False})
