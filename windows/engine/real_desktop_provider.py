"""Take-over barrier for the paired provider's actual Windows desktop."""
from __future__ import annotations

import asyncio
from concurrent.futures import Future, ThreadPoolExecutor
import ctypes
from ctypes import wintypes
from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import re
import threading
import time

from computer_use_mcp.device_provider import OperationRefused, OperationUncertain
from computer_use_mcp import selfheal

import backend_windows
import office_device_tools as office
import real_desktop_tools
import win_ocr

ENVIRONMENT = "windows_real"
_BEGIN = "real_desktop_begin"
_END = "real_desktop_end"
_BIND = "real_desktop_bind_window"
_LEASE_SECONDS = 300
_DESKTOP_OWNER = threading.Lock()
# Approve once: a person's Yes (with "don't ask again") stands for that bot and
# that surface until it expires, Cindro restarts or the sharing permission
# changes. Physical input still takes control back at once; a remembered bot
# then waits for the person to stop using the computer instead of asking again.
_REMEMBER_SECONDS = 12 * 3600
_IDLE_SECONDS = 2.0
_APP_CONSENT_SECONDS = 60


class ConsentMemory:
    def __init__(self):
        self._grants: dict[tuple[str, str], tuple[float, int]] = {}
        self._lock = threading.Lock()

    def allows(self, bot: str, label: str, revision: int) -> bool:
        with self._lock:
            grant = self._grants.get((bot, label))
            if grant is None:
                return False
            expires, granted_revision = grant
            if time.monotonic() >= expires or granted_revision != revision:
                self._grants.pop((bot, label), None)
                return False
            return True

    def grant(self, bot: str, label: str, revision: int) -> None:
        with self._lock:
            self._grants[(bot, label)] = (time.monotonic() + _REMEMBER_SECONDS, revision)

    def forget(self, bot: str | None = None) -> None:
        with self._lock:
            for key in [key for key in self._grants if bot is None or key[0] == bot]:
                self._grants.pop(key, None)


CONSENT = ConsentMemory()


def _consent_root() -> Path | None:
    base = os.environ.get("LOCALAPPDATA")
    return Path(base) / "Cindro" / "device-provider" if base else None


