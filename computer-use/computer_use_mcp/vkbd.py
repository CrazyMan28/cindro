"""Agent-desktop keyboard injection via zwp_virtual_keyboard_v1.

The host keyboard path (ydotool -> /dev/uinput) only ever lands on the host
seat. The nested headless Sway that the co-worker drives runs with
WLR_LIBINPUT_NO_DEVICES=1, so it ignores host input devices entirely — ydotool
keystrokes never reach it. Instead we bind a Wayland *virtual keyboard*
(zwp_virtual_keyboard_v1) to the nested compositor's WAYLAND_DISPLAY and inject
key events directly into its seat — isolated from the user's real screen, the
keyboard analogue of the swaymsg `seat - cursor` mouse path in input.py.

A short-lived client ordinarily serves each type/key_press call. Held chords
keep one device open so subsequent keyboard and pointer actions see the same
modifier state.
"""

from __future__ import annotations

import os
import time
from pathlib import Path

from computer_use_mcp.session import SessionInfo

_XML = str(Path(__file__).with_name("virtual-keyboard-unstable-v1.xml"))

# A standard US xkb keymap; `key` codes below are raw Linux evdev keycodes,
# which this keymap maps 1:1 (evdev keycodes). sway compiles the includes from
# its installed xkb data.
_XKB_KEYMAP = (
    'xkb_keymap {\n'
    '  xkb_keycodes { include "evdev+aliases(qwerty)" };\n'
    '  xkb_types    { include "complete" };\n'
    '  xkb_compat   { include "complete" };\n'
    '  xkb_symbols  { include "pc+us+inet(evdev)" };\n'
    '};\n'
)

