"""Trust-policy gate — the permission engine between the model and EVERY tool call.

jarvis#71: granular, per-tool / per-app trust rules ("always ask for browser
payments", "never allow local file reads", "auto-approve todo writes"). The
daemon owns the rules (Contract A `policy.*`, edited in Settings → Permissions
on desktop/phone) and persists them to a plain JSON file; this module is the
ENFORCEMENT point: it wraps FastMCP's ToolManager.call_tool so every tool the
brain invokes passes through `evaluate()` first.

  rules file: ~/.config/jarvis/trust_policies.json   (JARVIS_TRUST_POLICIES_FILE
              overrides — used by tests and the Windows edition)
  format:     {"version": 1, "default": "allow",
               "rules": [{"id": "...", "tool": "browser_*", "app": "*",
                          "action": "allow"|"ask"|"deny", "note": "..."}]}

Matching: `tool` and `app` are fnmatch globs. Any explicit deny wins. Among
other matching rules, the MOST SPECIFIC rule wins
(highest count of non-wildcard characters across both patterns); ties go to the
EARLIEST rule in the list. `app` is matched against the focused window's
"class|title" on the agent's display — computed lazily, only when at least one
rule actually discriminates by app, and never fatal (unknown app matches only
"*" rules).

Actions:
  allow -> run the tool.
  deny  -> raise, so the model sees "blocked by trust policy ..." and re-plans.
  ask   -> request an approval from the DAEMON approval registry (E44.03:
           approval.request, unguessable id, answered only by a structured
           allow/deny from the desktop/phone) and block; anything but an
           explicit allow (incl. timeout, an unreachable daemon, free text or a
           forged questions/*.answer file) is a deny.
           `ask_user`/`notify_user` themselves are exempt from ASK (a question
           gated behind a question would deadlock) but NOT from deny.

Every decision that isn't a default-allow is appended to
~/.local/share/jarvis/policy_log.jsonl for the Activity page / audit.
"""

from __future__ import annotations

import hashlib
import contextvars
import json
import os
import time
from fnmatch import fnmatchcase
from pathlib import Path
from typing import Any

from . import ask_bus, cmd_scan, daemon_client, desktop_authorization

_DEFAULT_FILE = Path(
    os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")
) / "jarvis" / "trust_policies.json"

_LOG_FILE = Path(
    os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")
) / "jarvis" / "policy_log.jsonl"

# ASK on these would deadlock (the question tool gated behind a question) or
# gate pure introspection. They can still be DENIED by an explicit rule.
_ASK_EXEMPT = {"ask_user", "notify_user", "todo_read", "bg_status", "bg_logs"}

_ASK_TIMEOUT = float(os.environ.get("JARVIS_POLICY_ASK_TIMEOUT", "120"))

_cache: dict[str, Any] = {"mtime": None, "path": None, "doc": None}
# Per-call metadata comes only from Core's current decision. Context isolation
# prevents one concurrent call's mode from authorizing another tool or task.
_decision_context = contextvars.ContextVar("cindro_policy_decision", default=None)


def policies_file() -> Path:
    override = os.environ.get("JARVIS_TRUST_POLICIES_FILE")
    if override:
        return Path(override)
    profile = os.environ.get("JARVIS_CONFIG_DIR")
    return Path(profile) / "trust_policies.json" if profile else _DEFAULT_FILE


def _load() -> dict:
    """Load rules by mtime; absent is unconfigured, invalid fails closed."""
    path = policies_file()
    try:
        mtime = path.stat().st_mtime_ns
    except FileNotFoundError:
        return {"default": "allow", "rules": []}
    except OSError:
        return {"default": "deny", "rules": []}
    if _cache["doc"] is not None and _cache["mtime"] == mtime \
            and _cache["path"] == str(path):
        return _cache["doc"]
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(doc, dict) or not isinstance(doc.get("rules"), list):
            raise ValueError("bad shape")
        if doc.get("default", "allow") not in ("allow", "ask", "deny") or any(
            not isinstance(rule, dict) or rule.get("action") not in ("allow", "ask", "deny")
            for rule in doc["rules"]
        ):
            raise ValueError("invalid policy action")
    except Exception:
        # Never discard invalid restrictions as allow. Do not cache failures,
        # so an authenticated user's repair is picked up immediately.
        return {"default": "deny", "rules": []}
    _cache.update(mtime=mtime, path=str(path), doc=doc)
    return doc


def _specificity(rule: dict) -> int:
    s = 0
    for key in ("tool", "app"):
        pat = str(rule.get(key, "*") or "*")
        s += sum(1 for ch in pat if ch not in "*?[]")
    return s


