"""Shared live reminder setup for the native Windows and Android UI smokes."""

from __future__ import annotations

import json

from chat_widgets_smoke import mcp
from onboarding_smoke import until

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
    schedules = await admin.call("checkin.list")
    assert all(row.get("name") != REMINDER_TITLE for row in schedules["checkins"]), schedules
    return action


async def sign_reminder(admin, signer, session_id, action):
    # The same challenge/proof is verified by the real daemon. CI uses a second
    # paired test device because the emulator has no hardware-backed enrollment.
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
