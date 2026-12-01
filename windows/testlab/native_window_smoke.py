#!/usr/bin/env python3
"""Exercise Win32 window behavior against a packaged Cindro desktop executable."""

import argparse
import asyncio
import ctypes as ct
from ctypes import wintypes as wt
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time


if sys.platform != "win32":
    sys.exit("Run this smoke test in a Windows desktop session.")

user = ct.WinDLL("user32", use_last_error=True)
dwm = ct.WinDLL("dwmapi", use_last_error=True)
enum_callback = ct.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

user.EnumWindows.argtypes = (enum_callback, wt.LPARAM)
user.GetWindowThreadProcessId.argtypes = (wt.HWND, ct.POINTER(wt.DWORD))
user.GetWindowTextW.argtypes = (wt.HWND, wt.LPWSTR, ct.c_int)
user.GetWindowLongW.argtypes = (wt.HWND, ct.c_int)
user.GetWindowLongW.restype = wt.LONG
user.GetWindowRect.argtypes = (wt.HWND, ct.POINTER(wt.RECT))
user.GetForegroundWindow.restype = wt.HWND
user.GetDpiForWindow.argtypes = (wt.HWND,)
user.GetDpiForWindow.restype = wt.UINT
user.SetProcessDpiAwarenessContext.argtypes = (wt.HANDLE,)
user.IsWindowVisible.argtypes = (wt.HWND,)
user.IsIconic.argtypes = (wt.HWND,)
user.IsZoomed.argtypes = (wt.HWND,)
user.PostMessageW.argtypes = (wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
user.SetWindowPos.argtypes = (wt.HWND, wt.HWND, ct.c_int, ct.c_int, ct.c_int, ct.c_int, wt.UINT)
dwm.DwmIsCompositionEnabled.argtypes = (ct.POINTER(wt.BOOL),)
dwm.DwmGetWindowAttribute.argtypes = (wt.HWND, wt.DWORD, ct.c_void_p, wt.DWORD)

WS_CAPTION = 0x00C00000
WS_SYSMENU = 0x00080000
WS_THICKFRAME = 0x00040000
WS_MINIMIZEBOX = 0x00020000
WS_MAXIMIZEBOX = 0x00010000
WS_EX_TOOLWINDOW = 0x80
WS_EX_LAYERED = 0x80000
GWL_STYLE, GWL_EXSTYLE = -16, -20
WM_CLOSE, WM_SYSCOMMAND = 0x10, 0x112
WM_LBUTTONDOWN, WM_LBUTTONUP = 0x201, 0x202
MK_LBUTTON = 0x01
SC_MINIMIZE, SC_MAXIMIZE, SC_RESTORE = 0xF020, 0xF030, 0xF120
DWMWA_EXTENDED_FRAME_BOUNDS = 9
SWP_NOZORDER, SWP_NOACTIVATE = 0x04, 0x10
DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4


def wait_for(predicate, description, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if value := predicate():
            return value
        time.sleep(0.05)
    raise AssertionError(f"Timed out waiting for {description}")


def main_window(pid):
    windows = []

    @enum_callback
    def collect(hwnd, _):
        owner = wt.DWORD()
        user.GetWindowThreadProcessId(hwnd, ct.byref(owner))
        if owner.value == pid and user.IsWindowVisible(hwnd):
            caption = ct.create_unicode_buffer(40)
            user.GetWindowTextW(hwnd, caption, len(caption))
            if caption.value == "Cindro":
                windows.append(hwnd)
        return True

    user.EnumWindows(collect, 0)
    assert len(windows) <= 1, f"Multiple floating windows for PID {pid}: {windows}"
    return windows[0] if windows else None


def dimensions(hwnd):
    rect = wt.RECT()
    assert user.GetWindowRect(hwnd, ct.byref(rect)), ct.WinError(ct.get_last_error())
    return rect.left, rect.top, rect.right, rect.bottom


def verify_frame(hwnd):
    style = user.GetWindowLongW(hwnd, GWL_STYLE) & 0xFFFFFFFF
    extra_style = user.GetWindowLongW(hwnd, GWL_EXSTYLE) & 0xFFFFFFFF
    composition = wt.BOOL()
    assert dwm.DwmIsCompositionEnabled(ct.byref(composition)) == 0
    dpi = user.GetDpiForWindow(hwnd)
    print(f"Win32 style=0x{style:08x} ex=0x{extra_style:08x} dpi={dpi} DWM={bool(composition.value)}", flush=True)
    expected = WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX
    assert style & expected == expected, "The floating window is missing standard frame styles"
    assert not extra_style & (WS_EX_TOOLWINDOW | WS_EX_LAYERED), "The floating window is a tool or layered window"
    assert dpi >= 96


def save_screen(hwnd, path):
    from PIL import ImageGrab

    rect = wt.RECT()
    result = dwm.DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, ct.byref(rect), ct.sizeof(rect))
    assert result == 0, f"DwmGetWindowAttribute returned {result}"
    path.parent.mkdir(parents=True, exist_ok=True)
    ImageGrab.grab(bbox=(rect.left, rect.top, rect.right, rect.bottom), all_screens=True).save(path)


def send(hwnd, command):
    assert user.PostMessageW(hwnd, WM_SYSCOMMAND, command, 0), ct.WinError(ct.get_last_error())


def window_state(hwnd):
    return (dimensions(hwnd), bool(user.IsWindowVisible(hwnd)), bool(user.IsIconic(hwnd)),
            bool(user.IsZoomed(hwnd)), user.GetForegroundWindow())


def click_bot(hwnd, row):
    # Center of a row in the unpinned bot list, in client logical pixels. The
    # 64 px navigation rail and 60 px bot rows stay fixed at both tested widths.
    dpi_scale = user.GetDpiForWindow(hwnd) / 96
    x = round(120 * dpi_scale)
    y = round((120 + row * 66) * dpi_scale)
    coordinates = x | (y << 16)
    assert user.PostMessageW(hwnd, WM_LBUTTONDOWN, MK_LBUTTON, coordinates)
    assert user.PostMessageW(hwnd, WM_LBUTTONUP, 0, coordinates)


async def remote_open(rpc, hwnd, log):
    before = window_state(hwnd)
    reply = await rpc.call("session.create", {"profile": "coder", "title": "Remote Windows test conversation"})
    assert "session_id" in reply, reply
    observed = re.compile(r"Bridge\[session\]: session\.opened sid=" + re.escape(reply["session_id"]) + r" \(current=([^ ]*) creating=")
    match = wait_for(lambda: observed.search(log.read_text(encoding="utf-8", errors="replace")),
                     "the Windows app to process the real remote session-open event")
    # The Bridge logs before it emits the signal to the window's QML handler.
    await asyncio.sleep(0.1)
    after = window_state(hwnd)
    assert before == after, f"A remote session changed the Windows placement, visibility, or foreground: {before} → {after}"
    return match.group(1)


async def check_active_bot(rpc, hwnd, log, expected):
    # A second client opening a session both exercises the background event path
    # and lets the Bridge's existing log identify the actual foreground chat.
    for _ in range(5):
        if await remote_open(rpc, hwnd, log) == expected:
            return
        await asyncio.sleep(0.15)
    raise AssertionError(f"The Windows app did not display standing chat {expected}")


async def switch_bots(rpc, hwnd, log, sessions, label):
    before = window_state(hwnd)
    for row in (1, 2, 0, 2, 1, 0):
        click_bot(hwnd, row)
        await check_active_bot(rpc, hwnd, log, sessions[row])
        after = window_state(hwnd)
        assert before == after, f"Switching bots changed the {label} Windows window: {before} → {after}"
    print(f"PASS six real bot switches and foreign session events preserved the {label} window", flush=True)


async def verify_approved_reminder(hwnd, log, log_offset, capture, admin, signer, session_id):
    from action_ui_smoke import request_reminder, sign_reminder

    def latest_log():
        with log.open("rb") as stream:
            stream.seek(log_offset)
            return stream.read().decode("utf-8", errors="replace")

    def observed(message, timeout=20):
        wait_for(lambda: message in latest_log(), message, timeout)

    observed("method=action.list ctx= ok=1")
    action = await request_reminder(admin, session_id)
    observed("uistate: action-history awaiting_approval")
    if capture:
        await asyncio.sleep(0.25)
        save_screen(hwnd, capture.with_name("action-awaiting-approval.png"))

    await sign_reminder(admin, signer, session_id, action)
    observed("uistate: action-history completed")
    if capture:
        await asyncio.sleep(0.25)
        save_screen(hwnd, capture.with_name("action-completed.png"))
    observed("uistate:reminder-delivered", 55)
    print("PASS the Windows app showed the pending and completed action, then handed the reminder to the system tray.",
          flush=True)


async def smoke(sidebar, capture, env=None, rpc=None, sessions=(), log=None, signer=None):
    env = dict(env or os.environ, QT_QPA_PLATFORM="windows", QT_QUICK_BACKEND="software",
               QT_FORCE_STDERR_LOGGING="1")
    start_page = ["--page", "chat", "--log-ui"] if rpc else []
    if rpc:
        env["CINDRO_TRACE_RPC"] = "1"

    def launch(*arguments, expected=0):
        result = subprocess.run([sidebar, *arguments], cwd=sidebar.parent, env=env, timeout=20)
        assert result.returncode == expected, f"Launch {arguments} returned {result.returncode}"

    proc = None
    log_sink = log.open("ab") if log else None
    try:
        launch("--present-if-running", expected=1)
        proc = subprocess.Popen([sidebar, *start_page], cwd=sidebar.parent, env=env,
                                stdout=log_sink, stderr=subprocess.STDOUT)
        hwnd = wait_for(lambda: main_window(proc.pid), "the floating Cindro window")
        verify_frame(hwnd)

        # Establish a known normal position on the disposable runner's primary display.
        dpi_scale = user.GetDpiForWindow(hwnd) / 96
        x, y, width, height = (round(value * dpi_scale) for value in (65, 70, 720, 560))
        normal = (x, y, x + width, y + height)
        assert user.SetWindowPos(hwnd, None, x, y, width, height, SWP_NOZORDER | SWP_NOACTIVATE), ct.WinError(ct.get_last_error())
        wait_for(lambda: dimensions(hwnd) == normal, "normal placement")
        launch()
        assert main_window(proc.pid) == hwnd and dimensions(hwnd) == normal
        if rpc:
            # A visible HWND can precede authentication and subscription. Wait for
            # the actual standing chat history reply before producing any broadcast.
            ready = f"method=session.history ctx={sessions[0]} ok=1"
            wait_for(lambda: ready in log.read_text(encoding="utf-8", errors="replace"),
                     "the desktop Bridge to load the executive's standing chat")
            await check_active_bot(rpc, hwnd, log, sessions[0])
            await switch_bots(rpc, hwnd, log, sessions, "normal-sized")

        send(hwnd, SC_MINIMIZE)
        wait_for(lambda: user.IsIconic(hwnd), "native minimize")
        if rpc:
            wait_for(lambda: user.GetForegroundWindow() != hwnd, "the minimized app to lose foreground")
            await check_active_bot(rpc, hwnd, log, sessions[0])
            print("PASS a real foreign session event left the background app minimized", flush=True)
            reminder = await rpc.call("notify.send", {
                "kind": "reminder", "urgency": "high", "title": "Stretch break",
                "body": "Stretch your shoulders.",
            })
            assert reminder.get("id", 0) > 0, reminder
            wait_for(lambda: "Windows shell accepted a reminder notification" in
                     log.read_text(encoding="utf-8", errors="replace"), "Windows to accept the app's reminder notification")
            assert user.IsIconic(hwnd) and user.GetForegroundWindow() != hwnd
            print("PASS routed reminder reached the Windows shell while the app was minimized", flush=True)
        launch()
        wait_for(lambda: not user.IsIconic(hwnd) and dimensions(hwnd) == normal, "restore to the same placement")

        send(hwnd, SC_MAXIMIZE)
        wait_for(lambda: user.IsZoomed(hwnd), "native maximize")
        launch("--present-if-running")
        assert main_window(proc.pid) == hwnd and user.IsZoomed(hwnd)
        if rpc:
            await switch_bots(rpc, hwnd, log, sessions, "maximized")
        send(hwnd, SC_MINIMIZE)
        wait_for(lambda: user.IsIconic(hwnd), "minimize from maximized")
        launch()
        wait_for(lambda: not user.IsIconic(hwnd) and user.IsZoomed(hwnd), "restore to maximized")

        launch("--toggle")
        wait_for(lambda: not user.IsWindowVisible(hwnd), "explicit hide")
        launch("--present-if-running")
        wait_for(lambda: main_window(proc.pid) == hwnd and user.IsZoomed(hwnd), "show the same maximized window")

        assert user.PostMessageW(hwnd, WM_CLOSE, 0, 0)
        assert proc.wait(timeout=15) == 0
        proc = subprocess.Popen([sidebar, *start_page], cwd=sidebar.parent, env=env,
                                stdout=log_sink, stderr=subprocess.STDOUT)
        hwnd = wait_for(lambda: main_window(proc.pid), "Cindro after closing")
        wait_for(lambda: user.IsZoomed(hwnd), "persisted maximized state")
        send(hwnd, SC_RESTORE)
        wait_for(lambda: not user.IsZoomed(hwnd) and dimensions(hwnd) == normal, "persisted normal placement")
        if capture:
            time.sleep(2)
            save_screen(hwnd, capture)
        assert user.PostMessageW(hwnd, WM_CLOSE, 0, 0)
        assert proc.wait(timeout=15) == 0
        print("Native frame, minimize, maximize, repeated launch, explicit hide, and placement passed.")

        if rpc and signer:
            log_offset = log.stat().st_size
            proc = subprocess.Popen([sidebar, "--page", "actions", "--log-ui"], cwd=sidebar.parent,
                                    env=env, stdout=log_sink, stderr=subprocess.STDOUT)
            hwnd = wait_for(lambda: main_window(proc.pid), "Cindro action history")
            await verify_approved_reminder(hwnd, log, log_offset, capture, rpc, signer, sessions[0])
            assert user.PostMessageW(hwnd, WM_CLOSE, 0, 0)
            assert proc.wait(timeout=15) == 0
    finally:
        if proc is not None and proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)
        if log_sink:
            log_sink.close()


