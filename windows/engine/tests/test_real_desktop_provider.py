"""Test the paired real-desktop authority and worker lifecycle."""
from concurrent.futures import Future
import asyncio
import base64
import json
import os
import sys
import threading
import time
import types

import pytest

if sys.platform == "win32":
    import server_windows  # noqa: F401 - install the Windows backend before engine imports

from computer_use_mcp.device_provider import OperationUncertain
import backend_windows
import real_desktop_provider as real
import real_desktop_tools
import win_ocr


class TestDesktop:
    __test__ = False

    def __init__(self):
        self.open = True
        self.consent = True
        self.lease = None

    def available(self):
        return self.open

    def foreground_window(self):
        return 10, "a" * 64

    def watch(self, lease: real.Lease, approved: Future, valid):
        self.lease = lease
        if self.consent and valid():
            lease.ready.set()
            approved.set_result(True)
            while valid():
                lease.revoked.wait(0.005)


def test_window_binding_survives_title_edits_but_changes_with_focus(monkeypatch):
    state = {"hwnd": 10, "focus": 11, "title": "Untitled - Notepad", "process": 20}
    monkeypatch.setitem(sys.modules, "win32gui", types.SimpleNamespace(
        GetForegroundWindow=lambda: state["hwnd"], GetClassName=lambda hwnd: "Notepad",
        GetWindowText=lambda hwnd: state["title"]))
    monkeypatch.setitem(sys.modules, "win32process", types.SimpleNamespace(
        GetWindowThreadProcessId=lambda hwnd: (30, state["process"])))
    def thread_info(thread, pointer):
        pointer._obj.active = state["hwnd"]
        pointer._obj.focus = state["focus"]
        return True
    desktop = object.__new__(real.InteractiveDesktop)
    desktop.user32 = types.SimpleNamespace(GetGUIThreadInfo=thread_info)
    first = desktop.foreground_window()
    state["title"] = "*Untitled - Notepad"
    assert desktop.foreground_window() == first
    state["focus"] += 1
    assert desktop.foreground_window() != first
    state["focus"] -= 1
    state["process"] += 1
    assert desktop.foreground_window() != first


