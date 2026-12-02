"""Ask-the-user bus.

Two very different kinds of question go through here:

1. ``ask()`` — plain Q&A for the ``ask_user`` tool ("which file?", "your screen
   or mine?"). It drops a question file the Cindro desktop watches and blocks
   until the user answers (or times out):

     question:  ~/.local/share/jarvis/questions/<qid>.json   {id, question, options, ts}
     answer:    ~/.local/share/jarvis/questions/<qid>.answer  {answer}

   Any same-user process can write that .answer file, so an ``ask()`` answer
   carries NO authority — it is just the user's (or a forger's) words.

2. ``request_approval()`` — SECURITY asks (E44.03): a trust-policy "ask", a
   phone-permission ask, the command scanner, a TUI log-file path, and
   present_plan's Approve & Build. These go to the DAEMON approval registry
   over Contract A (``approval.request`` -> unguessable id), are answered only
   by an admin/device client with a structured allow/deny
   (``approval.respond``), and are polled with ``approval.status``. A forged
   .answer file, a predictable qid or free text like "yes"/"ok" can never
   approve one. If the daemon is unreachable the ask FAILS CLOSED (denied).

Nothing here raises into the tool path — a missing UI just yields a timeout
the model can handle.
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

from . import daemon_client

_QDIR = Path(
    os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")
) / "jarvis" / "questions"


def questions_dir() -> Path:
    override = os.environ.get("JARVIS_QUESTIONS_DIR")
    return Path(override) if override else _QDIR


def _qid() -> str:
    # session + monotonic-ish stamp; unique enough across concurrent agents.
    sid = os.environ.get("JARVIS_AGENT_SESSION", "host")
    return f"{sid}-{int(time.time() * 1000)}"


def ask(question: str, options: list[str] | None = None,
        timeout: float = 180.0, kind: str = "") -> dict:
    """Post a question for the user and BLOCK until they answer or `timeout`.

    `kind` is an optional caller-supplied tag (e.g. "plan" for present_plan)
    threaded through to the desktop's `agentQuestion` signal so the UI can
    identify a special-purpose question WITHOUT string-matching its option
    labels (code review, PR #132: two separate QML files used to each
    independently hardcode a check for present_plan's exact
    "Approve & Build"/"Request Changes" option strings).

    Returns {"answer": <str>, "answered": bool, "timed_out": bool}.
    """
    d = questions_dir()
    d.mkdir(parents=True, exist_ok=True)
    qid = _qid()
    qfile = d / f"{qid}.json"
    afile = d / f"{qid}.answer"
    opts = [str(o) for o in (options or [])]
    try:
        afile.unlink()
    except OSError:
        pass
    qfile.write_text(json.dumps({
        "id": qid, "question": str(question), "options": opts,
        "kind": str(kind), "ts": round(time.time(), 3),
    }))

    deadline = time.time() + max(5.0, float(timeout))
    answer = None
    try:
        while time.time() < deadline:
            if afile.exists():
                try:
                    answer = json.loads(afile.read_text()).get("answer")
                except (OSError, ValueError):
                    answer = None
                break
            time.sleep(0.4)
    finally:
        for f in (qfile, afile):
            try:
                f.unlink()
            except OSError:
                pass

    if answer is None:
        return {"answer": "", "answered": False, "timed_out": True}
    return {"answer": str(answer), "answered": True, "timed_out": False}


# Free-text answers a user could reasonably type as "yes" to an Allow/Deny-
# style ask, beyond the exact button label. The Question card's buttons always
# send the option label VERBATIM (so a tap is a guaranteed exact match), but
# its custom-text box explicitly invites the user to type anything instead —
# and every caller of ask() used to do a strict `answer == "allow"` that
# silently treated "yes"/"sure"/"go ahead" as a DENIAL. Live-tested regression
# (2026-07-17): a user answered a tool-permission ask with "yes", got blocked
# anyway, retried, got blocked again — a confusing allow/deny loop with no
# visible cause. Deliberately a small, literal whitelist (not fuzzy NLU) so a
# genuinely ambiguous or off-topic reply still falls through to the safe
# "not approved" default instead of guessing wrong in the permissive
# direction.
_AFFIRMATIVE_WORDS = {
    "yes", "y", "yeah", "yea", "yep", "yup", "sure", "ok", "okay", "k",
    "allow", "allow it", "approve", "approved", "confirm", "confirmed",
    "go ahead", "do it", "please", "fine",
}


def is_affirmative(answer: str, yes_label: str = "allow") -> bool:
    """True if `answer` should count as approving an Allow/Deny-style ask.

    E44.03: NEVER use this for a security approval (trust policy, phone
    permission, command scanner, plan approval) — those go through
    request_approval() and accept only a structured daemon "allow". This is
    kept for interpreting plain ask_user Q&A text only.

    `yes_label` is the exact button label THIS ask used (e.g. "allow",
    "approve & build") — matched verbatim first (case-insensitive) so a
    button tap always works regardless of the whitelist below. Free text is
    then checked against a small set of common affirmatives, allowing only
    TRAILING punctuation ("yes!", "yes.", "sure,") around a bare whitelisted
    word/phrase — never a prefix match against a longer sentence.

    Code-review finding (PR #132, 2026-07-17): an earlier version matched
    any string STARTING WITH an affirmative word + space (`"yes " in ...`),
    which was fine for a simple Allow/Deny ask but present_plan reuses this
    same function to decide "Approve & Build" vs "Request Changes" against
    the user's free-typed REVISION note — and a perfectly natural revision
    like "yeah but shorten the intro" or "ok change the deploy target" starts
    with an affirmative word while being a clear rejection/edit request, not
    an approval. That prefix rule silently approved the un-revised plan and
    discarded the user's actual feedback. Trailing-punctuation-only matching
    keeps "yes!"/"sure." working (the reason the looser rule existed) without
    treating a longer sentence's OPENING word as the whole answer.
    """
    a = (answer or "").strip().lower()
    if not a:
        return False
    if a == yes_label.strip().lower():
        return True
    if a in _AFFIRMATIVE_WORDS:
        return True
    stripped = a.rstrip(" .!?,;:")
    return stripped != a and stripped in _AFFIRMATIVE_WORDS


# --- E44.03: security approvals through the daemon registry -----------------

_POLL_INTERVAL = float(os.environ.get("JARVIS_APPROVAL_POLL_SEC", "0.5"))


def request_approval(question: str, options: list[str] | None = None, *,
                     kind: str = "tool", timeout: float = 120.0,
                     session_id: str | None = None, risk: str = "high",
                     action: dict | None = None) -> dict:
    """Ask the USER to approve a security-relevant action and BLOCK for the
    answer. Goes through the daemon approval registry, never the file bus.

    `options[0]` is the approve label shown on the card (default "Allow"),
    `options[1]` the decline label. `kind` tags the ask for the UI/audit
    ("tool", "phone", "cmd_scan", "tui_log", "plan").

    Returns {"approved": bool, "decision": "allow"|"deny"|"timeout"|"cancelled"|
    "error", "note": str, "approval_id": str}. Only a structured "allow" from
    an admin/device client sets approved=True; everything else — timeout,
    unreachable daemon, free text — is a denial (fail closed). `note` carries
    the user's revision text when they declined a plan.
    """
    opts = [str(o) for o in (options or ["Allow", "Deny"])]
    sid = session_id
    if sid is None:
        try:
            sid = daemon_client.current_session_id()
        except Exception:  # noqa: BLE001
            sid = ""
    try:
        res = daemon_client.call("approval.request", {
            "session_id": sid or "", "kind": kind, "question": str(question),
            "options": opts, "risk": risk,
            "timeout_ms": int(max(5.0, float(timeout)) * 1000),
            **({"action": action} if action else {}),
        }, timeout=10)
        aid = str((res or {}).get("approval_id", "") or "")
    except Exception as exc:  # noqa: BLE001 — daemon down => fail closed
        return {"approved": False, "decision": "error", "note": str(exc), "approval_id": ""}
    if not aid:
        return {"approved": False, "decision": "error", "note": "no approval id",
                "approval_id": ""}

    deadline = time.time() + max(5.0, float(timeout))
    misses = 0
    while time.time() < deadline:
        try:
            st = daemon_client.call("approval.status", {"approval_id": aid}, timeout=10) or {}
            misses = 0
        except Exception:  # noqa: BLE001 — transient: keep waiting, then fail closed
            misses += 1
            if misses >= 10:
                return {"approved": False, "decision": "error",
                        "note": "daemon unreachable", "approval_id": aid}
            time.sleep(_POLL_INTERVAL)
            continue
        state = str(st.get("state", "") or "")
        if state == "allow":
            if action:
                # E08.07: bound approval — redeem it for THIS exact action; the
                # daemon re-decides (TOCTOU) and burns the single-use nonce.
                try:
                    daemon_client.call("policy.consume", {"approval_id": aid, "action": action},
                                       timeout=10)
                except Exception as exc:  # noqa: BLE001 — mismatch / now denied / replay
                    return {"approved": False, "decision": "deny",
                            "note": f"approval could not be redeemed: {exc}", "approval_id": aid}
            return {"approved": True, "decision": "allow", "note": "", "approval_id": aid}
        if state in ("deny", "cancelled", "expired", "unknown"):
            decision = {"deny": "deny", "expired": "timeout"}.get(state, state)
            return {"approved": False, "decision": decision,
                    "note": str(st.get("note", "") or ""), "approval_id": aid}
        time.sleep(_POLL_INTERVAL)
    try:
        daemon_client.call("approval.cancel", {"approval_id": aid}, timeout=5)
    except Exception:  # noqa: BLE001
        pass
    return {"approved": False, "decision": "timeout", "note": "", "approval_id": aid}
