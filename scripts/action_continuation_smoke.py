#!/usr/bin/env python3
"""Drive signed native actions and continuations through a disposable Cindro Core.

The model adapter speaks its real Codex JSON-RPC protocol to a fixture. Approval
proofs use enrolled P-256 keys on a paired device protocol client. No live
accounts, installed platform clients or external mutations are involved.
"""
from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import time

from native_capabilities_smoke import PROVIDER, action_outcome, call
from judge_eval import active_fixture_reviewer
from onboarding_smoke import history, start, turn, until
from smoke_lib import ApprovalPhone, Daemon, approval_phone, control, finish, find_jarvisd, ok, pair_device, wait_for


REQUEST_WORKSPACE = r'''
        event_body = json.dumps(data)
        if "action_id" in event_body and ("action.completed" in event_body or "action.denied" in event_body):
            if "action.completed" in event_body:
                assert "root_id" in event_body, "Missing workspace execution result"
            response = "Structured action outcome received."
        elif actual.startswith("ACTION_WAIT ") or actual.startswith("Remind me in five seconds"):
            import os
            import urllib.request
            option = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
            url = option.split("=", 1)[1].strip('"')
            headers = {"Authorization": "Bearer " + os.environ["CINDRO_GATEWAY_TOKEN"],
                       "Content-Type": "application/json"}

            def native(name, args):
                req = urllib.request.Request(url, headers=headers, data=json.dumps(
                    {"jsonrpc":"2.0","id":1,"method":"tools/call",
                     "params":{"name":"native__" + name,"arguments":args}}).encode())
                with urllib.request.urlopen(req, timeout=15) as reply:
                    result_item = json.load(reply)["result"]
                assert not result_item.get("isError"), result_item

            if actual.startswith("ACTION_WAIT "):
                for name in actual.split("ACTION_WAIT ", 1)[1].split(" + "):
                    native("workspace_request", {"name":name.strip(), "continuation":"wait"})
                response = "Workspace action requested."
            else:
                native("schedule_create", {"name":"Campus ID", "kind":"reminder", "prompt":"Pick up my campus ID.",
                    "delay_seconds":5, "delay_from":"request", "continuation":"silent"})
                response = "Reminder action requested."
'''

ACTION_PROVIDER = PROVIDER.replace(
    '        emit(id=rid, result=result)',
    REQUEST_WORKSPACE + '        emit(id=rid, result=result)',
).replace(
    'assert data.get("sandbox") == "read-only", data',
    'assert data.get("sandbox") in ("read-only", "workspace-write"), data',
)


async def get_action(rpc, action_id):
    return (await rpc.call("action.get", {"action_id": action_id}))["action"]


async def turns(rpc, sid):
    return sum(row["ev"]["kind"] == "turn_started" for row in await history(rpc, sid))


