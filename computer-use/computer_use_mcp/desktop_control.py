"""Daemon-relayed human input for one isolated desktop; never a model tool.

No input payload is logged or retained. Core owns the authenticated client's
lease; the engine gates model calls and targets only its bound compositor.
"""

import asyncio
import functools
from contextvars import ContextVar
from contextlib import contextmanager
import os
from pathlib import Path
import stat
import threading
import time
import uuid

from fastapi import APIRouter, HTTPException, Request

from computer_use_mcp import input as desktop_input, session
from computer_use_mcp import desktop_authorization

router = APIRouter(prefix="/desktop")
_held = False
_quiescing = False
_human = ContextVar("cindro_human_input", default=False)
_generation = ContextVar("cindro_control_generation", default=None)
_canceled = ContextVar("cindro_input_cancellation", default=None)
_active_input_scope = ContextVar("cindro_active_input_scope", default=None)
_local_generation = ""
_active: set[asyncio.Task] = set()
_input_lock = asyncio.Lock()
_native_lock = threading.RLock()
_native_depth = threading.local()


def held() -> bool:
    runtime = os.environ.get("JARVIS_AGENT_RUNTIME_DIR")
    if runtime:
        # Session engines sharing a bot compositor must see the same lease.
        return _held or (Path(runtime) / ".cindro-user-control").exists()
    return _held


def human_input() -> bool:
    return _human.get()


def assert_bot_access() -> None:
    if _human.get():
        return
    if _canceled.get() is not None and _canceled.get().is_set():
        raise PermissionError("canceled: The computer operation was canceled")
    if _quiescing or held() or (_generation.get() is not None and _generation.get() != generation()):
        raise PermissionError("user_control: The user currently controls this desktop")
    from computer_use_mcp import held_input
    held_input.assert_scope()