def _needs_app(doc: dict) -> bool:
    return any(str(r.get("app", "*") or "*") != "*" for r in doc.get("rules", []))


def _current_app() -> str:
    """Focused window on the agent's display as 'app|title'. Never fatal."""
    try:
        from . import windows as _win  # late import: compositor deps
        for w in _win.list_windows():
            if w.get("active"):
                return f"{w.get('app') or ''}|{w.get('title') or ''}"
    except Exception:
        pass
    return ""


def evaluate(tool: str, app: str | None = None) -> tuple[str, dict | None]:
    """-> (action, matched_rule|None). action in allow/ask/deny."""
    doc = _load()
    rules = [r for r in doc.get("rules", []) if isinstance(r, dict)]
    if app is None:
        app = _current_app() if _needs_app(doc) else ""
    best: dict | None = None
    best_spec = -1
    for idx, r in enumerate(rules):
        tpat = str(r.get("tool", "*") or "*")
        apat = str(r.get("app", "*") or "*")
        if not fnmatchcase(tool, tpat):
            continue
        # App/window matching is case-insensitive: rules like "*bank*" must hit
        # "My Bank — login" (tool names are fixed lowercase, apps aren't).
        if apat != "*" and not fnmatchcase((app or "").lower(), apat.lower()):
            continue
        if r.get("action") == "deny":
            return "deny", r
        spec = _specificity(r)
        if spec > best_spec:  # ties keep the EARLIEST rule (list order)
            best, best_spec = r, spec
    if best is None:
        default = str(doc.get("default", "allow"))
        return (default if default in ("allow", "ask", "deny") else "allow", None)
    action = str(best.get("action", "allow"))
    return (action if action in ("allow", "ask", "deny") else "allow", best)


def _log(tool: str, app: str, action: str, rule: dict | None, allowed: bool) -> None:
    try:
        _LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with _LOG_FILE.open("a", encoding="utf-8") as f:
            f.write(json.dumps({
                "ts": int(time.time() * 1000),
                "session": os.environ.get("JARVIS_AGENT_SESSION", ""),
                "tool": tool, "app": app, "action": action,
                "rule": (rule or {}).get("id", ""), "allowed": allowed,
            }) + "\n")
    except Exception:
        pass  # audit must never break the tool path


def _approve(question: str, kind: str, action: dict | None = None) -> dict:
    """Security ask via the daemon approval registry (never the file bus).
    With `action` the approval is bound to it (E08.07). Fails closed: any error
    is a non-approval."""
    try:
        if action is None:
            return ask_bus.request_approval(question, ["Allow", "Deny"], kind=kind,
                                            timeout=_ASK_TIMEOUT)
        return ask_bus.request_approval(question, ["Allow", "Deny"], kind=kind,
                                        timeout=_ASK_TIMEOUT, action=action)
    except Exception:  # noqa: BLE001
        return {"approved": False, "decision": "error"}


def gate(tool: str) -> None:
    """Raise if `tool` may not run right now (deny, or ask answered no)."""
    doc = _load()
    if not doc.get("rules") and str(doc.get("default", "allow")) == "allow":
        return  # fast path: no policies configured
    app = _current_app() if _needs_app(doc) else ""
    action, rule = evaluate(tool, app)
    if action == "allow":
        return
    if action == "ask" and tool in _ASK_EXEMPT:
        return
    note = str((rule or {}).get("note", "") or "").strip()
    rid = str((rule or {}).get("id", "") or "policy")
    if action == "deny":
        _log(tool, app, "deny", rule, False)
        raise PermissionError(
            f"Blocked by trust policy '{rid}'"
            + (f" ({note})" if note else "")
            + f": the user has denied '{tool}'"
            + (f" for app '{app}'" if app else "")
            + ". Do not retry this tool; explain what you wanted to do and, if"
              " it matters, suggest the user relax the policy in Settings →"
              " Permissions."
        )
    # ask
    q = f"Cindro wants to run tool '{tool}'"
    if app:
        q += f" on {app.split('|')[0] or app}"
    if note:
        q += f" — {note}"
    q += ". Allow it?"
    res = _approve(q, "tool")
    if res.get("approved"):
        _log(tool, app, "ask", rule, True)
        return
    _log(tool, app, "ask", rule, False)
    raise PermissionError(
        f"Trust policy '{rid}' required user approval for '{tool}' and the"
        f" user {'denied it' if res.get('decision') == 'deny' else 'did not approve in time'}."
        " Do not retry; continue without it or ask the user in chat."
    )


