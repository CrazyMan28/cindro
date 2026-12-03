"""Shared live reminder setup for the native Windows and Android UI smokes."""

from __future__ import annotations

import json

from chat_widgets_smoke import mcp
from onboarding_smoke import turn, until

REMINDER_TITLE = "Cindro action UI reminder"
REMINDER_BODY = "The approved reminder was delivered by Core."


async def native_result(admin, session_id, name, arguments):
    auth = await admin.call("mcp.gateway.token", {"session_id": session_id})
    assert "__error__" not in auth, auth
    status, response = await mcp(auth, "tools/call", {"name": f"native__{name}", "arguments": arguments})
    tool = response.get("result", {})
    assert status == 200 and not tool.get("isError"), response
    return json.loads(tool["content"][0]["text"])


async def request_reminder(admin, session_id):
    # Run reliably on CI at any hour and exercise a genuine signed escalation.
    policy = await admin.call("policy.mode.set", {"mode": "Ask"})
    prefs = await admin.call("proactive.set", {"tz": "UTC", "quiet_start": "", "quiet_end": ""})
    assert "__error__" not in policy and "__error__" not in prefs, (policy, prefs)
    # A standing chat alone is not a user task. Establish the real request
    # before proposing the action; approval must never create/rebind its task.
    events = await turn(admin, session_id,
        f"Create a reminder named '{REMINDER_TITLE}' that delivers '{REMINDER_BODY}' "
        "eight seconds after I approve it, using UTC.", new_task=True)
    assert any(row["ev"]["kind"] == "final" for row in events), events
    assert not any(row["ev"]["kind"] == "error" for row in events), events
    intent = await admin.call("intent.get", {"session_id": session_id})
    assert intent.get("intent_id") and intent.get("signature_valid") and intent.get("authorization_active"), intent
    assert intent.get("trigger") == "user", intent
    action = await native_result(admin, session_id, "schedule_create", {
        "name": REMINDER_TITLE,
        "prompt": REMINDER_BODY,
        "kind": "reminder",
        "delay_seconds": 8,
        "delay_from": "approval",
        "continuation": "silent",
    })
    assert action["status"] == "awaiting_approval" and action["continuation"] == "silent", action
    assert action["action_id"] and action["approval_id"], action
    assert action.get("task_id") == intent["intent_id"], action
    schedules = await admin.call("checkin.list")
    assert all(row.get("name") != REMINDER_TITLE for row in schedules["checkins"]), schedules
    return action


async def sign_reminder(admin, signer, session_id, action):
    # The same challenge/proof is verified by the real daemon. CI uses a second
    # paired test device because the emulator has no hardware-backed enrollment.
    intent = await admin.call("intent.get", {"session_id": session_id})
    assert action.get("task_id") and intent.get("intent_id") == action["task_id"], (intent, action)
    assert intent.get("signature_valid") and intent.get("authorization_active"), intent
    accepted = await signer.approve(action["approval_id"], session_id=session_id)
    assert "__error__" not in accepted, accepted
    updated = await until(
        lambda: admin.call("action.get", {"action_id": action["action_id"]}),
        lambda reply: reply.get("action", {}).get("status") in {
            "completed", "denied", "expired", "canceled", "failed", "uncertain",
        },
    )
    final = updated["action"]
    assert final["status"] == "completed" and final["result"]["id"], final
    return final
