"""Test the paired real-desktop authority and worker lifecycle."""
from concurrent.futures import Future
import asyncio
import base64
import json
import os
import sys
import threading
import time

import pytest

if sys.platform == "win32":
    import server_windows  # noqa: F401 - install the Windows backend before engine imports

from computer_use_mcp.device_provider import OperationUncertain
import backend_windows
import real_desktop_provider as real
import sandbox_tools


class TestDesktop:
    __test__ = False

    def __init__(self):
        self.open = True
        self.consent = True
        self.lease = None

    def available(self):
        return self.open

    def watch(self, lease: real.Lease, approved: Future, valid):
        self.lease = lease
        if self.consent and valid():
            lease.ready.set()
            approved.set_result(True)
            while valid():
                lease.revoked.wait(0.005)


def auth(tool, *, revision=1, task="task", generation="generation", arguments=None):
    return {"connection_generation": generation, "bot_id": "bot", "session_id": "session", "task": task,
            "operation_expires": int(time.time() * 1000) + 10000, "args": {
                "tool": tool, "arguments": arguments or {}, "environment": real.ENVIRONMENT,
                "local_permission_revision": revision}}


def test_catalog_is_bound_to_real_desktop():
    async def run():
        desktop = TestDesktop()
        provider = real.WindowsRealDesktop(lambda: (True, 1), desktop)
        report = await provider.report()
        assert report["id"] == "windows_real" and report["type"] == "real"
        tools = {tool["name"]: tool for tool in report["tools"]}
        assert set(tools) == sandbox_tools._REAL_TOOLS | {"real_desktop_begin", "real_desktop_end"}
        assert "desktop_reset" not in tools
        assert {"desktop_screenshot", "ui_tree", "screen_ocr", "sheet_read_range"} <= set(tools)
        for tool in tools.values():
            assert not {"which", "session_name"}.intersection(tool["inputSchema"]["properties"])
        desktop.open = False
        assert not any(tool["available"] for tool in (await provider.report())["tools"])
    asyncio.run(run())


def test_laptop_consent_task_and_generation(monkeypatch):
    async def run():
        desktop = TestDesktop()
        desktop.consent = False
        policy = [True, 1]
        provider = real.WindowsRealDesktop(lambda: tuple(policy), desktop)

        async def handler(_registry, name, values, *, real, permit):
            assert real and backend_windows.input_permit.get() is permit
            permit()
            return {"tool": name, "args": values}

        monkeypatch.setattr(sandbox_tools, "execute", handler)
        monkeypatch.setattr(backend_windows, "release_all", lambda: {"released": []})
        begin = auth("real_desktop_begin")
        with pytest.raises(PermissionError):
            await provider.invoke(begin, None)
        await asyncio.to_thread(provider.monitor.join, 2)
        desktop.consent = True
        assert (await provider.invoke(begin, None))["state"] == "ready"
        for wrong in (auth("mouse_position", task="other"), auth("mouse_position", generation="old"),
                      auth("mouse_position", revision=0)):
            with pytest.raises(PermissionError):
                await provider.invoke(wrong, None)
        with pytest.raises(PermissionError):
            await provider.invoke(begin, None)
        assert (await provider.invoke(auth("mouse_position"), None))["tool"] == "mouse_position"
        assert (await provider.invoke(auth("real_desktop_end"), None))["state"] == "released"
        assert not provider.monitor.is_alive()
        with pytest.raises(PermissionError):
            await provider.invoke(auth("mouse_position"), None)
        await provider.invoke(begin, None)
        policy[1] += 1
        with pytest.raises(PermissionError):
            await provider.invoke(auth("mouse_position", revision=2), None)
        await asyncio.to_thread(provider.monitor.join, 2)
        provider.worker.shutdown()
    asyncio.run(run())


def test_takeover_denies_further_input_and_reconciles_active_operation(monkeypatch):
    async def run():
        desktop = TestDesktop()
        provider = real.WindowsRealDesktop(lambda: (True, 1), desktop)
        dispatch = threading.Event()
        proceed = threading.Event()
        cleanup = threading.Event()

        async def handler(_registry, _name, _values, *, real, permit):
            permit()
            dispatch.set()
            assert proceed.wait(2)
            backend_windows._check_input_permit()
            return {"applied": True}

        monkeypatch.setattr(sandbox_tools, "execute", handler)
        monkeypatch.setattr(backend_windows, "release_all", cleanup.set)
        await provider.invoke(auth("real_desktop_begin"), None)
        operation = asyncio.create_task(provider.invoke(auth("mouse_click"), None))
        assert await asyncio.to_thread(dispatch.wait, 2)
        desktop.lease.revoked.set()
        assert await asyncio.to_thread(cleanup.wait, 2)
        with pytest.raises(PermissionError):
            await provider.invoke(auth("real_desktop_begin"), None)
        proceed.set()
        with pytest.raises(OperationUncertain):
            await operation
        await asyncio.to_thread(provider.monitor.join, 2)
        provider.worker.shutdown()
    asyncio.run(run())