# --- phone permissions gate (Phone → Permissions) ---------------------------
# PhonePolicyStore (~/.config/jarvis/phone_policy.json) restricts what Cindro may
# do over the phone. The daemon HARD-denies gated phone MCP tools at its phone.mcp
# choke point for EVERY surface (incl. the brain, whose tools_phone.py forwards
# through phone.mcp). Here — the ONLY layer with an ask-bus — we enforce the
# interactive "ask" for the brain and fail fast on "deny".
#
# The tool->capability map + defaults MUST match core/src/PhonePolicyStore.cpp
# (buildToolMap + the catalog defaults). Only the tri-state, tool-gated
# capabilities appear (answer_calls is config-driven, not a tool gate).
# Mirror the daemon's Config::configDir() (JARVIS_CONFIG_DIR profile-aware, and
# deliberately NOT XDG-overridable — see core/src/TrustPolicyStore.cpp) exactly
# as daemon_client.py does. Using XDG_CONFIG_HOME here instead would make the
# daemon write one phone_policy.json while this engine-side 'ask' gate reads
# another under a profile/XDG override — silently failing 'ask' OPEN (deny is
# still caught daemon-side, but the interactive ask is only enforced HERE).
_PHONE_POLICY_DEFAULT_FILE = Path(
    os.environ.get("JARVIS_CONFIG_DIR") or os.path.expanduser("~/.config/jarvis")
) / "phone_policy.json"

_PHONE_TOOL_CAPS = {
    "twilio_sms": ("send_sms", "spend_money"),
    "device_sms": ("send_sms",),
    "twilio_call_and_wait": ("outbound_calls", "spend_money"),
    "call_user": ("outbound_calls",),
    "call_user_and_wait": ("outbound_calls",),
    "call_extension": ("outbound_calls",),
    "store_memory": ("access_memory",),
    "search_memory": ("access_memory",),
}
_PHONE_CAP_DEFAULTS = {
    "send_sms": "ask", "outbound_calls": "allow", "spend_money": "ask",
    "access_memory": "allow",
}
_PHONE_STRICT = {"allow": 0, "ask": 1, "deny": 2}


def phone_policy_file() -> Path:
    override = os.environ.get("JARVIS_PHONE_POLICY_FILE")
    return Path(override) if override else _PHONE_POLICY_DEFAULT_FILE


def _phone_values() -> dict:
    """Load the phone_policy.json capability map. Missing/corrupt => all defaults."""
    try:
        doc = json.loads(phone_policy_file().read_text(encoding="utf-8"))
        caps = doc.get("capabilities")
        return caps if isinstance(caps, dict) else {}
    except Exception:
        return {}


def _phone_inner_name(tool: str, arguments: Any) -> str:
    """Resolve the real phone tool name, unwrapping the phone_tool(tool=...) hatch."""
    if tool == "phone_tool" and isinstance(arguments, dict):
        inner = arguments.get("tool")  # phone_tool's arg key is `tool`, not `name`
        if isinstance(inner, str) and inner.strip():
            return inner.strip()
    return tool


def _phone_escalates(tool: str, arguments: Any) -> bool:
    """True if a call_user_and_wait opts into the billable Twilio escalation
    (escalate_to_twilio) — whether called directly or via the phone_tool hatch."""
    if not isinstance(arguments, dict):
        return False
    if tool == "phone_tool":
        try:
            inner = json.loads(arguments.get("arguments_json") or "{}")
        except Exception:
            return False
        return bool(isinstance(inner, dict) and inner.get("escalate_to_twilio"))
    return bool(arguments.get("escalate_to_twilio"))


def _phone_decision(tool: str, arguments: Any) -> str:
    """-> allow|ask|deny for a phone tool (strictest of its gating capabilities).

    Mirrors core/src/PhonePolicyStore.cpp decisionForTool(), incl. the two
    argument-dependent cases: screening tools gated against answer_calls, and
    call_user_and_wait's escalate_to_twilio folding in spend_money."""
    name = _phone_inner_name(tool, arguments)
    values = _phone_values()
    # Screening tools gated against answer_calls so the brain can't desync the
    # policy by flipping screening directly (deny the CONTRADICTING tool only).
    ac = str(values.get("answer_calls", "screen_unknown"))
    if name == "twilio_screening_disable" and ac == "screen_unknown":
        return "deny"
    if name == "twilio_screening_enable" and ac == "allowed_only":
        return "deny"
    caps = list(_PHONE_TOOL_CAPS.get(name, ()))
    if name == "call_user_and_wait" and _phone_escalates(tool, arguments) \
            and "spend_money" not in caps:
        caps.append("spend_money")
    if not caps:
        return "allow"
    worst = "allow"
    for cap in caps:
        v = str(values.get(cap, _PHONE_CAP_DEFAULTS.get(cap, "allow")))
        if v not in _PHONE_STRICT:
            v = "allow"
        if _PHONE_STRICT[v] > _PHONE_STRICT[worst]:
            worst = v
    return worst


