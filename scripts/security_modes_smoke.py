#!/usr/bin/env python3
"""Real Core approval-mode inheritance, explicit restrictions and migration.

Uses a disposable HOME, authenticated administrative policy probes, and Engine
RPC refusal checks. Real model-facing enforcement is covered separately by the
gateway/provider smokes; these administrative probes do not execute actions.
"""
from __future__ import annotations

import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, run_main


def code(reply):
    return reply.get("__error__", {}).get("code", "")


def by_id(reply, bot_id):
    return next((b for b in reply.get("bots", []) if b["id"] == bot_id), {})


async def smoke(d):
    admin = await control(d)
    engine = await control(d, d.engine_token())
    first = await admin.call("bots.hire", {"bot": {"name": "Security Scout"}})
    fid = first.get("bot", {}).get("id")
    ok(fid and first["bot"].get("stage") == "inherit", "newly hired bots inherit global security", first)
    await admin.call("policy.mode.set", {"mode": "Auto-review"})
    inherited = by_id(await admin.call("policy.mode.get", {}), fid)
    ok(inherited.get("inherits_global") and inherited.get("effective_mode") == "Auto" and not inherited.get("restriction_reason"),
       "existing inheriting bot uses actual global Auto-review", inherited)
    second = await admin.call("bots.hire", {"bot": {"name": "New Security Scout"}})
    sid = second.get("bot", {}).get("id")
    ok(by_id(await admin.call("policy.mode.get", {}), sid).get("effective_mode") == "Auto", "future bots immediately inherit current global Auto-review")
    session = (await admin.call("bots.standing", {"id": fid})).get("session_id")
    action = {"tool": "github.issue.create", "target": "repo:cindro", "args": {"title": "test"}}
    impersonation = await engine.call("policy.decide", {"session_id": session, "action": {**action,
        "actor": "you", "actor_kind": "user", "classifier_may_allow": True}})
    ok(code(impersonation) == "forbidden", "shared Engine bearer cannot impersonate another session for policy decisions", impersonation)
    for method in ("policy.mode.get", "intent.get", "session.history"):
        refused = await engine.call(method, {"session_id": session})
        ok(code(refused) == "forbidden", f"retired Engine RPC cannot inspect another conversation through {method}", refused)
    await admin.call("policy.mode.set", {"mode": "Ask"})
    decision = await admin.call("policy.decide", {"session_id": session, "action": action})
    ok(decision.get("decision") == "ask" and decision.get("effective_mode") == "Ask", "global mode updates affect an existing conversation immediately", decision)
    await admin.call("policy.mode.set", {"bot_id": fid, "mode": "Read-only"})
    decision = await admin.call("policy.decide", {"session_id": session, "action": action})
    ok(decision.get("decision") == "deny" and decision.get("rule_ids") == ["MODE-RO"], "bot override is enforced by the authenticated Core decision pipeline", decision)
    await admin.call("policy.mode.set", {"mode": "Auto"})
    overridden = by_id(await admin.call("policy.mode.get", {}), fid)
    ok(overridden.get("override") == "Read-only" and not overridden.get("inherits_global"), "global changes preserve explicit bot restrictions", overridden)
    await admin.call("policy.mode.set", {"bot_id": fid, "mode": "inherit"})
    ok(by_id(await admin.call("policy.mode.get", {}), fid).get("effective_mode") == "Auto", "clearing override restores current global inheritance")
    for payload in ({"mode": "Run Everything"}, {"bot_id": fid, "mode": "Run Everything"},
                    {"bot_id": fid, "mode": "inherit", "adopt_global": True}):
        refused = await engine.call("policy.mode.set", payload)
        ok(code(refused) == "forbidden", "agents cannot change operating mode or their own restrictions", refused)
    await admin.call("bots.stage.set", {"id": fid, "stage": "supervised"})
    restricted = by_id(await admin.call("policy.mode.get", {}), fid)
    ok(restricted.get("effective_mode") == "Ask" and restricted.get("restriction_reason"), "explicit supervised restriction is visible as the effective Ask mode", restricted)
    await admin.call("policy.mode.set", {"bot_id": fid, "mode": "inherit", "adopt_global": True})
    ok(by_id(await admin.call("policy.mode.get", {}), fid).get("effective_mode") == "Auto", "authenticated user can adopt global approval behavior")
    await admin.call("bots.stage.set", {"id": fid, "stage": "observe"})
    refused = await admin.call("policy.mode.set", {"bot_id": fid, "mode": "inherit", "adopt_global": True})
    ok(code(refused) == "bad_request", "adopting global settings cannot silently erase an observation restriction", refused)
    run = await admin.call("policy.mode.set", {"mode": "Run Everything"})
    ok(not code(run), "Run Everything is explicit and does not require a configured security model", run)
    unknown = await admin.call("policy.decide", {"session_id": session, "action": action})
    ok(unknown.get("decision") == "deny", "Run Everything preserves explicit observation restrictions", unknown)

    # Exercise a real pre-overhaul TeamStore upgrade: remove only the new
    # migration's column/ledger step while Core is stopped in the disposable HOME.
    d.stop()
    team_db = os.path.join(d.home, ".local", "share", "jarvis", "team.db")
    if not os.path.isfile(team_db):
        raise RuntimeError("disposable team database missing")
    with sqlite3.connect(team_db) as db:
        db.execute("UPDATE bots SET stage='supervised' WHERE id=?", (sid,))
        db.execute("ALTER TABLE bots DROP COLUMN stage_source")
        db.execute("DELETE FROM schema_migrations WHERE component='team' AND version=4")
        db.execute("UPDATE schema_version SET version=3 WHERE component='team'")
    d.start()
    await d.wait_ready()
    admin = await control(d)
    after = await admin.call("policy.mode.get", {})
    ok(after.get("global_mode") == "Run Everything", "selected operating mode survives Core restart", after.get("global_mode"))
    legacy = by_id(after, sid)
    ok(legacy.get("stage_source") == "legacy" and legacy.get("effective_mode") == "Ask" and legacy.get("restriction_reason"),
       "upgrade preserves unknown legacy supervision and explains its effect", legacy)
    adopted = await admin.call("policy.mode.set", {"bot_id": sid, "mode": "inherit", "adopt_global": True})
    ok(not code(adopted) and by_id(await admin.call("policy.mode.get", {}), sid).get("effective_mode") == "Run Everything",
       "legacy migration is completed through authenticated configuration", adopted)
    await admin.call("policy.mode.set", {"mode": "Ask"})
    await admin.call("policy.mode.set", {"bot_id": sid, "mode": "Read-only"})
    d.stop()
    d.start()
    await d.wait_ready()
    admin = await control(d)
    after = await admin.call("policy.mode.get", {})
    ok(after.get("global_mode") == "Ask" and by_id(after, sid).get("effective_mode") == "Read-only",
       "global preference and explicit overrides persist across restart", after)


if __name__ == "__main__":
    # This test deliberately modifies its disposable database; never permit --live.
    if "--live" in sys.argv or any(arg.startswith("--live=") for arg in sys.argv):
        raise SystemExit("security_modes_smoke only supports disposable Core instances")
    run_main(smoke, "security-modes-", __doc__)
