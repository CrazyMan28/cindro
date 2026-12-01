#!/usr/bin/env python3
"""Exercise Win32 window behavior against a packaged Cindro desktop executable."""

import argparse
import ctypes as ct
from ctypes import wintypes as wt
import os
from pathlib import Path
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


def smoke(sidebar, capture):
    env = dict(os.environ, QT_QPA_PLATFORM="windows", QT_QUICK_BACKEND="software")

    def launch(*arguments, expected=0):
        result = subprocess.run([sidebar, *arguments], cwd=sidebar.parent, env=env, timeout=20)
        assert result.returncode == expected, f"Launch {arguments} returned {result.returncode}"

    proc = None
    try:
        launch("--present-if-running", expected=1)
        proc = subprocess.Popen([sidebar], cwd=sidebar.parent, env=env)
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

        send(hwnd, SC_MINIMIZE)
        wait_for(lambda: user.IsIconic(hwnd), "native minimize")
        launch()
        wait_for(lambda: not user.IsIconic(hwnd) and dimensions(hwnd) == normal, "restore to the same placement")

        send(hwnd, SC_MAXIMIZE)
        wait_for(lambda: user.IsZoomed(hwnd), "native maximize")
        launch("--present-if-running")
        assert main_window(proc.pid) == hwnd and user.IsZoomed(hwnd)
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
        proc = subprocess.Popen([sidebar], cwd=sidebar.parent, env=env)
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
    finally:
        if proc is not None and proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, epilog="Use a disposable Windows profile with Cindro closed.")
    parser.add_argument("--sidebar", type=Path, required=True)
    parser.add_argument("--capture", type=Path)
    args = parser.parse_args()
    user.SetProcessDpiAwarenessContext(wt.HANDLE(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))
    smoke(args.sidebar.resolve(strict=True), args.capture)
