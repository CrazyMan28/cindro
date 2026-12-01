#!/usr/bin/env python3
"""Create and sign a reminder, then wait for Core to deliver it over its device socket."""

import argparse
import asyncio
from datetime import datetime
import json
from pathlib import Path
import time

from native_capabilities_smoke import action_outcome, call
from onboarding_smoke import FIXTURE, history, start, until
from smoke_lib import Daemon, approval_phone, control, find_jarvisd, finish, ok, pair_device, wait_for


CLOCK_PROBE = "What zone does Core see for this clock probe?"
CLOCK_FIXTURE = FIXTURE.replace(
    '        emit(id=rid, result=result)',
    '        if "clock probe?" in text:\n'
    '            import os\n'
    '            clock = next((line for line in text.splitlines() if line.startswith("[Cindro Core clock")), "")\n'
    '            Path(os.environ["HOME"], "core-clock-probe.txt").write_text(clock)\n'
    '            response = "The clock check ran."\n'
    '        emit(id=rid, result=result)',
).replace(
    'assert data.get("sandbox") == "read-only", data',
    'assert data.get("sandbox") in ("read-only", "workspace-write"), data',
)


async def check_delivery(daemon, model, delay):
    desktop = await control(daemon)
    await desktop.call("policy.mode.set", {"mode": "Auto"})
    prefs = await desktop.call("proactive.get")
    ok(prefs.get("tz") == "", "a legacy server-default UTC setting gives way to paired device time")
    quiet = await desktop.call("proactive.set", {"quiet_start": "", "quiet_end": ""})
    assert quiet.get("quiet_start") == quiet.get("quiet_end") == "", quiet
    state = await start(desktop, False)
    sid = state["session_id"]
    await until(lambda: desktop.call("onboarding.get"), lambda s: not s.get("busy"), timeout=60)
    await desktop.call("onboarding.finish")
    phone = await approval_phone(daemon, desktop, "reminder-phone")
    await desktop.call("session.subscribe", {"session_ids": [sid]})

    def recent_finals():
        return [e for e in desktop.session_events(sid) if e["ev"].get("kind") in ("final", "error")]

    before = len(recent_finals())
    assert (await phone.rpc.call("session.send", {"session_id": sid, "text": CLOCK_PROBE,
                                                "time_zone": "America/Chicago"})).get("accepted")
    assert await wait_for(lambda: len(recent_finals()) > before, 35), "clock probe did not finish"
    transcript = await history(desktop, sid)
    observed = Path(daemon.home, "core-clock-probe.txt")
    guidance = observed.read_text() if observed.is_file() else ""
    ok("[Cindro Core clock for this turn]" in guidance and "America/Chicago" in guidance,
       "the provider sees a fresh Core clock and the phone's IANA zone", guidance)
    ok(any(event["ev"].get("role") == "user" and event["ev"].get("text") == CLOCK_PROBE for event in transcript),
       "provider time guidance does not alter the persisted user message")

    auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
    clock = await call(auth, "time_now")
    ok(clock["time_zone"] == "America/Chicago" and abs(clock["unix_ms"] - int(time.time() * 1000)) < 5000,
       "clock tool returns the same local zone and the running Core's actual clock", clock)
    ok(datetime.fromisoformat(clock["local_time"]) == datetime.fromisoformat(clock["utc_time"]),
       "local time and UTC identify the same instant")
    assert (await desktop.call("proactive.set", {"tz": "America/Denver"})).get("tz") == "America/Denver"
    ok((await call(auth, "time_now"))["time_zone"] == "America/Denver",
       "an explicitly chosen time zone takes precedence over the device hint")
    assert (await desktop.call("proactive.set", {"tz": ""})).get("tz") == ""
    past = {"name": "Past reminder", "when": "once 1970-01-01T00:00:00Z", "prompt": "Stretch your shoulders."}
    rejected = await call(auth, "schedule_reminder", past)
    ok(isinstance(rejected, str) and "future" in rejected.lower(), "past times are rejected before approval", rejected)
    ok(not (await phone.rpc.call("approval.pending")).get("approvals"), "the past time produced no approval")

    seconds = f"in {delay} seconds" if delay != 300 else "in 5 minutes"
    message = "Stretch your shoulders."
    name = "Stretch break"
    laptop, _, _, laptop_key = await pair_device(daemon, desktop, "reminder-laptop",
                                                 {"kind": "laptop", "platform": "windows"}, role="client")
    requested = int(time.time() * 1000)
    if model:
        assert "__error__" not in await desktop.call("policy.mode.set", {"mode": "Ask"})
        picked = await desktop.call("session.switch_brain", {"session_id": sid, "brain": "api", "model": model})
        assert picked.get("ok"), picked
        request = f'Remind me {seconds}. Call it "{name}" and make the reminder say "{message}"'
        before = len(recent_finals())
        assert (await phone.rpc.call("session.send", {"session_id": sid, "text": request,
                                                     "time_zone": "America/Chicago"})).get("accepted")

        async def pending_reminders():
            actions = await desktop.call("action.list", {"session_id": sid})
            return [action for action in actions.get("actions", [])
                    if action.get("operation") == "checkin.create" and action.get("status") == "awaiting_approval"]

        async def proposal():
            pending = await pending_reminders()
            if not pending and len(recent_finals()) > before:
                # The provider final is received on a different socket than the
                # pending response. Refresh once after the observed final.
                pending = await pending_reminders()
                if not pending:
                    raise AssertionError("the real model finished without requesting a reminder approval")
            return pending

        pending = await wait_for(proposal, 600, 0.4)
        assert pending, "the real model did not request a reminder approval"
        pending = pending[0]
    else:
        pending = await call(auth, "schedule_reminder", {"name": name, "when": seconds, "prompt": message})
        assert pending.get("status") == "awaiting_approval", pending
    proposed = int(time.time() * 1000)
    ok(not (await call(auth, "schedule_list"))["schedules"], "a pending request has not installed a reminder")
    await asyncio.sleep(1.2)  # a wait for approval must not move the requested deadline
    response = await phone.approve(pending["approval_id"], session_id=sid)
    assert "__error__" not in response, response
    completed = await action_outcome(desktop, pending["action_id"])
    assert completed["status"] == "completed", completed
    schedule_id = completed["result"]["id"]

    async def reminder_rows():
        return [s for s in (await desktop.call("schedule.list"))["schedules"]
                if s["kind"] in {"reminder", "native_reminder"}]

    schedules = await wait_for(reminder_rows, 15)
    assert schedules and len(schedules) == 1 and schedules[0]["id"] == schedule_id, schedules
    row = schedules[0]
    at = row["next_run"]
    ok(row["prompt"] == message and row["name"] == name and row["tz"] == "America/Chicago" and row["bot_id"] == "exec",
       "signed approval automatically persists the authorized reminder and local zone", row)
    ok(requested + delay * 1000 <= at <= proposed + delay * 1000,
       "deadline was anchored before approval, using Core's clock")

    def delivered(rpc):
        return [ev["data"] for ev in rpc.events if ev.get("event") == "notify.event" and
                ev["data"].get("payload", {}).get("schedule_id") == row["id"]]

    deadline = max(0, at / 1000 - time.time()) + 40
    assert await wait_for(lambda: delivered(phone.rpc), deadline, 0.2), "no phone notification after the schedule became due"
    assert await wait_for(lambda: delivered(laptop), 10), "no laptop notification"
    assert await wait_for(lambda: delivered(desktop), 10), "no local desktop notification"
    notification = delivered(phone.rpc)[0]
    ok(len(delivered(phone.rpc)) == 1 and delivered(laptop) == [notification] and delivered(desktop) == [notification],
       "one actual due notification reaches the phone, paired laptop and local desktop", notification)
    ok(notification["created"] >= at and notification["payload"]["session_id"] == sid and
       notification["body"] == message, "delivery occurred at the approved deadline and carries the approved text and conversation link")
    ok(any(event["ev"].get("role") == "assistant" and event["ev"].get("source") == "reminder" and
           event["ev"].get("text") == f"Reminder: {message}"
           for event in await history(desktop, sid)), "the reminder text persists in the originating conversation")
    ok(not (await reminder_rows())[0]["enabled"], "the one-off reminder is disabled after firing")

    await laptop.close()
    assert (await phone.rpc.call("notify.ack", {"id": notification["id"]})).get("ok")
    laptop, _, _, _ = await pair_device(daemon, desktop, "reminder-laptop", sk=laptop_key)
    replay = await wait_for(lambda: delivered(laptop), 10)
    ok(bool(replay) and replay[0]["id"] == notification["id"],
       "a reconnecting laptop can still receive the same reminder after phone acknowledgement")

    late = await call(auth, "schedule_reminder", {"name": "Expired reminder", "when": "in 2 seconds",
                                                  "prompt": "Stretch again."})
    assert late.get("status") == "awaiting_approval", late
    await asyncio.sleep(2.2)
    assert "__error__" not in await phone.approve(late["approval_id"], session_id=sid)
    failed = await action_outcome(desktop, late["action_id"])
    ok(failed["status"] == "failed" and "future" in failed.get("error", "").lower() and len(await reminder_rows()) == 1,
       "an approval after the deadline reports failure without creating a past reminder", failed["status"])
    await laptop.close()
    await phone.rpc.close()
    await desktop.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--model", help="Exercise a real Ollama model through the standing conversation")
    parser.add_argument("--delay", type=int, help="Wait for an actual scheduled delivery, in seconds")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("provide a built jarvisd")
    delay = args.delay or (300 if args.model else 12)
    if delay < 3:
        parser.error("use a positive delay long enough to sign the request")
    daemon = Daemon(binary, "cindro-reminders-", CLOCK_FIXTURE, extra_env={"TZ": "UTC"})
    (Path(daemon.cfg) / "proactive.json").write_text(json.dumps({"tz": "UTC"}))

    async def run():
        daemon.start()
        await daemon.wait_ready()
        await check_delivery(daemon, args.model, delay)

    try:
        asyncio.run(run())
    except Exception as exc:
        ok(False, "live reminder workflow", repr(exc))
    raise SystemExit(finish(daemon, args.keep))


if __name__ == "__main__":
    main()
