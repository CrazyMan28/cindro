"""Mouse via a virtual ABSOLUTE pointer device (uinput/evdev); keyboard via ydotool.

Why not ydotool for the mouse: its device is relative-only, so `mousemove
--absolute` is emulated (giant relative pin + relative move). On this KDE that
breaks twice — libinput acceleration scales the deltas (~2x) and Plasma's
screen-edge barriers eat single-event motion at monitor boundaries, pinning
the cursor at output corners. A uinput device with ABS_X/ABS_Y (what VM mice
use) is mapped by both KWin and sway onto the whole desktop with no
acceleration and no barriers — verified pixel-exact on all 3 monitors.

Keyboard stays on ydotool (`type` has a built-in ASCII keymap, `key` takes
raw input-event codes); key events have none of the pointer pathologies.

Personal headless desktops instead use real Wayland virtual pointer/keyboard
devices connected to their own compositor, with no host uinput access.
"""

from __future__ import annotations

import os
import functools
import subprocess
import threading
import time

from computer_use_mcp import agent_bus, clipboard, jarvis_seat, screen, session
from computer_use_mcp.config import load_config

ABS_MAX = 65535

# Linux input-event key codes (extends the table from the older adapter).
_KEY_CODES: dict[str, int] = {
    "ctrl": 29, "control": 29, "rightctrl": 97,
    "shift": 42, "rightshift": 54,
    "alt": 56, "rightalt": 100, "altgr": 100,
    "meta": 125, "super": 125, "win": 125, "cmd": 125, "rightmeta": 126,
    "enter": 28, "return": 28, "tab": 15, "backspace": 14,
    "escape": 1, "esc": 1, "space": 57, "capslock": 58,
    "delete": 111, "del": 111, "insert": 110, "ins": 110,
    "up": 103, "down": 108, "left": 105, "right": 106,
    "home": 102, "end": 107,
    "pageup": 104, "pgup": 104, "pagedown": 109, "pgdn": 109,
    "minus": 12, "equal": 13, "leftbrace": 26, "rightbrace": 27,
    "semicolon": 39, "apostrophe": 40, "grave": 41, "backslash": 43,
    "comma": 51, "dot": 52, "period": 52, "slash": 53,
    "printscreen": 99, "sysrq": 99, "scrolllock": 70, "pause": 119, "menu": 127,
    "kp0": 82, "kp1": 79, "kp2": 80, "kp3": 81, "kp4": 75, "kp5": 76,
    "kp6": 77, "kp7": 71, "kp8": 72, "kp9": 73, "kpenter": 96,
    "kpplus": 78, "kpminus": 74, "kpasterisk": 55, "kpslash": 98, "kpdot": 83,
}
_KEY_CODES.update({ch: code for ch, code in zip(
    "abcdefghijklmnopqrstuvwxyz",
    [30, 48, 46, 32, 18, 33, 34, 35, 23, 36, 37, 38,
     50, 49, 24, 25, 16, 19, 31, 20, 22, 47, 17, 45, 21, 44],
)})
_KEY_CODES.update({ch: code for ch, code in zip("1234567890", range(2, 12))})
_KEY_CODES.update({f"f{i}": code for i, code in zip(range(1, 13),
    [59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 87, 88])})
_KEY_CODES.update({f"f{i}": code for i, code in zip(range(13, 25), range(183, 195))})


# -- virtual pointer -----------------------------------------------------------

_POINTER = None
_POINTER_LOCK = threading.Lock()
_BUTTONS = {"left": "BTN_LEFT", "right": "BTN_RIGHT", "middle": "BTN_MIDDLE"}


def _pointer():
    """Lazily create the virtual absolute pointer (kept open for the server's
    lifetime so compositors don't re-enumerate it on every call)."""
    global _POINTER
    with _POINTER_LOCK:
        if _POINTER is None:
            try:
                from evdev import AbsInfo, UInput, ecodes as e
            except ImportError as exc:
                raise RuntimeError(f"python-evdev missing: {exc}") from exc
            try:
                _POINTER = UInput(
                    {
                        e.EV_ABS: [
                            (e.ABS_X, AbsInfo(0, 0, ABS_MAX, 0, 0, 0)),
                            (e.ABS_Y, AbsInfo(0, 0, ABS_MAX, 0, 0, 0)),
                        ],
                        e.EV_KEY: [e.BTN_LEFT, e.BTN_RIGHT, e.BTN_MIDDLE],
                        e.EV_REL: [e.REL_WHEEL, e.REL_HWHEEL],
                    },
                    name="computer-use-pointer",
                    vendor=0x1234, product=0x5678,
                )
            except PermissionError as exc:
                raise RuntimeError(
                    f"/dev/uinput not writable ({exc}) — the install step grants an "
                    "ACL: sudo setfacl -m u:$USER:rw /dev/uinput"
                ) from exc
            time.sleep(0.6)  # let libinput/the compositor enumerate the device
        return _POINTER


