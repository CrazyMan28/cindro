#!/usr/bin/env python3
"""A tool-loop hard stop must preserve a user turn already queued behind it."""
import argparse
import asyncio
import os
import shlex
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, FAKE_CODEX_APP_SERVER, control, find_jarvisd, finish, ok, wait_for

LOOP_COMPLETE = r'''
def complete(turn, number, stopped):
    global active
    if stopped.wait(2 if number == 1 else 0.1):
        return
    if number == 1:
        for i in range(5):
            item = {"id": str(i), "type": "mcpToolCall", "server": "fixture",
                    "tool": "fixture_tool", "arguments": {}, "status": "inProgress"}
            emit(method="item/started", params={"threadId": thread_id, "turnId": turn, "item": item})
            item = dict(item, status="completed", result={"content": [{"type":"text", "text":"unchanged"}]})
            emit(method="item/completed", params={"threadId": thread_id, "turnId": turn, "item": item})
        stopped.wait(10)
        return
    with state_lock:
        if active != (turn, stopped) or stopped.is_set():
            return
        emit(method="item/completed", params={"threadId": thread_id, "turnId": turn,
             "item": {"type": "agentMessage", "id": "reply", "text": "Resumed."}})
        emit(method="turn/completed", params={"threadId": thread_id,
             "turn": {"id": turn, "status": "completed"}})
        active = None

'''
_before, _rest = FAKE_CODEX_APP_SERVER.split('def complete(turn, number, stopped):', 1)
_old, _after = _rest.split('for line in sys.stdin:', 1)
LOOP_PROVIDER = '#!/bin/sh\nexec python3 -u -c ' + shlex.quote(_before + LOOP_COMPLETE + 'for line in sys.stdin:' + _after) + '\n'


async def run(binary):
    daemon = Daemon(binary, "companion-guardrail-", fake_codex=LOOP_PROVIDER)
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        opened = await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Loop"})
        sid = opened.get("session_id", "")
        first = await admin.call("session.send", {"session_id": sid, "text": "Start the task"})
        queued = await admin.call("session.send", {"session_id": sid, "text": "Please preserve this follow-up"})
        ok(first.get("disposition") == "started" and queued.get("disposition") == "queued", "follow-up was queued", (first, queued))

        async def observed():
            reply = await admin.call("session.history", {"session_id": sid, "since_seq": -1})
            events = [entry.get("ev", {}) for entry in reply.get("events", [])]
            stopped = any(e.get("kind") == "error" and "Tool loop guard" in e.get("message", "") for e in events)
            guard = next((i for i, e in enumerate(events) if e.get("role") == "user" and
                          e.get("text", "").startswith("[TOOL LOOP GUARDRAIL]")), -1)
            followup = next((i for i, e in enumerate(events) if e.get("role") == "user" and
                             e.get("text") == "Please preserve this follow-up"), -1)
            return stopped and guard >= 0 and followup > guard

        ok(bool(await wait_for(observed, 25)), "safety follow-up precedes the preserved user message")
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"smoke raised {type(exc).__name__}: {exc}")
    daemon.stop()
    # A user stop must still discard both the queued turn and any guardrail.
    stopped_daemon = Daemon(binary, "companion-guardrail-stop-", fake_codex=LOOP_PROVIDER)
    stopped_daemon.start()
    try:
        await stopped_daemon.wait_ready()
        admin = await control(stopped_daemon)
        sid = (await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Stop"}))["session_id"]
        await admin.call("session.send", {"session_id": sid, "text": "Start"})
        await admin.call("session.send", {"session_id": sid, "text": "Must not run"})
        stopped = await admin.call("session.cancel", {"session_id": sid})
        await asyncio.sleep(3)
        reply = await admin.call("session.history", {"session_id": sid, "since_seq": -1})
        events = [entry.get("ev", {}) for entry in reply.get("events", [])]
        ok("__error__" not in stopped and not any(e.get("text") == "Must not run" or
           e.get("text", "").startswith("[TOOL LOOP GUARDRAIL]") for e in events),
           "user cancellation prevents both queued work and safety follow-up")
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"cancellation smoke raised {type(exc).__name__}: {exc}")
    shutil.rmtree(daemon.home, ignore_errors=True)
    return finish(stopped_daemon, False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit("pass --jarvisd PATH")
    raise SystemExit(asyncio.run(run(binary)))
