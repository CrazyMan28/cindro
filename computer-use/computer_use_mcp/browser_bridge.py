"""WebSocket hub connecting the Chrome extension to the browser_* MCP tools.

Protocol (JSON text frames):
  server -> ext : {"id": "...", "method": "tabs.list", "params": {...}}
  ext -> server : {"id": "...", "result": {...}} or {"id": "...", "error": {"message": "..."}}
  ext -> server : {"event": "hello", "params": {...}} once after connecting
"""

import asyncio
from contextlib import contextmanager
from contextvars import ContextVar
import json
import os
import time
import uuid
from pathlib import Path
from typing import Any, Optional

from fastapi import WebSocket, WebSocketDisconnect

from computer_use_mcp import auth, desktop_authorization, managed_browser
from computer_use_mcp.config import load_config

NOT_CONNECTED = (
    "Chrome extension not connected. Is Chrome running? Is the extension loaded "
    "and enabled at chrome://extensions (and the token/port set in its Options)? "
    "It reconnects within ~30s of Chrome starting."
)

# Audit trail for the "newest wins" single-connection replacement below (jarvis
# audit finding: silent displacement of the real extension by any bearer
# holder). Same private-jsonl-log style as selfheal.py/policy.py.
_LOG_FILE = Path(
    os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")
) / "jarvis" / "bridge_log.jsonl"
_PAIRED_SCOPE = ContextVar("cindro_paired_browser_scope", default=None)


@contextmanager
def paired_browser_scope(context: dict, permit):
    token = _PAIRED_SCOPE.set((context, permit))
    try:
        yield
    finally:
        _PAIRED_SCOPE.reset(token)


def _log_displaced(old: WebSocket, new: WebSocket) -> None:
    """Audit an active extension connection being replaced (never fatal)."""
    try:
        _LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with _LOG_FILE.open("a", encoding="utf-8") as f:
            f.write(json.dumps({
                "ts": int(time.time() * 1000),
                "event": "extension_bridge_displaced",
                "old_peer": getattr(old.client, "host", None),
                "new_peer": getattr(new.client, "host", None),
            }) + "\n")
    except Exception:
        pass  # audit must never break the reconnect path


class BridgeNotConnected(RuntimeError):
    pass


