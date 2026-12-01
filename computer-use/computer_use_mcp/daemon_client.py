"""Tiny synchronous client for the jarvisd control WebSocket (Contract A).

Lets the computer-use engine expose Jarvis-level self-management tools — schedule,
memory, skills — to the co-work brain WITHOUT giving it the user's other MCP
servers. Each call is one short-lived round-trip (connect → request → matching
response → close), so there is no long-lived socket to manage from the engine's
synchronous tool handlers.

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
# E44.01: `control_token` is the restricted ENGINE token. jarvisd only lets it
# call the engine allowlist (memory/skills/agents/schedules/queue, plan.status,
# approval.request/status/cancel, read-only policy views, ...); policy/settings/
# hooks/plan.approve/approval.respond mutations come back "forbidden". The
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
    """One Contract-A request → result dict. Raises RuntimeError on error/timeout."""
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


# --- current-session resolution (jarvis: Windows todo/widget session link) ---
# Per-session engines carry JARVIS_AGENT_SESSION in their env. The SHARED
# global engine (Windows v1 real-screen, Linux global :8794) does NOT — so
# todos/widgets used to be stamped with an EMPTY session id and bled into
# whatever chat was open. When the env var is missing, ask the daemon which
# single session is mid-turn right now (state == "running"): a tool call only
# executes while a turn is in flight, so the unique running session IS the
# caller. Ambiguous answers (none or several running) resolve to `default`.
# Deliberately UNCACHED: a time-based cache could attribute session B's todo
# to session A during rapid back-to-back turns, and a loopback WS round-trip
# per todo/widget write is cheap.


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
