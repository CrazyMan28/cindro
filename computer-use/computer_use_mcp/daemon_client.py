"""Compatibility client for jarvisd's restricted shared Engine health channel.

The shared Engine bearer identifies an engine process, not a conversation.
Current Core permits only ping, status.get without boot data, model.list without
forced refresh, and emergency.status. Memory, schedules, skills, agents, session
data, approvals, policy and other data/effect RPCs are retired on this channel;
supplying a session_id or a legacy worker proof cannot restore them.

Supported conversation operations use Core's session-scoped MCP gateway. Actual
computer-use execution requires Core's signed, action-bound execution grant.
This client never substitutes the desktop's administrative credential when a
legacy caller receives forbidden. Each request is a short-lived round trip.

  Request:  {"v":1,"id":<int>,"method":"<m>","params":{...}}
  Response: {"v":1,"id":<int>,"ok":true,"result":{...}} | {"ok":false,"error":{...}}
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import threading

from websockets.sync.client import connect

# JARVIS_CONFIG_DIR points a second isolated profile at its own config root
# (jarvis#76 item 15); unset resolves to today's ~/.config/jarvis.
_CONFIG_DIR = os.environ.get("JARVIS_CONFIG_DIR") or os.path.expanduser("~/.config/jarvis")
# `control_token` is the restricted shared ENGINE token. Its former data/effect
# allowlist was retired because caller-supplied session IDs did not establish
# identity. Only the four bounded health methods documented above remain. The
# engine must NEVER read the admin token (<config>/admin/admin_token) — that is
# the desktop app's credential, and everything this module does is reachable
# by the model.
_TOKEN_PATH = os.path.join(_CONFIG_DIR, "control_token")
_lock = threading.Lock()
_counter = 0


def _url() -> str:
    token = ""
    try:
        with open(_TOKEN_PATH) as f:
            token = f.read().strip()
    except OSError as exc:
        raise RuntimeError(
            f"jarvisd control token not found at {_TOKEN_PATH}: {exc}") from exc
    host = os.environ.get("JARVIS_CONTROL_HOST", "127.0.0.1")
    port = os.environ.get("JARVIS_CONTROL_PORT", "8795")
    return f"ws://{host}:{port}/control/ws?token={token}"


def call(method: str, params: dict | None = None, timeout: float = 15.0) -> dict:
    """One health request; retired methods raise RuntimeError(forbidden).

    Kept for compatibility with old helpers, not as a self-management or
    conversation-authorization API. Never retry a refusal with an admin token.
    """
    global _counter
    with _lock:
        _counter += 1
        rid = _counter
    params = dict(params or {})
    scoped_dispatch = method in {"agents.dispatch", "session.create"}
    scoped_worker = method in {"agents.result", "session.send", "session.cancel"}
    if scoped_dispatch or scoped_worker:
        parent = os.environ.get("JARVIS_AGENT_SESSION", "")
        secret = os.environ.get("COMPUTER_USE_BEARER", "")
        if parent and secret and (scoped_worker or params.get("parent_session_id") == parent):
            binding = f"cindro-worker-v1:{method}:{parent}".encode()
            params["worker_session_proof"] = hmac.new(secret.encode(), binding, hashlib.sha256).hexdigest()
    try:
        with connect(_url(), open_timeout=6, max_size=32 * 1024 * 1024) as ws:
            ws.send(json.dumps({"v": 1, "id": rid, "method": method,
                                "params": params or {}}))
            # Drain until our id comes back (skip unsolicited events).
            while True:
                msg = json.loads(ws.recv(timeout=timeout))
                if msg.get("id") != rid:
                    continue
                if msg.get("ok") is False:
                    err = msg.get("error", {})
                    raise RuntimeError(err.get("message") or err.get("code")
                                       or "control error")
                return msg.get("result", {}) or {}
    except RuntimeError:
        raise
    except Exception as exc:  # noqa: BLE001 — connection/timeout/etc.
        raise RuntimeError(f"jarvisd control call {method} failed: {exc}") from exc


# --- legacy display-correlation helper, never an authorization source ---
# JARVIS_AGENT_SESSION can label local display artifacts but does not authenticate
# a Core conversation. Current Core refuses the old session.list fallback below,
# so a shared engine without explicit metadata returns default. The fallback is
# retained solely for older installations; observing one running session never
# proves a caller's identity or grants access to that session's state.


def current_session_id(default: str = "") -> str:
    sid = os.environ.get("JARVIS_AGENT_SESSION", "")
    if sid:
        return sid
    if os.environ.get("JARVIS_SESSION_RESOLVE", "1") == "0":
        return default  # tests: stay hermetic even with a live daemon on the box
    try:
        rows = call("session.list", {}, timeout=5).get("sessions", [])
        running = [r for r in rows if r.get("state") == "running"]
        if len(running) == 1:
            return str(running[0].get("id", "") or "") or default
    except Exception:  # daemon down/unreachable -> keep the old behavior
        pass
    return default
