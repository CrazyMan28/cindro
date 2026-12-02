"""Real wheel input on the bound desktop through wlr virtual-pointer."""

from pathlib import Path
import time

from computer_use_mcp import wayland_protocol


def scroll(info, amount: int, direction: str):
    from pywayland.client import Display
    from pywayland.protocol.wayland import WlSeat
    from computer_use_mcp.desktop_control import assert_bot_access

    manager_type = wayland_protocol.interface(
        str(Path(__file__).with_name("wlr-virtual-pointer-unstable-v1.xml")),
        "zwlr_virtual_pointer_manager_v1", "ZwlrVirtualPointerManagerV1")
    display = Display(wayland_protocol.socket_name(info))
    display.connect()
    try:
        registry = display.get_registry()
        found = {}

        def advertised(_registry, name, interface, version):
            if interface in {"zwlr_virtual_pointer_manager_v1", "wl_seat"}:
                found[interface] = name, version

        registry.dispatcher["global"] = advertised
        display.roundtrip()
        if not {"zwlr_virtual_pointer_manager_v1", "wl_seat"} <= found.keys():
            raise RuntimeError("The desktop does not support isolated pointer scrolling")
        name, version = found["zwlr_virtual_pointer_manager_v1"]
        manager = registry.bind(name, manager_type, min(version, 2))
        name, version = found["wl_seat"]
        seat = registry.bind(name, WlSeat, min(version, 7))
        pointer = manager.create_virtual_pointer(seat)
        display.roundtrip()
        axis = 1 if direction in {"left", "right"} else 0
        sign = -1 if direction in {"up", "left"} else 1
        for _ in range(amount):
            assert_bot_access()
            timestamp = int(time.monotonic() * 1000) & 0xffffffff
            pointer.axis_source(0)  # wl_pointer.axis_source.wheel
            pointer.axis_discrete(timestamp, axis, sign * 15.0, sign)
            pointer.frame()
            display.roundtrip()
        pointer.destroy()
        display.roundtrip()
    finally:
        display.disconnect()
