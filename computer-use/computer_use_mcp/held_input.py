"""Own synthetic input that persists across calls on a private Wayland seat."""
from __future__ import annotations

import atexit
from contextlib import contextmanager
import os
from pathlib import Path
import threading
import time

from computer_use_mcp import desktop_authorization, vkbd, vpointer

HOLD_SECONDS = 15
_GRANT_WINDOW_SECONDS = 31
_LOCK = threading.RLock()
_FENCE_LOCK = threading.Lock()
# All entries belong to the same signed task and engine. Other engines on the
# same compositor are locked out while any of these entries remains held.
_keyboard = None
_buttons: dict[str, object] = {}
_scope: tuple[str, str, str] | None = None
_file: int | None = None
_epoch = ""
_deadline = 0.0
_watcher: threading.Thread | None = None
_fenced: dict[tuple[str, str, str], float] = {}


def scope() -> tuple[str, str, str]:
    if not desktop_authorization.enabled():
        return "", "", os.environ.get("JARVIS_AGENT_SESSION", "")
    context = desktop_authorization.input_context()
    return context.get("task_id", ""), context.get("policy_rev", ""), context.get("session_id", "")


def assert_scope() -> None:
    current = scope()
    now = time.monotonic()
    if desktop_authorization.enabled():
        with _FENCE_LOCK:
            if _fenced.get(current, 0) > now:
                raise PermissionError("The desktop input authorization changed")
    if current == _scope and _deadline <= now:
        raise PermissionError("Held input expired. Start a new gesture.")


def _open_lease() -> int | None:
    runtime = os.environ.get("JARVIS_AGENT_RUNTIME_DIR")
    if runtime:
        return os.open(Path(runtime) / ".cindro-held-input.lock",
                       os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    return None


def _try_lease(fd: int | None) -> bool:
    if fd is None:
        return True
    import fcntl
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False


def prepare() -> None:
    """Called under the native input barrier before regular model input."""
    with _LOCK:
        if _scope is not None:
            current = scope()
            if desktop_authorization.enabled() and not all(current):
                raise PermissionError("Core did not authorize input for this task")
            if current != _scope:
                _release_locked()
            else:
                return
        fd = _open_lease()
        try:
            if not _try_lease(fd):
                raise PermissionError("Another desktop session holds input")
        finally:
            if fd is not None:
                os.close(fd)


def _start() -> None:
    from computer_use_mcp.desktop_control import assert_bot_access, generation

    global _deadline, _epoch, _file, _scope, _watcher
    assert_bot_access()
    owner = scope()
    if desktop_authorization.enabled() and not all(owner):
        raise PermissionError("Core did not authorize a held input scope")
    if _scope is not None:
        if _scope == scope():
            return
        _release_locked()
    epoch = generation()
    fd = _open_lease()
    try:
        if not _try_lease(fd):
            raise PermissionError("Another desktop session holds input")
    except BaseException:
        if fd is not None:
            os.close(fd)
        raise
    _file = fd
    _epoch = epoch
    _deadline = time.monotonic() + HOLD_SECONDS
    _scope = owner
    if _watcher is None:
        _watcher = threading.Thread(target=_watch, daemon=True, name="private-desktop-held-input")
        _watcher.start()


def _watch() -> None:
    from computer_use_mcp.desktop_control import generation, held

    global _watcher
    while True:
        time.sleep(.05)
        with _LOCK:
            if _scope is None:
                _watcher = None
                return
            try:
                invalid = time.monotonic() >= _deadline or held() or generation() != _epoch
            except OSError:
                invalid = True
            if invalid:
                try:
                    _release_locked()
                except (OSError, RuntimeError):
                    # _release_locked also closes the owned virtual devices if
                    # a release event could not be confirmed.
                    pass
            if _scope is None:
                _watcher = None
                return


def _release_locked() -> None:
    global _keyboard, _file, _scope
    error = None
    try:
        for name, info in tuple(_buttons.items()):
            try:
                vpointer.button(info, name, False, cleanup=True)
            except (RuntimeError, OSError) as exc:
                error = exc
                vpointer.close_client(info)
        _buttons.clear()
        if _keyboard is not None:
            keyboard, _keyboard = _keyboard, None
            try:
                for code in reversed(keyboard.pressed.copy()):
                    keyboard.up(code)
            except (RuntimeError, OSError) as exc:
                error = exc
            finally:
                keyboard.__exit__()
    finally:
        _scope = None
        if _file is not None:
            fd, _file = _file, None
            os.close(fd)
    if error:
        raise RuntimeError("The private input device disconnected during release") from error


def _finish_idle() -> None:
    if not _buttons and (_keyboard is None or not _keyboard.pressed):
        _release_locked()


def fence_scope(expected: tuple[str, str, str]) -> None:
    with _FENCE_LOCK:
        now = time.monotonic()
        for old in [item for item, expiry in _fenced.items() if expiry <= now]:
            _fenced.pop(old, None)
        _fenced[expected] = now + _GRANT_WINDOW_SECONDS


def release(expected: tuple[str, str, str] | None = None, *, wait_for_other: bool = False) -> None:
    """Release only our virtual devices, optionally for one signed scope."""
    with _LOCK:
        if expected is None or _scope == expected:
            _release_locked()
    if wait_for_other:
        fd = _open_lease()
        try:
            deadline = time.monotonic() + 5
            while not _try_lease(fd):
                if time.monotonic() >= deadline:
                    raise TimeoutError("The previous desktop session did not release input")
                time.sleep(.02)
        finally:
            if fd is not None:
                os.close(fd)


@contextmanager
def keyboard(info):
    """Reuse the device if a key is already held, preserving modifiers."""
    with _LOCK:
        if _keyboard is not None:
            yield _keyboard
            return
    with vkbd._Keyboard(info) as temporary:
        yield temporary


def keys_held() -> bool:
    with _LOCK:
        return _keyboard is not None and bool(_keyboard.pressed)


def key_down(info, codes: list[int]) -> None:
    global _keyboard
    with _LOCK:
        _start()
        try:
            if _keyboard is None:
                _keyboard = vkbd._Keyboard(info).__enter__()
            for code in codes:
                _keyboard.down(code)
            _keyboard.sync()
        except BaseException:
            _release_locked()
            raise


def key_up(codes: list[int]) -> None:
    with _LOCK:
        if _keyboard is not None:
            try:
                for code in reversed(codes):
                    _keyboard.up(code)
                _keyboard.sync()
            except BaseException:
                _release_locked()
                raise
            _finish_idle()


def button_down(info, name: str) -> None:
    with _LOCK:
        _start()
        if name not in _buttons:
            _buttons[name] = info
            try:
                vpointer.button(info, name, True)
            except BaseException:
                _release_locked()
                raise


def button_up(name: str) -> None:
    with _LOCK:
        if name in _buttons:
            info = _buttons[name]
            try:
                vpointer.button(info, name, False, cleanup=True)
            except BaseException:
                _release_locked()
                raise
            del _buttons[name]
            _finish_idle()


def button_held(name: str) -> bool:
    with _LOCK:
        return name in _buttons


def has_buttons() -> bool:
    with _LOCK:
        return bool(_buttons)


atexit.register(release)
