#!/usr/bin/env python3
"""E05.02 + E05.03 live smoke against a REAL jarvisd it starts itself.

E05.03 ApprovalStore:
  * an authenticated fixture approval.request is pending; jarvisd restarts; it is STILL pending
  * phone and laptop answer the same approval: the first wins, the second gets `stale`
    (naming the winner); every authed device receives approval.resolved{by_device}
  * approval.status after the answer survives another restart

E05.02 idempotency + global log:
  * session.send twice with the same request_id => ONE turn (the codex stand-in counts
    turns) and the retry is flagged idempotent_replay
  * the same request_id from a different device is a different request
  * events.since returns the session events and approval.resolved in one gseq order

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/approval_store_smoke.py
"""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import ApprovalPhone, control, ok, pair_device, run_main, wait_for  # noqa: E402


def turns(d) -> int:
    try:
        return int(open(os.path.join(d.home, ".codex_turns")).read().strip())
    except OSError:
        return 0


async def smoke(d):
    ctl = await control(d)
    eng = await control(d, d.engine_token())
    phone, phone_id, _, phone_sk = await pair_device(d, ctl, "phone")
    aphone = ApprovalPhone(phone, phone_id, phone_sk)  # E10: approvals are signed
    en = await aphone.enrol()
    ok(en.get("ok"), "phone enrolled approval keys", en)
    s = await ctl.call("session.create", {"profile": "coder", "brain": "codex", "title": "appr"})
    sid = s["session_id"]

    rejected = await eng.call("approval.request", {"kind": "tool", "question": "forged"})
    ok(rejected.get("__error__", {}).get("code") == "forbidden",
       "the shared engine cannot create an unscoped approval")
    # The operator fixture isolates durable registry behavior from model ingress.
    ask = await ctl.call("approval.request", {"session_id": sid, "kind": "tool",
                                              "question": "Allow deploy to prod?", "timeout_ms": 600000})
    aid = ask.get("approval_id")
    ok(bool(aid), "authenticated fixture approval.request registered", ask)

    # --- restart: still pending -------------------------------------------------------
    await phone.close(); await ctl.close(); await eng.close()
    d.stop(); d.start(); await d.wait_ready()
    ctl = await control(d)
    lst = await ctl.call("approval.list")
    ok(aid in [a["approval_id"] for a in lst.get("approvals", [])],
       "E05.03 restart keeps the pending approval", lst)
    st = await ctl.call("approval.status", {"approval_id": aid})
    ok(st.get("state") == "pending", "approval.status pending after restart", st)

    # --- first-valid-wins across two devices -------------------------------------------
    phone, _, _, _ = await pair_device(d, ctl, "phone", sk=phone_sk)
    laptop, laptop_id, _, _ = await pair_device(d, ctl, "laptop")
    aphone.rpc = phone
    r1 = await aphone.approve(aid, session_id=sid)
    r2 = await laptop.call("approval.respond", {"session_id": sid, "approval_id": aid, "decision": "deny"})
    ok("__error__" not in r1, "phone answers first: accepted", r1)
    ok(r2.get("__error__", {}).get("code") == "stale"
       and phone_id in r2["__error__"].get("message", ""),
       "laptop answers second: stale, names the winner", r2)
    got = await wait_for(lambda: [e for e in laptop.events if e.get("event") == "approval.resolved"], 5)
    ok(bool(got) and got[0]["data"].get("by_device") == f"device:{phone_id}"
       and got[0]["data"].get("decision") == "allow",
       "approval.resolved{by_device} reaches the OTHER device", got[:1])
    pgot = await wait_for(lambda: [e for e in phone.events if e.get("event") == "approval.resolved"], 5)
    ok(bool(pgot), "approval.resolved reaches the answering device too")
    await phone.close(); await laptop.close(); await ctl.close()
    d.stop(); d.start(); await d.wait_ready()
    ctl = await control(d)
    st = await ctl.call("approval.status", {"approval_id": aid})
    ok(st.get("state") == "allow", "approval.status answer survives a restart", st)

    # --- idempotency ------------------------------------------------------------------
    phone, _, _, _ = await pair_device(d, ctl, "phone", sk=phone_sk)
    before = turns(d)
    a = await phone.call("session.send", {"session_id": sid, "text": "deploy please", "request_id": "rq-42"})
    b = await phone.call("session.send", {"session_id": sid, "text": "deploy please", "request_id": "rq-42"})
    await wait_for(lambda: turns(d) > before, 10)
    await asyncio.sleep(1.5)
    ok(a.get("accepted") is True and "idempotent_replay" not in a, "first send runs", a)
    ok(b.get("accepted") is True and b.get("idempotent_replay") is True,
       "double-submitted send returns the first answer, flagged idempotent_replay", b)
    ok(turns(d) - before == 1, "double-submitted message creates ONE turn", turns(d) - before)
    hist = await ctl.call("session.history", {"session_id": sid, "since_seq": -1})
    users = [e for e in hist["events"] if e["ev"].get("kind") == "message" and e["ev"].get("role") == "user"]
    ok(len(users) == 1, "history holds the user message once", len(users))
    laptop, _, _, _ = await pair_device(d, ctl, "laptop2")
    c = await laptop.call("session.send", {"session_id": sid, "text": "other device", "request_id": "rq-42"})
    ok(c.get("accepted") is True and "idempotent_replay" not in c,
       "same request_id from another device is a different request", c)

    ev = await ctl.call("events.since", {"gseq": 0, "limit": 1000})
    topics = [e["topic"] for e in ev.get("events", [])]
    gs = [e["gseq"] for e in ev.get("events", [])]
    ok("approval.resolved" in topics and "session.event" in topics and gs == sorted(gs),
       "events.since: one gseq order across sessions + approvals", sorted(set(topics)))
    tail = await phone.call("events.since", {"gseq": gs[-1]})
    ok(tail.get("events") == [] or all(e["gseq"] > gs[-1] for e in tail["events"]),
       "events.since over the device channel resumes after gseq", len(tail.get("events", [])))


if __name__ == "__main__":
    run_main(smoke, "appr-store-", __doc__)