def ask_in_app(lease: "Lease", timeout: float = _APP_CONSENT_SECONDS) -> tuple[bool, bool] | None:
    """Ask through the Cindro app's own consent window. None when the app is not running."""
    root = _consent_root()
    if root is None:
        return None
    alive = root / "app-alive.json"
    try:
        if time.time() - alive.stat().st_mtime > 5:
            return None
    except OSError:
        return None
    folder = root / "consent"
    folder.mkdir(parents=True, exist_ok=True)
    request_id = os.urandom(16).hex()
    request = folder / "request.json"
    reply = folder / f"reply-{request_id}.json"
    body = {"id": request_id, "bot_id": lease.owner[1], "session_id": lease.owner[2], "label": lease.label,
            "real_desktop": lease.label == "this Windows desktop", "minutes": _LEASE_SECONDS // 60,
            "expires": int((time.time() + timeout) * 1000)}
    staging = folder / f".request-{request_id}.tmp"
    staging.write_text(json.dumps(body), encoding="utf-8")
    os.replace(staging, request)
    deadline = time.monotonic() + timeout
    try:
        while time.monotonic() < deadline and not lease.revoked.is_set():
            if reply.exists():
                try:
                    answer = json.loads(reply.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    time.sleep(0.1)
                    continue
                if answer.get("id") != request_id:
                    return False, False
                return answer.get("allow") is True, answer.get("remember") is True
            time.sleep(0.15)
        return False, False
    finally:
        for path in (reply, staging):
            try:
                path.unlink()
            except OSError:
                pass
        try:
            if json.loads(request.read_text(encoding="utf-8")).get("id") == request_id:
                request.unlink()
        except (OSError, ValueError):
            pass


class GuiThreadInfo(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("flags", wintypes.DWORD),
        ("active", wintypes.HWND), ("focus", wintypes.HWND), ("capture", wintypes.HWND),
        ("menu_owner", wintypes.HWND), ("move_size", wintypes.HWND), ("caret", wintypes.HWND),
        ("caret_rect", wintypes.RECT)]


class InteractiveDesktop:
    """Own the banner and input hooks on one Windows message thread."""

    def __init__(self):
        self.user32 = ctypes.WinDLL("user32", use_last_error=True)
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self.wts = ctypes.WinDLL("wtsapi32", use_last_error=True)
        self.user32.OpenInputDesktop.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        self.user32.OpenInputDesktop.restype = wintypes.HANDLE
        self.user32.CloseDesktop.argtypes = (wintypes.HANDLE,)
        self.user32.GetUserObjectInformationW.argtypes = (
            wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p,
        )
        self.user32.GetThreadDesktop.argtypes = (wintypes.DWORD,)
        self.user32.GetThreadDesktop.restype = wintypes.HANDLE
        self.user32.GetAncestor.argtypes = (wintypes.HWND, wintypes.UINT)
        self.user32.GetAncestor.restype = wintypes.HWND
        self.user32.GetGUIThreadInfo.argtypes = (wintypes.DWORD, ctypes.POINTER(GuiThreadInfo))
        self.kernel32.GetCurrentThreadId.restype = wintypes.DWORD
        self.kernel32.GetModuleHandleW.argtypes = (wintypes.LPCWSTR,)
        self.kernel32.GetModuleHandleW.restype = wintypes.HMODULE
        self.kernel32.ProcessIdToSessionId.argtypes = (wintypes.DWORD, ctypes.POINTER(wintypes.DWORD))
        session = wintypes.DWORD()
        self.session_id = session.value if self.kernel32.ProcessIdToSessionId(os.getpid(), ctypes.byref(session)) else 0
        self.wts.WTSQuerySessionInformationW.argtypes = (
            wintypes.HANDLE, wintypes.DWORD, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(wintypes.DWORD),
        )
        self.wts.WTSFreeMemory.argtypes = (ctypes.c_void_p,)

    def _desktop_name(self, handle) -> str:
        name = ctypes.create_unicode_buffer(64)
        if handle and self.user32.GetUserObjectInformationW(handle, 2, name, ctypes.sizeof(name), None):
            return name.value
        return ""

    def available(self) -> bool:
        # Default must be both this process's desktop and the input desktop.
        # Failed access, locked sessions and elevation prompts fail closed.
        state, size = ctypes.c_void_p(), wintypes.DWORD()
        if not self.session_id or not self.wts.WTSQuerySessionInformationW(
                None, self.session_id, 8, ctypes.byref(state), ctypes.byref(size)):
            return False
        try:
            if not state.value or size.value != ctypes.sizeof(ctypes.c_int) or ctypes.c_int.from_address(state.value).value != 0:
                return False
        finally:
            self.wts.WTSFreeMemory(state)
        handle = self.user32.OpenInputDesktop(0, False, 0x0001)
        if not handle:
            return False
        try:
            current = self.user32.GetThreadDesktop(self.kernel32.GetCurrentThreadId())
            return self._desktop_name(handle) == self._desktop_name(current) == "Default"
        finally:
            self.user32.CloseDesktop(handle)

    def confirm(self, lease: Lease) -> bool:
        answer = ask_in_app(lease)
        if answer is not None:
            allowed, lease.remember = answer
            return allowed
        lease.remember = True
        return self.message_box(lease)

    def idle(self, valid) -> bool:
        """A remembered grant waits until the person has stopped using the computer."""
        class LastInput(ctypes.Structure):
            _fields_ = [("size", wintypes.UINT), ("time", wintypes.DWORD)]

        info = LastInput()
        info.size = ctypes.sizeof(info)
        while valid():
            if not self.user32.GetLastInputInfo(ctypes.byref(info)):
                return False
            idle = (self.kernel32.GetTickCount() - info.time) & 0xFFFFFFFF
            if idle >= _IDLE_SECONDS * 1000:
                return True
            time.sleep(0.25)
        return False

    def message_box(self, lease: Lease) -> bool:
        prompt = self.user32.MessageBoxTimeoutW
        prompt.argtypes = (wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR,
                           wintypes.UINT, wintypes.WORD, wintypes.DWORD)
        prompt.restype = ctypes.c_int
        bot = "".join(char for char in lease.owner[1] if char.isalnum() or char in "-_")[:80]
        scope = (" This includes visible windows and desktop clipboard contents." if lease.label == "this Windows desktop" else "")
        takeback = ("Moving the mouse or using the keyboard returns control to you." if lease.label == "this Windows desktop"
                    else "Click Stop on the Cindro banner to end it.")
        return prompt(None, f"Allow bot {bot} to see and control {lease.label} for up to five minutes?{scope} {takeback}",
                      "Cindro desktop lending", 0x50000 | 0x100 | 0x24, 0, 16000) == 6

    def foreground_window(self) -> tuple[int, str]:
        import win32gui
        import win32process

        hwnd = win32gui.GetForegroundWindow()
        if not hwnd:
            raise PermissionError("Windows has no foreground application")
        thread, process = win32process.GetWindowThreadProcessId(hwnd)
        info = GuiThreadInfo()
        info.size = ctypes.sizeof(info)
        if not process or not self.user32.GetGUIThreadInfo(thread, ctypes.byref(info)) or info.active != hwnd:
            raise PermissionError("Windows could not identify the foreground focus")
        # Titles are presentation: typing can add an unsaved marker or rename
        # a document. Bind the real window and focused control instead, so an
        # authorized edit does not invalidate itself after its first character.
        # Hardware takeover still revokes the lease before further injection.
        identity = (hwnd, thread, process, info.focus, win32gui.GetClassName(hwnd))
        if win32gui.GetForegroundWindow() != hwnd:
            raise PermissionError("The foreground application changed")
        return hwnd, hashlib.sha256(json.dumps(identity).encode()).hexdigest()

    def check_pointer(self, hwnd: int, point: tuple[int, int] | None) -> None:
        import win32gui

        target = win32gui.WindowFromPoint(point) if point is not None else None
        if not target or self.user32.GetAncestor(target, 2) != hwnd:  # GA_ROOT
            raise PermissionError("The Windows pointer is outside the authorized foreground window")

    def watch(self, lease: Lease, approved: Future, valid) -> None:
        import win32api
        import win32con
        import win32gui

        if not valid() or (not lease.remembered and not self.confirm(lease)) or not valid():
            return
        # Only real desktop control competes with the person's own mouse and
        # keyboard. Lent Chrome is driven through the extension, so using the
        # computer does not end it; its banner's Stop button still does.
        takeover = lease.label == "this Windows desktop"
        # Wait until the hand that clicked Allow is off the mouse, so the
        # consent click itself does not take control straight back.
        if takeover and not self.idle(valid):
            return

        callback_type = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM)
        self.user32.SetWindowsHookExW.argtypes = (ctypes.c_int, callback_type, wintypes.HMODULE, wintypes.DWORD)
        self.user32.SetWindowsHookExW.restype = wintypes.HANDLE
        self.user32.UnhookWindowsHookEx.argtypes = (wintypes.HANDLE,)
        self.user32.CallNextHookEx.argtypes = (wintypes.HANDLE, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM)
        self.user32.CallNextHookEx.restype = ctypes.c_ssize_t

        # Only the injected flag is needed. No keystroke, coordinate or text
        # is stored or transmitted. Do not block Windows from delivering input.
        class KeyboardInput(ctypes.Structure):
            _fields_ = [("vk", wintypes.DWORD), ("scan", wintypes.DWORD), ("flags", wintypes.DWORD),
                        ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]

        class MouseInput(ctypes.Structure):
            _fields_ = [("point", wintypes.POINT), ("data", wintypes.DWORD), ("flags", wintypes.DWORD),
                        ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]

        def input_hook(input_type, injected_flag):
            @callback_type
            def callback(code, message, data):
                if code >= 0:
                    event = input_type.from_address(data)
                    if not event.flags & injected_flag or event.extra != backend_windows.INPUT_MARKER:
                        lease.revoked.set()
                return self.user32.CallNextHookEx(None, code, message, data)
            return callback

        def window_proc(window, message, wparam, lparam):
            if message in (win32con.WM_CLOSE, win32con.WM_COMMAND, win32con.WM_LBUTTONDOWN):
                lease.revoked.set()
                return 0
            return win32gui.DefWindowProc(window, message, wparam, lparam)

        keyboard = input_hook(KeyboardInput, 0x10)
        mouse = input_hook(MouseInput, 0x01)
        module = self.kernel32.GetModuleHandleW(None)
        hooks = []
        banner = None
        window_class = win32gui.WNDCLASS()
        window_class.hInstance = win32api.GetModuleHandle(None)
        window_class.lpszClassName = "CindroPairedDesktopLending"
        window_class.lpfnWndProc = window_proc
        win32gui.RegisterClass(window_class)
        try:
            for hook, callback in (((13, keyboard), (14, mouse)) if takeover else ()):
                handle = self.user32.SetWindowsHookExW(hook, callback, module, 0)
                if not handle:
                    return
                hooks.append(handle)
            banner = win32gui.CreateWindowEx(
                win32con.WS_EX_TOPMOST | win32con.WS_EX_TOOLWINDOW | win32con.WS_EX_NOACTIVATE,
                window_class.lpszClassName, "", win32con.WS_POPUP, 16, 16, 340, 42,
                0, 0, window_class.hInstance, None,
            )
            win32gui.CreateWindow("BUTTON", "Cindro has desktop control  •  Stop",
                                  win32con.WS_CHILD | win32con.WS_VISIBLE, 0, 0, 340, 42,
                                  banner, 1, window_class.hInstance, None)
            win32gui.ShowWindow(banner, win32con.SW_SHOWNOACTIVATE)
            if not win32gui.IsWindowVisible(banner) or not valid():
                return
            lease.ready.set()
            approved.set_result(True)
            while valid() and win32gui.IsWindowVisible(banner):
                if win32gui.PumpWaitingMessages():
                    break
                lease.revoked.wait(0.04)
        finally:
            lease.revoked.set()
            for hook in hooks:
                self.user32.UnhookWindowsHookEx(hook)
            if banner is not None and win32gui.IsWindow(banner):
                win32gui.DestroyWindow(banner)
            win32gui.UnregisterClass(window_class.lpszClassName, window_class.hInstance)


