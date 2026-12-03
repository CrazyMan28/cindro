#!/usr/bin/env python3
"""E13 live smoke: the team — bot identity, hiring, stages, standing sessions,
inboxes with ACLs, priority deferrals, tool labels + detail, restart-safe queues.

Against a REAL jarvisd (fake codex brain that echoes):

  1. one executive; bots.list returns faces; rename keeps the id + sessions
  2. the executive can only PROPOSE a specialist (fingerprint approval);
     a specialist / worker can't hire; a new hire inherits global settings;
     explicit supervision asks; observe denies; raising a stage needs approval
  3. each permanent bot has one canonical standing session
  4. unlinked specialists can't message each other; linked ones can; an
     escalation reaches the executive AND the user; dedupe works
  5. the inbox delivers into the standing session; a restart delivers a queued
     message exactly once
  6. a priority hold puts a deferral in front of BOTH bots
  7. tool_call events carry a human label; workers hidden from the roster but
     listed in Detailed; bots.panel answers from the server

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/team_smoke.py
"""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import admin_allow, control, ok, pair_device, run_main, wait_for  # noqa: E402


def err(r):
    return (r.get("__error__") or {}).get("code", "")


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())

    # ---- 1) identity ---------------------------------------------------------------
    bl = await adm.call("bots.list", {})
    bots = bl.get("bots", [])
    ok(len(bots) >= 1 and bots[0]["id"] == "exec" and bots[0]["kind"] == "executive", "one executive, listed first", bots[:1])
    ok("face" in bots[0] and bots[0]["face"].get("state"), "bots.list returns the face + state", bots[0].get("face"))

    # The user hires a specialist directly (inherits global security).
    r = await adm.call("bots.hire", {"bot": {"name": "Forge", "identity": {"name": "Forge", "colour": "#F28B50",
                                                                         "personality": "engineer"}}})
    forge = (r.get("bot") or {})
    ok(forge.get("id", "").startswith("b_") and forge.get("stage") == "inherit", "a new hire inherits global security", r)
    fid = forge.get("id")
    # Distinct authenticated sockets open a bot that has no standing chat yet.
    phone, _, _, _ = await pair_device(d, adm, "standing-phone")
    second_phone, _, _, _ = await pair_device(d, adm, "standing-phone-2")
    opened = await asyncio.gather(*(peer.call("bots.standing", {"id": fid})
                                    for peer in (adm, phone, second_phone)))
    sa = opened[0]
    s_forge = sa.get("session_id")
    ok(bool(s_forge), "a standing session for the specialist", sa)
    ok(all(row.get("session_id") == s_forge for row in opened),
       "concurrent opens return the same conversation", opened)
    listed = (await adm.call("session.list", {})).get("sessions", [])
    ok([row["id"] for row in listed if row.get("standing_bot_id") == fid] == [s_forge],
       "only one standing session was stored", listed)
    sb = await adm.call("bots.standing", {"id": fid})
    ok(sb.get("session_id") == s_forge, "…and only one (canonical chat)", sb)
    for peer in (adm, phone, second_phone):
        await peer.call("session.subscribe", {"session_ids": [s_forge]})
    sent = await adm.call("session.send", {"session_id": s_forge, "text": "shared conversation test"})
    ok(sent.get("accepted"), "the desktop sends to the canonical conversation", sent)
    for peer in (phone, second_phone):
        def saw_turn():
            events = [item["ev"] for item in peer.session_events(s_forge)]
            return any(ev.get("role") == "user" and ev.get("text") == "shared conversation test" for ev in events) \
                and any(ev.get("kind") == "final" for ev in events)

        ok(await wait_for(saw_turn, 10), "an already-open phone sees both the user turn and the response")
    await phone.close()
    await second_phone.close()
    await adm.call("bots.identity.set", {"id": fid, "identity": {"name": "Anvil"}})
    g = await adm.call("bots.get", {"id": fid})
    ok(g.get("name") == "Anvil" and s_forge in g.get("sessions", []), "rename keeps the id and its sessions", g)

    # ---- 2) hiring authority + stages -------------------------------------------------
    s_exec = (await adm.call("bots.standing", {"id": "exec"})).get("session_id")
    ok(s_exec and s_exec != s_forge, "switching bots opens a different canonical conversation")
    r = await eng.call("bots.hire", {"bot": {"name": "Scholar"}, "session_id": s_exec})
    ok(r.get("state") == "needs_approval" and r.get("approval_id"), "the executive can only PROPOSE a specialist", r)
    hire_aid = r.get("approval_id")
    r = await eng.call("bots.hire", {"bot": {"name": "Rogue"}, "session_id": s_forge})
    ok(err(r) == "forbidden", "a specialist can't hire (workers only)", r)
    await admin_allow(adm, {"approval_id": hire_aid})
    sch = None
    for b in (await adm.call("bots.list", {})).get("bots", []):
        if b["name"] == "Scholar":
            sch = b
    ok(sch is not None and sch["stage"] == "inherit", "approved with a proof -> hired, inherits global", sch)
    await adm.call("bots.stage.set", {"id": fid, "stage": "supervised"})
    act = {"tool": "github.issue.create", "target": "repo:cindro", "args": {"title": "x"}}
    r = await eng.call("policy.decide", {"action": act, "session_id": s_forge})
    ok(r.get("decision") == "ask" and "STAGE-SUPERVISED" in r.get("rule_ids", []),
       "a supervised bot's change asks (can't write on day one)", r)
    r = await eng.call("policy.decide", {"action": act | {"stage": "trusted"}, "session_id": s_forge})
    ok(r.get("decision") == "ask", "the caller can't claim a higher stage", r)
    await adm.call("bots.stage.set", {"id": fid, "stage": "observe"})
    r = await eng.call("policy.decide", {"action": act, "session_id": s_forge})
    ok(r.get("decision") == "deny" and r.get("rule_ids") == ["STAGE"], "observe: suggestions only", r)
    r = await adm.call("bots.stage.set", {"id": fid, "stage": "trusted"})
    ok(r.get("state") == "needs_approval", "raising a stage needs a fingerprint", r)
    await admin_allow(adm, {"approval_id": r.get("approval_id")})
    g = await adm.call("bots.get", {"id": fid})
    ok(g.get("stage") == "trusted", "approved: trusted", g.get("stage"))

    # ---- 4) inbox ACLs -----------------------------------------------------------------
    s_sch = (await adm.call("bots.standing", {"id": sch["id"]})).get("session_id")
    r = await eng.call("inbox.send", {"to": sch["id"], "body": "hi", "session_id": s_forge})
    ok(err(r) == "forbidden", "unlinked specialists can't message each other", r)
    await adm.call("team.links.set", {"a": fid, "b": sch["id"]})
    r = await eng.call("inbox.send", {"to": sch["id"], "body": "please check the CI", "thread": "ci",
                                      "dedupe_key": "ci-1", "session_id": s_forge})
    ok(r.get("id"), "linked: they can", r)
    r = await eng.call("inbox.send", {"to": sch["id"], "body": "please check the CI", "thread": "ci",
                                      "dedupe_key": "ci-1", "session_id": s_forge})
    ok(r.get("duplicate") is True, "dedupe_key: a retried send arrives once", r)
    r = await eng.call("inbox.send", {"to": "exec", "kind": "escalation", "body": "the build is on fire", "session_id": s_forge})
    ok(r.get("id"), "an escalation is accepted", r)

    # ---- 5) delivery into the standing session -------------------------------------
    async def delivered(sid, needle):
        h = await adm.call("session.history", {"session_id": sid, "since_seq": -1})
        return any(needle in (e["ev"].get("text") or "") for e in h.get("events", []))

    got = False
    for _ in range(60):
        if await delivered(s_sch, "please check the CI"):
            got = True
            break
        await asyncio.sleep(0.25)
    ok(got, "the message is delivered into the recipient's standing session")
    ul = await adm.call("inbox.list", {"agent": "user"})
    ok(any("on fire" in m["body"] and m.get("conversation_bot_id") == fid for m in ul.get("messages", [])),
       "the escalation reaches the user and opens the specialist's conversation", ul)
    el = await adm.call("inbox.list", {"agent": "exec"})
    ok(any("on fire" in m["body"] for m in el.get("messages", [])), "…and the executive", el)

    # ---- 6) priority hold -> deferral seen by both ---------------------------------------
    r = await eng.call("ledger.hold", {"target": sch["id"], "reason": "release in progress", "scope": "repo:cindro",
                                       "minutes": 30, "session_id": s_forge})
    ok(r.get("id"), "a priority hold", r)
    tl = await adm.call("inbox.list", {"agent": sch["id"]})
    fl = await adm.call("inbox.list", {"agent": fid})
    ok(any(m["kind"] == "deferral" for m in tl.get("messages", [])), "the target bot gets a deferral", tl)
    ok(any(m["kind"] == "status" and "defer" in m["body"] for m in fl.get("messages", [])), "…and the requester sees it", fl)

    # ---- 7) labels, workers, panel ---------------------------------------------------
    r = await eng.call("agents.dispatch", {"task": "summarise the logs", "parent_session_id": s_forge, "agent": "log-reader"})
    wsid = r.get("session_id")
    ok(bool(wsid), "a specialist dispatches a worker", r)
    roster = [b["kind"] for b in (await adm.call("bots.list", {})).get("bots", [])]
    detailed = [b["kind"] for b in (await adm.call("bots.list", {"detailed": True})).get("bots", [])]
    ok("worker" not in roster and "worker" in detailed, "workers are hidden from the roster but shown in Detailed",
       (roster, detailed))
    r = await eng.call("agents.dispatch", {"task": "go deeper", "parent_session_id": wsid})
    ok(err(r) == "delegation_refused", "a worker can't spawn workers (depth 1)", r)
    pnl = await adm.call("bots.panel", {"id": fid})
    ok(all(k in pnl for k in ("activity", "computer", "tasks", "library", "voice_brain", "suggestions")),
       "bots.panel answers every section from the server", list(pnl))
    # the labeler rides on tool events the brain emits (checked in ctest); here:
    # the model tools exist behind the same label table
    prop = await adm.call("bots.propose", {"answers": "I'm in school, I code games on GitHub and run a homelab"})
    names = [p["name"] for p in prop.get("proposals", [])]
    ok({"Forge", "Scholar", "Warden"} <= set(names), "the life interview proposes specialists", names)

    # ---- 5b) a queued message survives a restart, delivered exactly once ----------------
    await adm.call("bots.archive", {"id": sch["id"]})  # archived: stays queued
    r = await adm.call("inbox.send", {"to": sch["id"], "body": "after-restart note", "dedupe_key": "rst"})
    ok(r.get("id"), "queued while the bot is archived", r)
    d.stop()
    d.start()
    await asyncio.sleep(1.5)
    adm = await control(d)
    await adm.call("bots.restore", {"id": sch["id"]})
    after_restart = await adm.call("bots.standing", {"id": sch["id"]})
    ok(after_restart.get("session_id") == s_sch, "the same conversation opens after a daemon restart")
    hits = 0
    for _ in range(60):
        h = await adm.call("session.history", {"session_id": s_sch, "since_seq": -1})
        hits = sum(1 for e in h.get("events", []) if e["ev"].get("text") == "after-restart note" and e["ev"].get("role") == "teammate")
        if hits:
            break
        await asyncio.sleep(0.25)
    await asyncio.sleep(3)
    h = await adm.call("session.history", {"session_id": s_sch, "since_seq": -1})
    hits = sum(1 for e in h.get("events", []) if e["ev"].get("text") == "after-restart note" and e["ev"].get("role") == "teammate")
    ok(hits == 1, "after a restart the queued message is delivered exactly once", hits)


if __name__ == "__main__":
    run_main(smoke, "team-", __doc__)
