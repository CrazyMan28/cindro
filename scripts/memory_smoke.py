#!/usr/bin/env python3
"""E16 memory acceptance suite (#642), against a REAL jarvisd (fake codex brain):

  1. typed memories; a correction supersedes (old kept in revisions); the phone
     edits over the device channel (parity)
  2. passwords / tokens are refused
  3. conversations: turn 1 injects matching memories (memory.usage = ids +
     reasons), turn 2 in the same thread only new ones, a new chat gets them again
  4. permission isolation: a school bot's session sees 0 business rows (compiler
     AND its own recall), a private memory stays private
  5. model change: session.switch_brain builds a handoff + a new injection epoch
  6. server restart: memories, episodes, usage, revisions all survive
  7. timeline episodes per turn; history.expand returns the exact original turn;
     context.budget reports the window
  8. Claude Code capture -> project session_context (no private memories)
  9. deletion leaves no trace

Compaction (decisions/constraints/unfinished kept verbatim) and the benchmarks
run in ctest (memory_layers_test): the fake brain can't fill a context window.

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/memory_smoke.py
"""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main, wait_for  # noqa: E402


def err(r):
    return (r.get("__error__") or {}).get("code") if isinstance(r, dict) else None


async def turn(adm, sid, text):
    before = len((await adm.call("memory.usage", {"session": sid})).get("usage", []))
    await adm.call("session.send", {"session_id": sid, "text": text})

    async def done():
        h = await adm.call("session.history", {"session_id": sid, "since_seq": -1})
        return sum(1 for e in h.get("events", []) if e["ev"].get("kind") == "final") >= 1 and \
            any(text in (e["ev"].get("text") or "") for e in h.get("events", []))
    await wait_for(done, 20)
    await asyncio.sleep(0.8)
    u = (await adm.call("memory.usage", {"session": sid})).get("usage", [])
    return u[: len(u) - before] if len(u) >= before else u


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())

    # ---- 1) typed + supersede + phone edit ------------------------------------------
    r = await adm.call("memory.add", {"text": "User drinks tea every morning", "kind": "preference"})
    tea = r.get("id")
    ok(bool(tea), "typed memory stored", r)
    r = await adm.call("memory.supersede", {"id": tea, "text": "User drinks coffee every morning", "reason": "correction"})
    coffee = r.get("id")
    ok(coffee and r.get("superseded") == tea, "a correction supersedes the old fact", r)
    rv = await adm.call("memory.revisions", {"id": coffee})
    ok(any("tea" in x.get("text", "") for x in rv.get("revisions", [])), "the old fact stays in history", rv)
    s = await adm.call("memory.search", {"q": "tea"})
    ok(not any(m["id"] == tea for m in s.get("memories", [])), "superseded fact leaves search", s)
    phone, _, _, _ = await pair_device(d, adm, "mem-phone")
    a = await phone.call("memory.add", {"text": "Gym on Tuesdays and Thursdays", "kind": "fact"})
    e = await phone.call("memory.edit", {"id": a.get("id"), "text": "Gym on Tuesdays, Thursdays and Saturdays"})
    g = await adm.call("memory.get", {"id": a.get("id")})
    ok(e.get("ok") and "Saturdays" in g.get("text", ""), "edit from the phone works", (e, g))
    pt = await phone.call("memory.timeline", {})
    ok("episodes" in pt, "the phone reads the timeline (device channel)", pt)

    # ---- 2) credential guard ----------------------------------------------------------
    r = await adm.call("memory.add", {"text": "my github password is Hunter2Hunter2"})
    ok(err(r) == "credential_refused", "a password is refused", r)
    r = await eng.call("memory.add", {"text": "token ghp_abcdefghijklmnopqrstuvwxyz012345"})
    ok(err(r) == "credential_refused", "a token is refused (agent path too)", r)

    # ---- 3) conversations: usage + only-new + new chat -----------------------------------
    await adm.call("memory.add", {"text": "The homelab Proxmox host is called Anvil", "kind": "fact"})
    c = await adm.call("session.create", {"brain": "codex", "title": "mem chat"})
    sid = c.get("session_id") or c.get("id")
    u1 = await turn(adm, sid, "what is my proxmox host called?")
    ids1 = {x["id"] for x in u1}
    ok(any("Anvil" in (x.get("text") or "") and x.get("reason") for x in u1),
       "turn 1 injects the matching memory, with a reason", u1)
    u2 = await turn(adm, sid, "and the proxmox host again?")
    ok(not (ids1 & {x["id"] for x in u2 if x["id"] not in ("goal", "mode")}),
       "turn 2 in the same thread carries only new memories", u2)
    c2 = await adm.call("session.create", {"brain": "codex", "title": "mem chat 2"})
    sid2 = c2.get("session_id") or c2.get("id")
    u3 = await turn(adm, sid2, "remind me of the proxmox host name")
    ok(any("Anvil" in (x.get("text") or "") for x in u3), "a new conversation recalls it again", u3)

    # ---- 4) isolation -------------------------------------------------------------------
    await adm.call("memory.add", {"text": "Acme invoice 4471 is overdue", "domain": "business", "kind": "fact"})
    await adm.call("memory.add", {"text": "Chemistry lab report is due Friday", "domain": "school", "kind": "deadline"})
    r = await adm.call("bots.hire", {"bot": {"name": "Sage", "trust_domain": "school",
                                             "identity": {"name": "Sage", "colour": "#7FD1AE"}}})
    sage = (r.get("bot") or {}).get("id")
    st = await adm.call("bots.standing", {"id": sage})
    s_sage = st.get("session_id")
    ok(bool(s_sage), "school bot has a standing session", st)
    us = await turn(adm, s_sage, "what invoice or chemistry work is due?")
    ok(not any("Acme" in (x.get("text") or "") for x in us), "school bot session gets 0 business rows (compiler)", us)
    rs = await eng.call("memory.search", {"q": "invoice", "session_id": s_sage})
    ok(not any("Acme" in m.get("text", "") for m in rs.get("memories", [])),
       "…and 0 from its own recall (identity from the session row)", rs)
    rs2 = await eng.call("memory.search", {"q": "Chemistry", "session_id": s_sage})
    ok(any("Chemistry" in m.get("text", "") for m in rs2.get("memories", [])), "…but its own domain", rs2)
    rs3 = await eng.call("memory.search", {"q": "invoice", "session_id": s_sage, "agent": ""})
    ok(not any("Acme" in m.get("text", "") for m in rs3.get("memories", [])), "request params can't widen it", rs3)
    pv = await eng.call("memory.add", {"text": "Sage private: struggles with stoichiometry", "private": True,
                                       "session_id": s_sage})
    rx = await eng.call("memory.search", {"q": "stoichiometry", "session_id": sid})
    ok(pv.get("id") and not rx.get("memories"), "a bot's private memory isn't visible to another chat", rx)

    # ---- 5) model change ----------------------------------------------------------------
    await adm.call("session.set_goals", {"session_id": sid, "goals": "Find the Proxmox host name"})
    sw = await adm.call("session.switch_brain", {"session_id": sid, "brain": "codex", "model": "gpt-5-mini"})
    ok(sw.get("ok") and "Find the Proxmox host name" in sw.get("handoff", ""), "switching builds a handoff with the task", sw)
    u4 = await turn(adm, sid, "which proxmox host do we use?")
    ok(any("Anvil" in (x.get("text") or "") for x in u4), "the new brain gets the memories again (new epoch)", u4)
    hx = await adm.call("memory.timeline", {"kind": "handoff"})
    ok(len(hx.get("episodes", [])) >= 1, "the switch is on the timeline", hx)

    # ---- 7) timeline + history.expand + context.budget -------------------------------------
    tl = await adm.call("memory.timeline", {"session": sid})
    ok(len(tl.get("episodes", [])) >= 2, "one episode per finished turn", tl)
    hxp = await eng.call("history.expand", {"session_id": sid, "q": "what is my proxmox host called?"})
    ok(any(e.get("text") == "what is my proxmox host called?" for e in hxp.get("events", [])),
       "history.expand returns the exact original turn", hxp)
    hx2 = await eng.call("history.expand", {"session_id": s_sage, "session": sid})
    ok(err(hx2) == "forbidden", "…only for your own sessions", hx2)
    cb = await adm.call("context.budget", {"session": sid})
    ok(cb.get("window", 0) > 0 and "used_tokens" in cb and "budget" in cb, "context.budget reports the window", cb)

    # ---- 8) capture + session context ---------------------------------------------------
    cap = await eng.call("memory.capture", {"text": "Voidcraft collision tunnels above 400 u/s; test with fast_bullet.json",
                                            "project": "voidcraft", "verified": True, "source": "claude_code"})
    ok(cap.get("id"), "Claude Code capture stored", cap)
    rc = await adm.call("memory.search", {"q": "tunnels"})
    ok(any(m.get("provenance") == "claude_code" for m in rc.get("memories", [])),
       "something Claude Code learned is recallable in Cindro", rc)
    await adm.call("memory.add", {"text": "User's home address is 12 Elm St", "kind": "person",
                                  "tags": ["project:voidcraft"]})
    sc = await eng.call("memory.session_context", {"project": "voidcraft"})
    md = sc.get("markdown", "")
    ok("tunnels above 400" in md and "Elm St" not in md, "project context: findings in, private facts out", md)

    # ---- 6) restart ----------------------------------------------------------------------
    if getattr(d, "can_restart", True):
        d.stop()
        d.start()
        await d.wait_ready()
    else:
        print("SKIP  restart (live run without --restart-cmd): persistence checked without a restart")
    adm = await control(d)
    g = await adm.call("memory.get", {"id": coffee})
    rv = await adm.call("memory.revisions", {"id": coffee})
    tl2 = await adm.call("memory.timeline", {"session": sid})
    us2 = await adm.call("memory.usage", {"session": sid})
    ok(g.get("text") == "User drinks coffee every morning" and rv.get("revisions") and tl2.get("episodes")
       and us2.get("usage"), "memories, revisions, episodes, usage survive a restart", (g, len(tl2.get("episodes", []))))

    # ---- 9) deletion ---------------------------------------------------------------------
    rm = await adm.call("memory.remove", {"id": coffee})
    ok(rm.get("ok") and rm.get("traces") == 0, "deletion leaves no trace in any index", rm)
    gone = await adm.call("memory.revisions", {"id": tea})
    ok(err(gone) == "not_found", "…including the superseded version before it", gone)


if __name__ == "__main__":
    run_main(smoke, "memory-", __doc__)
