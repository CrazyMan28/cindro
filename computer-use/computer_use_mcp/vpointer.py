"""Real pointer input on the bound desktop through wlr virtual-pointer.

A headless compositor has no physical pointer. Merely changing its IPC cursor
position can acknowledge an event without giving applications wl_pointer
capabilities. Keep an actual virtual device alive for this engine's lifetime.
"""
from pathlib import Path
import atexit
import os
import threading
import time

from computer_use_mcp import wayland_protocol

_CLIENTS = {}
_LOCK = threading.RLock()
_BUTTONS = {"left": 0x110, "right": 0x111, "middle": 0x112}


class _Pointer:
    def __init__(self, info):
        from pywayland.client import Display
        from pywayland.protocol.wayland import WlSeat
        manager_type = wayland_protocol.interface(
            str(Path(__file__).with_name("wlr-virtual-pointer-unstable-v1.xml")),
            "zwlr_virtual_pointer_manager_v1", "ZwlrVirtualPointerManagerV1")
        self.display = Display(wayland_protocol.socket_name(info))
        self.display.connect()
        try:
            self.registry = self.display.get_registry()
            found = {}

            def advertised(_registry, name, interface, version):
                if interface in {"zwlr_virtual_pointer_manager_v1", "wl_seat"}:
                    found[interface] = name, version

            self.registry.dispatcher["global"] = advertised
            self.display.roundtrip()
            if not {"zwlr_virtual_pointer_manager_v1", "wl_seat"} <= found.keys():
                raise RuntimeError("The desktop does not support isolated virtual pointer input")
            name, version = found["zwlr_virtual_pointer_manager_v1"]
            self.manager = self.registry.bind(name, manager_type, min(version, 2))
            name, version = found["wl_seat"]
            self.seat = self.registry.bind(name, WlSeat, min(version, 7))
            self.pointer = self.manager.create_virtual_pointer(self.seat)
            self.display.roundtrip()
        except BaseException:
            self.display.disconnect()
            raise

    def emit(self, operation):
        from computer_use_mcp.desktop_control import assert_bot_access
        assert_bot_access()
        operation(self.pointer, int(time.monotonic() * 1000) & 0xffffffff)
        self.pointer.frame()
        self.display.roundtrip()


def _client(info):
    key = os.getpid(), wayland_protocol.socket_name(info)
    if key not in _CLIENTS:
        _CLIENTS[key] = _Pointer(info)
    return _CLIENTS[key]


def move(info, x, y):
    bbox = info.bbox
    if not bbox or bbox["w"] <= 0 or bbox["h"] <= 0:
        raise RuntimeError("The isolated desktop reports no pointer coordinate bounds")
    with _LOCK:
        _client(info).emit(lambda pointer, stamp: pointer.motion_absolute(
            stamp, max(0, min(bbox["w"] - 1, int(x) - bbox["x"])),
            max(0, min(bbox["h"] - 1, int(y) - bbox["y"])), bbox["w"], bbox["h"]))


def button(info, name, pressed):
    with _LOCK:
        _client(info).emit(lambda pointer, stamp: pointer.button(stamp, _BUTTONS[name], int(pressed)))


def scroll(info, amount: int, direction: str):
    axis = 1 if direction in {"left", "right"} else 0
    sign = -1 if direction in {"up", "left"} else 1
    with _LOCK:
        client = _client(info)
        for _ in range(amount):
            def wheel(pointer, stamp):
                pointer.axis_source(0)  # wl_pointer.axis_source.wheel
                pointer.axis_discrete(stamp, axis, sign * 15.0, sign)
            client.emit(wheel)


@atexit.register
def close():
    with _LOCK:
        for client in _CLIENTS.values():
            try:
                client.display.disconnect()
            except Exception:
                pass
        _CLIENTS.clear()
