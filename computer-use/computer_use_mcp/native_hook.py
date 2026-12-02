"""E08.04: Claude Code PreToolUse hook — native tools go through the ONE engine.

Claude's native Bash / Write / Edit / NotebookEdit / Task / WebFetch tools never
pass through the computer-use MCP, so policy.py cannot see them. The daemon
installs this as a blocking PreToolUse hook (``--settings``) on every session it
runs with ``bypassPermissions``:

    stdin   {"tool_name": "Bash", "tool_input": {"command": "..."}, ...}
    exit 0  allowed (policy allow, or the user approved the ask)
    exit 2  blocked before execution; stderr is shown to the model

Fails closed: an unreachable daemon, an unknown reply or a crash blocks.
"""

from __future__ import annotations

import json
import os
import sys

NATIVE = {
    "Bash": ("shell.exec", lambda i: {"command": str(i.get("command", ""))}),
    "Write": ("fs.write", lambda i: {"path": str(i.get("file_path", ""))}),
    "Edit": ("fs.write", lambda i: {"path": str(i.get("file_path", ""))}),
    "MultiEdit": ("fs.write", lambda i: {"path": str(i.get("file_path", ""))}),
    "NotebookEdit": ("fs.write", lambda i: {"path": str(i.get("notebook_path", ""))}),
    "Task": ("agent.spawn", lambda i: {"description": str(i.get("description", ""))}),
    "WebFetch": ("web.fetch", lambda i: {"url": str(i.get("url", ""))}),
    "WebSearch": ("web.search", lambda i: {"query": str(i.get("query", ""))}),
    "Agent": ("agent.spawn", lambda i: {"description": str(i.get("description", ""))}),
}
# The whole hook (policy call + the user's answer) must finish well inside the
# hook timeout the daemon sets (330 s): a timed-out hook is NON-blocking in
# Claude Code, so the hook enforces its own deadline and exits 2 first.
ASK_TIMEOUT_S = 240
DEADLINE_S = 300
MATCHER = "|".join(NATIVE)


def action_for(tool_name: str, tool_input: dict, cwd: str = "") -> dict | None:
    m = NATIVE.get(tool_name)
    if not m:
        return None
    tool, args = m
    a = {"tool": tool, "args": args(tool_input or {})}  # the hook IS the gateway here
    if tool == "fs.write":
        # Inside the session's workspace -> relative to it (root = cwd). Anything
        # else stays absolute, which the engine denies as a path escape (H-2).
        p = a["args"]["path"]
        root = os.path.realpath(cwd) if cwd else ""
        full = os.path.realpath(p if os.path.isabs(p) or not cwd else os.path.join(cwd, p))
        if root and (full == root or full.startswith(root + os.sep)):
            a["path"] = os.path.relpath(full, root)
            a["root"] = root
        else:
            a["path"] = p
    return a


def _snapshot(call, action: dict, payload: dict) -> None:
    """E11.05: copy the file before a native Write/Edit changes it (best effort)."""
    root = action.get("root") or ""
    path = os.path.join(root, action.get("path", "")) if root else action.get("path", "")
    if not path or not os.path.isfile(path):
        return
    try:
        call("snapshot.take", {"path": path, "reason": f"before {payload.get('tool_name', 'edit')}",
                               "session_id": os.environ.get("JARVIS_AGENT_SESSION", "")})
    except Exception:  # noqa: BLE001 - never blocks the edit itself
        pass


def decide(payload: dict, call, approve) -> tuple[int, str]:
    """Pure core (tested): returns (exit code, message)."""
    name = str(payload.get("tool_name", ""))
    action = action_for(name, payload.get("tool_input") or {}, str(payload.get("cwd") or ""))
    if action is None:
        return 0, ""  # not a gated native tool (reads)
    sid = os.environ.get("JARVIS_AGENT_SESSION", "")
    try:
        d = call("policy.decide", {"action": action, "session_id": sid}) or {}
    except Exception as exc:  # noqa: BLE001
        return 2, (f"Blocked: the policy service is unreachable ({exc}); native '{name}' "
                   "fails closed. Do not retry in a loop.")
    dec = d.get("decision")
    if dec in ("allow", "ask") and action["tool"] == "fs.write":
        _snapshot(call, action, payload)
    rule = ",".join(d.get("rule_ids") or []) or d.get("layer", "")
    if dec == "allow":
        return 0, ""
    if dec == "deny":
        return 2, f"Blocked by policy ({rule}): {d.get('reason', '')}. Do not retry '{name}'."
    if dec != "ask":
        return 2, f"Blocked: unexpected policy reply for native '{name}'."
    what = action["args"].get("command") or action["args"].get("path") or action["args"]
    q = (f"Cindro wants to use its built-in {name} tool: {str(what)[:400]} — "
         f"{d.get('reason', 'needs your approval')} "
         f"[action {str(d.get('action_hash', ''))[:12]}, policy rev {d.get('policy_rev')}]. Allow it?")
    res = approve(q, action) or {}
    if res.get("approved"):
        return 0, ""
    return 2, (f"The user {'denied' if res.get('decision') == 'deny' else 'did not approve'} "
               f"native '{name}'. Do not retry; continue without it or ask in chat.")


def main() -> int:
    import signal

    def _expired(*_):
        print("Blocked: no approval in time; native tool not run (fails closed).", file=sys.stderr)
        os._exit(2)

    signal.signal(signal.SIGALRM, _expired)
    signal.alarm(DEADLINE_S)
    try:
        payload = json.loads(sys.stdin.read() or "{}")
        from . import ask_bus, daemon_client

        code, msg = decide(
            payload,
            lambda m, p: daemon_client.call(m, p, timeout=30),
            lambda q, a: ask_bus.request_approval(q, ["Allow", "Deny"], kind="tool", action=a,
                                              timeout=min(float(os.environ.get("JARVIS_POLICY_ASK_TIMEOUT", ASK_TIMEOUT_S)),
                                                          ASK_TIMEOUT_S)))
    except Exception as exc:  # noqa: BLE001 - fail closed
        code, msg = 2, f"Blocked: the policy hook failed ({exc})."
    if msg:
        print(msg, file=sys.stderr)
    return code


if __name__ == "__main__":
    sys.exit(main())
