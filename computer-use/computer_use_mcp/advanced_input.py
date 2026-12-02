"""Advanced gestures on the engine's bound, isolated Wayland desktop."""
from __future__ import annotations

from contextlib import contextmanager
import math
import time

from computer_use_mcp import agent_bus, held_input, screen, session, vkbd, vpointer
from computer_use_mcp.desktop_control import assert_bot_access, input_guard


@contextmanager
def _gesture(which="active"):
    with input_guard():
        info = isolated_desktop(which)
        held_input.prepare()
        yield info


def isolated_desktop(which="active"):
    if which not in {"active", "agent"} or session.compositor_hint() != "agent":
        raise PermissionError("This capability requires the bound isolated Wayland desktop")
    info = session.get_session("agent")
    if info.kind != "agent" or not info.outputs:
        raise RuntimeError("The isolated desktop is unavailable")
    return info


def pointer_location():
    assert_bot_access()
    return vpointer.position(isolated_desktop())


def _sleep(seconds):
    deadline = time.monotonic() + seconds
    while True:
        assert_bot_access()
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return
        time.sleep(min(remaining, .05))


def _button(name):
    if name not in {"left", "right", "middle"}:
        raise ValueError("button must be left, right, or middle")


def _motion(info, point, *, kind="move", button=None):
    vpointer.move(info, *point)
    agent_bus.publish(*point, kind=kind, button=button)


def _position(info, x, y, coord_space):
    if (x is None) != (y is None):
        raise ValueError("Provide both x and y or omit both coordinates")
    if x is None:
        point = vpointer.position(info)
        if not vpointer.verify_position(point):
            return None
        # The tracked point identifies what Core approved. Send the actual
        # gesture there even if the compositor warped its cursor meanwhile.
    else:
        point = screen.map_to_desktop(x, y, coord_space, "agent")
        vpointer.verify_position(point)
    _motion(info, point)
    _sleep(.06)
    return point


def _report_pointer(info, point, kind, button):
    actual = point or vpointer.position(info)
    if actual is not None:
        agent_bus.publish(*actual, kind=kind, button=button)


def _path(start, target, steps):
    for i in range(1, steps + 1):
        t = i / steps
        # Ease in and out while still reaching the exact destination.
        fraction = t * t * (3 - 2 * t)
        yield tuple(round(a + (b - a) * fraction) for a, b in zip(start, target))


def mouse_drag_smooth(from_x, from_y, to_x, to_y, steps=12, step_delay_ms=30,
                      coord_space="desktop", button="left", which="active"):
    _button(button)
    steps = max(2, min(120, steps))
    delay = max(0, min(250, step_delay_ms)) / 1000
    if steps * delay > 10:
        raise ValueError("A drag's motion must finish within 10 seconds")
    with _gesture(which) as info:
        if held_input.button_held(button):
            raise ValueError("Release the held mouse button before starting another drag")
        start = screen.map_to_desktop(from_x, from_y, coord_space, "agent")
        target = screen.map_to_desktop(to_x, to_y, coord_space, "agent")
        vpointer.verify_position(start)
        vpointer.verify_position(target, "native_end_point")
        _motion(info, start)
        _sleep(.06)
        try:
            vpointer.button(info, button, True)
            _report_pointer(info, start, "down", button)
            _sleep(.08)
            for point in _path(start, target, steps):
                _motion(info, point, kind="drag", button=button)
                _sleep(delay)
            _sleep(.08)
        finally:
            vpointer.button(info, button, False, cleanup=True)
        _report_pointer(info, target, "up", button)
        return {"dragged": True, "from": start, "to": target, "button": button}


def mouse_click_ex(x=None, y=None, button="left", clicks=1, modifiers="", hold_ms=0,
                   coord_space="image", which="active"):
    _button(button)
    clicks = max(1, min(3, clicks))
    hold_ms = max(0, min(10_000, hold_ms))
    if clicks * hold_ms > 10_000:
        raise ValueError("Total click hold time must finish within 10 seconds")
    codes = vkbd.resolve_combo(modifiers) if modifiers.strip() else []
    if any(code not in vkbd.MODIFIERS for code in codes):
        raise ValueError("modifiers must contain only modifier keys")
    with _gesture(which) as info:
        if held_input.button_held(button):
            raise ValueError("Release the held mouse button before clicking it")
        point = _position(info, x, y, coord_space)
        if codes:
            with held_input.keyboard(info) as keyboard:
                transient = [code for code in codes if code not in keyboard.pressed]
                try:
                    for code in transient:
                        keyboard.down(code)
                    keyboard.sync()
                    _clicks(info, button, clicks, hold_ms)
                finally:
                    for code in reversed(transient):
                        keyboard.up(code)
        else:
            _clicks(info, button, clicks, hold_ms)
        _report_pointer(info, point, "click", button)
    return {"clicked": button, "clicks": clicks, "modifiers": modifiers or None,
            "hold_ms": hold_ms, "desktop_pos": point}