@pytest.mark.skipif(sys.platform != "win32" or os.environ.get("CINDRO_LAB_HEADFUL") != "1",
                    reason="the Win32 desktop and hook probe needs the Windows headful CI lane")
def test_windows_screenshot_and_hardware_takeover():
    # Apply the same backend wiring as the installer and use an unattended
    # consent fixture. Capture, SendInput, the hooks and the banner are real.
    import win32gui

    class LabDesktop(real.InteractiveDesktop):
        def confirm(self, lease):
            return True

    async def run():
        desktop = LabDesktop()
        assert desktop.available(), "Windows CI does not have an active interactive desktop"
        provider = real.WindowsRealDesktop(lambda: (True, 1), desktop)
        try:
            await provider.invoke(auth("real_desktop_begin"), None)
            assert win32gui.IsWindowVisible(win32gui.FindWindow("CindroPairedDesktopLending", None))
            capture = await provider.invoke(auth("desktop_screenshot", arguments={"max_width": 400}), None)
            assert base64.b64decode(capture["mcp_image"]["data"]).startswith(b"\x89PNG\r\n\x1a\n")

            win = backend_windows._winapi()
            event = backend_windows._mouse_input(1, 0, 0, win.MOUSEEVENTF_MOVE)
            backend_windows._send(event)  # preserves the lease because this is our own input
            await asyncio.sleep(0.2)
            assert not provider.lease.revoked.is_set()
            event.u.mi.dwExtraInfo = 0  # a separate automation client also triggers takeover
            backend_windows._send(event)
            assert await asyncio.to_thread(provider.lease.revoked.wait, 2)
            with pytest.raises(PermissionError):
                await provider.invoke(auth("mouse_position"), None)
            assert (await provider.invoke(auth("real_desktop_end"), None))["state"] == "released"
        finally:
            await provider.disconnected()
            if provider.monitor is not None:
                await asyncio.to_thread(provider.monitor.join, 2)
            provider.worker.shutdown()

    asyncio.run(run())


@pytest.mark.skipif(sys.platform != "win32" or os.environ.get("CINDRO_LAB_HEADFUL") != "1",
                    reason="native application, accessibility and OCR require the Windows headful CI lane")
def test_windows_lent_notepad_input_accessibility_and_ocr():
    import win32con
    import win32gui

    class LabDesktop(real.InteractiveDesktop):
        def confirm(self, lease):
            return True

    async def run():
        provider = real.WindowsRealDesktop(lambda: (True, 1), LabDesktop())
        hwnd = None
        marker = "CINDRO WINDOW TEST"

        async def call(name, **arguments):
            result = await provider.invoke(auth(name, arguments=arguments), None)
            assert "error" not in result, result
            return result

        try:
            await call("real_desktop_begin")
            names = (await call("app_list", filter="Notepad"))["apps"]
            assert any(app["name"].casefold() == "notepad" for app in names), names
            launched = await call("app_launch", app="Notepad")
            window = next(row["id"] for row in launched["new_windows"] if "notepad" in row["title"].casefold())
            hwnd = int(window.split(":", 1)[1])
            await call("window_activate", window_id=window)
            await call("type_text_paced", text=marker, delay_ms=40)
            tree = await call("ui_tree", window=window, max_nodes=80)
            assert tree["window"] == window and tree["count"] > 1, tree
            focused = await call("ui_focused")
            assert any(kind in json.dumps(focused) for kind in ("Edit", "Document")), focused
            image = await call("window_screenshot", window=window, max_width=640)
            assert base64.b64decode(image["mcp_image"]["data"]).startswith(b"\x89PNG\r\n\x1a\n")
            ocr = await provider.invoke(auth("screen_ocr", arguments={"window": window}), None)
            if "No Windows OCR language is installed" in ocr.get("error", ""):
                pytest.skip("the hosted Windows image has no OCR language pack")
            assert marker in ocr.get("text", "").upper(), ocr
            matches = await call("screen_find_text", window=window, text=marker)
            assert matches["matches"], matches
        finally:
            try:
                if hwnd and win32gui.IsWindow(hwnd):
                    try:
                        await call("key_press", combo="ctrl+z")
                    finally:
                        win32gui.PostMessage(hwnd, win32con.WM_CLOSE, 0, 0)
            finally:
                await provider.disconnected()
                if provider.monitor is not None:
                    await asyncio.to_thread(provider.monitor.join, 2)
                provider.worker.shutdown()

    asyncio.run(run())