@dataclass
class Lease:
    owner: tuple[str, str, str, str]
    revision: int
    deadline: float
    label: str
    ready: threading.Event = field(default_factory=threading.Event)
    revoked: threading.Event = field(default_factory=threading.Event)
    external_released: threading.Event = field(default_factory=threading.Event)
    released: threading.Event = field(default_factory=threading.Event)
    office_documents: dict[Path, object] = field(default_factory=dict)
    remembered: bool = False
    remember: bool = False


class WindowsRealDesktop:
    def __init__(self, policy, desktop=None, label="this Windows desktop", office_paths=None, *, external_handoff=False):
        self.policy = policy
        self.desktop = desktop if desktop is not None else InteractiveDesktop()
        self.label = label
        self.office_paths = office_paths
        self.external_handoff = external_handoff
        self.registry = real_desktop_tools.registry()
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="cindro-desktop")
        self.active: Future | None = None
        self.monitor: threading.Thread | None = None
        self.lease: Lease | None = None

    @staticmethod
    def _owner(auth: dict) -> tuple[str, str, str, str]:
        return auth["connection_generation"], auth["bot_id"], auth["session_id"], auth["task"]

    def _valid(self, lease: Lease) -> bool:
        return (not lease.revoked.is_set() and time.monotonic() < lease.deadline and
                self.policy() == (True, lease.revision) and self.desktop.available())

    def _watch(self, lease: Lease, approved: Future, expires: int) -> None:
        if not _DESKTOP_OWNER.acquire(blocking=False):
            lease.revoked.set()
            approved.set_result(False)
            return
        try:
            self.desktop.watch(lease, approved, lambda: self._valid(lease) and
                               (lease.ready.is_set() or int(time.time() * 1000) < expires))
        except Exception:
            # A missing prompt, hook or banner denies local consent.
            pass
        finally:
            try:
                lease.revoked.set()
                if not approved.done():
                    approved.set_result(False)
                backend_windows.release_all()
                active = self.active
                if active is not None:
                    try:
                        active.result()
                    except Exception:
                        pass  # The signed action reports its own result.
                if lease.office_documents:
                    self.worker.submit(lease.office_documents.clear).result()
                while backend_windows.release_all()["pending"]:
                    time.sleep(0.1)
                if self.external_handoff and lease.ready.is_set():
                    lease.external_released.wait()
                lease.released.set()
            finally:
                if lease.released.is_set():
                    _DESKTOP_OWNER.release()

    async def report(self) -> dict:
        enabled, revision = self.policy()
        available = enabled and self.desktop.available()
        detected = None
        if available and os.name == "nt" and not await asyncio.to_thread(win_ocr.recognizer_languages):
            detected = real_desktop_tools._REAL_TOOLS - real_desktop_tools._OCR
        tools = await real_desktop_tools.catalog(self.registry, available=available, detected=detected)
        if self.office_paths is not None:
            paths = await asyncio.to_thread(self.office_paths) if available else ()
            tools.extend(await office.catalog(self.registry, available and bool(paths)))
        for name, description in (
            (_BEGIN, "Ask the person at the Windows laptop to lend its real desktop to this task."),
            (_END, "Release this task's real Windows desktop lease and all held input."),
            (_BIND, "Bind the exact foreground Windows window and focus for a signed input or UI operation."),
        ):
            tools.append({"name": name, "description": description, "schemaVersion": 1, "available": available,
                          "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
                          "outputSchema": {"type": "object"}})
        return {"id": ENVIRONMENT, "type": "real", "permission_revision": revision, "tools": tools}

    async def _begin(self, auth: dict) -> dict:
        if ((self.monitor is not None and self.monitor.is_alive()) or
                (self.active is not None and not self.active.done())):
            raise PermissionError("The real Windows desktop already has a controlling or finalizing task")
        now = int(time.time() * 1000)
        expires = auth["operation_expires"]
        if now >= expires:
            raise OperationRefused("local_consent_expired")
        owner = self._owner(auth)
        revision = auth["args"]["local_permission_revision"]
        self.lease = lease = Lease(owner, revision, time.monotonic() + _LEASE_SECONDS, self.label)
        lease.remembered = CONSENT.allows(owner[1], self.label, revision)
        approved = Future()
        self.monitor = threading.Thread(target=self._watch, args=(lease, approved, expires), daemon=True)
        self.monitor.start()
        try:
            if not await asyncio.shield(asyncio.wrap_future(approved)) or not self._valid(lease):
                raise OperationRefused("local_user_active" if lease.remembered else "local_consent_denied")
            if lease.remember and not lease.remembered:
                CONSENT.grant(owner[1], self.label, revision)
            return {"state": "ready", "remembered": lease.remembered,
                    "expires_in": max(0, int(lease.deadline - time.monotonic()))}
        except BaseException:
            lease.revoked.set()
            raise

    async def invoke(self, auth: dict, progress) -> dict:
        args = auth["args"]
        if (args["environment"] != ENVIRONMENT or self.policy() != (True, args["local_permission_revision"]) or
                not self.desktop.available()):
            raise OperationRefused("local_desktop_unavailable")
        name, arguments = args["tool"], dict(args["arguments"])
        if name == _BEGIN and not arguments:
            return await self._begin(auth)
        lease = self.lease
        if lease is None or lease.owner != self._owner(auth):
            raise OperationRefused("local_control_unavailable")
        if name == _END and not arguments:
            lease.revoked.set()
            if not await asyncio.to_thread(lease.released.wait, 2):
                raise OperationUncertain("Windows has not confirmed desktop hand-back")
            if self.monitor is not None:
                await asyncio.to_thread(self.monitor.join, 2)
            return {"state": "released"}
        if (not lease.ready.is_set() or not self._valid(lease) or
                (self.active is not None and not self.active.done())):
            raise OperationRefused("local_control_unavailable")

        def permit():
            if not self._valid(lease):
                raise OperationRefused("local_control_unavailable")
            if int(time.time() * 1000) >= auth["operation_expires"]:
                raise PermissionError("The real Windows desktop request expired")

        permit()
        if name == _BIND and not arguments:
            hwnd, fingerprint = self.desktop.foreground_window()
            permit()
            return {"window_id": f"win:{hwnd}", "window_scope": fingerprint}
        expected = arguments.pop("window_scope", None)
        if name in real_desktop_tools.FOREGROUND_BOUND and (not isinstance(expected, str) or
                not re.fullmatch(r"[a-f0-9]{64}", expected)):
            raise PermissionError("Bind the foreground window before authorizing this operation")
        if expected is not None and name not in real_desktop_tools.FOREGROUND_BOUND:
            raise ValueError("This operation does not use a foreground scope")

        def permit_target():
            permit()
            if expected is not None and self.desktop.foreground_window()[1] != expected:
                raise PermissionError("The authorized Windows window or control is no longer focused")

        def run():
            token = backend_windows.input_permit.set(permit_target)
            retry_token = selfheal.retry_allowed.set(False)
            pointer_token = None
            try:
                if name in office._TOOLS and self.office_paths is not None:
                    core = office.roots(args.get("approved_directories"))
                    roots = office.shared_roots(self.office_paths(), core)
                    result = asyncio.run(office.execute(self.registry, name, arguments, roots, permit, lease.office_documents))
                else:
                    if expected is not None:
                        permit_target()
                        hwnd, fingerprint = self.desktop.foreground_window()
                        if fingerprint != expected:
                            raise PermissionError("The authorized Windows application changed")
                        if name in real_desktop_tools.POINTER_BOUND or name == "ui_click":
                            pointer_token = backend_windows.pointer_permit.set(
                                lambda point: self.desktop.check_pointer(hwnd, point))
                        if name.startswith(("ui_", "sheet_")) and name != "ui_focused":
                            if arguments.get("window", "foreground") not in {"foreground", f"win:{hwnd}"}:
                                raise PermissionError("The requested control is outside the signed window")
                            if arguments.get("eid") and arguments["eid"].split(":", 1)[0] != str(hwnd):
                                raise PermissionError("The requested UI Automation element belongs to another window")
                            handler = self.registry._tool_manager.get_tool(name)
                            if handler and "window" in handler.parameters["properties"]:
                                arguments["window"] = f"win:{hwnd}"
                    result = asyncio.run(real_desktop_tools.execute(self.registry, name, arguments, permit=permit_target))
                permit()
                if result.get("error"):
                    raise OperationUncertain("The desktop backend did not confirm the operation")
                return result
            except PermissionError:
                raise OperationUncertain("Real desktop control ended during execution") from None
            finally:
                selfheal.retry_allowed.reset(retry_token)
                if pointer_token is not None:
                    backend_windows.pointer_permit.reset(pointer_token)
                backend_windows.input_permit.reset(token)
                if not self._valid(lease):
                    backend_windows.release_all()

        self.active = self.worker.submit(run)
        wrapped = asyncio.wrap_future(self.active)
        # A cancelled coroutine cannot cancel a running UIA/COM call. Drain
        # any late exception and disallow a new lease until the worker exits.
        wrapped.add_done_callback(lambda future: future.exception() if not future.cancelled() else None)
        return await asyncio.shield(wrapped)

    async def cancel(self, auth: dict) -> bool:
        if self.lease is not None and self.lease.owner == self._owner(auth):
            self.lease.revoked.set()
        return False

    async def disconnected(self) -> None:
        if self.lease is not None:
            self.lease.revoked.set()

    async def revoked(self, session_id: str) -> None:
        if self.lease is not None and (not session_id or self.lease.owner[2] == session_id):
            self.lease.revoked.set()