def _clicks(info, button, count, hold_ms):
    for i in range(count):
        try:
            vpointer.button(info, button, True)
            _sleep(hold_ms / 1000 or .04)
        finally:
            vpointer.button(info, button, False, cleanup=True)
        if i + 1 < count:
            _sleep(.08)


def mouse_down(x=None, y=None, button="left", coord_space="image", which="active"):
    _button(button)
    with _gesture(which) as info:
        point = _position(info, x, y, coord_space)
        held_input.button_down(info, button)
        _report_pointer(info, point, "down", button)
    return {"down": button, "desktop_pos": point, "auto_release_after_s": held_input.HOLD_SECONDS}


def mouse_up(x=None, y=None, button="left", coord_space="image", which="active"):
    _button(button)
    with _gesture(which) as info:
        try:
            point = _position(info, x, y, coord_space)
        finally:
            held_input.button_up(button)
        _report_pointer(info, point, "up", button)
    return {"up": button, "desktop_pos": point}


def key_down(combo):
    codes = vkbd.resolve_combo(combo)
    with _gesture() as info:
        held_input.key_down(info, codes)
    return {"down": combo, "auto_release_after_s": held_input.HOLD_SECONDS}


def key_up(combo):
    codes = vkbd.resolve_combo(combo)
    with _gesture():
        held_input.key_up(codes)
    return {"up": combo}


def input_release_all():
    with _gesture():
        held_input.release(expected=held_input.scope())
    return {"released": True}


def mouse_hover(x, y, dwell_ms=600, coord_space="image", which="active"):
    dwell_ms = max(0, min(10_000, dwell_ms))
    with _gesture(which) as info:
        target = screen.map_to_desktop(x, y, coord_space, "agent")
        vpointer.verify_position(target)
        start = vpointer.position(info)
        if start is not None:
            for point in _path(start, target, 8):
                _motion(info, point)
                _sleep(.012)
        else:
            _motion(info, target)
        _sleep(dwell_ms / 1000)
    return {"hovered": target, "dwell_ms": dwell_ms}


def mouse_position():
    return {"desktop_pos": pointer_location(), "source": "last_virtual_pointer_motion"}


def scroll_smooth(amount=1, direction="down", x=None, y=None, delta_per_step=40,
                  coord_space="image", which="active"):
    if direction not in {"up", "down", "left", "right"}:
        raise ValueError("direction must be up, down, left, or right")
    if not math.isfinite(amount) or abs(amount) > 100:
        raise ValueError("amount must be finite and at most 100 wheel notches")
    total = max(1, round(abs(amount) * 120))
    step = max(1, min(120, delta_per_step))
    if total / step > 800:
        raise ValueError("Increase delta_per_step for this amount of scrolling")
    with _gesture(which) as info:
        point = _position(info, x, y, coord_space)
        try:
            for sent in range(0, total, step):
                vpointer.scroll_delta(info, min(step, total - sent), direction)
                _sleep(.012)
        finally:
            vpointer.finish_scroll(info, direction)
        _report_pointer(info, point, "scroll", direction)
    return {"scrolled": direction, "wheel_delta": total,
            "notches": round(total / 120, 2), "desktop_pos": point}


def type_text_paced(text, delay_ms=12):
    delay_ms = max(0, min(1000, delay_ms))
    text = text.replace("\r", "")
    if "\x00" in text or len(text) * (16 + delay_ms) > 20_000:
        raise ValueError("Supply text that fits within a 20-second typing operation")
    with _gesture() as info:
        if held_input.keys_held():
            raise ValueError("Release held keys before typing text")
        if all(char in vkbd._CHAR_KEYS for char in text):
            with held_input.keyboard(info) as keyboard:
                _type_keys(keyboard, [vkbd._CHAR_KEYS[char] for char in text], delay_ms)
        else:
            for keymap, keys in vkbd.unicode_keymaps(text):
                with vkbd._Keyboard(info, keymap) as unicode_keyboard:
                    _type_keys(unicode_keyboard, keys, delay_ms)
    return {"typed_chars": len(text), "method": "unicode-paced", "delay_ms": delay_ms}


def _type_keys(keyboard, keys, delay_ms):
    for code, shift in keys:
        keyboard.tap(code, shift)
        _sleep(delay_ms / 1000)