def _emit_abs(gx: int, gy: int) -> None:
    from evdev import ecodes as e
    active = session.get_session("active")
    bbox = active.bbox
    if bbox is None:
        raise RuntimeError("Active session reports no outputs — cannot position mouse.")
    ax = round((gx - bbox["x"]) / max(1, bbox["w"] - 1) * ABS_MAX)
    ay = round((gy - bbox["y"]) / max(1, bbox["h"] - 1) * ABS_MAX)
    ui = _pointer()
    ui.write(e.EV_ABS, e.ABS_X, max(0, min(ABS_MAX, ax)))
    ui.write(e.EV_ABS, e.ABS_Y, max(0, min(ABS_MAX, ay)))
    ui.syn()


def _emit_button(button: str, value: int) -> None:
    from evdev import ecodes as e
    ui = _pointer()
    ui.write(e.EV_KEY, getattr(e, _BUTTONS[button]), value)
    ui.syn()


# -- nested agent-desktop pointer (Wayland virtual device, no host uinput) -----
#
# A single global uinput device only ever lands on the host seat, so the nested
# headless Sway cannot be driven that way. A real wlr virtual-pointer device
# supplies application pointer capabilities even when no physical mouse exists.

def _agent_cursor_set(info: session.SessionInfo, gx: int, gy: int) -> None:
    # map_to_desktop supplies compositor layout coordinates, which the bound
    # virtual device maps over this isolated desktop's actual output bounds.
    from computer_use_mcp import vpointer
    vpointer.move(info, gx, gy)


def _agent_cursor_button(info: session.SessionInfo, button: str, press: bool) -> None:
    from computer_use_mcp import vpointer
    vpointer.button(info, button, press, cleanup=not press)


def _is_agent(which: str) -> bool:
    # Explicit 'agent', OR the default 'active' while this engine is bound to a
    # nested agent desktop — in that case it drives ONLY the nested compositor,
    # so 'active' mouse ops must go to the agent cursor (sway IPC), never the
    # host uinput seat (which would move the user's real pointer / be wrong).
    if which == "agent":
        return True
    if os.environ.get(session.AGENT_WAYLAND_ENV) or os.environ.get(session.AGENT_SWAYSOCK_ENV):
        if which not in {"active", "agent"}:
            raise PermissionError("The engine is bound to its private Wayland desktop")
        return True
    return False


def move(x: float, y: float, coord_space: str = "image",
         which: str = "active") -> tuple[int, int]:
    from computer_use_mcp.desktop_control import assert_bot_access
    assert_bot_access()
    gx, gy = screen.map_to_desktop(x, y, coord_space, which)
    if _is_agent(which):
        from computer_use_mcp import vpointer
        vpointer.verify_position((gx, gy))
        info = session.get_session("agent")
        _agent_cursor_set(info, gx, gy)
        agent_bus.publish(gx, gy, kind="move")
    else:
        # REAL screen. On the FORKED KWin (multi-seat) drive the agent's OWN
        # `jarvis` seat — its own cursor + focus, no mixing with the user. On stock
        # KWin that iface is absent, so fall back to the shared-seat uinput pointer.
        if jarvis_seat.available():
            jarvis_seat.move(gx, gy)
        else:
            _emit_abs(gx, gy)
        # Publish the global position so the distinct-cursor overlay can draw the
        # glowing Jarvis cursor where the agent is acting. session="real".
        agent_bus.publish(gx, gy, kind="move", session="real")
    return gx, gy


