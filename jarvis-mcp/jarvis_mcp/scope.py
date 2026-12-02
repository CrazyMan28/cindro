"""E24.05: session-scoped jarvis-mcp tokens (reverse MCP for the laptop's
Claude Code).

The global bearer (jarvis_mcp_token) stays the owner's full key. A SCOPED
token is minted for one agent + one repo (+ an expiry) and only ever sees:

  * memories tagged ``repo:<repo>`` (writes get that tag forced on)
  * sessions it created / that run as its agent

so a repo-A token cannot read repo-B data. Tokens are stored as SHA-256
hashes in ``jarvis_mcp_scoped_tokens.json`` (0600); the plaintext is shown once.

    python -m jarvis_mcp.scope issue --agent laptop-claude --repo cindro --ttl 86400
    python -m jarvis_mcp.scope revoke <token-prefix-or-hash>
"""

from __future__ import annotations

import argparse
import contextvars
import hashlib
import json
import os
import secrets
import time
from typing import Any, Optional

from jarvis_mcp import config

SCOPED_FILE = config.JARVIS_CONFIG_DIR / "jarvis_mcp_scoped_tokens.json"

# The scope of the request being served (None = the owner's full token).
current: contextvars.ContextVar[Optional[dict]] = contextvars.ContextVar("jarvis_mcp_scope", default=None)


def _load() -> dict:
    try:
        return json.loads(SCOPED_FILE.read_text())
    except (OSError, ValueError):
        return {}


def _save(doc: dict) -> None:
    config.JARVIS_CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    tmp = SCOPED_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(doc, indent=2))
    os.chmod(tmp, 0o600)
    tmp.replace(SCOPED_FILE)


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue(agent: str, repo: str, ttl: int = 86400, cwd: str = "") -> str:
    if not agent or not repo:
        raise ValueError("agent and repo are required")
    token = "jms_" + secrets.token_urlsafe(32)
    doc = _load()
    doc[_h(token)] = {"agent": agent, "repo": repo, "expires_at": int(time.time()) + int(ttl),
                      "issued_at": int(time.time()), "sessions": [], "cwd": cwd}
    _save(doc)
    return token


def revoke(prefix_or_hash: str) -> int:
    doc = _load()
    keys = [k for k in doc if k == prefix_or_hash or k.startswith(prefix_or_hash)
            or (prefix_or_hash.startswith("jms_") and k == _h(prefix_or_hash))]
    for k in keys:
        doc.pop(k, None)
    _save(doc)
    return len(keys)


def lookup(token: Optional[str]) -> Optional[dict]:
    if not token or not token.startswith("jms_"):
        return None
    rec = _load().get(_h(token))
    if not rec or rec.get("expires_at", 0) < time.time():
        return None
    return dict(rec, token_hash=_h(token))


def remember_session(scope: dict, session_id: str) -> None:
    doc = _load()
    rec = doc.get(scope["token_hash"])
    if rec is not None and session_id and session_id not in rec.setdefault("sessions", []):
        rec["sessions"].append(session_id)
        _save(doc)


def owns_session(scope: dict, session_id: str) -> bool:
    rec = _load().get(scope["token_hash"]) or {}
    return session_id in rec.get("sessions", [])


def repo_tag(scope: dict) -> str:
    return "repo:" + scope["repo"]


def filter_memories(scope: Optional[dict], result: Any) -> Any:
    """Keep only memories tagged with the scope's repo."""
    if scope is None or not isinstance(result, dict):
        return result
    tag = repo_tag(scope)
    for key in ("memories", "results", "items"):
        if isinstance(result.get(key), list):
            result[key] = [m for m in result[key] if tag in (m.get("tags") or [])]
    return result


def main() -> None:
    ap = argparse.ArgumentParser(description="jarvis-mcp scoped tokens (E24.05)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    i = sub.add_parser("issue")
    i.add_argument("--agent", required=True)
    i.add_argument("--repo", required=True)
    i.add_argument("--ttl", type=int, default=86400)
    i.add_argument("--cwd", default="", help="pin the token's sessions to this checkout")
    r = sub.add_parser("revoke")
    r.add_argument("token")
    a = ap.parse_args()
    if a.cmd == "issue":
        print(issue(a.agent, a.repo, a.ttl, a.cwd))
    else:
        print(f"revoked {revoke(a.token)}")


if __name__ == "__main__":
    main()
