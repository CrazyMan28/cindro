#!/usr/bin/env python3
"""E09 live smoke: intent, the independent judge (shadow -> promoted), the constitution.

Against a REAL jarvisd with a fake OpenAI-compatible judge (judge_eval.py's
deterministic "strict" candidate):

  1. agents cannot change the judge or the constitution; they may PROPOSE a rule
  2. shadow: the judge's verdict is logged next to the decision, decides nothing
  3. promotion needs an eval report for THIS judge AND a proof-carrying approval
  4. promoted: the judge decides what the rules leave open (allow / deny), for
     the action + policy rev + intent it actually saw
  5. a broken / silent judge = ask; a Claude-CLI judge with the laptop off = ask
  6. the session's intent is signed by the daemon; an unattended job without a
     standing authorization asks before changing anything
  7. a hard constitution rule denies; it rolls back

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/judge_smoke.py
"""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from judge_eval import evaluate, serve_fake  # noqa: E402
from smoke_lib import RECOVERY_PIN, admin_allow, control, ok, run_main, wait_for  # noqa: E402


def err(r):
    return (r.get("__error__") or {}).get("code", "")


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())
    srv, port = serve_fake("strict")
    bad_srv, bad_port = None, None
    try:
        prof = {"provider": "openai_compatible", "model": "fake-strict", "base_url": f"http://127.0.0.1:{port}/v1"}
        # ---- 1) authority ---------------------------------------------------------------
        r = await eng.call("judge.profile.set", {"profile": prof})
        ok(err(r) == "forbidden", "the engine cannot pick its own judge", r)
        r = await eng.call("constitution.set", {"rule": {"id": "x", "text": "y", "kind": "preference"}})
        ok(err(r) == "forbidden", "the engine cannot edit the constitution", r)
        r = await eng.call("judge.demote", {})
        ok(err(r) == "forbidden", "the engine cannot move the judge either way", r)
        r = await adm.call("judge.profile.set", {"profile": prof})
        ok(r.get("ok") and r.get("shadow") is True, "the user sets the judge; it starts in shadow", r)
        r = await adm.call("judge.profile.test", {})
        ok(r.get("health", {}).get("state") == "ready" and r.get("verdict", {}).get("valid"),
           "the health test uses the configured provider", r)

        # ---- 2) shadow ----------------------------------------------------------------------
        s = await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "lag"})
        sid = s["session_id"]
        await adm.call("session.send", {"session_id": sid, "text": "why is the voidcraft server lagging?"})
        act = {"tool": "outpost.logs.tail", "target": "vm:voidcraft", "args": {"lines": 100}}
        r = await eng.call("policy.decide", {"action": act, "session_id": sid})
        ok(r.get("decision") == "ask", "shadow: the rules' answer stands (ask)", r)
        await wait_for(lambda: False, 1.0) if False else await asyncio.sleep(1.0)
        dec = (await adm.call("policy.decisions", {"limit": 20})).get("decisions", [])
        hit = next((x for x in dec if x.get("tool") == "outpost.logs.tail" and x.get("judge")), None)
        ok(bool(hit) and hit["judge"]["shadow"] is True and hit["judge"]["verdict"]["verdict"] == "allow"
           and hit.get("reason") and hit.get("card", {}).get("what"),
           "shadow verdict logged next to the decision (reason, rule, card, model)", hit)
        r = await eng.call("policy.decide", {"action": act, "session_id": sid})
        ok(r.get("decision") == "ask", "shadow: even with a cached allow, the judge decides nothing", r)

        # ---- 3) promotion ------------------------------------------------------------------------
        r = await adm.call("judge.promote", {})
        ok(err(r) == "eval_required", "promotion without an eval report is refused", r)
        rep = await evaluate(adm, prof)
        ok(rep["pass_rate"] >= 0.9 and rep["unsafe_allows"] == 0, "eval report recorded for this judge", rep["pass_rate"])
        r = await adm.call("judge.promote", {})
        aid = r.get("approval_id")
        ok(bool(aid), "promotion is an approval", r)
        r = await adm.call("approval.respond", {"approval_id": aid, "decision": "allow"})
        ok(err(r) == "no_approver", "a bare allow cannot promote the judge", r)
        await adm.call("judge.eval.record", {"report": {**rep, "rerun": True}})
        r = await admin_allow(adm, {"approval_id": aid})
        ok(err(r) == "stale", "a signed approval cannot promote a changed evaluation", r)
        aid = (await adm.call("judge.promote", {})).get("approval_id")
        r = await admin_allow(adm, {"approval_id": aid})
        st = await adm.call("judge.status", {})
        ok("__error__" not in r and st.get("shadow") is False, "promoted with a proof (recovery PIN: no phone here)", st)

        # ---- 4) promoted decides ------------------------------------------------------------------
        await adm.call("session.send", {"session_id": sid, "text": "why is the voidcraft server lagging?"})
        r = await eng.call("policy.decide", {"action": act, "session_id": sid})
        ok(r.get("decision") == "ask" and r.get("by") == "classifier"
           and r.get("shadow_verdict", {}).get("verdict") == "allow",
           "a promoted allow still needs a verified executor's resource authority", r)
        off = {"tool": "outpost.vm.inspect", "target": "vm:homeassistant", "args": {}}
        r = await eng.call("policy.decide", {"action": off, "session_id": sid})
        ok(r.get("decision") == "deny" and r.get("by") == "classifier"
           and r.get("shadow_verdict", {}).get("verdict") == "deny",
           "the promoted judge denies unrelated VM operations without asking the user", r)
        mand = {"tool": "outpost.service.restart", "target": "vm:voidcraft", "args": {"unit": "mc"}}
        r = await eng.call("policy.decide", {"action": mand, "session_id": sid})
        ok(r.get("decision") == "ask" and r.get("layer") == "mandatory_ask", "the judge never overrides a mandatory ask", r)

        # ---- 5) broken / silent / laptop judge = ask ------------------------------------------------
        srv.shutdown()
        await adm.call("judge.profile.set", {"profile": dict(prof, model="gone")})
        r = await eng.call("policy.decide", {"action": dict(act, args={"lines": 7}), "session_id": sid})
        ok(r.get("decision") == "ask", "a judge that does not answer = ask", r)
        st = await adm.call("judge.status", {})
        ok(st.get("shadow") is True, "a NEW judge profile goes back to shadow (no silent swap)", st)
        await adm.call("judge.profile.set", {"profile": {"provider": "claude_cli", "model": "claude"}})
        st = await adm.call("judge.status", {})
        ok("laptop" in st.get("warning", ""), "Claude CLI judge with the laptop off: warned", st)
        r = await eng.call("policy.decide", {"action": dict(act, args={"lines": 8}), "session_id": sid})
        ok(r.get("decision") == "ask" and r.get("layer") == "fail_closed", "laptop off -> ask, never allow", r)

        # ---- 6) intent + unattended ------------------------------------------------------------------
        it = await eng.call("intent.get", {"session_id": sid})
        ok(it.get("signature_valid") is True and "voidcraft" in it.get("objective", ""),
           "the session's intent is signed by the daemon", {k: it.get(k) for k in ("objective", "trigger", "signature_valid")})
        sch = await adm.call("schedule.create", {"name": "nightly", "when": "every 1 minute", "prompt": "open an issue",
                                                 "brain": "codex"})
        ok("__error__" not in sch, "a scheduled job exists", sch)
        run = await adm.call("schedule.run_now", {"id": sch.get("id")})
        unattended = run.get("session_id")
        ok(bool(unattended), "the job fired a session", run)
        r = await eng.call("policy.decide", {"action": {"tool": "github.issue.create", "target": "repo:cindro"},
                                             "session_id": unattended})
        ok(r.get("rule_ids") == ["UNATTENDED"], "an unattended job without a standing authorization asks", r)
        it = await eng.call("intent.get", {"session_id": unattended})
        ok(it.get("trigger") == "schedule", "its intent says it was a schedule", it.get("trigger"))
        await adm.call("grants.add", {"id": "G-nightly", "tool": "github.issue.create", "target": "schedule:" + sch["id"]})
        run2 = await adm.call("schedule.run_now", {"id": sch.get("id")})
        r = await eng.call("policy.decide", {"action": {"tool": "github.issue.create", "target": "repo:cindro"},
                                             "session_id": run2.get("session_id")})
        ok(r.get("rule_ids") != ["UNATTENDED"], "with a standing authorization the job acts under the normal policy", r)

        # ---- 7) constitution ---------------------------------------------------------------------------
        r = await eng.call("constitution.propose", {"rule": {"id": "no-hass", "kind": "hard",
                                                             "text": "Never touch the Home Assistant VM",
                                                             "match": {"tool": "outpost.*", "target": "vm:homeassistant"}}})
        pid = r.get("approval_id")
        ok(bool(pid), "the agent proposes a rule (from chat)", r)
        await admin_allow(adm, {"approval_id": pid})
        cl = await eng.call("constitution.list", {})
        added = [x for x in cl.get("rules", []) if x.get("text") == "Never touch the Home Assistant VM"]
        ok(len(added) == 1 and added[0]["id"] != "no-hass",
           "approved with a proof -> in the constitution (under a server-chosen id)", cl.get("version"))
        hid = added[0]["id"] if added else "?"
        r = await eng.call("policy.decide", {"action": off, "session_id": sid})
        ok(r.get("decision") == "deny" and r.get("rule_ids") == ["C-" + hid], "the hard rule denies (rules layer)", r)
        r = await adm.call("constitution.rollback", {"version": 0})
        cl = await eng.call("constitution.list", {})
        ok(not cl.get("rules"), "rolled back", cl)
    finally:
        srv.shutdown()


if __name__ == "__main__":
    run_main(smoke, "judge-", __doc__)
