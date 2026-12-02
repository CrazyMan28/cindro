"""Protocol and policy fixtures for the offline Windows Sandbox broker."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
import json
from pathlib import Path
import sys
import time
from xml.etree import ElementTree

import pytest

import sandbox_device_provider as provider
import sandbox_tools


@pytest.mark.skipif(sys.platform != "win32", reason="requires Win32 file handles")
def test_native_sandbox_response_slot_keeps_its_file_handle(tmp_path):
    slot = provider.ResponseSlot(tmp_path)
    try:
        assert slot.read() == {}
        slot.path.write_text('{"operation_id":"fixture"}', encoding="utf-8")
        assert slot.read() == {"operation_id": "fixture"}
        with pytest.raises(OSError):
            slot.path.unlink()
    finally:
        slot.close()
    slot.path.unlink()


def test_sandbox_launch_disables_all_host_redirection():
    xml = ElementTree.fromstring(provider.configuration(Path("install&A"), Path("request"), Path("reply"), "0123"))
    for key in ("Networking", "ClipboardRedirection", "AudioInput", "VideoInput", "PrinterRedirection", "vGPU"):
        assert xml.findtext(key) == "Disable"
    assert xml.findtext("ProtectedClient") == "Enable"
    folders = xml.findall("MappedFolders/MappedFolder")
    assert [(f.findtext("HostFolder"), f.findtext("ReadOnly")) for f in folders] == [
        ("install&A", "true"), ("request", "true"), ("reply", "false"),
    ]
    assert "--sandbox-provider-guest 0123" in xml.findtext("LogonCommand/Command")


def test_desktop_catalog_uses_only_approved_windows_backends():
    tools = asyncio.run(sandbox_tools.catalog(sandbox_tools.registry(), available=True, detected={"mouse_click"}))
    names = {tool["name"] for tool in tools}
    assert len(names) == 50
    assert {"screen_ocr", "ui_tree", "clipboard_set_table", "key_down", "window_screenshot"} <= names
    assert not {"office_open", "browser_eval", "terminal_exec", "ask_user", "workspace_rename"} & names
    assert [t["name"] for t in tools if t["available"]] == ["mouse_click"]
    assert all("which" not in t["inputSchema"]["properties"] and "session_name" not in t["inputSchema"]["properties"] for t in tools)


def test_dispatch_forces_guest_selector_and_rejects_unknown_arguments(monkeypatch):
    observed = []

    def screenshot(**kw):
        observed.append(kw)
        return b"png-bytes", {"width": 800, "height": 600}

    monkeypatch.setattr(sandbox_tools.tools_desktop.screen, "take_screenshot", screenshot)
    mcp = sandbox_tools.registry()
    item = asyncio.run(sandbox_tools.execute(mcp, "desktop_screenshot", {}))
    assert observed[0]["which"] == "agent"
    assert observed[0]["max_width"] == 1280
    assert item["capture"] == {"width": 800, "height": 600}
    assert item["mcp_image"]["mimeType"] == "image/png"
    with pytest.raises(ValueError, match="unknown field"):
        asyncio.run(sandbox_tools.execute(mcp, "desktop_screenshot", {"session_name": "active"}))
    with pytest.raises(ValueError, match="operating limit"):
        asyncio.run(sandbox_tools.execute(mcp, "key_press", {"combo": "a", "repeat": 100000}))
    with pytest.raises(ValueError, match="installed Sandbox application"):
        asyncio.run(sandbox_tools.execute(mcp, "app_launch", {"app": "cmd.exe"}))


def test_clipboard_dispatch_accepts_shared_text_and_image_shapes(monkeypatch):
    clipboard = sandbox_tools.tools_desktop.clipboard
    monkeypatch.setattr(clipboard, "paste", lambda which: "guest text" if which == "agent" else "wrong target")
    monkeypatch.setattr(clipboard, "model_get", lambda _mime, which: {"data_base64": "UE5H", "which": which})
    mcp = sandbox_tools.registry()
    assert asyncio.run(sandbox_tools.execute(mcp, "clipboard_get", {})) == {"text": "guest text"}
    item = asyncio.run(sandbox_tools.execute(mcp, "clipboard_get", {"mime_type": "image/png"}))
    assert item["capture"] == {"bytes": 3, "which": "agent"}
    assert item["mcp_image"] == {"mimeType": "image/png", "data": "UE5H"}


@dataclass
class Slot:
    path: Path
    payload: dict

    def read(self):
        return self.payload

    def close(self):
        pass


async def progress(_):
    pass


def test_invocation_rejects_foreign_owner_expiry_and_revocation(tmp_path, monkeypatch):
    async def run():
        policy = [True, 4]
        broker = provider.WindowsSandboxProvider(tmp_path, tmp_path, lambda: tuple(policy), lambda: None)
        monkeypatch.setattr(broker, "enabled", lambda: True)
        req = {"connection_generation": "generation", "bot_id": "bot", "session_id": "session", "task": "task",
               "operation_expires": int(time.time() * 1000) + 20000, "operation_id": "act_fixture",
               "args": {"environment": provider.ENVIRONMENT, "local_permission_revision": 4,
                        "tool": "session_info", "arguments": {}}}
        slot = Slot(tmp_path / "response.json", {"boot": "boot", "operation_id": "act_fixture", "ok": True,
                                                "result": {"session": "guest"}})
        box = provider.Sandbox("owned-id", broker._owner(req), 4, "boot", tmp_path, tmp_path, slot,
                               detected={"session_info"})
        broker.box = box
        actual = await broker.invoke(req, progress)
        assert actual == {"session": "guest"}
        assert json.loads((tmp_path / "request.json").read_text())["operation_id"] == "act_fixture"
        for change in ({"bot_id": "other"}, {"session_id": "other"}, {"connection_generation": "new"},
                       {"task": "new"}, {"operation_expires": 1}):
            with pytest.raises(PermissionError):
                await broker.invoke(req | change, progress)
        called = []

        async def command(*args, **_):
            called.append(args)
            return 0, b""

        monkeypatch.setattr(broker, "_command", command)
        await broker.revoked("other")
        assert not called
        await broker.revoked("session")
        assert called == [("stop", "--id", "owned-id")]
        assert broker.box is None

    asyncio.run(run())