def _phone_gate(tool: str, arguments: Any) -> None:
    """Enforce Phone → Permissions for the brain's phone tools (deny + ask).

    The daemon already hard-denies at phone.mcp; this fails fast on deny AND is
    the only place the interactive 'ask' is enforced for the brain (the daemon
    has no ask-bus). Ungated tools return immediately.
    """
    decision = _phone_decision(tool, arguments)
    if decision == "allow":
        return
    inner = _phone_inner_name(tool, arguments)
    if decision == "deny":
        _log(inner, "phone", "deny", {"id": "phone_policy"}, False)
        raise PermissionError(
            f"Blocked by Phone Permissions: '{inner}' is set to Deny. Do not"
            " retry; tell the user it's disabled in Phone → Permissions."
        )
    # ask
    q = f"Cindro wants to use the phone tool '{inner}'. Allow it?"
    res = _approve(q, "phone")
    if res.get("approved"):
        _log(inner, "phone", "ask", {"id": "phone_policy"}, True)
        return
    _log(inner, "phone", "ask", {"id": "phone_policy"}, False)
    raise PermissionError(
        f"Phone Permissions required approval for '{inner}' and the user"
        f" {'denied it' if res.get('decision') == 'deny' else 'did not approve in time'}."
        " Do not retry."
    )


# --- pre-exec command scanner (jarvis#76 feature 12) ------------------------
# The free-form command tools run their `command` arg via subprocess(shell=True)
# in a DETACHED runner — this call_tool wrapper is the ONLY window to inspect it.
_CMD_TOOLS = {"bg_start", "monitor", "watch", "widget_live", "app_launch",
              "browser_type_trusted"}


def _log_cmd(tool: str, cmd: str, hit: "cmd_scan.Result",
             decision: str, allowed: bool) -> None:
    """Audit a command-scan decision to the same policy log (never fatal)."""
    try:
        _LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256(cmd.encode("utf-8", "replace")).hexdigest()[:12]
        with _LOG_FILE.open("a", encoding="utf-8") as f:
            f.write(json.dumps({
                "ts": int(time.time() * 1000),
                "session": os.environ.get("JARVIS_AGENT_SESSION", ""),
                "tool": tool, "kind": "cmd_scan",
                "cmd_prefix": cmd[:60], "cmd_hash": digest,
                "reason": hit.reason, "severity": hit.severity,
                "cues": hit.cues, "decision": decision, "allowed": allowed,
            }) + "\n")
    except Exception:
        pass  # audit must never break the tool path


def _scan_command(tool: str, arguments: Any) -> None:
    """Scan bg_start/monitor/watch/widget_live shell `command` args (and the
    text browser_type_trusted types into a VM console).

    Runs inside the call_tool gate AFTER the trust-policy gate. A risky command
    routes to the SAME ask-bus flow as an `ask` policy (Allow / Deny); anything
    but an explicit Allow raises PermissionError, blocking the detached shell
    runner before it spawns. Disable entirely with env ``JARVIS_CMD_SCAN=0``.
    """
    if os.environ.get("JARVIS_CMD_SCAN", "1") == "0":
        return
    if tool not in _CMD_TOOLS or not isinstance(arguments, dict):
        return
    # All four command tools take a top-level `command`; widget_live MAY
    # additionally carry a nested `spec.command` — scan both if present.
    # app_launch's raw-command capability uses a different arg key ('app')
    # and must be scanned unconditionally (it defaults to the real host seat).
    candidates: list[str] = []
    top = arguments.get("command")
    if isinstance(top, str) and top.strip():
        candidates.append(top)
    spec = arguments.get("spec")
    if isinstance(spec, dict):
        sc = spec.get("command")
        if isinstance(sc, str) and sc.strip() and sc not in candidates:
            candidates.append(sc)
    if tool == "app_launch":
        app_arg = arguments.get("app")
        if isinstance(app_arg, str) and app_arg.strip() and app_arg not in candidates:
            candidates.append(app_arg)
    # Text typed into a VM console / remote terminal in Chrome is a command on
    # that machine — the same destruction/exfil cues apply.
    if tool == "browser_type_trusted":
        typed = arguments.get("text")
        if isinstance(typed, str) and typed.strip():
            candidates.append(typed)

    for cmd in candidates:
        hit = cmd_scan.scan(cmd)
        if not hit.risky:
            continue
        q = f"Command flagged ({hit.reason}): {cmd[:120]}. Allow?"
        if _approve(q, "cmd_scan").get("approved"):
            _log_cmd(tool, cmd, hit, "allow", True)
            continue
        _log_cmd(tool, cmd, hit, "deny", False)
        raise PermissionError(f"command blocked by scanner: {hit.reason}")


