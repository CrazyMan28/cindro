"""Single-use Core authorization for an isolated personal computer.

Only the public verification key enters the desktop. A webpage, application or
compromised engine client cannot mint Core policy decisions with its bearer.
"""
from __future__ import annotations

import base64
import contextlib
import contextvars
import hashlib
import json
import os
import threading
import time
from collections.abc import Mapping

_HEADER = contextvars.ContextVar("cindro_desktop_grant", default="")
_REQUEST_DIGEST = contextvars.ContextVar("cindro_desktop_request_digest", default="")
_VERIFIED = contextvars.ContextVar("cindro_desktop_verified", default=None)
_USED: dict[str, int] = {}
_LOCK = threading.Lock()


def enabled() -> bool:
    return os.environ.get("CINDRO_ISOLATED_DESKTOP") == "1"


@contextlib.contextmanager
def request_grant(headers: Mapping[str, str], *, http_body: bytes | None = None):
    """Bind one authenticated HTTP request; propagated by asyncio.to_thread."""
    token = _HEADER.set(headers.get("x-cindro-desktop-grant", ""))
    digest = _REQUEST_DIGEST.set(hashlib.sha256(http_body).hexdigest() if http_body is not None else "")
    verified = _VERIFIED.set({})
    try:
        yield
    finally:
        _HEADER.reset(token)
        _REQUEST_DIGEST.reset(digest)
        _VERIFIED.reset(verified)


def authorize(tool: str, arguments: dict, header: str | None = None) -> None:
    """Verify exact operation, session, bounded expiry and non-replay atomically."""
    if header is None:
        header = _HEADER.get()
    if not header or len(header) > 1024 * 1024:
        raise PermissionError("Core authorization is required for this desktop operation")
    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
        encoded, signature = header.split(".")
        raw = base64.b64decode(encoded, validate=True)
        sig = base64.b64decode(signature, validate=True)
        key = base64.b64decode(os.environ["CINDRO_DESKTOP_VERIFY_KEY"], validate=True)
        Ed25519PublicKey.from_public_bytes(key).verify(sig, raw)
        grant = json.loads(raw)
        now = int(time.time() * 1000)
        expiry = grant["expires_ms"]
        nonce = grant["nonce"]
        fields = set(grant) - {"browser_context", "session_id", "tool", "nonce", "expires_ms"}
        if fields == {"http_body_sha256"}:
            digest = _REQUEST_DIGEST.get()
            valid_input = bool(digest) and digest == grant["http_body_sha256"]
        else:
            valid_input = fields == {"arguments"} and json.dumps(grant["arguments"], sort_keys=True, separators=(",", ":")) == \
                json.dumps(arguments, sort_keys=True, separators=(",", ":"))
        if (not valid_input or grant["session_id"] != os.environ.get("JARVIS_AGENT_SESSION")
                or grant["tool"] != tool
                or not isinstance(expiry, int) or isinstance(expiry, bool)
                or not now < expiry <= now + 30000
                or not isinstance(nonce, str) or not 16 <= len(nonce) <= 128):
            raise ValueError("mismatched or expired authorization")
        with _LOCK:
            for old in [n for n, until in _USED.items() if until <= now]:
                del _USED[old]
            if nonce in _USED or len(_USED) >= 10000:
                raise ValueError("replayed authorization")
            _USED[nonce] = expiry
        if _VERIFIED.get() is not None:
            _VERIFIED.get()["browser_context"] = grant.get("browser_context", {})
    except Exception as exc:
        raise PermissionError("Core desktop authorization is invalid, expired or already used") from exc


def browser_context() -> dict:
    """Only metadata covered by the verified exact-operation signature."""
    state = _VERIFIED.get()
    return dict(state.get("browser_context", {})) if state is not None else {}


def input_context() -> dict:
    """Task ownership recorded by Core in the signed execution context."""
    owner = browser_context().get("input_owner")
    if not isinstance(owner, dict) or not all(isinstance(owner.get(field), str) and owner[field]
                                             for field in ("session_id", "task_id", "policy_rev")):
        return {}
    if owner["session_id"] != os.environ.get("JARVIS_AGENT_SESSION"):
        return {}
    return owner.copy()