class ExtensionBridge:
    """Multiplexes browser commands from any number of concurrent MCP clients
    (Claude Code, Codex, tailnet agents) onto the single extension WebSocket.

    Each command gets a unique id and its own future, so independent agents'
    requests never collide on the response path. The one shared resource is the
    socket's write side: a lock serializes send_text so concurrent agents can't
    interleave half-frames. Reads stay single-consumer in handle().
    """

    def __init__(self) -> None:
        self._ws: Optional[WebSocket] = None
        self._pending: dict[str, asyncio.Future] = {}
        self._send_lock = asyncio.Lock()
        self._launch_task: asyncio.Task | None = None
        self._retry_launch_at = 0.0
        self._ready = asyncio.Event()
        self.hello: dict = {}
        self._command_count = 0
        self.paired_channel = None

    @property
    def connected(self) -> bool:
        return self._ws is not None

    @property
    def ready(self) -> bool:
        return self._ready.is_set()

    def managed(self) -> bool:
        return self.paired_channel is not None or managed_browser.enabled()

    @property
    def browser_identity(self) -> str:
        """Which browser this bridge drives: the user's paired Chrome or Core's AI browser."""
        if self.paired_channel is not None:
            return "personal_chrome"
        return "ai_browser" if managed_browser.enabled() else "chrome"

    async def disconnect(self) -> None:
        ws, self._ws = self._ws, None
        self._ready.clear()
        self.hello = {}
        self._fail_pending()
        if ws is not None:
            try:
                await ws.close(code=4001)
            except (RuntimeError, OSError, WebSocketDisconnect):
                pass  # The browser may have already closed the socket.

    async def handle(self, ws: WebSocket) -> None:
        """Endpoint coroutine: auth, single-connection policy, response pump."""
        subprotocol = None
        if self.managed():
            issuer = self.paired_channel or managed_browser
            offers = ws.scope.get("subprotocols", ())
            permitted = (len(offers) == 2 and offers[0] == "cindro-browser-v1" and
                         ws.headers.get("origin") == issuer.extension_origin() and
                         offers[1].startswith("token.") and issuer.accepts_token(offers[1][6:]))
            subprotocol = "cindro-browser-v1"
        else:
            permitted = auth.ws_ok(ws)
        if not permitted:
            await ws.close(code=4401)
            return
        if subprotocol:
            await ws.accept(subprotocol=subprotocol)
        else:
            await ws.accept()

        paired_hello = None
        if self.paired_channel is not None:
            try:
                first = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=5))
                if first.get("event") != "hello" or not self.paired_channel.accepts_hello(first.get("params")):
                    raise ValueError("unexpected paired browser profile")
                paired_hello = first["params"]
            except (ValueError, AttributeError, OSError, WebSocketDisconnect, TimeoutError):
                # A structured reason lets the extension show why it was refused:
                # 4426 = stale extension code (reload), 4401 = wrong/unknown profile.
                reason = getattr(self.paired_channel, "rejection", "") or "invalid_hello"
                try:
                    await ws.close(code=4426 if reason == "version_mismatch" else 4401, reason=reason)
                except (RuntimeError, OSError, WebSocketDisconnect):
                    pass
                return

        old, self._ws = self._ws, ws
        self._ready.clear()
        managed = self.managed()
        if not managed:
            self._ready.set()
        self.hello = paired_hello or {}
        handshake: asyncio.Task | None = asyncio.create_task(self._synchronize_control(ws)) if paired_hello else None
        if old is not None:
            self._fail_pending()
            _log_displaced(old, ws)  # audit: token-is-the-gate, so log who displaced whom
            try:
                await old.close(code=4000)  # replaced by a newer connection
            except Exception:
                pass

        try:
            while True:
                msg = json.loads(await ws.receive_text())
                if self._ws is not ws:
                    break
                if msg.get("event") == "hello":
                    if self.paired_channel is not None:
                        continue
                    self.hello = msg.get("params", {})
                    if managed and handshake is None:
                        # Run separately so handle() keeps consuming the reply.
                        # In particular a reconnect during manual login must not
                        # start collecting authentication console messages.
                        handshake = asyncio.create_task(self._synchronize_control(ws))
                    continue
                fut = self._pending.pop(msg.get("id"), None)
                if fut is not None and not fut.done():
                    fut.set_result(msg)
        except WebSocketDisconnect:
            pass
        finally:
            if handshake is not None:
                handshake.cancel()
            if self._ws is ws:
                self._ws = None
                self.hello = {}
                self._ready.clear()
                self._fail_pending()

    async def _synchronize_control(self, ws: WebSocket) -> None:
        from computer_use_mcp import desktop_control

        try:
            held = self.paired_channel is not None or desktop_control.held()
            result = await self.send_command("control.user", {"held": held}, timeout=10, bind_context=False)
            if self.paired_channel is not None and result != {"user_control": True, "quiescent": True}:
                raise RuntimeError("Paired Chrome did not confirm local control")
            if self._ws is ws:
                self._ready.set()
        except Exception:
            # A bridge that cannot honor private login suppression is not ready.
            await ws.close(code=4001)

    def _fail_pending(self) -> None:
        for fut in self._pending.values():
            if not fut.done():
                fut.set_exception(BridgeNotConnected(NOT_CONNECTED))
        self._pending.clear()

    async def _launch_browser(self) -> str | None:
        try:
            await managed_browser.wait_for_connection(self._ready)
            return None
        except (RuntimeError, ValueError) as exc:
            self._retry_launch_at = asyncio.get_running_loop().time() + 5
            return str(exc)

    async def send_command(self, method: str, params: Optional[dict] = None,
                           timeout: Optional[float] = None, *, bind_context: bool = True,
                           cancel_on_timeout: bool = True) -> Any:
        if self._ws is None and managed_browser.enabled():
            if self._launch_task is None or (
                self._launch_task.done() and asyncio.get_running_loop().time() >= self._retry_launch_at
            ):
                self._launch_task = asyncio.create_task(self._launch_browser())
            issue = await asyncio.shield(self._launch_task)
            if issue:
                raise RuntimeError(issue)
        ws = self._ws
        if ws is None:
            raise BridgeNotConnected(NOT_CONNECTED)
        if timeout is None:
            timeout = float(load_config()["ws_command_timeout"])

        mid = uuid.uuid4().hex
        fut: asyncio.Future = asyncio.get_running_loop().create_future()
        self._pending[mid] = fut
        self._command_count += 1
        arguments = dict(params or {})
        context = desktop_authorization.browser_context() if bind_context else None
        paired = _PAIRED_SCOPE.get() if self.paired_channel is not None and bind_context else None
        if paired:
            context, permit = paired
            permit()
        if context and "origin" in context and "tab_id" in context:
            arguments["expectedOrigin"] = context["origin"]
            arguments["expectedTabId"] = context["tab_id"]
            if context.get("target_fingerprint"):
                arguments["expectedTargetFingerprint"] = context["target_fingerprint"]
            if context.get("document_id"):
                arguments.update(expectedDocumentId=context["document_id"], expectedWindowId=context["window_id"])
            if context.get("same_origin_frames"):
                arguments["expectedSingleOrigin"] = True
        payload = json.dumps({"id": mid, "method": method, "params": arguments})
        try:
            # Serialize writes only: many agents may be awaiting responses at
            # once, but two concurrent send_text calls could interleave frames.
            async with self._send_lock:
                if ws is not self._ws:
                    raise BridgeNotConnected(NOT_CONNECTED)
                if paired:
                    permit()
                await ws.send_text(payload)
            msg = await asyncio.wait_for(fut, timeout)
        except asyncio.TimeoutError:
            stopped = False
            if cancel_on_timeout and self.managed() and method != "control.cancel":
                stopped = await self._cancel_command(mid)
            raise RuntimeError(
                f"Extension command {method!r} timed out after {timeout}s "
                + ("and its pending input was canceled. Earlier events may already have been applied."
                   if stopped else "and could not confirm cancellation. Stop this computer before retrying; earlier actions may still be running.")
            )
        except asyncio.CancelledError:
            if cancel_on_timeout and self.managed() and method != "control.cancel":
                await asyncio.shield(self._cancel_command(mid))
            raise
        finally:
            self._pending.pop(mid, None)
            if fut.done() and not fut.cancelled():
                fut.exception()  # an interrupted send may already have been failed by a disconnect

        if msg.get("error"):
            err = msg["error"]
            detail = err.get("message", str(err)) if isinstance(err, dict) else str(err)
            raise RuntimeError(f"Extension error for {method}: {detail}")
        if paired:
            permit()
        return msg.get("result")

    async def _cancel_command(self, command_id: str) -> bool:
        if self._ws is None:
            return False
        try:
            result = await self.send_command("control.cancel", {"command_id": command_id},
                timeout=3, bind_context=False, cancel_on_timeout=False)
            return isinstance(result, dict) and result.get("quiescent") is True
        except (RuntimeError, OSError, asyncio.CancelledError):
            return False

    async def quiesce(self) -> dict:
        """Confirm this engine's extension commands and held input have stopped.

        The Core lease must remain held until this acknowledgement. A missing
        acknowledgement requires destroying the shared desktop before hand-back.
        """
        if self._ws is None:
            return {"quiescent": self._command_count == 0, "canceled": 0}
        result = await self.send_command("control.cancel", {}, timeout=3,
                                         bind_context=False, cancel_on_timeout=False)
        if not isinstance(result, dict) or result.get("quiescent") is not True:
            raise RuntimeError("The browser could not confirm all pending operations stopped")
        return result

    async def ping_loop(self) -> None:
        """App-level pings keep Chrome's MV3 service worker alive (protocol
        pings don't reset its idle timer; JSON messages do)."""
        while True:
            await asyncio.sleep(20)
            if self._ws is None:
                continue
            try:
                await self.send_command("ping", timeout=10)
            except Exception:
                pass  # disconnect cleanup happens in handle()


bridge = ExtensionBridge()