# Linux evdev key codes for keyboard keys (mirrors input.py _KEY_CODES so
# key_press combos resolve identically on the agent seat).
KEY_CODES: dict[str, int] = {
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
KEY_CODES.update({ch: code for ch, code in zip(
    "abcdefghijklmnopqrstuvwxyz",
    [30, 48, 46, 32, 18, 33, 34, 35, 23, 36, 37, 38,
     50, 49, 24, 25, 16, 19, 31, 20, 22, 47, 17, 45, 21, 44],
)})
KEY_CODES.update({ch: code for ch, code in zip("1234567890", range(2, 12))})
KEY_CODES.update({f"f{i}": code for i, code in zip(range(1, 13),
    [59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 87, 88])})
KEY_CODES.update({f"f{i}": code for i, code in zip(range(13, 25), range(183, 195))})

# Printable char -> (evdev keycode, needs_shift). Unshifted keys first.
_CHAR_KEYS: dict[str, tuple[int, bool]] = {}
for _ch in "abcdefghijklmnopqrstuvwxyz":
    _CHAR_KEYS[_ch] = (KEY_CODES[_ch], False)
    _CHAR_KEYS[_ch.upper()] = (KEY_CODES[_ch], True)
for _ch in "1234567890":
    _CHAR_KEYS[_ch] = (KEY_CODES[_ch], False)
# Shifted top-row symbols (US layout).
for _sym, _digit in zip(")!@#$%^&*(", "0123456789"):
    _CHAR_KEYS[_sym] = (KEY_CODES[_digit], True)
_CHAR_KEYS.update({
    " ": (57, False), "\n": (28, False), "\t": (15, False),
    "-": (12, False), "_": (12, True),
    "=": (13, False), "+": (13, True),
    "[": (26, False), "{": (26, True),
    "]": (27, False), "}": (27, True),
    ";": (39, False), ":": (39, True),
    "'": (40, False), '"': (40, True),
    "`": (41, False), "~": (41, True),
    "\\": (43, False), "|": (43, True),
    ",": (51, False), "<": (51, True),
    ".": (52, False), ">": (52, True),
    "/": (53, False), "?": (53, True),
})

_MOD_SHIFT = 1  # xkb mods_depressed bit for Shift
MODIFIERS = {42: 1, 54: 1, 29: 4, 97: 4, 56: 8, 100: 128, 125: 64, 126: 64}


def _manager_class():
    from computer_use_mcp.wayland_protocol import interface
    return interface(_XML, "zwp_virtual_keyboard_manager_v1", "ZwpVirtualKeyboardManagerV1")


class _Keyboard:
    """A connected virtual keyboard on the nested compositor. Use as a context
    manager so the Wayland connection is always torn down."""

    def __init__(self, info: SessionInfo, keymap: str = _XKB_KEYMAP):
        self.info = info
        self.keymap = keymap
        self._d = None
        self._vk = None
        self.pressed: list[int] = []

    def __enter__(self):
        try:
            return self._connect()
        except Exception:
            if self._d is not None:
                self._d.disconnect()
            raise

    def _connect(self):
        from pywayland.client import Display
        from pywayland.protocol.wayland import WlSeat

        MgrClass = _manager_class()
        from computer_use_mcp.wayland_protocol import socket_name
        d = Display(socket_name(self.info))
        d.connect()
        self._d = d
        reg = d.get_registry()
        found: dict[str, int] = {}

        def on_global(registry, name, iface, version):
            if iface == "zwp_virtual_keyboard_manager_v1":
                found["mgr"] = name
                found["mgr_ver"] = version
            elif iface == "wl_seat":
                found["seat"] = name
                found["seat_ver"] = version

        reg.dispatcher["global"] = on_global
        d.roundtrip()
        if "mgr" not in found or "seat" not in found:
            raise RuntimeError(
                "nested compositor exposes no virtual_keyboard_manager/wl_seat "
                "(cannot inject agent keyboard input)")
        mgr = reg.bind(found["mgr"], MgrClass, found["mgr_ver"])
        seat = reg.bind(found["seat"], WlSeat, min(found["seat_ver"], 7))
        d.roundtrip()
        vk = mgr.create_virtual_keyboard(seat)
        km = self.keymap.encode() + b"\0"
        fd = os.memfd_create("cindro-keyboard-map", os.MFD_CLOEXEC)
        try:
            os.write(fd, km)
            os.lseek(fd, 0, os.SEEK_SET)
            vk.keymap(1, fd, len(km))  # format 1 = xkb v1
        finally:
            os.close(fd)
        d.roundtrip()
        time.sleep(0.05)
        self._vk = vk
        return self

    def __exit__(self, *exc):
        if self._d is not None:
            try:
                self.sync()
            finally:
                self._d.disconnect()
                self._d = None

    def sync(self):
        if self._d.roundtrip() < 0:
            raise RuntimeError("The private keyboard lost its compositor connection")

    def _key(self, code: int, state: int, *, cleanup: bool = False) -> None:
        from computer_use_mcp.desktop_control import assert_bot_access
        if not cleanup:
            assert_bot_access()
        t = int(time.monotonic() * 1000) & 0xFFFFFFFF
        self._vk.key(t, code, state)
        self._d.flush()
        time.sleep(0.008)

    def _set_modifiers(self, extra: int = 0) -> None:
        mask = extra
        for code in self.pressed:
            mask |= MODIFIERS.get(code, 0)
        self._vk.modifiers(mask, 0, 0, 0)
        self._d.flush()

    def tap(self, code: int, shift: bool = False) -> None:
        from computer_use_mcp.desktop_control import assert_bot_access
        assert_bot_access()
        if code in self.pressed:
            raise ValueError("Release the held key before typing it")
        try:
            if shift:
                self._set_modifiers(_MOD_SHIFT)
            self._key(code, 1)
        finally:
            self._key(code, 0, cleanup=True)
            if shift:
                self._set_modifiers()

    def type_text(self, text: str) -> int:
        typed = 0
        for ch in text:
            spec = _CHAR_KEYS.get(ch)
            if spec is None:
                raise ValueError("Text requires clipboard input for characters outside the keyboard map")
            self.tap(spec[0], spec[1])
            typed += 1
        return typed

    def down(self, code: int) -> None:
        # zwp_virtual_keyboard sends modifier state explicitly. wlroots does
        # not derive it from synthetic Ctrl/Alt key events (update_state=false).
        if code not in self.pressed:
            self.pressed.append(code)
            self._key(code, 1)
            if code in MODIFIERS:
                self._set_modifiers()

    def up(self, code: int) -> None:
        if code in self.pressed:
            self._key(code, 0, cleanup=True)
            self.pressed.remove(code)
            if code in MODIFIERS:
                self._set_modifiers()

    def combo(self, codes: list[int]) -> None:
        """Tap a chord while preserving keys held before this operation."""
        transient = [code for code in codes if code not in self.pressed]
        if not transient:
            raise ValueError("The keys in this shortcut are already held")
        try:
            for code in transient:
                self.down(code)
        finally:
            for code in reversed(transient):
                self.up(code)


def type_text(info: SessionInfo, text: str) -> int:
    """Type `text` into the focused window of the nested agent compositor."""
    with _Keyboard(info) as kb:
        return kb.type_text(text)


def key_press(info: SessionInfo, combo: str, repeat: int = 1) -> None:
    """Press a key/chord (e.g. 'Return', 'ctrl+c') on the nested agent seat."""
    codes = resolve_combo(combo)
    with _Keyboard(info) as kb:
        press(kb, codes, repeat)


def resolve_combo(combo: str) -> list[int]:
    parts = [p.strip().lower() for p in combo.split("+") if p.strip()]
    if not parts:
        raise ValueError("Empty key combo")
    codes = []
    for p in parts:
        code = KEY_CODES.get(p)
        if code is None:
            raise ValueError(f"Unknown key name {p!r}")
        if code not in codes:
            codes.append(code)
    return codes


def press(kb: _Keyboard, codes: list[int], repeat: int) -> None:
    repeat = max(1, int(repeat))
    for i in range(repeat):
        kb.combo(codes)
        if i + 1 < repeat:
            time.sleep(0.03)
    kb.sync()


def unicode_keymaps(text: str):
    """Map Unicode keysyms to virtual keys, with physical Enter/Tab preserved."""
    if any(ord(ch) < 32 and ch not in "\n\t" or 0xd800 <= ord(ch) <= 0xdfff for ch in text):
        raise ValueError("Paced typing accepts printable Unicode, Tab and Enter")
    # XKB keycodes include the eight-code evdev offset. Fresh maps serve chunks
    # with more unique characters than the remaining keycodes.
    offset = 40
    start = 0
    while start < len(text):
        codes = {"\n": (28, "Return"), "\t": (15, "Tab")}
        end = start
        for char in text[start:]:
            if char not in codes:
                if offset + len(codes) > 247:
                    break
                codes[char] = offset + len(codes), f"U{ord(char):04X}"
            end += 1
        names = {char: f"U{i:03X}" for i, char in enumerate(codes)}
        keycodes = "\n".join(f"<{names[char]}> = {code + 8};" for char, (code, _) in codes.items())
        symbols = "\n".join(f'key <{names[char]}> {{ type="ONE_LEVEL", [ {sym} ] }};'
                            for char, (_, sym) in codes.items())
        keymap = (f'xkb_keymap {{ xkb_keycodes {{ minimum=8; maximum=255; {keycodes} }}; '
                  'xkb_types { include "complete" }; xkb_compat { include "complete" }; '
                  f'xkb_symbols {{ {symbols} }}; }};\n')
        yield keymap, [(codes[char][0], False) for char in text[start:end]]
        start = end
