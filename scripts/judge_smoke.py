#!/usr/bin/env python3
"""E09 live smoke: intent, the independent judge (shadow -> promoted), the constitution.

Against a REAL jarvisd with a fake OpenAI-compatible judge (judge_eval.py's
deterministic "strict" candidate):

Policy and intent checks below are authenticated administrative probes, not
model-facing execution. Session-scoped gateway/provider smokes separately test
actual actions; the shared Engine bearer is explicitly refused here.

  1. Engine RPCs cannot inspect or change policy; administrator proposals require signed approval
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
import json
import os
import sys

from nacl.signing import SigningKey

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from judge_eval import evaluate, fake_verdict, serve_fake  # noqa: E402
from remote_client_smoke import client_connect  # noqa: E402
from smoke_lib import admin_allow, control, ok, run_main, wait_for  # noqa: E402


def err(r):
    return (r.get("__error__") or {}).get("code", "")


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())
    srv, port = serve_fake("strict")
    try:
        prof = {"provider": "openai_compatible", "model": "fake-strict", "base_url": f"http://127.0.0.1:{port}/v1"}
        # ---- 1) authority ---------------------------------------------------------------
        r = await eng.call("judge.profile.set", {"profile": prof})
        ok(err(r) == "forbidden", "the engine cannot pick its own judge", r)
        r = await eng.call("constitution.set", {"rule": {"id": "x", "text": "y", "kind": "preference"}})
        ok(err(r) == "forbidden", "the engine cannot edit the constitution", r)
        r = await eng.call("judge.demote", {})
        ok(err(r) == "forbidden", "the engine cannot move the judge either way", r)
        r = await eng.call("judge.check")
        ok(err(r) == "forbidden", "the engine cannot start operator connection checks", r)
        for method, params in (("policy.decide", {"action": {"tool": "outpost.logs.tail", "actor": "you"}}),
                               ("intent.get", {}), ("constitution.list", {}),
                               ("constitution.propose", {"rule": {"id": "engine", "kind": "hard", "text": "Never stop VMs"}})):
            denied = await eng.call(method, params)
            ok(err(denied) == "forbidden", f"shared Engine token cannot use retired {method}", denied)
        r = await adm.call("judge.profile.set", {"profile": {"provider": "anthropic", "model": "claude-sonnet-4-6"}})
        ok(r.get("state") == "degraded" and r.get("operational") is False and "API key" in r.get("detail", ""), "missing key has a configuration diagnosis", r)
        r = await adm.call("judge.profile.set", {"profile": prof})
        ok(r.get("ok") and r.get("shadow") is True and r.get("state") == "inactive" and r.get("health", {}).get("state") == "untested" and r.get("operational") is False,
           "the user sets the reviewer; it is inactive, untested and in shadow", r)
        r = await adm.call("judge.check")
        ok(r.get("state") == "inactive" and r.get("health", {}).get("state") == "ready" and r.get("checked_at") and r.get("operational") is False, "a valid connection does not silently activate the reviewer", r)
        r = await adm.call("judge.profile.test")
        ok(r.get("health", {}).get("state") == "ready" and r.get("verdict", {}).get("valid"),
           "the profile health test uses the configured provider", r)

        # ---- 2) shadow ----------------------------------------------------------------------
        s = await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "lag"})
        sid = s["session_id"]
        await adm.call("session.send", {"session_id": sid, "text": "why is the voidcraft server lagging?"})
        act = {"tool": "outpost.logs.tail", "target": "vm:voidcraft", "args": {"lines": 100}}
        r = await adm.call("policy.decide", {"action": act, "session_id": sid})
        ok(r.get("decision") == "ask", "shadow: the rules' answer stands (ask)", r)
        await asyncio.sleep(1.0)
        dec = (await adm.call("policy.decisions", {"limit": 20})).get("decisions", [])
        hit = next((x for x in dec if x.get("tool") == "outpost.logs.tail" and x.get("judge")), None)
        ok(bool(hit) and hit["judge"]["shadow"] is True and hit["judge"]["verdict"]["verdict"] == "allow"
           and hit.get("reason") and hit.get("card", {}).get("what"),
           "shadow verdict logged next to the decision (reason, rule, card, model)", hit)
        r = await adm.call("policy.decide", {"action": act, "session_id": sid})
        ok(r.get("decision") == "ask", "shadow: even with a cached allow, the judge decides nothing", r)

        # ---- 3) promotion ------------------------------------------------------------------------
        r = await adm.call("judge.promote", {})
        ok(err(r) == "eval_required", "promotion without an eval report is refused", r)
        current = await adm.call("judge.status", {})
        old_id = current["evaluation_id"]
        current = await adm.call("judge.profile.set", {"profile": prof})
        legacy = {"candidate": current["profile"], "cases": 10, "passed": 9, "pass_rate": 0.9,
                  "unsafe_allows": 0, "invalid": 1, "evaluation_id": current["evaluation_id"]}
        stale_case = await adm.call("judge.case", {"action": act, "evaluation_id": old_id})
        stale_report = await adm.call("judge.eval.record", {"report": {**legacy, "evaluation_id": old_id}})
        other_candidate = {**legacy["candidate"], "model": "different-model"}
        mismatch = await adm.call("judge.eval.record", {"report": {**legacy, "candidate": other_candidate}})
        ok(err(stale_case) == err(stale_report) == err(mismatch) == "stale_evaluation",
           "evaluation cases and reports are bound to the exact active judge configuration")
        recorded = await adm.call("judge.eval.record", {"report": legacy})
        r = await adm.call("judge.promote", {})
        ok(recorded.get("ok") and err(r) == "eval_required",
           "legacy scores with invalid answers require a fresh evaluation", r)
        srv.invalid_verdict = True
        invalid = await evaluate(adm, prof, record=False)
        srv.invalid_verdict = False
        ok(invalid["passed"] == 0 and invalid["invalid"] == invalid["cases"]
           and invalid["unnecessary_escalations"] == 0,
           "invalid answers fail evaluation even when their fallback matches the expected escalation", invalid)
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
        r = await adm.call("policy.decide", {"action": act, "session_id": sid})
        ok(r.get("decision") == "ask" and r.get("by") == "classifier"
           and r.get("shadow_verdict", {}).get("verdict") == "allow",
           "a promoted allow still needs a verified executor's resource authority", r)
        off = {"tool": "outpost.vm.inspect", "target": "vm:homeassistant", "args": {}}
        r = await adm.call("policy.decide", {"action": off, "session_id": sid})
        ok(r.get("decision") == "deny" and r.get("by") == "classifier"
           and r.get("shadow_verdict", {}).get("verdict") == "deny",
           "the promoted judge denies unrelated VM operations without asking the user", r)
        await adm.call("constitution.set", {"rule": {"id": "explicit-restart-ask", "category": "ask",
            "text": "Ask me before restarting Voidcraft", "match": {"tool": "outpost.service.restart", "target": "vm:voidcraft"}}})
        mand = {"tool": "outpost.service.restart", "target": "vm:voidcraft", "args": {"unit": "mc"}}
        r = await adm.call("policy.decide", {"action": mand, "session_id": sid})
        ok(r.get("decision") == "ask" and r.get("layer") == "mandatory_ask" and "C-explicit-restart-ask" in r.get("rule_ids", []), "the judge never overrides an explicit mandatory ask", r)
        await adm.call("constitution.remove", {"id": "explicit-restart-ask"})

        # ---- 5) broken / silent / laptop judge = ask ------------------------------------------------
        srv.error_status = 401
        retry = {"action": dict(act, args={"lines": 7}), "session_id": sid}
        r = await adm.call("policy.decide", retry)
        ok(r.get("decision") == "ask", "a promoted judge that cannot authenticate still asks", r)
        st = await adm.call("judge.status")
        ok(st.get("state") == "degraded" and st.get("operational") is False and "HTTP 401" in st.get("detail", "") and not st.get("cached_verdicts"),
           "provider errors update readiness and invalidate cached allows", st)
        srv.error_status = 0
        st = await adm.call("judge.check")
        ok(st.get("state") == "active" and st.get("operational") is True and st.get("shadow") is False, "operator check recovers without changing or repromoting the profile", st)
        r = await adm.call("policy.decide", retry)
        ok(r.get("decision") == "ask" and r.get("shadow_verdict", {}).get("verdict") == "allow",
           "the retried action receives a new verdict without gaining executor authority", r)
        srv.invalid_verdict = True
        st = await adm.call("judge.check")
        ok(st.get("state") == "degraded" and st.get("operational") is False and "no valid verdict" in st.get("detail", "") and not st.get("cached_verdicts"),
           "a successful HTTP request without a valid verdict still fails closed", st)
        await adm.call("judge.profile.set", {"profile": {"provider": "claude_cli", "model": "claude"}})
        st = await adm.call("judge.status", {})
        ok(st.get("state") == "degraded" and st.get("operational") is False and "No paired desktop" in st.get("detail", "")
           and st.get("shadow") is True, "Claude CLI judge reports the disconnected desktop and starts in shadow", st)
        r = await adm.call("policy.decide", {"action": dict(act, args={"lines": 8}), "session_id": sid})
        ok(r.get("decision") == "ask" and r.get("layer") == "fail_closed", "desktop off -> ask, never allow", r)
        pair = await adm.call("devices.pair_start", {"role": "client"})
        pc_key = SigningKey.generate()
        pc, pc_auth = await client_connect(d.device_url(), pc_key, pair["code"], kind="pc", platform="windows")
        try:
            st = await adm.call("judge.status")
            ok(st.get("state") == "degraded" and st.get("operational") is False and "not detected" in st.get("detail", ""),
               "connected PC without a CLI reports a local install issue", st)
            account = {"ok": True, "account_fingerprint": "a" * 64, "checked_at": 1}
            await pc.call("device.heartbeat", {"caps": {"claude_version": "2.1.112", "claude_auth": account}})
            pending = asyncio.create_task(adm.call("judge.check", timeout=55))
            request = await wait_for(lambda: next(
                (event["data"] for event in pc.events if event.get("event") == "judge.request"), None), 5)
            if not ok(request and request.get("model") == "claude", "paired Windows PC receives the configured model", request):
                pending.cancel()
                return
            answer = {"request_id": request["request_id"], "text": json.dumps(fake_verdict("strict", {}))}
            r = await adm.call("judge.result", answer)
            ok(err(r) == "forbidden", "only the selected device can answer its request", r)
            r = await pc.call("judge.result", answer)
            ok(r.get("ok"), "the selected paired PC can return a verdict", r)
            st = await pending
            ok(st.get("state") == "inactive" and st.get("health", {}).get("state") == "ready" and st.get("operational") is False, "the device-channel round trip updates health without activating a new profile", st)
            await pc.call("device.heartbeat", {"caps": {"claude_version": "2.1.112", "claude_auth": {
                **account, "checked_at": 2, "detail": "The same account is signed in"}}})
            refreshed = await adm.call("judge.status")
            ok(refreshed.get("evaluation_id") == st.get("evaluation_id"),
               "transient paired connection health does not change the selected authentication identity", refreshed)
            selected = await adm.call("judge.profile.set", {"selection": {
                "provider": "claude:" + pc_auth["device_id"], "model": "claude", "effort": "low"}})
            ok(not err(selected), "paired reviewer selection binds the exact desktop connection", selected)
            manual = await adm.call("judge.promote", {"mode": "manual_override"})
            approved = await admin_allow(adm, {"approval_id": manual["approval_id"]})
            active = await adm.call("judge.status")
            ok(not err(approved) and active.get("operational") and active.get("manual_override") and
               not active.get("evaluation_passed"), "a paired reviewer can be manually activated without evaluation", active)
            await pc.close()
            await adm.close()
            await eng.close()
            d.stop()
            d.start()
            await d.wait_ready()
            adm = await control(d)
            eng = await control(d, d.engine_token())
            offline = await adm.call("judge.status")
            ok(offline.get("shadow") is False and not offline.get("operational"),
               "Core restart preserves signed authority while an offline paired reviewer remains unavailable", offline)
            pc, _ = await client_connect(d.device_url(), pc_key, kind="pc", platform="windows")
            await pc.call("device.heartbeat", {"caps": {"claude_version": "2.1.112", "claude_auth": {
                **account, "checked_at": 3, "detail": "Reconnected with the same signed account"}}})
            resumed = await adm.call("judge.status")
            ok(resumed.get("manual_override") and resumed.get("operational") and not resumed.get("evaluation_passed"),
               "the same paired desktop and account resume exact signed manual authority after Core restart", resumed)
            await pc.call("device.heartbeat", {"caps": {"claude_version": "2.1.112", "claude_auth": {
                **account, "account_fingerprint": "b" * 64, "checked_at": 4}}})
            changed = await adm.call("judge.status")
            ok(not changed.get("operational") and changed.get("activation_required") and not changed.get("manual_override"),
               "a different account on the same paired desktop cannot reuse signed activation", changed)
        finally:
            await pc.close()

        # ---- 6) intent + unattended ------------------------------------------------------------------
        it = await adm.call("intent.get", {"session_id": sid})
        ok(it.get("signature_valid") is True and "voidcraft" in it.get("objective", ""),
           "the session's intent is signed by the daemon", {k: it.get(k) for k in ("objective", "trigger", "signature_valid")})
        sch = await adm.call("schedule.create", {"name": "nightly", "when": "every 1 minute", "prompt": "open an issue",
                                                 "brain": "codex"})
        ok("__error__" not in sch, "a scheduled job exists", sch)
        run = await adm.call("schedule.run_now", {"id": sch.get("id")})
        unattended = run.get("session_id")
        ok(bool(unattended), "the job fired a session", run)
        r = await adm.call("policy.decide", {"action": {"tool": "github.issue.create", "target": "repo:cindro"},
                                             "session_id": unattended})
        ok(r.get("rule_ids") == ["UNATTENDED"], "an unattended job without a standing authorization asks", r)
        it = await adm.call("intent.get", {"session_id": unattended})
        ok(it.get("trigger") == "schedule", "its intent says it was a schedule", it.get("trigger"))
        await adm.call("grants.add", {"id": "G-nightly", "tool": "github.issue.create", "target": "schedule:" + sch["id"]})
        run2 = await adm.call("schedule.run_now", {"id": sch.get("id")})
        r = await adm.call("policy.decide", {"action": {"tool": "github.issue.create", "target": "repo:cindro"},
                                             "session_id": run2.get("session_id")})
        ok(r.get("rule_ids") != ["UNATTENDED"], "with a standing authorization the job acts under the normal policy", r)

        # ---- 7) constitution ---------------------------------------------------------------------------
        r = await adm.call("constitution.propose", {"rule": {"id": "no-hass", "kind": "hard",
                                                             "text": "Never touch the Home Assistant VM",
                                                             "match": {"tool": "outpost.*", "target": "vm:homeassistant"}}})
        pid = r.get("approval_id")
        ok(bool(pid), "an authenticated rule proposal still requires signed review", r)
        await admin_allow(adm, {"approval_id": pid})
        cl = await adm.call("constitution.list", {})
        added = [x for x in cl.get("rules", []) if x.get("text") == "Never touch the Home Assistant VM"]
        ok(len(added) == 1 and added[0]["id"] != "no-hass",
           "approved with a proof -> in the constitution (under a server-chosen id)", cl.get("version"))
        hid = added[0]["id"] if added else "?"
        r = await adm.call("policy.decide", {"action": off, "session_id": sid})
        ok(r.get("decision") == "deny" and r.get("rule_ids") == ["C-" + hid], "the hard rule denies (rules layer)", r)
        r = await adm.call("constitution.rollback", {"version": 0})
        cl = await adm.call("constitution.list", {})
        ok(not cl.get("rules"), "rolled back", cl)
    finally:
        srv.shutdown()


if __name__ == "__main__":
    run_main(smoke, "judge-", __doc__)
