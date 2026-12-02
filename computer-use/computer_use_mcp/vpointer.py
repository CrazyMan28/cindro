"""Real pointer input on the bound desktop through wlr virtual-pointer.

A headless compositor has no physical pointer. Merely changing its IPC cursor
position can acknowledge an event without giving applications wl_pointer
capabilities. Keep an actual virtual device alive for this engine's lifetime.
"""
from pathlib import Path
import atexit
import json
import os
import threading
import time

from computer_use_mcp import wayland_protocol

_CLIENTS = {}
_POSITIONS = {}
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
        operation(self.pointer, int(time.monotonic() * 1000) & 0xffffffff)
        self.pointer.frame()
        if self.display.roundtrip() < 0:
            self.display.disconnect()
            raise RuntimeError("The private pointer lost its compositor connection")


def _client(info):
    key = os.getpid(), wayland_protocol.socket_name(info)
    if key not in _CLIENTS or _CLIENTS[key].display.destroyed:
        _CLIENTS[key] = _Pointer(info)
    return _CLIENTS[key]


def move(info, x, y):
    from computer_use_mcp.desktop_control import assert_bot_access
    assert_bot_access()
    bbox = info.bbox
    if not bbox or bbox["w"] <= 0 or bbox["h"] <= 0:
        raise RuntimeError("The isolated desktop reports no pointer coordinate bounds")
    local_x = max(0, min(bbox["w"] - 1, int(x) - bbox["x"]))
    local_y = max(0, min(bbox["h"] - 1, int(y) - bbox["y"]))
    with _LOCK:
        _client(info).emit(lambda pointer, stamp: pointer.motion_absolute(
            stamp, local_x, local_y, bbox["w"], bbox["h"]))
        _record_position(info, local_x + bbox["x"], local_y + bbox["y"])


def _record_position(info, x, y):
    from computer_use_mcp.desktop_control import generation
    socket = wayland_protocol.socket_name(info)
    value = {"socket": socket, "generation": generation(), "bbox": info.bbox, "pos": [x, y]}
    _POSITIONS[socket] = value
    if not info.runtime_dir:
        return
    target = Path(info.runtime_dir) / ".cindro-pointer-position"
    temporary = target.with_name(f".cindro-pointer-position-{os.getpid()}")
    try:
        fd = os.open(temporary, os.O_CREAT | os.O_TRUNC | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w") as handle:
            json.dump(value, handle)
        temporary.replace(target)
    except OSError:
        for path in (target, temporary):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass


def verify_position(point, field="native_point"):
    """Verify the mapped point under the same barrier used for input injection."""
    from computer_use_mcp.desktop_authorization import browser_context
    signed = browser_context().get(field)
    if not signed:
        return False
    if point != (signed.get("x"), signed.get("y")):
        raise PermissionError("The authorized pointer target moved before input execution")
    return True


def position(info):
    """Return the most recent acknowledged move in this control generation."""
    from computer_use_mcp.desktop_control import generation
    socket = wayland_protocol.socket_name(info)
    try:
        with _LOCK:
            if info.runtime_dir:
                fd = os.open(Path(info.runtime_dir) / ".cindro-pointer-position",
                             os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
                with os.fdopen(fd) as handle:
                    value = json.loads(handle.read(4096))
            else:
                value = _POSITIONS.get(socket)
        if (value and value["socket"] == socket and value["generation"] == generation()
                and value["bbox"] == info.bbox):
            x, y = value["pos"]
            if type(x) is int and type(y) is int and any(o.contains(x, y) for o in info.outputs):
                return x, y
    except (KeyError, TypeError, ValueError, OSError):
        pass
    return None


def button(info, name, pressed, *, cleanup=False):
    from computer_use_mcp.desktop_control import assert_bot_access
    if not cleanup:
        assert_bot_access()
    with _LOCK:
        key = os.getpid(), wayland_protocol.socket_name(info)
        client = _CLIENTS.get(key) if cleanup else _client(info)
        if client is not None and not client.display.destroyed:
            client.emit(lambda pointer, stamp: pointer.button(stamp, _BUTTONS[name], int(pressed)))


def scroll(info, amount: int, direction: str):
    from computer_use_mcp.desktop_control import assert_bot_access
    axis = 1 if direction in {"left", "right"} else 0
    sign = -1 if direction in {"up", "left"} else 1
    for _ in range(amount):
        assert_bot_access()
        with _LOCK:
            client = _client(info)
            def wheel(pointer, stamp):
                pointer.axis_source(0)  # wl_pointer.axis_source.wheel
                pointer.axis_discrete(stamp, axis, sign * 15.0, sign)
            client.emit(wheel)


def scroll_delta(info, delta: int, direction: str):
    from computer_use_mcp.desktop_control import assert_bot_access
    assert_bot_access()
    axis = 1 if direction in {"left", "right"} else 0
    sign = -1 if direction in {"up", "left"} else 1
    with _LOCK:
        client = _client(info)

        def wheel(pointer, stamp):
            pointer.axis_source(1)  # wl_pointer.axis_source.finger gives sub-notch movement.
            pointer.axis(stamp, axis, sign * delta / 8)

        client.emit(wheel)


def finish_scroll(info, direction: str):
    axis = 1 if direction in {"left", "right"} else 0
    with _LOCK:
        client = _CLIENTS.get((os.getpid(), wayland_protocol.socket_name(info)))
        if client is not None and not client.display.destroyed:
            def stop(pointer, stamp):
                pointer.axis_source(1)
                pointer.axis_stop(stamp, axis)

            client.emit(stop)


def close_client(info):
    with _LOCK:
        client = _CLIENTS.pop((os.getpid(), wayland_protocol.socket_name(info)), None)
        if client is not None:
            client.display.disconnect()


@atexit.register
def close():
    with _LOCK:
        for client in _CLIENTS.values():
            try:
                client.display.disconnect()
            except Exception:
                pass
        _CLIENTS.clear()
