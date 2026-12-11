#!/usr/bin/env python3
"""A queued turn rejected at a live execution boundary remains recoverable."""
import argparse
import asyncio
import os
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for


async def run(binary):
    daemon = Daemon(binary, "companion-delivery-", extra_env={"FAKE_CODEX_DELAY": "6"})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        sid = (await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Queue delivery"}))["session_id"]
        await admin.call("session.send", {"session_id": sid, "text": "Long task"})
        queued = await admin.call("session.send", {"session_id": sid, "text": "Keep this follow-up"})
        ok(queued.get("disposition") == "queued", "follow-up queued", queued)
        db_path = Path(daemon.home, ".local/share/jarvis/team.db")

        def held():
            with sqlite3.connect(db_path) as db:
                return db.execute("SELECT count(*) FROM held WHERE kind='pending_turn' AND key=?", (sid,)).fetchone()[0] == 1

        ok(bool(await wait_for(held, 5)), "follow-up saved")
        hook = await admin.call("hooks.add", {"event": "UserPromptSubmit", "command": "exit 2", "timeout": 5})
        check = await admin.call("hooks.test", {"event": "UserPromptSubmit"})
        ok(hook.get("ok") is True and check.get("blocked") is True, "test hook blocks delivery", check)
        if check.get("blocked"):
            await asyncio.sleep(8)
            ok(held(), "failed live dispatch remains saved")
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"delivery smoke raised {type(exc).__name__}: {exc}")
    return finish(daemon, False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit("pass --jarvisd PATH")
    raise SystemExit(asyncio.run(run(binary)))
