import asyncio
import json
import os

import pytest

from computer_use_mcp import browser_bridge, managed_browser


@pytest.fixture
def configured_browser(tmp_path, monkeypatch):
    extension = tmp_path / "desktop-browser"
    extension.mkdir()
    pairs = [{"port": 8810, "token": "a" * 48}]
    (extension / "sessions.json").write_text(json.dumps(pairs))
    monkeypatch.setenv("JARVIS_AGENT_RUNTIME_DIR", str(tmp_path))
    monkeypatch.setenv("JARVIS_AGENT_SWAYSOCK", str(tmp_path / "sway.sock"))
    monkeypatch.setenv("JARVIS_DESKTOP_PROFILE_DIR", str(tmp_path / "profile"))
    monkeypatch.setenv("JARVIS_AGENT_BROWSER_TOKEN", pairs[0]["token"])
    monkeypatch.setenv("JARVIS_BROWSER_PROFILE_DIR", str(tmp_path / "separate-vault-profile"))
    return extension, pairs[0]["token"]


@pytest.mark.skipif(os.name != "posix", reason="managed Sway browser runs on Linux")
def test_launch_uses_managed_extension_scope_and_persistent_profile(configured_browser, monkeypatch):
    extension, _ = configured_browser
    monkeypatch.setattr(managed_browser, "_chromium_program", lambda: "/usr/bin/test-browser")
    running = False

    def run(command, **kwargs):
        nonlocal running
        running = True
        assert command[:2] == ["swaymsg", "-s"]
        assert any(f"--load-extension={extension}" in part for part in command)
        return managed_browser.subprocess.CompletedProcess(command, 0)

    monkeypatch.setattr(managed_browser, "_already_running", lambda: running)
    monkeypatch.setattr(managed_browser.subprocess, "run", run)
    argv = managed_browser.launch()
    assert f"--user-data-dir={extension.parent / 'profile'}" in argv
    assert not any("vault-profile" in arg or "debugging-port" in arg for arg in argv)
    assert managed_browser.launch() == []
    manifest = json.loads((extension / "manifest.json").read_text())
    assert manifest["name"] == "Cindro Desktop Browser"
    assert "web_accessible_resources" not in manifest
    with pytest.raises(ValueError, match="manages Chromium"):
        managed_browser.launch(["--remote-debugging-port=9222"])


@pytest.mark.anyio
async def test_managed_websocket_requires_separate_pairing_token(configured_browser, monkeypatch):
    _, token = configured_browser
    monkeypatch.setattr(managed_browser, "enabled", lambda: True)
    monkeypatch.setattr(browser_bridge.auth, "ws_ok", lambda _: True)

    class Connection:
        def __init__(self, *offers, origin=None):
            self.scope = {"subprotocols": offers}
            self.headers = {"origin": origin or managed_browser.extension_origin()}
            self.closed = self.accepted = None

        async def close(self, code):
            self.closed = code

        async def accept(self, subprotocol=None):
            self.accepted = subprotocol

        async def receive_text(self):
            raise browser_bridge.WebSocketDisconnect()

    bridge = browser_bridge.ExtensionBridge()
    ordinary = Connection()
    await bridge.handle(ordinary)
    assert ordinary.closed == 4401

    wrong = Connection("cindro-browser-v1", "token.wrong")
    await bridge.handle(wrong)
    assert wrong.closed == 4401

    misplaced = Connection("cindro-browser-v1", f"token.{token}", origin="https://host.example")
    await bridge.handle(misplaced)
    assert misplaced.closed == 4401

    paired = Connection("cindro-browser-v1", f"token.{token}")
    await bridge.handle(paired)
    assert paired.accepted == "cindro-browser-v1"
    assert not bridge.connected

    entered = asyncio.Event()

    async def start(ready):
        assert not ready.is_set()
        entered.set()

    monkeypatch.setattr(managed_browser, "wait_for_connection", start)
    with pytest.raises(browser_bridge.BridgeNotConnected):
        await bridge.send_command("tabs.list")
    assert entered.is_set()


@pytest.mark.anyio
async def test_browser_launch_failure_is_shared_and_retried_after_cooldown(configured_browser, monkeypatch):
    monkeypatch.setattr(managed_browser, "enabled", lambda: True)
    could_finish = asyncio.Event()
    starts = 0

    async def fail(_):
        nonlocal starts
        starts += 1
        await could_finish.wait()
        raise RuntimeError("browser unavailable")

    monkeypatch.setattr(managed_browser, "wait_for_connection", fail)
    bridge = browser_bridge.ExtensionBridge()
    first = asyncio.create_task(bridge.send_command("tabs.list"))
    second = asyncio.create_task(bridge.send_command("page.screenshot"))
    await asyncio.sleep(0)
    could_finish.set()
    for call in (first, second):
        with pytest.raises(RuntimeError, match="browser unavailable"):
            await call
    with pytest.raises(RuntimeError, match="browser unavailable"):
        await bridge.send_command("tabs.list")
    assert starts == 1
    bridge._retry_launch_at = 0
    with pytest.raises(RuntimeError, match="browser unavailable"):
        await bridge.send_command("tabs.list")
    assert starts == 2


def test_browser_profile_lock_is_resolved_in_compositor_pid_namespace(configured_browser, monkeypatch):
    extension, _ = configured_browser
    profile = extension.parent / "profile"
    profile.mkdir()
    # Deliberately absent in the engine's /proc. Sway reports its own namespace.
    (profile / "SingletonLock").symlink_to("desktop-2147483000")

    def run(command, **kwargs):
        assert command[-2:] == ["-t", "get_tree"]
        return managed_browser.subprocess.CompletedProcess(command, 0, json.dumps({"nodes": [
            {"pid": 2147483000, "app_id": "chromium", "nodes": []}]}))

    monkeypatch.setattr(managed_browser.subprocess, "run", run)
    assert managed_browser._already_running()


@pytest.mark.anyio
async def test_command_timeout_confirms_extension_cancellation(monkeypatch):
    monkeypatch.setattr(managed_browser, "enabled", lambda: True)
    bridge = browser_bridge.ExtensionBridge()
    methods = []

    class Socket:
        async def send_text(self, raw):
            message = json.loads(raw)
            methods.append(message["method"])
            if message["method"] == "control.cancel":
                bridge._pending[message["id"]].set_result({"id": message["id"], "result": {"quiescent": True, "canceled": 1}})

    bridge._ws = Socket()
    with pytest.raises(RuntimeError, match="pending input was canceled"):
        await bridge.send_command("input.sequence", {}, timeout=.01)
    assert methods == ["input.sequence", "control.cancel"]
    assert not bridge._pending
    bridge._ws = None
    assert (await bridge.quiesce())["quiescent"] is False


@pytest.mark.anyio
async def test_never_used_browser_can_quiesce_without_starting_chromium():
    bridge = browser_bridge.ExtensionBridge()
    assert (await bridge.quiesce())["quiescent"] is True