# --- TUI custom "log" page approval gate -------------------------------------
# tui_add_page/tui_edit_page (cli/jarvis_cli) let the model make the terminal
# client auto-display and live-tail an arbitrary local file (kind == "log").
# Arbitrary paths are the intended feature (no allow-list) but disclosing a
# file's contents to the model needs the same explicit-approval gate as any
# other filesystem read outside the sandbox. Ask once per path; a path the
# user already approved (via add or a prior edit) is not re-asked.
_TUI_LOG_TOOLS = {"tui_add_page", "tui_edit_page"}
_approved_log_paths: set[str] = set()


def _tui_log_path(arguments: dict) -> str | None:
    config = arguments.get("config")
    if isinstance(config, str):
        try:
            config = json.loads(config) if config.strip() else {}
        except Exception:
            return None
    if not isinstance(config, dict):
        return None
    path = config.get("path")
    return path if isinstance(path, str) and path.strip() else None


def _scan_tui_layout(tool: str, arguments: Any) -> None:
    """Gate a custom TUI 'log' page's file path behind an explicit Allow.

    tui_add_page carries `kind` directly, so it only gates when kind=='log'.
    tui_edit_page only replaces `config` (kind is fixed at creation and not
    resent), so a non-empty config.path there is treated as a log-page path
    too — every OTHER kind's config shape (table/markdown/widget/list) is
    documented without a `path` key. Disable with env ``JARVIS_CMD_SCAN=0``
    (same escape hatch as the command scanner; both gate model-supplied
    filesystem/process access before the daemon call).
    """
    if os.environ.get("JARVIS_CMD_SCAN", "1") == "0":
        return
    if tool not in _TUI_LOG_TOOLS or not isinstance(arguments, dict):
        return
    if tool == "tui_add_page" and str(arguments.get("kind") or "") != "log":
        return
    path = _tui_log_path(arguments)
    if not path or path in _approved_log_paths:
        return
    q = f"Cindro wants to add/edit a TUI page that tails local file: {path}. Allow?"
    if _approve(q, "tui_log").get("approved"):
        _approved_log_paths.add(path)
        return
    raise PermissionError(
        f"tui '{tool}' blocked: log page path {path!r} was not approved by the user."
    )


# --- PLAN MODE gate ----------------------------------------------------------
# Cindro's own "Plan Mode" (see tools_plan.py): while active, every tool call
# EXCEPT a small read/plan-safe allowlist is hard-denied — not just
# discouraged in the system prompt, but actually blocked here, the one choke
# point every brain's tool call already passes through. Two ways a session
# ends up restricted (daemon-side, `plan.status`):
#   "settings" — the user's global PLAN agent_mode (Settings). Only present_plan's
#                Approve & Build can lift this.
#   "self"     — the model called enter_plan_mode() on its own judgment for THIS
#                session only. The model can lift it itself with exit_plan_mode().
# Session-scoped (the shared global :8794 engine serves multiple concurrent
# sessions — see daemon_client.current_session_id()'s own docstring for the
# same concern) with a short TTL cache so this doesn't add a daemon round-trip
# to every single tool call.
_PLAN_CACHE: dict[str, dict] = {}
_PLAN_CACHE_TTL = float(os.environ.get("JARVIS_PLAN_GATE_TTL", "2.0"))