def test_signed_input_does_not_retry_a_partially_executed_backend(monkeypatch):
    import tools_windows
    attempts = []
    monkeypatch.setattr(tools_windows.selfheal, "_enabled", lambda: False)
    monkeypatch.setattr(tools_windows.selfheal, "_log", lambda entry: None)
    monkeypatch.setattr(backend_windows, "release_all", lambda: {"pending": 0})
    def partial():
        attempts.append(True)
        raise RuntimeError("input outcome is uncertain")
    async def handler(*args, **kwargs):
        return tools_windows._healed("type_text_paced", "active", partial)
    monkeypatch.setattr(real_desktop_tools, "execute", handler)
    async def run():
        provider = real.WindowsRealDesktop(lambda: (True, 1), TestDesktop())
        try:
            await provider.invoke(auth("real_desktop_begin"), None)
            with pytest.raises(RuntimeError, match="uncertain"):
                await provider.invoke(auth("type_text_paced", arguments={"window_scope": "a" * 64}), None)
            assert attempts == [True]
        finally:
            await provider.disconnected()
            await asyncio.to_thread(provider.monitor.join, 2)
            provider.worker.shutdown()
    asyncio.run(run())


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
        assert set(tools) == real_desktop_tools._REAL_TOOLS | {"real_desktop_begin", "real_desktop_bind_window", "real_desktop_end"}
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

        async def handler(_registry, name, values, *, permit):
            assert backend_windows.input_permit.get() is permit
            permit()
            return {"tool": name, "args": values}

        monkeypatch.setattr(real_desktop_tools, "execute", handler)
        monkeypatch.setattr(backend_windows, "release_all", lambda: {"released": [], "pending": 0})
        begin = auth("real_desktop_begin")
        with pytest.raises(PermissionError) as refused:
            await provider.invoke(begin, None)
        assert isinstance(refused.value, real.OperationRefused)
        assert refused.value.public_error() == {
            "code": "local_consent_denied",
            "message": "Local desktop or browser consent was not approved on the Windows computer.",
        }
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

        async def handler(_registry, _name, _values, *, permit):
            permit()
            dispatch.set()
            assert proceed.wait(2)
            backend_windows._check_input_permit()
            return {"applied": True}

        monkeypatch.setattr(real_desktop_tools, "execute", handler)

        def confirm_cleanup():
            cleanup.set()
            return {"pending": 0}

        monkeypatch.setattr(backend_windows, "release_all", confirm_cleanup)
        await provider.invoke(auth("real_desktop_begin"), None)
        scope = await provider.invoke(auth("real_desktop_bind_window"), None)
        operation = asyncio.create_task(provider.invoke(auth("mouse_click", arguments={
            "window_scope": scope["window_scope"]}), None))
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
@pytest.mark.parametrize("verify_ocr", [False, True], ids=["accessibility", "ocr"])
def test_windows_lent_notepad_input_accessibility_and_ocr(verify_ocr):
    import win32con
    import win32gui

    languages = win_ocr.recognizer_languages() if verify_ocr else ()
    language = next((tag for tag in languages if tag.lower().startswith("en-")), None)
    if verify_ocr and language is None:
        pytest.skip("the hosted Windows image has no English OCR language pack")

    class LabDesktop(real.InteractiveDesktop):
        def confirm(self, lease):
            return True

    async def run():
        provider = real.WindowsRealDesktop(lambda: (True, 1), LabDesktop())
        hwnd = None
        marker = "CINDRO WINDOW TEST"

        async def call(tool_name, **arguments):
            if tool_name in real_desktop_tools.FOREGROUND_BOUND:
                binding = await call("real_desktop_bind_window")
                arguments["window_scope"] = binding["window_scope"]
            result = await provider.invoke(auth(tool_name, arguments=arguments), None)
            assert "error" not in result, result
            return result

        try:
            await call("real_desktop_begin")
            names = (await call("app_list", filter="Notepad"))["apps"]
            assert any(app["name"].casefold() == "notepad" for app in names), names
            before = {row["id"] for row in (await call("window_list"))["windows"]}
            notepad = next(app for app in names if app["name"].casefold() == "notepad")
            await call("app_launch", app=notepad["name"], app_ref=notepad["app_ref"], wait_for_window=False)
            deadline = time.monotonic() + 8
            window = None
            while time.monotonic() < deadline and not window:
                rows = (await call("window_list"))["windows"]
                window = next((row["id"] for row in rows if row["id"] not in before and "notepad" in row["title"].casefold()), None)
                if not window:
                    await asyncio.sleep(0.2)
            assert window, "the installed Notepad application did not open a new window"
            hwnd = int(window.split(":", 1)[1])
            await call("window_set", window_id=window, action="move_resize", x=400, y=120, w=700, h=500)
            activation = await call("window_activate", window_id=window)
            assert activation["foreground"] and win32gui.GetForegroundWindow() == hwnd, activation
            tree = await call("ui_tree", window=window, max_nodes=80)
            assert tree["window"] == window and tree["count"] > 1, tree
            focused = await call("ui_focused")
            editor = focused.get("element") or {}
            if editor.get("type") not in {"Edit", "Document"}:
                editor = next(node for node in tree["elements"] if node["type"] in {"Edit", "Document"} and node["rect"][2] > 0)
                await call("ui_click", eid=editor["eid"], window=window)
                editor = (await call("ui_focused"))["element"]
            assert editor["type"] in {"Edit", "Document"} and win32gui.GetForegroundWindow() == hwnd, editor
            # Notepad's first edit changes its caption, which is part of the
            # signed foreground scope. Complete that edit atomically, then let
            # call() obtain a fresh binding before testing paced input.
            await call("type_text", text=marker[0])
            await call("type_text_paced", text=marker[1:], delay_ms=40)
            image = await call("window_screenshot", window=window, max_width=640)
            assert base64.b64decode(image["mcp_image"]["data"]).startswith(b"\x89PNG\r\n\x1a\n")
            if verify_ocr:
                ocr = await call("screen_ocr", window=window, lang=language)
                assert marker in ocr.get("text", "").upper(), ocr
                matches = await call("screen_find_text", window=window, text=marker, lang=language)
                assert matches["matches"], matches
        finally:
            try:
                if hwnd and win32gui.IsWindow(hwnd):
                    try:
                        if win32gui.GetForegroundWindow() == hwnd:
                            await call("key_press", combo="ctrl+z")
                    except (OperationUncertain, PermissionError):
                        pass
                    finally:
                        win32gui.PostMessage(hwnd, win32con.WM_CLOSE, 0, 0)
            finally:
                await provider.disconnected()
                if provider.monitor is not None:
                    await asyncio.to_thread(provider.monitor.join, 2)
                provider.worker.shutdown()

    asyncio.run(run())


