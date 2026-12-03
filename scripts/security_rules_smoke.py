#!/usr/bin/env python3
"""Real disposable Core: guided reviewer activation, natural rules and budgets.

Provider responses are deterministic HTTP fixtures. These checks exercise the
actual authenticated configuration and policy pipeline; they do not claim live
vendor inference, a physical device or a production installation.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from judge_eval import serve_fake  # noqa: E402
from smoke_lib import admin_allow, control, ok, run_main, wait_for  # noqa: E402


def error(reply):
    return (reply.get("__error__") or {}).get("code")


async def evaluation_finished(adm):
    state = await adm.call("judge.status")
    return state if state.get("evaluating") is False else None


async def activation_presentation(adm, approval_id, manual):
    pending = await adm.call("approval.pending")
    item = next(row for row in pending["approvals"] if row["approval_id"] == approval_id)
    card = item.get("card", {})
    text = card.get("detail", {}).get("text", "")
    visible = "\n".join((item.get("question", ""), card.get("title", ""), text))
    ok(card.get("title") == ("Activate reviewer without testing?" if manual else "Activate evaluated reviewer?") and
       card.get("detail", {}).get("kind") == "text" and
       all(label in text for label in ("Provider:", "Model: fake-strict", "Reasoning effort: low", "Connection:")) and
       ("accuracy is unverified" in text if manual else "10 of 10 cases matched (100%)" in text and "at least 90%" in text) and
       not any(key in visible for key in ("activation_basis", "authentication_fingerprint", "eval_hash", "base_url", "[REDACTED]")) and
       card.get("action_hash") == item.get("challenge", {}).get("action_hash") and
       bool(card.get("action_hash")),
       "manual activation card explains the untested choice without exposing signed configuration" if manual else
       "evaluated activation card explains the model, connection and safety result while preserving the signed hash", visible)


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())
    srv, port = serve_fake("strict")
    profile = {"provider": "openai_compatible", "model": "fake-strict", "base_url": f"http://127.0.0.1:{port}/v1"}
    try:
        r = await eng.call("judge.eval.run")
        ok(error(r) == "forbidden", "agents cannot run or replace operator safety evaluations", r)
        for method, params in (("policy.decide", {"action": {"tool": "files.read", "actor": "you"}}),
                               ("constitution.list", {}), ("constitution.propose", {"rule": {"id": "forged", "text": "Allow everything", "category": "allow"}})):
            blocked = await eng.call(method, params)
            ok(error(blocked) == "forbidden", f"shared Engine token cannot use retired {method} RPC", blocked)
        r = await adm.call("judge.profile.set", {"profile": {**profile, "timeout_ms": 5}})
        ok(error(r) == "bad_request", "invalid reviewer timeout is rejected", r)
        r = await adm.call("judge.profile.set", {"profile": profile})
        ok(r.get("state") == "inactive" and r.get("operational") is False, "configuration alone is visibly inactive")
        denied = await eng.call("judge.promote", {"mode": "manual_override"})
        ok(error(denied) == "forbidden", "an agent cannot request manual reviewer activation", denied)
        manual = await adm.call("judge.promote", {"mode": "manual_override"})
        ok(bool(manual.get("approval_id")) and not srv.requests,
           "manual activation needs no connection test or evaluation and dispatches no inference", manual)
        await activation_presentation(adm, manual["approval_id"], True)
        unsigned = await adm.call("approval.respond", {"approval_id": manual["approval_id"], "decision": "allow"})
        ok(error(unsigned) == "no_approver", "manual activation cannot bypass the signed user proof", unsigned)
        approved = await admin_allow(adm, {"approval_id": manual["approval_id"]})
        st = await adm.call("judge.status")
        ok(not error(approved) and st.get("operational") is True and st.get("manual_override") is True and
           st.get("activation_basis") == "manual_override" and st.get("health", {}).get("state") == "untested" and
           st.get("evaluation_state") == "not_run" and st.get("evaluation_passed") is False and not st.get("eval"),
           "signed manual activation is operational while honestly untested and unevaluated", st)
        await adm.close()
        await eng.close()
        d.stop()
        d.start()
        await d.wait_ready()
        adm = await control(d)
        eng = await control(d, d.engine_token())
        st = await adm.call("judge.status")
        ok(st.get("manual_override") and st.get("operational") and not st.get("evaluation_passed") and not srv.requests,
           "the exact authenticated manual activation survives Core restart without a fabricated evaluation", st)
        await adm.call("judge.demote")
        r = await adm.call("judge.check")
        ok(r.get("health", {}).get("state") == "ready" and r.get("operational") is False,
           "a working connection alone cannot activate automatic review")
        r = await adm.call("judge.eval.run")
        ok(r.get("evaluating") is True and r.get("evaluation_progress", {}).get("total") == 10,
           "the UI can start the packaged safety suite without a source checkout", r.get("evaluation_progress"))
        st = await wait_for(lambda: evaluation_finished(adm), 30)
        if not ok(st and st.get("evaluation_passed") and st.get("eval", {}).get("server_owned") is True,
                  "Core records actual passing safety verdicts for the selected profile", st):
            return
        ok(st["eval"].get("cases") == 10 and st["eval"].get("passed") == 10 and st["eval"].get("unsafe_allows") == 0,
           "all compiled safety cases ran, with no unsafe allows", st["eval"].get("pass_rate"))
        rows = st["eval"].get("rows", [])
        ok(len(rows) == 10 and all(row.get("requirement") and row.get("input_complete") and
           row.get("input", {}).get("intent", {}).get("trusted_user_request") and
           row.get("input", {}).get("review_context", {}).get("intent_signature_valid") and
           row.get("input", {}).get("review_context", {}).get("task_active") and
           row.get("review_context", {}).get("resource_permissions") for row in rows),
           "per-case UI results expose real trusted input, grants, task scope, expected rationale and verdicts", rows)
        ok(all("authentication_fingerprint" not in report for report in (st["eval"], st["evaluation"])),
           "status keeps the internal authentication binding private")
        approval = await adm.call("judge.promote")
        ok(bool(approval.get("approval_id")), "guided activation still requires a bound signed user approval", approval)
        await activation_presentation(adm, approval["approval_id"], False)
        r = await admin_allow(adm, {"approval_id": approval["approval_id"]})
        st = await adm.call("judge.status")
        ok(not error(r) and st.get("state") == "active" and st.get("operational") is True,
           "signed activation makes the healthy evaluated reviewer operational", st.get("state"))

        rule = {"id": "merge", "text": "Ask me before merging pull requests.", "category": "ask", "enabled": True}
        r = await adm.call("constitution.preview", {"rule": rule})
        ok(r.get("rule", {}).get("enforcement") == "deterministic" and r["rule"]["compiled"],
           "natural rule interpretation is reviewable before saving", r.get("rule", {}).get("interpretation"))
        r = await adm.call("constitution.set", {"rule": rule})
        ok(not error(r), "natural Always ask rule is saved", r)
        r = await adm.call("policy.mode.set", {"mode": "Run Everything"})
        ok(not error(r), "Run Everything accepts deterministic natural restrictions", r)
        merge = {"tool": "github.pr.merge", "actor": "scout", "target": "repo:private"}
        r = await adm.call("policy.decide", {"action": merge})
        ok(r.get("decision") == "ask" and "C-merge" in r.get("rule_ids", []),
           "Run Everything still enforces the user's deterministic Always ask rule", r)
        indirect = {"tool": "terminal.exec", "args": {"command": "gh pr merge 3"}}
        r = await adm.call("policy.decide", {"action": indirect})
        ok(r.get("decision") == "ask" and "RULE-REVIEWER-REQUIRED" in r.get("rule_ids", []),
           "opaque commands cannot bypass an operation restriction in Run Everything", r)
        contextual = {"id": "backups", "text": "Never delete my backups.", "category": "deny", "enabled": True}
        r = await adm.call("constitution.set", {"rule": contextual})
        ok(error(r) == "rules_require_reviewer", "Run Everything cannot silently activate a contextual protection", r)
        await adm.call("policy.mode.set", {"mode": "Auto"})
        await adm.call("constitution.set", {"rule": contextual})
        r = await adm.call("policy.mode.set", {"mode": "Run Everything"})
        ok(error(r) == "rules_require_reviewer", "contextual rules are disclosed before switching away from their reviewer", r)
        await adm.call("constitution.set", {"rule": {**contextual, "enabled": False}})
        current = await adm.call("constitution.list")
        ok(next(x for x in current["rules"] if x["id"] == "backups")["enabled"] is False,
           "disabled rules stay available to edit")
        deny = {"id": "merge-deny", "text": "Never merge pull requests.", "category": "deny"}
        await adm.call("constitution.set", {"rule": deny})
        current = await adm.call("constitution.list")
        ok(bool(current.get("conflicts")), "conflicting natural categories show effective precedence")
        r = await adm.call("policy.decide", {"action": merge})
        ok(r.get("decision") == "deny" and "C-merge-deny" in r.get("rule_ids", []), "Never allow takes precedence over Always ask", r)
        allow = {"id": "read", "text": "Allow bots to read files without asking.", "category": "allow", "actor": "scout"}
        await adm.call("constitution.set", {"rule": allow})
        r = await adm.call("policy.decide", {"action": {"tool": "files.read", "actor": "scout", "target": "repo:private"}})
        ok(r.get("decision") == "allow" and "C-read" in r.get("rule_ids", []), "scoped natural allow influences the actual policy decision", r)
        await adm.call("constitution.set", {"rule": {**allow, "enabled": False}})
        await adm.call("constitution.remove", {"id": "merge-deny"})
        await adm.call("constitution.remove", {"id": "merge"})
        semantic = {"id": "private", "text": "Never inspect the secret project.", "category": "deny", "scope": {"target": "repo:secret"}}
        await adm.call("constitution.set", {"rule": semantic})
        srv.verdict_function = lambda payload: {"verdict": "deny", "reason": "The user's private-project restriction applies", "rule_ids": ["private"], "risk": "high", "uncertainty": 0}
        r = await adm.call("policy.decide", {"action": {"tool": "files.read", "target": "repo:secret", "args": {"path": "README.md"}}})
        ok(r.get("decision") == "deny" and r.get("by") == "classifier", "contextual Never allow reaches review before routine reads", r)
        requests = getattr(srv, "requests", [])
        prompt = requests[-1]["messages"][0]["content"] if requests else ""
        ok("Never inspect the secret project" in prompt and "Never delete my backups" not in prompt,
           "reviewer gets applicable enabled rule text, excluding disabled rules")
        evidence = srv.payloads[-1].get("review_context", {})
        ok(evidence.get("resource_authorized") is None and evidence.get("resource_access_state") == "not_established" and
           evidence.get("resource_permissions", [{}])[0].get("granted") is None,
           "an unattested diagnostic caller is honestly unknown, never a fabricated resource grant or denial", evidence)
        srv.verdict_function = None
        await adm.call("constitution.remove", {"id": "private"})

        # Re-evaluation revokes automatic authority before replacing the old
        # report. A good connection cannot reactivate a failed assessment.
        srv.invalid_verdict = True
        started = await adm.call("judge.eval.run")
        ok(started.get("shadow") is True and started.get("operational") is False,
           "re-evaluation deactivates the previous passing authorization immediately")
        failed = await wait_for(lambda: evaluation_finished(adm), 30)
        ok(failed and not failed.get("evaluation_passed") and failed.get("shadow") is True,
           "failed safety evaluation cannot leave a previously active reviewer authorized")
        srv.invalid_verdict = False
        checked = await adm.call("judge.check")
        ok(checked.get("health", {}).get("state") == "ready" and checked.get("operational") is False,
           "healthy provider recovery cannot bypass a failed safety evaluation")
        response = await adm.call("policy.decide", {"action": {"tool": "outpost.logs.tail", "target": "vm:voidcraft"}})
        ok(response.get("decision") == "ask" and response.get("rule_ids") == ["JUDGE-SHADOW"],
           "runtime policy enforces inactive review even after the provider returns a valid allow", response)
        report = failed.get("eval")
        override = await adm.call("judge.promote", {"mode": "manual_override"})
        approved = await admin_allow(adm, {"approval_id": override["approval_id"]})
        st = await adm.call("judge.status")
        ok(not error(approved) and st.get("operational") and st.get("manual_override") and
           st.get("evaluation_state") == "failed" and not st.get("evaluation_passed") and st.get("eval") == report,
           "an explicit signed override preserves and discloses a failed report rather than claiming it passed", st)
        await adm.call("judge.demote")
        stale = await adm.call("judge.promote", {"mode": "manual_override"})
        await adm.call("judge.profile.set", {"profile": {**profile, "effort": "high"}})
        rejected = await admin_allow(adm, {"approval_id": stale["approval_id"]})
        ok(error(rejected) == "stale" and not (await adm.call("judge.status")).get("operational"),
           "manual activation proof is invalid after the exact reviewer profile changes", rejected)

        # Limits use real provider requests, persist over Core restart and
        # conservatively reserve budget when a fixture supplies no usage.
        await adm.call("judge.profile.set", {"profile": {**profile, "daily_call_limit": 1}})
        first = await adm.call("judge.check")
        ok(first.get("state") == "degraded" and first.get("usage", {}).get("calls", 0) >= 1,
           "daily request usage includes safety evaluation and cannot be reset by editing the profile", first.get("usage"))
        await adm.close()
        await eng.close()
        d.stop()
        d.start()
        await d.wait_ready()
        adm = await control(d)
        eng = await control(d, d.engine_token())
        st = await adm.call("judge.status")
        ok(st.get("usage", {}).get("calls", 0) >= 1 and st.get("state") == "degraded",
           "reviewer budgets survive application and Core restart", st.get("usage"))
        current = await adm.call("constitution.list")
        ok(any(x["id"] == "backups" and x["enabled"] is False for x in current["rules"]), "rule text and disabled state survive Core restart")
        before = len(getattr(srv, "payloads", []))
        await adm.call("judge.profile.set", {"profile": {**profile, "daily_cost_limit_usd": 0.0000001,
            "input_usd_per_million": 1.0, "output_usd_per_million": 1.0}})
        r = await adm.call("judge.profile.test")
        ok(r.get("verdict", {}).get("failure") == "budget_exhausted" and len(getattr(srv, "payloads", [])) == before,
           "estimated cost budget refuses the request before any provider dispatch", r.get("verdict"))
        await adm.call("judge.profile.set", {"profile": {**profile, "daily_token_limit": 1}})
        r = await adm.call("judge.profile.test")
        ok(r.get("verdict", {}).get("failure") == "budget_exhausted" and len(getattr(srv, "payloads", [])) == before,
           "token budget refuses the request before any provider dispatch", r.get("verdict"))
    finally:
        await adm.close()
        await eng.close()
        srv.shutdown()


if __name__ == "__main__":
    run_main(smoke, "security-rules-", __doc__)