def cpu_time_ms(pid):
    stat = Path("/proc", str(pid), "stat")
    if not stat.is_file():
        return None
    fields = stat.read_text().rsplit(")", 1)[1].split()
    return 1000 * (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")


async def verify_standing_permissions(admin, phone, auth):
    grant = {"id": "smoke-recurring-checkins", "actor": "exec", "tool": "checkin.create",
             "target": "schedule:exec", "until": round(time.time() * 1000) + 3600000}
    requested = await admin.call("grants.add", grant)
    assert requested.get("state") == "needs_approval", requested
    ok(not any(item["id"] == grant["id"] for item in (await admin.call("grants.list"))["standing"]),
       "a proposed standing authorization has no effect before approval")
    approved = await phone.approve(requested["approval_id"])
    assert "__error__" not in approved, approved
    listed = await call(auth, "permissions_list")
    ok(any(item["id"] == grant["id"] and item["actor"] == "exec" and "arguments" not in item
           for item in listed["standing"]), "the bot can inspect its own signed grant without provider binding details")
    ok(isinstance(await call(auth, "permissions_list", {"actor": "someone-else"}), str),
       "the native permission list rejects caller-selected owners")
    when = (datetime.now(timezone.utc) + timedelta(hours=2)).strftime("daily %H:%M")
    plan = {"name": "Recurring work check-in", "kind": "task", "prompt": "Review upcoming work.",
            "when": when, "tz": "UTC", "continuation": "silent"}
    authorized = await call(auth, "schedule_create", plan)
    completed = await action_outcome(admin, authorized["action_id"])
    ok(not authorized["approval_required"] and completed["status"] == "completed",
       "the signed bot-and-operation grant authorizes schedule creation")
    other = await call(auth, "schedule_cancel", {"id": completed["result"]["id"]})
    ok(other.get("status") == "awaiting_approval",
       "the schedule creation grant does not authorize canceling a schedule")
    await admin.call("action.cancel", {"action_id": other["action_id"]})
    revoked = await admin.call("grants.revoke", {"id": grant["id"]})
    assert "__error__" not in revoked, revoked
    new = await call(auth, "schedule_create", {**plan, "name": "Check-in after revocation"})
    ok(new.get("status") == "awaiting_approval", "new actions ask for approval after the scoped grant is revoked")
    await admin.call("action.cancel", {"action_id": new["action_id"]})

    proposal = {"operation": "checkin.create", "target": "schedule:exec", "valid_days": 1, "continuation": "silent"}
    ok(isinstance(await call(auth, "permissions_request", {**proposal, "actor": "another-bot"}), str)
       and isinstance(await call(auth, "permissions_request", {**proposal, "target": "schedule:another-bot"}), str),
       "native standing permission requests cannot choose or target another bot")
    pending = await call(auth, "permissions_request", proposal)
    grant_id = "G-" + pending["action_id"].removeprefix("act_")
    repeated = await call(auth, "permissions_request", proposal)
    preview = (await get_action(admin, pending["action_id"]))["changes"]["text"].splitlines()
    ok(pending["status"] == "awaiting_approval" and repeated["action_id"] == pending["action_id"] and
       any(line.startswith("Expires ") and line.endswith(" UTC") for line in preview[:4]) and
       not any(item["id"] == grant_id for item in (await call(auth, "permissions_list"))["standing"]),
       "a bot permission request previews the expiry, deduplicates, and cannot authorize itself")
    approved = await phone.approve(pending["approval_id"], session_id=pending["session_id"])
    assert "__error__" not in approved, approved
    applied = await action_outcome(admin, pending["action_id"])
    ok(applied["status"] == "completed" and applied["result"]["id"] == grant_id and
       applied["result"]["target"] == proposal["target"] and applied["result"]["actor"] == "exec" and
       "was granted through" in applied.get("result_summary", "") and
       applied["result"]["until"] > round(time.time() * 1000),
       "signed managed approval creates the exact time-limited permission and returns its result", applied)
    created = await call(auth, "schedule_create", {**plan, "name": "Check-in using the bot-requested grant"})
    ok(not created["approval_required"] and (await action_outcome(admin, created["action_id"]))["status"] == "completed",
       "the bot-requested permission authorizes the approved operation")
    assert "__error__" not in await admin.call("grants.revoke", {"id": grant_id})


async def run(daemon):
    admin = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    await admin.call("policy.mode.set", {"mode": "Auto"})
    await admin.call("proactive.set", {"tz": "America/Chicago", "quiet_start": "", "quiet_end": ""})
    sid = (await start(admin, False))["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda state: not state["busy"], timeout=60)
    finished_setup = await admin.call("onboarding.finish")
    assert "__error__" not in finished_setup, finished_setup
    phone = await approval_phone(daemon, admin, "action-smoke-phone")
    auth = await admin.call("mcp.gateway.token", {"session_id": sid})
    impersonation = await engine.call("session.send", {
        "session_id": sid, "text": "Remind me in five seconds to pick up my campus ID.",
    })
    ok(impersonation.get("__error__", {}).get("code") == "forbidden",
       "the engine cannot forge a user's standing conversation turn")
    for method, params in (
        ("session.wake", {"message": "Wake with the last user's permissions."}),
        ("session.set_goals", {"goals": "Use another bot's authorizations."}),
        ("session.cancel", {}),
    ):
        reply = await engine.call(method, {"session_id": sid, **params})
        ok(reply.get("__error__", {}).get("code") == "forbidden",
           f"the shared engine token cannot call {method} on a standing conversation")
    ok("__error__" in await engine.call("intent.active") and "__error__" in await engine.call("grants.list")
       and "__error__" in await engine.call("intent.get", {"session_id": sid}),
       "the shared engine cannot inspect task scopes or standing grants across bots")
    clock = await call(auth, "current_time")
    local = datetime.fromisoformat(clock["local"])
    utc = datetime.fromisoformat(clock["utc"])
    ok(clock["timezone"] == "America/Chicago" and local.astimezone(timezone.utc) == utc
       and abs(clock["unix_ms"] / 1000 - time.time()) < 2,
       "Core gives the model the same current instant in the user's time zone and UTC",
       f"{local.isoformat()} / {utc.isoformat()}")

    before = await turns(admin, sid)
    await turn(admin, sid, "ACTION_WAIT Restartable workspace")
    waiting = (await until(
        lambda: admin.call("action.list", {"session_id": sid}),
        lambda reply: any(action.get("status") == "awaiting_approval" and action.get("continuation") == "wait"
                          for action in reply.get("actions", [])),
    ))["actions"]
    action = next(item for item in waiting if item["continuation"] == "wait")
    action_id = action["action_id"]
    approval_id = action["approval_id"]
    ok(await turns(admin, sid) == before + 1, "requesting wait uses one provider turn")
    ok("Restartable workspace" not in json.dumps(await call(auth, "workspace_list")),
       "workspace remains unchanged while approval is pending")
    ok("__error__" in await engine.call("action.get", {"action_id": action_id}),
       "engine token cannot read the user's action records")
    diagnostics = await admin.call("session.diagnostics", {"session_id": sid})
    ok(diagnostics.get("desktop_state") == "not_running", "a suspended approval does not provision a desktop")

    started = time.monotonic()
    cpu_before = cpu_time_ms(daemon.proc.pid)
    await asyncio.sleep(2)
    cpu_after = cpu_time_ms(daemon.proc.pid)
    ok(await turns(admin, sid) == before + 1, "waiting for approval makes zero extra provider turns")
    if cpu_before is not None and cpu_after is not None:
        print(f"Core CPU during {time.monotonic() - started:.2f}s wait: {cpu_after - cpu_before:.0f} ms", flush=True)

    await phone.rpc.close()
    await engine.close()
    await admin.close()
    daemon.proc.kill()
    daemon.proc.wait(timeout=10)
    daemon.start()
    await daemon.wait_ready()
    admin = await control(daemon)
    auth = await admin.call("mcp.gateway.token", {"session_id": sid})
    phone.rpc, _, _, _ = await pair_device(
        daemon, admin, "action-smoke-phone", {"kind": "phone", "platform": "android"}, sk=phone.sk)
    restored = await get_action(admin, action_id)
    ok(restored["status"] == "awaiting_approval" and restored["approval_id"] == approval_id,
       "same suspended action and signed approval survive Core process loss")
    ch = await phone.challenge(approval_id)
    assert ch, "Missing signed challenge after reconnect"
    approve_args = {"session_id": sid, "approval_id": approval_id, "decision": "allow"}
    forged = ApprovalPhone(phone.rpc, phone.device_id, phone.sk)
    bad_signer = await phone.rpc.call("approval.respond", {**approve_args, "proof": forged.proof(ch)})
    bad_hash = await phone.rpc.call("approval.respond", {
        **approve_args, "proof": phone.proof({**ch, "action_hash": "0" * 64}),
    })
    ok("__error__" in bad_signer and "__error__" in bad_hash
       and (await get_action(admin, action_id))["status"] == "awaiting_approval",
       "forged signer and changed action hash do not authorize execution")
    signed = {**approve_args, "proof": phone.proof(ch)}
    accepted = await phone.rpc.call("approval.respond", signed)
    ok("__error__" not in accepted, "paired device can authorize the restored action", accepted)
    completed = await action_outcome(admin, action_id)
    ok(completed["status"] == "completed", "approved wait action executes without a repeated tool call", completed)

    def completed_update(rpc):
        return any(e["event"] == "action.updated" and e["data"].get("action_id") == action_id
                   and e["data"].get("status") == "completed" for e in rpc.events)

    ok(await wait_for(lambda: completed_update(admin) and completed_update(phone.rpc), 5),
       "both the control and paired device channels receive the final action status")
    transitions = [e["data"]["status"] for e in admin.events
                   if e["event"] == "action.updated" and e["data"].get("action_id") == action_id]
    ok(transitions == ["authorized", "queued", "executing", "completed"],
       "signed authorization and execution are reported as distinct transitions", transitions)
    ok("__error__" in await phone.rpc.call("approval.respond", signed), "replayed proof is rejected")
    roots = (await call(auth, "workspace_list"))["roots"]
    ok(sum(root["name"] == "Restartable workspace" for root in roots) == 1,
       "automatic execution and approval replay create one workspace")
    ready = await wait_for(lambda: received(admin, sid), 20)
    ok(ready and await turns(admin, sid) == before + 2,
       "wait resumes the same conversation with one structured outcome turn")
    ok(not any(e["ev"].get("role") == "user" and action_id in e["ev"].get("text", "")
               for e in await history(admin, sid)), "continuation is absent from the user-authored transcript")

    notify = await call(auth, "workspace_request", {"name": "Notify workspace", "continuation": "notify"})
    assert notify.get("status") == "awaiting_approval", notify
    # Independent work belongs to another conversation. A new user task in
    # this conversation changes its signed scope and must stale old approvals.
    independent = await admin.call("session.create", {"profile": "coder", "brain": "codex",
                                                     "title": "Independent action smoke conversation"})
    assert "__error__" not in independent, independent
    await turn(admin, independent["session_id"], "An unrelated turn can finish while approval is pending.")
    ok((await get_action(admin, notify["action_id"]))["status"] == "awaiting_approval",
       "notify mode allows another conversation to finish independent work")
    notify_before = await turns(admin, sid)
    await phone.approve(notify["approval_id"], session_id=sid)
    notified = await action_outcome(admin, notify["action_id"])
    ok(notified["status"] == "completed", "notify mode records the typed execution result")

    async def notify_delivered():
        return await turns(admin, sid) == notify_before + 1 and await received(admin, sid, count=2)

    ok(await wait_for(notify_delivered, 20), "notify mode delivers one additional structured outcome turn")

    grouped_before = await turns(admin, sid)
    await turn(admin, sid, "ACTION_WAIT First dependency + Second dependency")
    pending = (await admin.call("action.list", {"session_id": sid}))["actions"]
    dependencies = [a for a in pending if a["continuation"] == "wait" and a["status"] == "awaiting_approval"]
    assert len(dependencies) == 2 and dependencies[0]["task_id"] == dependencies[1]["task_id"], dependencies
    first, second = dependencies
    await phone.approve(first["approval_id"], session_id=sid)
    await action_outcome(admin, first["action_id"])
    await asyncio.sleep(1)
    ok(await turns(admin, sid) == grouped_before + 1, "a wait group stays suspended until all dependencies resolve")
    await phone.approve(second["approval_id"], session_id=sid)
    await action_outcome(admin, second["action_id"])
    ok(await wait_for(lambda: received(admin, sid, count=3), 20)
       and await turns(admin, sid) == grouped_before + 2, "resolved dependencies are delivered in one resumed turn")

    canceled = await call(auth, "workspace_request", {"name": "Canceled workspace", "continuation": "silent"})
    canceled_reply = await admin.call("action.cancel", {"action_id": canceled["action_id"]})
    ok(canceled_reply.get("action", {}).get("status") == "canceled"
       and not await phone.challenge(canceled["approval_id"]),
       "cancel removes a pending approval and records the reason")
    before_denied = await turns(admin, sid)
    await turn(admin, sid, "ACTION_WAIT Denied workspace")
    pending = (await admin.call("action.list", {"session_id": sid}))["actions"]
    denied = next(a for a in pending if a["status"] == "awaiting_approval" and a["continuation"] == "wait")
    await phone.approve(denied["approval_id"], session_id=sid, decision="deny")
    ok((await action_outcome(admin, denied["action_id"]))["status"] == "denied",
       "denial is terminal without creating the workspace")
    ok(await wait_for(lambda: received(admin, sid, count=4), 20)
       and await turns(admin, sid) == before_denied + 2,
       "denial resumes the dependent turn with the terminal outcome")

    # An older notify outcome held by quiet hours must not block a result the
    # bot is waiting on (the person approved local consent; nothing woke the bot).
    utc_now = datetime.now(timezone.utc)
    await admin.call("proactive.set", {"tz": "UTC", "quiet_start": (utc_now - timedelta(hours=1)).strftime("%H:%M"),
                                       "quiet_end": (utc_now + timedelta(hours=1)).strftime("%H:%M")})
    held = await call(auth, "workspace_request", {"name": "Held notify workspace", "continuation": "notify"})
    assert held.get("status") == "awaiting_approval", held
    held_before = await turns(admin, sid)
    await phone.approve(held["approval_id"], session_id=sid)
    ok((await action_outcome(admin, held["action_id"]))["status"] == "completed",
       "a notify outcome completes during quiet hours")
    await asyncio.sleep(1.5)
    ok(await turns(admin, sid) == held_before, "quiet hours hold the notify outcome")
    await turn(admin, sid, "ACTION_WAIT Awaited during quiet hours")
    pending = (await admin.call("action.list", {"session_id": sid}))["actions"]
    awaited = next(a for a in pending if a["status"] == "awaiting_approval" and a["continuation"] == "wait")
    await phone.approve(awaited["approval_id"], session_id=sid)
    await action_outcome(admin, awaited["action_id"])
    ok(await wait_for(lambda: received(admin, sid, count=5), 20),
       "an awaited result resumes the bot even behind a notify outcome held by quiet hours")
    await admin.call("proactive.set", {"tz": "America/Chicago", "quiet_start": "", "quiet_end": ""})
    ok(await wait_for(lambda: received(admin, sid, count=6), 40),
       "the held notify outcome is delivered once quiet hours end")

    reminder_before = await turns(admin, sid)
    delay = 5
    settings = await admin.call("policy.mode.set", {"mode": "Ask"})
    assert "__error__" not in settings, settings
    reminder = await call(auth, "schedule_create", {"name": "Test reminder", "kind": "reminder",
        "prompt": "A deterministic action reminder.", "delay_seconds": delay,
        "delay_from": "approval", "continuation": "silent"})
    assert reminder.get("status") == "awaiting_approval", reminder
    signed_at = time.time()
    await phone.approve(reminder["approval_id"], session_id=sid)
    scheduled = await action_outcome(admin, reminder["action_id"])
    ok(scheduled["status"] == "completed", "signed silent reminder registers without a model", scheduled)
    schedule_id = scheduled["result"]["id"]
    notification = await wait_for(lambda: next((e["data"] for e in phone.rpc.events
        if e["event"] == "notify.event" and e["data"].get("payload", {}).get("schedule_id") == schedule_id), None), 20)
    scheduled_at = (notification or {}).get("payload", {}).get("scheduled_at", 0) / 1000
    ok(notification and notification["kind"] == "reminder" and abs(scheduled_at - (signed_at + delay)) < 2,
       "relative reminder reaches the paired protocol client at the approval-relative time",
       datetime.fromtimestamp(scheduled_at, timezone.utc).isoformat() if scheduled_at else "no notification")
    ok(await turns(admin, sid) == reminder_before, "silent registration and delivery use zero extra provider turns")
    engine = await control(daemon, daemon.engine_token())
    legacy = await engine.call("schedule.list")
    ok(legacy.get("__error__", {}).get("code") == "forbidden",
       "the shared engine cannot inspect schedules outside its authenticated gateway")
    await engine.close()

    late = await call(auth, "schedule_create", {"name": "Late reminder", "kind": "reminder",
        "prompt": "This request-relative reminder is already past.", "delay_seconds": 2,
        "delay_from": "request", "continuation": "silent"})
    assert late.get("status") == "awaiting_approval", late
    await asyncio.sleep(3)
    await phone.approve(late["approval_id"], session_id=sid)
    missed = await action_outcome(admin, late["action_id"])
    ok(missed["status"] in {"expired", "failed"}
       and "Late reminder" not in json.dumps(await call(auth, "schedule_list")),
       "late approval preserves a lapsed request-relative deadline instead of rescheduling")

    await admin.call("policy.mode.set", {"mode": "Auto"})
    await verify_standing_permissions(admin, phone, auth)

    reminder_request = "Remind me in five seconds to pick up my campus ID."
    async with active_fixture_reviewer(admin, phone, ("checkin.create",),
            {("checkin.create", "schedule:exec"): {reminder_request}}):
        auto_before = await turns(admin, sid)
        await turn(admin, sid, reminder_request, new_task=True)
        records = (await admin.call("action.list", {"session_id": sid}))["actions"]
        routine = next(a for a in records if "Campus ID" in a.get("changes", {}).get("text", ""))
        succeeded = await action_outcome(admin, routine["action_id"])
        ok(not routine["approval_required"] and succeeded["status"] == "completed",
           "Auto allows an explicit one-time reminder in the authenticated user's intent")
        activity = await phone.rpc.call("security.activity", {"task_id": succeeded["task_id"], "tool": "checkin.create"})
        ok("__error__" not in activity and any(item.get("bot_id") == "exec"
               and item.get("task_id") == succeeded["task_id"] and item.get("effective_mode") == "Auto"
               for item in activity.get("decisions", [])) and '"signature"' not in json.dumps(activity),
           "the paired phone receives the actual Auto reminder task decision without signing metadata", activity)
        campus_schedule = succeeded["result"]["id"]
        delivered = await wait_for(lambda: any(e["event"] == "notify.event"
            and e["data"].get("payload", {}).get("schedule_id") == campus_schedule for e in phone.rpc.events), 15)
        ok(delivered and await turns(admin, sid) == auto_before + 1,
           "the Auto reminder reaches the paired device without an extra model turn")

        stopped = await call(auth, "workspace_request", {"name": "Stopped workspace", "continuation": "silent"})
        await admin.call("emergency.stop", {"reason": "Test cancellation"})
        terminal = await action_outcome(admin, stopped["action_id"])
        ok(terminal["status"] in {"canceled", "denied"} and not await phone.challenge(stopped["approval_id"]),
           "emergency stop withdraws an unexecuted action and its approval")
    await phone.rpc.close()
    await admin.close()


async def received(rpc, sid, count=1):
    return sum(e["ev"].get("role") == "assistant" and "Structured action outcome received." in e["ev"].get("text", "")
               for e in await history(rpc, sid)) >= count


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("jarvisd must be executable")
    daemon = Daemon(binary, "cindro-action-continuation-", fake_codex=ACTION_PROVIDER, extra_env={"JARVIS_ROLE": "server"})
    try:
        daemon.start()
        await daemon.wait_ready()
        await run(daemon)
    finally:
        daemon.stop()
        daemon.log.close()
    return finish(daemon, args.keep)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