def click(x: float | None = None, y: float | None = None, button: str = "left",
          double: bool = False, coord_space: str = "image",
          which: str = "active") -> dict:
    from computer_use_mcp.desktop_control import assert_bot_access
    assert_bot_access()
    if button not in _BUTTONS:
        raise ValueError(f"button must be one of {list(_BUTTONS)}")
    pos = None
    if x is not None and y is not None:
        pos = move(x, y, coord_space, which)
        time.sleep(0.06)
    if _is_agent(which):
        from computer_use_mcp import held_input, vpointer
        info = session.get_session("agent")
        if pos is None:
            current = vpointer.position(info)
            if vpointer.verify_position(current):
                _agent_cursor_set(info, *current)
                time.sleep(0.06)
        if held_input.button_held(button):
            raise ValueError("Release the held mouse button before clicking it")
        for i in range(2 if double else 1):
            try:
                _agent_cursor_button(info, button, True)
                time.sleep(0.04)
            finally:
                _agent_cursor_button(info, button, False)
            if double and i == 0:
                time.sleep(0.12)
        if pos is not None:
            agent_bus.publish(pos[0], pos[1], button=button, kind="click")
    elif jarvis_seat.available():
        # Forked KWin: ATOMIC click on the agent's own seat — one DBus call does
        # refocus + motion + press + release together. The old separate
        # move()+press+release path raced (a no-op re-enter / inter-call gap left
        # the press on a stale focus) and dropped ~95% of clicks; atomic lands
        # reliably. In-place clicks (no x/y) fall back to press/release.
        for i in range(2 if double else 1):
            if pos is not None:
                jarvis_seat.click(button, pos[0], pos[1])
            else:
                jarvis_seat.button(button, True)
                time.sleep(0.04)
                jarvis_seat.button(button, False)
            if double and i == 0:
                time.sleep(0.12)
        if pos is not None:
            agent_bus.publish(pos[0], pos[1], button=button, kind="click", session="real")
    else:
        for i in range(2 if double else 1):
            _emit_button(button, 1)
            time.sleep(0.04)
            _emit_button(button, 0)
            if double and i == 0:
                time.sleep(0.12)
        if pos is not None:
            # REAL-screen take-over: fire a click event on the overlay bus so the
            # glow shows a click ripple at the action point.
            agent_bus.publish(pos[0], pos[1], button=button, kind="click",
                              session="real")
    return {"clicked": button, "double": double, "desktop_pos": pos}


def drag(x1: float, y1: float, x2: float, y2: float, button: str = "left",
         coord_space: str = "image", steps: int = 14,
         which: str = "active") -> dict:
    from computer_use_mcp.desktop_control import assert_bot_access
    assert_bot_access()
    if button not in _BUTTONS:
        raise ValueError(f"button must be one of {list(_BUTTONS)}")
    steps = max(2, steps)  # Keep motion while held, including short drags.
    g1 = screen.map_to_desktop(x1, y1, coord_space, which)
    g2 = screen.map_to_desktop(x2, y2, coord_space, which)
    if _is_agent(which):
        from computer_use_mcp import held_input, vpointer
        info = session.get_session("agent")
        vpointer.verify_position(g1)
        vpointer.verify_position(g2, "native_end_point")
        if held_input.button_held(button):
            raise ValueError("Release the held mouse button before starting a new drag")
        _agent_cursor_set(info, *g1)
        agent_bus.publish(g1[0], g1[1], button=button, kind="down")
        time.sleep(0.1)
        try:
            _agent_cursor_button(info, button, True)
            for i in range(1, steps + 1):
                t = i / steps
                px = round(g1[0] + (g2[0] - g1[0]) * t)
                py = round(g1[1] + (g2[1] - g1[1]) * t)
                _agent_cursor_set(info, px, py)
                agent_bus.publish(px, py, button=button, kind="drag")
                time.sleep(0.02)
        finally:
            time.sleep(0.1)
            _agent_cursor_button(info, button, False)
            agent_bus.publish(g2[0], g2[1], button=button, kind="up")
        return {"from": g1, "to": g2, "button": button}
    # Forked KWin: drag on the agent's OWN jarvis seat (no mixing). Else shared
    # uinput seat. Both stream the path to the overlay glow.
    use_jarvis = jarvis_seat.available()
    if use_jarvis:
        jarvis_seat.move(*g1)
    else:
        _emit_abs(*g1)
    agent_bus.publish(g1[0], g1[1], button=button, kind="down", session="real")
    time.sleep(0.1)
    if use_jarvis:
        jarvis_seat.button(button, True)
    else:
        _emit_button(button, 1)
    try:
        # DnD grab thresholds need motion while the button is held.
        for i in range(1, steps + 1):
            t = i / steps
            px = round(g1[0] + (g2[0] - g1[0]) * t)
            py = round(g1[1] + (g2[1] - g1[1]) * t)
            if use_jarvis:
                jarvis_seat.move(px, py)
            else:
                _emit_abs(px, py)
            # REAL-screen take-over: stream the drag path to the overlay glow.
            agent_bus.publish(px, py, button=button, kind="drag", session="real")
            time.sleep(0.02)
    finally:
        time.sleep(0.1)
        if use_jarvis:
            jarvis_seat.button(button, False)
        else:
            _emit_button(button, 0)
        agent_bus.publish(g2[0], g2[1], button=button, kind="up", session="real")
    return {"from": g1, "to": g2, "button": button}