def test_approve_once_is_remembered_per_bot_and_permission(monkeypatch):
    monkeypatch.setattr(backend_windows, "release_all", lambda: {"released": [], "pending": 0})
    real.CONSENT.forget()

    class RememberingDesktop(TestDesktop):
        __test__ = False

        def __init__(self):
            super().__init__()
            self.asked = 0

        def watch(self, lease, approved, valid):
            if not lease.remembered:
                self.asked += 1
                lease.remember = True
            super().watch(lease, approved, valid)

    async def run():
        desktop = RememberingDesktop()
        policy = [True, 1]
        provider = real.WindowsRealDesktop(lambda: tuple(policy), desktop)
        first = await provider.invoke(auth("real_desktop_begin", task="one"), None)
        assert first["state"] == "ready" and first["remembered"] is False
        await provider.invoke(auth("real_desktop_end", task="one"), None)
        second = await provider.invoke(auth("real_desktop_begin", task="two"), None)
        assert second["remembered"] is True and desktop.asked == 1
        await provider.invoke(auth("real_desktop_end", task="two"), None)
        # Changing what this computer shares asks again.
        policy[1] = 2
        third = await provider.invoke(auth("real_desktop_begin", task="three", revision=2), None)
        assert third["remembered"] is False and desktop.asked == 2
        await provider.invoke(auth("real_desktop_end", task="three", revision=2), None)
        provider.worker.shutdown()

    asyncio.run(run())
    real.CONSENT.forget()


def test_consent_is_asked_in_the_cindro_app_when_it_is_running(monkeypatch, tmp_path):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    root = tmp_path / "Cindro" / "device-provider"
    root.mkdir(parents=True)
    lease = real.Lease(("generation", "bot-1", "session", "task"), 1, time.monotonic() + 60, "this Windows desktop")
    assert real.ask_in_app(lease) is None  # no app heartbeat: the engine falls back to its own prompt
    (root / "app-alive.json").write_text("{}", encoding="utf-8")

    def app(allow):
        request = root / "consent" / "request.json"
        deadline = time.monotonic() + 5
        while not request.exists() and time.monotonic() < deadline:
            time.sleep(0.02)
        body = json.loads(request.read_text(encoding="utf-8"))
        assert body["bot_id"] == "bot-1" and body["real_desktop"] is True
        (root / "consent" / f"reply-{body['id']}.json").write_text(
            json.dumps({"id": body["id"], "allow": allow, "remember": True}), encoding="utf-8")

    for allow in (True, False):
        thread = threading.Thread(target=app, args=(allow,))
        thread.start()
        assert real.ask_in_app(lease, timeout=5) == (allow, True)
        thread.join()
    assert not list((root / "consent").glob("*.json"))
