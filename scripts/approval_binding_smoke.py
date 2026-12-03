#!/usr/bin/env python3
"""E08.07/E08.09 live smoke: approvals are bound to the exact action.

Against a REAL jarvisd (isolated HOME):

  1. an authenticated diagnostic requests to send mail to alice; the admin sees the structured card
     (what/target/destinations/risk/safer/choices + action hash)
  2. the admin allows it; the diagnostic tries to redeem it for mail to MALLORY
     -> "mismatch" (substitution), then for alice -> ok, then again -> "replayed"
  3. a pending ask is WITHDRAWN when the user adds a rule that now denies it
  4. an allowed-but-not-yet-redeemed ask is refused at execution after a policy
     change (re-decide at execution, TOCTOU)
  5. a request with no verified bot or task cannot create a lasting grant;
     the user can still approve the exact action once
  6. a denied action cannot even be asked for

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/approval_binding_smoke.py
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import admin_allow, control, ok, run_main  # noqa: E402


def mail(to: str, body: str = "hi") -> dict:
    return {"tool": "mail.send", "target": "mail:" + to, "args": {"to": to, "body": body}}


def err(r: dict) -> str:
    return (r.get("__error__") or {}).get("code", "")


async def ask(rpc, action, q="send it?"):
    return await rpc.call("approval.request", {"session_id": "", "kind": "tool", "question": q,
                                               "action": action, "timeout_ms": 60000})


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())

    # Raw shared-bearer requests cannot manufacture another task's approval.
    # The remaining checks exercise the registry directly through the operator
    # diagnostic; native action/gateway execution is tested in action_continuation.
    for method in ("approval.request", "approval.status", "approval.cancel", "policy.decide", "policy.consume"):
        refused = await eng.call(method, {"action": mail("alice"), "session_id": "forged"})
        ok(err(refused) == "forbidden", f"unscoped engine cannot invoke {method}", refused)
    dec = await adm.call("policy.decide", {"action": mail("alice")})
    ok(dec.get("decision") == "ask", "mail.send asks (mandatory ask)", dec)

    r = await ask(adm, mail("alice"))
    aid = r.get("approval_id")
    ok(bool(aid) and r.get("action_hash"), "diagnostic: bound approval.request", r)
    lst = (await adm.call("approval.list", {})).get("approvals", [])
    card = next((a.get("card") for a in lst if a.get("approval_id") == aid), None) or {}
    ok(card.get("what") == "mail.send" and card.get("destinations") == ["alice"]
       and card.get("risk") == "high" and card.get("safer") and "deny" in card.get("choices", [])
       and card.get("action_hash") == r.get("action_hash"),
       "admin sees the structured approval card", card)

    st = await admin_allow(adm, {"approval_id": aid})
    ok("__error__" not in st, "admin allows once", st)
    sub = await adm.call("policy.consume", {"approval_id": aid, "action": mail("mallory")})
    ok(err(sub) == "mismatch", "substituted action (mallory) is refused", sub)
    good = await adm.call("policy.consume", {"approval_id": aid, "action": mail("alice")})
    ok(good.get("ok") is True, "the approved action redeems", good)
    again = await adm.call("policy.consume", {"approval_id": aid, "action": mail("alice")})
    ok(err(again) == "replayed", "single use: a second redeem is refused", again)
    eng_answer = await eng.call("approval.respond", {"approval_id": aid, "decision": "allow"})
    ok(bool(err(eng_answer)), "the engine can never answer its own ask", eng_answer)

    # 3) pending ask withdrawn by a policy change
    r2 = await ask(adm, mail("bob"))
    a2 = r2["approval_id"]
    await adm.call("policy.rules.add", {"rule": {"id": "no-bob", "layer": "deny",
                                                  "match": {"tool": "mail.*", "target": "mail:bob"}}})
    s2 = await adm.call("approval.status", {"approval_id": a2})
    ok(s2.get("state") == "cancelled" and "policy" in s2.get("note", ""),
       "pending ask withdrawn when the policy now denies it", s2)

    # 4) allowed, then policy change, then execute -> refused
    r3 = await ask(adm, mail("carol"))
    a3 = r3["approval_id"]
    await admin_allow(adm, {"approval_id": a3})
    await adm.call("policy.rules.add", {"rule": {"id": "no-carol", "layer": "deny",
                                                  "match": {"tool": "mail.*", "target": "mail:carol"}}})
    c3 = await adm.call("policy.consume", {"approval_id": a3, "action": mail("carol")})
    ok(err(c3) == "policy_denied", "re-decided at execution: a policy change after approval wins", c3)

    # 5) An unbound diagnostic request has no trusted bot or task to scope a grant to.
    # action_continuation_smoke.py covers signed standing authorization for a bot.
    r4 = await ask(adm, mail("dave"))
    a4 = r4["approval_id"]
    bad = await admin_allow(adm, {"approval_id": a4, "scope": "task"})
    ok(err(bad) == "bad_request", "a choice the card did not offer (task, no task id) is refused", bad)
    st4 = await admin_allow(adm, {"approval_id": a4, "scope": "standing"})
    ok(err(st4) == "bad_request", "an unbound diagnostic request cannot create a standing grant", st4)
    once4 = await admin_allow(adm, {"approval_id": a4})
    ok("__error__" not in once4, "the exact action can still be authorized once", once4)
    dec4 = await adm.call("policy.decide", {"action": mail("dave", "next")})
    ok(dec4.get("decision") == "ask", "changed content still requires its own review", dec4)
    grants = (await adm.call("grants.list", {})).get("standing", [])
    ok(not grants, "no standing grant was created", grants)

    # 6) a denied action is not askable
    r5 = await ask(adm, mail("bob"))
    ok(err(r5) == "policy_denied", "a denied action cannot be asked for", r5)

    # Any changed review requirement invalidates earlier one-time authority,
    # including an Ask rule (not only a newly installed deny).
    changed_review = (await ask(adm, mail("eve")))["approval_id"]
    await admin_allow(adm, {"approval_id": changed_review})
    await adm.call("policy.rules.add", {"rule": {"id": "review-eve", "layer": "ask",
        "match": {"tool": "mail.send", "target": "mail:eve"}}})
    stale = await adm.call("policy.consume", {"approval_id": changed_review, "action": mail("eve")})
    ok(err(stale) == "stale", "an old approval cannot satisfy a new explicit Ask rule", stale)

    session = await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "Authorized initial task"})
    sid = session["session_id"]
    task_approval = await adm.call("approval.request", {"session_id": sid, "kind": "tool", "question": "send for this task?",
        "action": mail("frank"), "timeout_ms": 60000})
    task_id = task_approval["approval_id"]
    await admin_allow(adm, {"approval_id": task_id})
    await adm.call("session.send", {"session_id": sid, "text": "A different task: inspect the project only.", "replace_task_scope": True})
    stale_task = await adm.call("policy.consume", {"approval_id": task_id, "action": mail("frank")})
    ok(err(stale_task) == "stale", "one-time authority cannot cross an authenticated task replacement", stale_task)


if __name__ == "__main__":
    run_main(smoke, "approval-binding-", __doc__)