def scroll(amount: int = 3, direction: str = "down",
           x: float | None = None, y: float | None = None,
           coord_space: str = "image", which: str = "active") -> dict:
    from computer_use_mcp.desktop_control import assert_bot_access
    assert_bot_access()
    from evdev import ecodes as e
    if direction not in ("up", "down", "left", "right"):
        raise ValueError("direction must be up/down/left/right")
    pos = None
    if x is not None and y is not None:
        pos = move(x, y, coord_space, which)
        time.sleep(0.06)
    amount = max(1, int(amount))
    if _is_agent(which):
        from computer_use_mcp import vpointer
        vpointer.scroll(session.get_session("agent"), amount, direction)
        if pos is not None:
            agent_bus.publish(pos[0], pos[1], button=direction, kind="scroll")
        return {"scrolled": direction, "notches": amount, "desktop_pos": pos}
    invert = -1 if load_config()["scroll_invert"] else 1
    if jarvis_seat.available():
        # Forked KWin: scroll on the agent's OWN jarvis seat. Wayland axis:
        # +ve vertical = down, +ve horizontal = right; one notch ≈ 15px / 120 v120.
        horiz = direction in ("left", "right")
        sign = 1 if direction in ("down", "right") else -1
        if not horiz:
            sign *= invert
        for _ in range(amount):
            jarvis_seat.axis(1 if horiz else 0, sign * 15.0, sign * 120)
            time.sleep(0.02)
    else:
        # evdev semantics: REL_WHEEL +1 = up, REL_HWHEEL +1 = right.
        code = e.REL_WHEEL if direction in ("up", "down") else e.REL_HWHEEL
        step = invert * (1 if direction in ("up", "right") else -1)
        ui = _pointer()
        for _ in range(amount):
            ui.write(e.EV_REL, code, step)
            ui.syn()
            time.sleep(0.02)
    if pos is not None:
        # REAL-screen take-over: reflect the scroll point on the overlay glow.
        agent_bus.publish(pos[0], pos[1], button=direction, kind="scroll",
                          session="real")
    return {"scrolled": direction, "notches": amount, "desktop_pos": pos}


# -- keyboard (ydotool) --------------------------------------------------------

def _resolve_combo(keys: str) -> list[str]:
    """'ctrl+shift+t' -> ['29:1','42:1','20:1','20:0','42:0','29:0']."""
    parts = [k.strip().lower() for k in keys.split("+") if k.strip()]
    if not parts:
        raise ValueError("Empty key combo")
    codes = []
    for p in parts:
        code = _KEY_CODES.get(p)
        if code is None:
            raise ValueError(
                f"Unknown key name {p!r}. Known: {', '.join(sorted(_KEY_CODES))}"
            )
        codes.append(code)
    return [f"{c}:1" for c in codes] + [f"{c}:0" for c in reversed(codes)]


def _ydotool(args: list[str], input_bytes: bytes | None = None, timeout: float = 60) -> str:
    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    env["YDOTOOL_SOCKET"] = str(load_config()["ydotool_socket"])
    proc = subprocess.run(
        ["ydotool", *args], capture_output=True, timeout=timeout, env=env, input=input_bytes,
    )
    err = (proc.stderr or proc.stdout).decode(errors="replace").strip()
    if proc.returncode != 0:
        hint = ""
        if "connect" in err.lower() or "socket" in err.lower():
            hint = " — ydotoold not reachable: systemctl --user start ydotoold"
        raise RuntimeError(f"ydotool {args[0]} failed: {err}{hint}")
    return err


def _agent_keyboard_target() -> session.SessionInfo | None:
    """When this engine is bound to a nested agent desktop, keyboard ops must go
    THERE — ydotool/host uinput can't reach it (WLR_LIBINPUT_NO_DEVICES=1). Return
    the agent SessionInfo in that case, else None (host ydotool path)."""
    if session.compositor_hint() != "agent":
        return None
    return session.get_session("agent")