async def live_smoke(sidebar, jarvisd, capture):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
    from onboarding_smoke import NATIVE_CARD_FIXTURE
    from smoke_lib import Daemon, approval_phone, control

    daemon = Daemon(str(jarvisd), "cindro-win-window-")
    log = Path(daemon.home, "sidebar.log")
    rpc = signer = None
    try:
        fixture = Path(daemon.home, "bin", "codex_fixture.py")
        fixture.write_text(NATIVE_CARD_FIXTURE, encoding="utf-8")
        fixture.with_name("codex.cmd").write_text(f'@"{sys.executable}" "{fixture}" %*\n', encoding="utf-8")
        runtime_keys = ("SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA")
        daemon.extra_env.update({key: os.environ[key] for key in runtime_keys if key in os.environ})
        daemon.extra_env.update(PATH=os.pathsep.join((str(fixture.parent), os.environ["PATH"])),
                                USERPROFILE=daemon.home, JARVIS_CONFIG_DIR=daemon.cfg,
                                JARVIS_DATA_DIR=str(Path(daemon.home, "data")))
        with Path(daemon.cfg, "config.toml").open("a", encoding="utf-8") as config:
            config.write(f"\n[ports]\ncontrol = {daemon.cport}\ndevice = {daemon.dport}\n")
        daemon.start()
        await daemon.wait_ready()
        rpc = await control(daemon)
        await rpc.call("settings.set", {"patch": {"auth_lock_enabled": False}})
        suspended = await rpc.call("onboarding.suspend")
        assert suspended.get("phase") == "suspended", suspended
        prefs = await rpc.call("ui.prefs.set", {"prefs": {"pins": [], "boot": False}})
        assert prefs.get("pins") == [] and prefs.get("boot") is False, prefs
        bot_ids = ["exec"]
        for name in ("Calendar Helper", "Reading Coach"):
            hired = await rpc.call("bots.hire", {"bot": {"name": name}})
            assert hired.get("bot", {}).get("id"), hired
            bot_ids.append(hired["bot"]["id"])
        team = await rpc.call("bots.list")
        listed = [bot["id"] for bot in team.get("bots", []) if bot["kind"] != "worker"]
        assert listed[0] == "exec" and set(listed) == set(bot_ids), listed
        sessions = []
        for bot_id in listed:
            standing = await rpc.call("bots.standing", {"id": bot_id})
            assert standing.get("session_id"), standing
            sessions.append(standing["session_id"])
        signer = await approval_phone(daemon, rpc, "Windows UI test approval phone")
        await smoke(sidebar, capture, daemon.env(), rpc, sessions, log, signer)
    except Exception:
        if log.exists():
            print(log.read_text(encoding="utf-8", errors="replace")[-10000:], flush=True)
        raise
    finally:
        if signer:
            await signer.rpc.close()
        if rpc:
            await rpc.close()
        daemon.stop()
        daemon.log.close()
        shutil.rmtree(daemon.home)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, epilog="Use a disposable Windows profile with Cindro closed.")
    parser.add_argument("--sidebar", type=Path, required=True)
    parser.add_argument("--jarvisd", type=Path, help="Packaged Core for bot navigation and remote session tests")
    parser.add_argument("--capture", type=Path)
    args = parser.parse_args()
    user.SetProcessDpiAwarenessContext(wt.HANDLE(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))
    sidebar = args.sidebar.resolve(strict=True)
    if args.jarvisd:
        asyncio.run(live_smoke(sidebar, args.jarvisd.resolve(strict=True), args.capture))
    else:
        asyncio.run(smoke(sidebar, args.capture))