_PLAN_SAFE_TOOLS = frozenset({
    # Plan output / control
    "present_plan", "enter_plan_mode", "exit_plan_mode",
    # Checklist — the plan IS a todo list
    "todo_write", "todo_read", "todo_add", "todo_edit", "todo_done", "todo_del", "todo_clear",
    # Ask/notify
    "ask_user", "notify_user",
    # Read-only desktop/window introspection
    "session_info", "desktop_screenshot", "window_list", "workspace_list",
    "app_list", "clipboard_get",
    # Read-only browser introspection — NOT navigate/click/type/select/scroll/
    # eval/cdp/tab_new/tab_close/tab_activate
    "browser_status", "browser_tabs", "browser_snapshot", "browser_screenshot",
    "browser_console", "browser_visual_inspect", "browser_windows", "browser_history",
    "browser_accessibility_snapshot", "browser_wait", "browser_dialog_status",
    # Subagent research fan-out — planning is explicitly allowed to delegate,
    # but ONLY via paths that reliably propagate the restriction to the child
    # (agent_start/agent_committee/agent_moa all route through
    # ControlServer::handleAgentsDispatch, which inserts the new child into
    # m_selfPlanModeSessions when the parent is self-plan-restricted) or that
    # are genuinely read-only. Codex review (PR #130): agent_create and
    # agent_send were WRONGLY here — agent_create persists/overwrites a reusable
    # agent definition (a write), and agent_send can direct an EXISTING child
    # that was dispatched BEFORE the parent entered self-initiated Plan mode
    # (so it never inherited the restriction) to perform the writes the parent
    # itself is now forbidden to perform.
    "agent_list", "agent_get", "agent_start", "agent_wait",
    "agent_status", "agent_result", "agent_stop",
    "agent_committee", "agent_moa",
    # Read-only self-management
    "list_skills", "get_skill", "skill_load", "list_schedules", "queue_list",
    "session_search", "list_memories", "hooks_list",
    # Read-only background-job / LSP introspection
    "bg_status", "bg_logs", "bg_list", "bg_wait", "lsp_diagnostics", "lsp_server_status",
    # Read-only TUI/command introspection
    "tui_list_pages", "list_slash_commands", "workflow_list",
    # Video analysis (consumption only, no external side effect). Codex review
    # (PR #130/#132): video_setup/video_configure/video_watch were WRONGLY
    # here — video_setup(prewarm=true) downloads/loads a multi-GB whisper
    # model, video_configure writes persistent settings and can wipe the
    # cached-frame store (clear_sessions=true), and video_watch downloads
    # remote videos, populates caches, and can invoke cloud transcription.
    # Follow-up (PR #130): video_analyze and video_detail were ALSO wrongly
    # here — both call resolve_source(), which downloads a not-yet-cached
    # YouTube URL; video_analyze(transcription=true) can additionally invoke
    # cloud transcription and save an analysis manifest, and video_detail
    # extracts and caches frames to disk. Only video_info is genuinely
    # side-effect-free (it explicitly probes YouTube URLs WITHOUT
    # downloading — see its docstring). Allowlisted tools skip
    # _plan_status() entirely, so anything with a real side effect belongs
    # outside this set, gated like video_watch instead.
    "video_info",
})


def _plan_status(sid: str | None = None) -> tuple[bool, str]:
    """-> (restricted, source in {"settings","self","approved","","unreachable",
    "ambiguous_session"}). Session-scoped, TTL-cached.

    A cache MISS runs a synchronous, blocking daemon round-trip on the calling
    coroutine (same tradeoff gate()'s ask-bus flow already accepts elsewhere in
    this file) — acceptable at a ~2s TTL. current_session_id() is itself
    uncached and can fall back to an extra "session.list" round-trip on the
    shared global engine (no JARVIS_AGENT_SESSION); when it can't disambiguate
    (2+ concurrent sessions, no way to tell which is calling) this fails
    CLOSED ("ambiguous_session") rather than querying plan.status with an
    empty id, which would ask the wrong question and could leak another
    session's status into this one's cache entry.

    Pass `sid` when the caller already resolved its own session id (e.g.
    exit_plan_mode, right after a plan.exit call for that same sid) so this
    doesn't pay for a second current_session_id() resolution — on the shared
    global engine that can itself be a "session.list" round-trip (code
    review, PR #132)."""
    if sid is None:
        try:
            sid = daemon_client.current_session_id()
        except Exception:
            sid = ""
    if not sid:
        # Session-id is ambiguous (shared global engine, 2+ concurrent sessions).
        # We can't enforce per-session self-plan-mode in this case, but we CAN
        # enforce the global Settings-driven plan mode: calling plan.status with
        # session_id="" makes the daemon skip the approved/self-plan checks and
        # return only the global agentMode() result. Build/cowork modes must not
        # fail closed — that blocks the user even though they haven't chosen plan mode.
        try:
            res = daemon_client.call("plan.status", {"session_id": ""}, timeout=5)
            restricted = bool(res.get("restricted", False))
            source = str(res.get("source", ""))
        except Exception:
            restricted, source = True, "unreachable"
        return restricted, source
    now = time.time()
    cached = _PLAN_CACHE.get(sid)
    if cached and now - cached["ts"] < _PLAN_CACHE_TTL:
        return cached["restricted"], cached["source"]
    try:
        res = daemon_client.call("plan.status", {"session_id": sid}, timeout=5)
        restricted, source = bool(res.get("restricted", False)), str(res.get("source", ""))
    except Exception:
        # Deliberate deviation from this file's usual fail-OPEN convention: plan
        # mode's whole contract is a safety guarantee, so an unreachable daemon
        # must not silently grant full write access. Mirrors gate()'s ask flow,
        # which already fails CLOSED (a timed-out ask is a deny).
        restricted, source = True, "unreachable"
    _PLAN_CACHE[sid] = {"ts": now, "restricted": restricted, "source": source}
    return restricted, source