def generation():
    runtime = os.environ.get("JARVIS_AGENT_RUNTIME_DIR")
    if runtime:
        try:
            fd = os.open(Path(runtime) / ".cindro-control-generation",
                         os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
            with os.fdopen(fd, "rb") as marker:
                if not stat.S_ISREG(os.fstat(marker.fileno()).st_mode):
                    raise PermissionError("The desktop control generation is invalid")
                return marker.read(128).decode("ascii", errors="replace")
        except FileNotFoundError:
            return ""
    return _local_generation


@contextmanager
def _local_native_barrier():
    if not _native_lock.acquire(timeout=5):
        raise TimeoutError("The desktop input thread did not settle")
    try:
        yield
    finally:
        _native_lock.release()


@contextmanager
def input_guard():
    """Serialize actual injection across session engines, including threads."""
    assert_bot_access()
    runtime = os.environ.get("JARVIS_AGENT_RUNTIME_DIR")
    if not runtime:
        yield
        return
    import fcntl
    with _local_native_barrier():
        if getattr(_native_depth, "value", 0):
            yield
            return
        descriptor = os.open(Path(runtime) / ".cindro-native-input.lock",
                             os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        try:
            deadline = time.monotonic() + 5
            while True:
                assert_bot_access()
                try:
                    fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError("The desktop input operation did not settle")
                    time.sleep(.02)
            _native_depth.value = 1
            try:
                assert_bot_access()
                yield
            finally:
                _native_depth.value = 0
                fcntl.flock(descriptor, fcntl.LOCK_UN)
        finally:
            os.close(descriptor)


def _settle_input(expected=None):
    with input_guard():
        from computer_use_mcp import held_input
        held_input.release(expected, wait_for_other=expected is None)


async def _background(operation):
    if desktop_authorization.enabled():
        from computer_use_mcp import bg_jobs
        result = await asyncio.to_thread(getattr(bg_jobs, operation))
        if not isinstance(result, dict) or result.get("verified") is not True:
            raise RuntimeError("Background computer operations did not confirm their state")


def _keep_held(runtime):
    global _held
    _held = True
    if runtime:
        descriptor = os.open(Path(runtime) / ".cindro-user-control",
                             os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        os.close(descriptor)


def install_mcp_gate(mcp) -> None:
    manager = mcp._tool_manager
    original = manager.call_tool
    if desktop_authorization.enabled() and hasattr(manager, "list_tools"):
        # FastMCP 1.x executes sync functions directly on its event loop. Keep
        # capture, input and process operations off the HTTP/control loop, with
        # request ContextVars propagated into the worker by asyncio.to_thread.
        for tool in manager.list_tools():
            if tool.is_async:
                continue
            function = tool.fn

            def offload(function):
                @functools.wraps(function)
                async def invoke(**arguments):
                    from computer_use_mcp import held_input
                    current = _active_input_scope.get()
                    if current is not None:
                        current[0] = held_input.scope()
                    result = await asyncio.to_thread(function, **arguments)
                    assert_bot_access()
                    return result
                return invoke

            tool.fn = offload(function)
            tool.is_async = True

    async def controlled(name, arguments, *args, **kwargs):
        assert_bot_access()
        task = asyncio.current_task()
        _active.add(task)
        token = _generation.set(generation())
        canceled = threading.Event()
        cancel_token = _canceled.set(canceled)
        input_scope = [None]
        input_scope_token = _active_input_scope.set(input_scope)
        try:
            result = await original(name, arguments, *args, **kwargs)
            assert_bot_access()  # withhold results captured during human input
            return result
        except asyncio.CancelledError:
            from computer_use_mcp import held_input
            canceled.set()
            token_human = _human.set(True)
            try:
                expected = input_scope[0] or (None if desktop_authorization.enabled() else held_input.scope())
                if expected is not None:
                    await asyncio.to_thread(_settle_input, expected)
            except (OSError, RuntimeError, TimeoutError):
                raise RuntimeError("The computer could not confirm cancellation") from None
            finally:
                _human.reset(token_human)
            if held():
                raise PermissionError("user_control: The user currently controls this desktop") from None
            raise
        finally:
            canceled.set()
            _active_input_scope.reset(input_scope_token)
            _canceled.reset(cancel_token)
            _generation.reset(token)
            _active.discard(task)

    manager.call_tool = controlled


@router.post("/control")
async def control(body: dict, request: Request = None):
    global _held, _local_generation
    _authorize(request, "desktop_control", body)
    if set(body) != {"held"} or type(body["held"]) is not bool:
        raise HTTPException(400, "held must be a boolean")
    async with _input_lock:
        runtime = os.environ.get("JARVIS_AGENT_RUNTIME_DIR")
        if not body["held"] and os.environ.get("JARVIS_AGENT_SWAYSOCK"):
            # Human-entered Unicode may use clipboard paste. Do not expose that
            # material to model clipboard tools after returning control.
            from computer_use_mcp import clipboard
            try:
                await asyncio.to_thread(clipboard.copy, "", "agent")
            except (OSError, RuntimeError):
                raise HTTPException(503, "Could not clear the private input clipboard") from None
        _local_generation = uuid.uuid4().hex
        if runtime:
            marker = Path(runtime) / ".cindro-user-control"
            try:
                epoch = Path(runtime) / (".cindro-generation-" + _local_generation)
                epoch.write_text(_local_generation)
                epoch.replace(Path(runtime) / ".cindro-control-generation")
                if body["held"]:
                    fd = os.open(marker, os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
                    os.close(fd)
                else:
                    marker.unlink(missing_ok=True)
            except OSError:
                raise HTTPException(503, "Could not synchronize desktop control") from None
        _held = body["held"]
        if _held:
            for task in tuple(_active):
                task.cancel()
            token = _human.set(True)
            try:
                await asyncio.to_thread(_settle_input)
            except (RuntimeError, OSError, TimeoutError):
                raise HTTPException(503, "The bot input operation did not confirm cancellation") from None
            finally:
                _human.reset(token)
            try:
                await _background("pause")
            except (RuntimeError, OSError, TimeoutError):
                raise HTTPException(503, "Background computer operations could not be paused") from None
        from computer_use_mcp.browser_bridge import bridge
        if bridge.connected:
            try:
                result = await bridge.send_command("control.user", {"held": _held},
                                                   timeout=3, bind_context=False)
                if not isinstance(result, dict) or result.get("user_control") is not _held or result.get("quiescent") is not True:
                    raise RuntimeError("The browser did not confirm its private input state")
            except (RuntimeError, OSError, TimeoutError):
                # Keep computer use paused until console capture has been
                # cleared. Core retains the lease and surfaces recovery.
                _keep_held(runtime)
                raise HTTPException(503, "Browser privacy state could not be synchronized") from None
        if not body["held"]:
            try:
                await _background("resume")
            except (RuntimeError, OSError, TimeoutError):
                _keep_held(runtime)
                try:
                    await _background("pause")
                except (RuntimeError, OSError, TimeoutError):
                    pass
                raise HTTPException(503, "Background computer operations could not confirm handback") from None
    return {"ok": True, "held": _held}


def _number(body: dict, name: str, minimum: int, maximum: int) -> int:
    value = body.get(name)
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError(f"{name} must be an integer between {minimum} and {maximum}")
    return value


def _inject(body: dict):
    kind = body.get("kind")
    if kind not in {"move", "click", "scroll", "drag", "key", "type"}:
        raise ValueError("Unknown input event")
    # Prove the target before calling keyboard helpers, which otherwise have a
    # legitimate host-session fallback on ordinary laptop engines.
    info = session.get_session("agent")
    if info.kind != "agent" or not info.outputs:
        raise RuntimeError("The isolated desktop is unavailable")
    button = body.get("button", "left")
    if button not in {"left", "right", "middle"}:
        raise ValueError("Invalid mouse button")
    if kind in {"move", "click", "scroll", "drag"}:
        bounds = info.bbox
        x = _number(body, "x", bounds["x"], bounds["x"] + bounds["w"] - 1)
        y = _number(body, "y", bounds["y"], bounds["y"] + bounds["h"] - 1)
        args = {"x": x, "y": y, "coord_space": "desktop", "which": "agent"}
        if kind == "move":
            desktop_input.move(**args)
        elif kind == "click":
            desktop_input.click(**args, button=button)
        elif kind == "drag":
            x2 = _number(body, "x2", bounds["x"], bounds["x"] + bounds["w"] - 1)
            y2 = _number(body, "y2", bounds["y"], bounds["y"] + bounds["h"] - 1)
            desktop_input.drag(x, y, x2, y2, button=button, coord_space="desktop", which="agent")
        else:
            dx = _number({"dx": body.get("dx", 0)}, "dx", -1200, 1200)
            dy = _number({"dy": body.get("dy", 0)}, "dy", -1200, 1200)
            for delta, backward, forward in ((dy, "up", "down"), (dx, "left", "right")):
                if delta:
                    desktop_input.scroll(amount=min(40, max(1, abs(delta) // 30)),
                                         direction=backward if delta < 0 else forward, **args)
    elif kind == "key":
        value = body.get("key")
        if not isinstance(value, str) or not 1 <= len(value) <= 100:
            raise ValueError("Invalid keyboard shortcut")
        desktop_input.key_press(value)
    elif kind == "type":
        value = body.get("text")
        if not isinstance(value, str) or len(value) > 65536 or "\x00" in value:
            raise ValueError("Invalid text input")
        desktop_input.type_text(value)
    else:
        raise ValueError("Unknown input event")


@router.post("/input")
async def relay_input(body: dict, request: Request = None):
    _authorize(request, "desktop_input", body)
    if not held():
        raise HTTPException(409, "user_control_required")
    async with _input_lock:
        if not held():
            raise HTTPException(409, "user_control_required")
        token = _human.set(True)
        try:
            await asyncio.to_thread(_inject, body)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        except (RuntimeError, OSError) as exc:
            raise HTTPException(503, str(exc)) from None
        finally:
            _human.reset(token)
    return {"ok": True}


def _authorize(request, tool, body):
    if desktop_authorization.enabled():
        try:
            desktop_authorization.authorize(tool, body,
                request.headers.get("x-cindro-desktop-grant", "") if request else "")
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from None


@router.post("/quiesce")
async def quiesce(body: dict, request: Request = None):
    global _quiescing
    _authorize(request, "desktop_quiesce", body)
    if body:
        raise HTTPException(400, "Quiesce takes no arguments")
    _quiescing = True
    for task in tuple(_active):
        task.cancel()
    from computer_use_mcp.browser_bridge import bridge
    try:
        token = _human.set(True)
        try:
            await asyncio.to_thread(_settle_input)
        finally:
            _human.reset(token)
        await _background("stop_all")
        result = await asyncio.wait_for(bridge.quiesce(), timeout=10)
        if not isinstance(result, dict) or result.get("quiescent") is not True:
            raise RuntimeError("Browser cancellation could not be verified")
    except (RuntimeError, OSError, TimeoutError):
        raise HTTPException(503, "The browser did not confirm cancellation") from None
    return {"ok": True, "quiescent": True}


@router.post("/release-input")
async def release_input(body: dict, request: Request = None):
    _authorize(request, "desktop_release_input", body)
    if set(body) != {"task_id", "policy_rev"} or any(
            not isinstance(body[key], str) or len(body[key]) > 1024 for key in body):
        raise HTTPException(400, "A task and policy revision are required")
    from computer_use_mcp import held_input
    expected = body["task_id"], body["policy_rev"], os.environ.get("JARVIS_AGENT_SESSION", "")
    held_input.fence_scope(expected)
    token = _human.set(True)
    try:
        await asyncio.to_thread(_settle_input, expected)
    except (OSError, RuntimeError, TimeoutError):
        raise HTTPException(503, "The desktop did not confirm input release") from None
    finally:
        _human.reset(token)
    return {"ok": True, "released": True}


@router.post("/apps")
async def applications(body: dict, request: Request = None):
    from computer_use_mcp import apps
    operation = body.get("operation")
    if operation == "list":
        _authorize(request, "app_list", {})
        return {"apps": await asyncio.to_thread(apps.list_apps)}
    if operation != "launch" or not isinstance(body.get("app"), str) or not 1 <= len(body["app"]) <= 4096:
        raise HTTPException(400, "Choose an installed application")
    _authorize(request, "app_launch", {"app": body["app"]})
    if not held():
        raise HTTPException(409, "user_control_required")
    async with _input_lock:
        if not held():
            raise HTTPException(409, "user_control_required")
        token = _human.set(True)
        try:
            return await asyncio.to_thread(apps.launch, body["app"], which="agent")
        except (ValueError, RuntimeError, OSError) as exc:
            raise HTTPException(503, str(exc)) from None
        finally:
            _human.reset(token)