def key_press(combo: str, repeat: int = 1) -> dict:
    from computer_use_mcp.desktop_control import assert_bot_access
    assert_bot_access()
    agent = _agent_keyboard_target()
    if agent is not None:
        from computer_use_mcp import held_input, vkbd
        with held_input.keyboard(agent) as keyboard:
            vkbd.press(keyboard, vkbd.resolve_combo(combo), repeat)
        return {"pressed": combo, "repeat": max(1, int(repeat)), "which": "agent"}
    args = _resolve_combo(combo)
    repeat = max(1, int(repeat))
    # Forked KWin: send the combo on the agent's OWN jarvis seat (no mixing); else
    # fall back to the shared-seat ydotool path.
    use_jarvis = jarvis_seat.available()
    for i in range(repeat):
        if use_jarvis:
            jarvis_seat.combo(args)
        else:
            _ydotool(["key", "-d", "12", *args])
        if i + 1 < repeat:
            time.sleep(0.03)
    return {"pressed": combo, "repeat": repeat, "seat": "jarvis" if use_jarvis else "host"}


def type_text(text: str, method: str = "auto") -> dict:
    if method not in ("auto", "type", "paste"):
        raise ValueError("method must be auto/type/paste")
    from computer_use_mcp.desktop_control import assert_bot_access
    assert_bot_access()
    agent = _agent_keyboard_target()
    if agent is not None:
        # Inject short text through the compositor's private virtual keyboard.
        # Long/Unicode text uses that desktop's clipboard and focused app.
        from computer_use_mcp import held_input, vkbd
        if method != "paste" and (method == "type" or len(text) <= 200) and all(ch in vkbd._CHAR_KEYS for ch in text):
            with held_input.keyboard(agent) as keyboard:
                if keyboard.pressed:
                    raise ValueError("Release held keys before typing text")
                typed = keyboard.type_text(text)
            return {"typed_chars": typed, "method": "vkbd", "which": "agent"}
        # Wayland data-control transfers Unicode exactly, unlike a US physical
        # keymap. Only this desktop's clipboard and focused application see it.
        shortcut = vkbd.resolve_combo(_clipboard_paste_combo())
        with held_input.keyboard(agent) as keyboard:
            if keyboard.pressed:
                raise ValueError("Release held keys before typing text")
            clipboard.copy(text, "agent")
            keyboard.combo(shortcut)
        return {"typed_chars": len(text), "method": "clipboard", "which": "agent"}
    # Forked KWin: type on the agent's OWN jarvis seat so the text lands where the
    # agent clicked, never the user's focus (no mixing). ASCII only here; non-ASCII
    # falls through to clipboard-paste below.
    if jarvis_seat.available() and method != "paste" and text.isascii():
        typed = jarvis_seat.type_text(text)
        return {"typed_chars": typed, "method": "jarvis-seat", "seat": "jarvis"}
    if method == "auto":
        method = "type" if text.isascii() and len(text) <= 200 else "paste"
    if method == "type":
        _ydotool(["type", "-f", "-"], input_bytes=text.encode())
    else:
        # Unicode/long text: ydotool's keymap is ASCII-bound — paste instead.
        clipboard.copy(text, "active")
        time.sleep(0.12)
        key_press("ctrl+v")
    return {"typed_chars": len(text), "method": method}


def _clipboard_paste_combo() -> str:
    from computer_use_mcp import windows

    focused = next((window for window in windows.list_windows("agent") if window.get("active")), {})
    app = str(focused.get("app", "")).lower()
    terminal = any(name in app for name in ("foot", "konsole", "terminal", "alacritty", "kitty", "wezterm", "xterm", "tilix"))
    return "ctrl+shift+v" if terminal else "ctrl+v"


def _serialized_input(function):
    @functools.wraps(function)
    def synchronized(*args, **kwargs):
        from computer_use_mcp import held_input
        from computer_use_mcp.desktop_control import human_input, input_guard
        with input_guard():
            if _is_agent("active") and not human_input():
                held_input.prepare()
            return function(*args, **kwargs)
    return synchronized


# Keep a single barrier around each full gesture. Nested move/click helpers
# share it, and host/Windows engines without an isolated runtime are unchanged.
for _operation in ("move", "click", "drag", "scroll", "key_press", "type_text"):
    globals()[_operation] = _serialized_input(globals()[_operation])