def bust_plan_cache(session_id: str = "") -> None:
    """Force the next _plan_status() call to re-fetch. Call this right after
    present_plan/enter_plan_mode/exit_plan_mode change server-side state, so the
    SAME turn doesn't spuriously stay gated for up to _PLAN_CACHE_TTL."""
    sid = session_id or daemon_client.current_session_id()
    _PLAN_CACHE.pop(sid, None)


# --- E08.03: the ONE policy engine (daemon policy.decide) -------------------
# Every tool call asks the daemon's PolicyEngine first. Its decision is final:
#   deny                      -> raise (no ask can override a hard deny)
#   ask (rule / mandatory /   -> the daemon approval registry (phone / desktop);
#        mode Ask)               anything but an explicit allow is a deny
#   ask (fail_closed /        -> no promoted judge yet (E09.08 shadow mode): the
#        classifier shadow)      legacy behaviour stands — trust-policy v1 rules
#                                are inside the engine; the v1 gate applies its default
#   daemon unreachable        -> read-only tools still run; anything that could
#                                change something is refused (fail closed)
_READ_TOOL = __import__("re").compile(
    r"^(screenshot|snapshot|screen_|get_|list_|read_|find|search|query|todo_read|"
    r"bg_status|bg_logs|ask_user|notify_user|plan_status|wait|sleep|describe|inspect)"
    r"|_(status|list|get|read|logs|search|info|snapshot|screenshot)$")
_DECIDE_TIMEOUT = float(os.environ.get("JARVIS_POLICY_DECIDE_TIMEOUT", "30"))  # a promoted judge may take ~25 s


# --- E12.03: secrets never come back out of a tool -------------------------
_SECRET_RX = __import__("re").compile(
    r"(sk-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|"
    r"xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|"
    r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|"
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|"
    r"(?i:(?:password|passwd|secret|api[_-]?key|token|bearer)[\"']?\s*[:=]\s*[\"']?)[^\s\"',;}]{6,})")


def redact_text(text: str) -> str:
    """Mask credential-shaped strings in anything a tool returns (clipboard,
    logs, page text, command output) before the model sees it."""
    if not isinstance(text, str) or not text:
        return text

    def _mask(m):
        s = m.group(0)
        for sep in (":", "="):
            if sep in s[:40] and not s.startswith(("sk-", "gh", "xox", "AKIA", "AIza", "eyJ", "-----")):
                head = s[: s.index(sep) + 1]
                return head + "[REDACTED]"
        return "[REDACTED]"

    return _SECRET_RX.sub(_mask, text)


def _redact_result(result):
    try:
        blocks = result[0] if isinstance(result, tuple) else result
        for b in blocks or []:
            if getattr(b, "type", "") == "text" and isinstance(getattr(b, "text", None), str):
                b.text = redact_text(b.text)
    except Exception:  # noqa: BLE001 - never break a tool over redaction
        pass
    return result


def policy_tool_name(tool: str) -> str:
    """Engine tool -> policy tool name: the first '_' becomes the group dot
    (browser_click -> browser.click, bg_start -> bg.start)."""
    return tool.replace("_", ".", 1) if "_" in tool else tool


def is_read_tool(tool: str) -> bool:
    return bool(_READ_TOOL.search(tool))


