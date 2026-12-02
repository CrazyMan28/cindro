#!/usr/bin/env python3
"""A busy provider must distinguish an accepted queued turn from a started turn."""
import argparse
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device


async def run(binary):
    daemon = Daemon(binary, "companion-queue-", extra_env={"FAKE_CODEX_DELAY": "5"})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        opened = await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Queue status"})
        sid = opened.get("session_id", "")
        ok(bool(sid), "create test conversation", opened)
        first = await admin.call("session.send", {"session_id": sid, "text": "First task"})
        second = await admin.call("session.send", {"session_id": sid, "text": "Follow-up"})
        ok(first.get("disposition") == "started", "first turn actually starts", first)
        ok(second.get("disposition") == "queued", "busy follow-up is explicitly queued", second)
        third = await admin.call("session.send", {"session_id": sid, "text": "Another follow-up"})
        ok("__error__" in third, "a second queued user turn does not overwrite the first", third)
        other = await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Phone status"})
        other_id = other.get("session_id", "")
        phone, _, _, _ = await pair_device(daemon, admin, "queue-phone")
        await admin.call("session.send", {"session_id": other_id, "text": "Another task"})
        phone_send = await phone.call("session.send", {"session_id": other_id, "text": "Phone follow-up"})
        ok(phone_send.get("disposition") == "queued", "phone also receives the queued disposition", phone_send)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"smoke raised {type(exc).__name__}: {exc}")
    return finish(daemon, False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit("pass --jarvisd PATH")
    raise SystemExit(asyncio.run(run(binary)))