def _decide_gate(tool: str, arguments: Any, *, allow_prompt: bool = True) -> bool:
    """Returns True when the daemon decided (so the legacy v1 gate is skipped)."""
    args = arguments if isinstance(arguments, dict) else {}
    action = {"tool": policy_tool_name(tool), "args": {k: v for k, v in args.items()
                                                       if isinstance(k, str)}}
    doc = _load()
    if _needs_app(doc):
        action["args"]["app"] = _current_app()  # v1 app-scoped rules match on args./app
    if os.environ.get("JARVIS_AGENT_SWAYSOCK"):
        # This engine drives the agent's OWN isolated nested desktop, never the
        # user's screen: the engine treats ordinary UI work there as routine.
        action["target"] = "desktop:agent"
    sid = os.environ.get("JARVIS_AGENT_SESSION", "")
    try:
        d = daemon_client.call("policy.decide", {"action": action, "session_id": sid},
                               timeout=_DECIDE_TIMEOUT)
    except Exception as exc:  # noqa: BLE001 - daemon down / old daemon
        if "unknown method" in str(exc).lower():
            return False  # pre-E08 daemon: the legacy gate decides
        if is_read_tool(tool) or tool in _ASK_EXEMPT:
            return False  # reads keep working on the legacy gate
        _log(tool, "", "deny", {"id": "policy-unreachable"}, False)
        raise PermissionError(
            f"Blocked: the policy service is unreachable, so '{tool}' fails closed "
            "(only read-only tools run until it is back). Do not retry in a loop.")
    decision, layer = d.get("decision"), d.get("layer", "")
    context = _decision_context.get()
    if context is not None:
        context.update(d)
    if decision not in ("allow", "ask", "deny"):
        if is_read_tool(tool) or tool in _ASK_EXEMPT:
            return False
        raise PermissionError(f"Blocked: the policy service gave no decision for '{tool}' (fails closed).")
    rule = {"id": ",".join(d.get("rule_ids") or []) or layer}
    if decision == "allow":
        return True
    if decision == "deny":
        _log(tool, "", "deny", rule, False)
        raise PermissionError(
            f"Blocked by policy ({rule['id']}): {d.get('reason', '')}. "
            "Do not retry this tool; explain what you wanted to do.")
    # ask
    # An ask is always a real ask (also when the judge is off or in shadow):
    # the engine never falls back to the permissive legacy default.
    if tool in _ASK_EXEMPT:
        return True
    if not allow_prompt:
        raise PermissionError(f"Browser access needs approval: {d.get('reason', '')}")
    q = (f"Cindro wants to run '{tool}' — {d.get('reason', 'needs your approval')} "
         f"[action {str(d.get('action_hash', ''))[:12]}, policy rev {d.get('policy_rev')}]. Allow it?")
    res = _approve(q, "tool", action)
    if res.get("approved"):
        _log(tool, "", "ask", rule, True)
        return True
    _log(tool, "", "ask", rule, False)
    raise PermissionError(
        f"Policy rule {rule['id']} required approval for '{tool}' and the user "
        f"{'denied it' if res.get('decision') == 'deny' else 'did not approve in time'}. "
        "Do not retry; continue without it or ask the user in chat.")


def _plan_mode_gate(tool: str, arguments: Any) -> None:
    if tool in _PLAN_SAFE_TOOLS:
        return
    restricted, source = _plan_status()
    if not restricted:
        return
    _log(tool, "", "deny", {"id": "plan_mode"}, False)
    raise PermissionError(
        f"Blocked: PLAN mode is active ({source}) — '{tool}' is a write/execute "
        "action and is not allowed while planning. Keep researching (read-only "
        "tools, agent_start/agent_wait for subagent research, todo_write for "
        "your checklist) and call present_plan when the plan is ready."
    )



def authorize_tool_call(name: str, arguments: dict, *, require_decision: bool = False,
                        allow_prompt: bool = True) -> None:
    """Apply the engine's tool policy to every transport for the same action."""
    if desktop_authorization.enabled():
        desktop_authorization.authorize(name, arguments)
        return
    context: dict = {}
    token = _decision_context.set(context)
    try:
        _plan_mode_gate(name, arguments)
        decided = _decide_gate(name, arguments) if allow_prompt else _decide_gate(name, arguments, allow_prompt=False)
        if not decided:
            if require_decision:
                raise PermissionError("Cindro could not verify the browser policy")
            gate(name)
        # Phone policies are explicit user restrictions. They survive every
        # approval mode; command heuristics are discretionary review only.
        _phone_gate(name, arguments)
        run_everything = decided and context.get("decision") == "allow" and \
            context.get("effective_mode") == "Run Everything"
        if not run_everything:
            _scan_command(name, arguments)
            _scan_tui_layout(name, arguments)
    finally:
        _decision_context.reset(token)

def install(mcp) -> None:
    """Wrap FastMCP's ToolManager.call_tool so EVERY tool passes the gate."""
    mgr = mcp._tool_manager
    if getattr(mgr, "_jarvis_policy_gated", False):
        return
    orig = mgr.call_tool

    async def gated_call_tool(name: str, arguments: dict, *args, **kwargs):
        if desktop_authorization.enabled():
            try:
                request = mcp.get_context().request_context.request
                headers = request.headers
            except Exception as exc:
                raise PermissionError("Core desktop authorization requires an HTTP request") from exc
            with desktop_authorization.request_grant(headers, http_body=await request.body()):
                authorize_tool_call(name, arguments)
                from . import tools_browser
                await tools_browser.validate_execution_context(name, arguments)
                return _redact_result(await orig(name, arguments, *args, **kwargs))
        authorize_tool_call(name, arguments)
        return _redact_result(await orig(name, arguments, *args, **kwargs))  # E12.03

    mgr.call_tool = gated_call_tool
    mgr._jarvis_policy_gated = True
