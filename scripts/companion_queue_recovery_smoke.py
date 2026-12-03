#!/usr/bin/env python3
"""A failed restart delivery must not discard a durably queued user turn."""
import argparse
import asyncio
import os
from pathlib import Path
import signal
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for


async def run(binary):
    daemon = Daemon(binary, "companion-recovery-", extra_env={"FAKE_CODEX_DELAY": "15"})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        sid = (await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Recovery"}))["session_id"]
        await admin.call("session.send", {"session_id": sid, "text": "Long task"})
        queued = await admin.call("session.send", {"session_id": sid, "text": "Recover this follow-up"})
        ok(queued.get("disposition") == "queued", "follow-up accepted into the queue", queued)
        team_db = Path(daemon.home, ".local/share/jarvis/team.db")

        def held():
            with sqlite3.connect(team_db) as db:
                return db.execute("SELECT count(*) FROM held WHERE kind='pending_turn' AND key=?", (sid,)).fetchone()[0] == 1

        ok(bool(await wait_for(held, 8)), "queued turn reached durable storage")
        hook = await admin.call("hooks.add", {"event": "UserPromptSubmit", "command": "exit 2", "timeout": 5})
        check = await admin.call("hooks.test", {"event": "UserPromptSubmit"})
        ok(hook.get("ok") is True and check.get("blocked") is True, "test hook blocks delivery", check)
        if not check.get("blocked"):
            return finish(daemon, False)
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(timeout=10)
        daemon.start()
        await daemon.wait_ready()
        await asyncio.sleep(5)
        preserved = held()
        ok(preserved, "failed restart delivery remains in durable storage")
        admin = await control(daemon)
        removed = await admin.call("hooks.remove", {"event": "UserPromptSubmit", "index": 0})
        ok(removed.get("ok") is True, "remove the temporary blocking hook", removed)
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)

        async def replayed_once():
            history = await admin.call("session.history", {"session_id": sid, "since_seq": -1})
            events = [e.get("ev", {}) for e in history.get("events", [])]
            return sum(e.get("role") == "user" and e.get("text") == "Recover this follow-up" for e in events) == 1

        ok(bool(await wait_for(replayed_once, 10)), "preserved turn is delivered once after the blocker is removed")
        ok(not held(), "successful restart delivery clears the held record")
        intent = await admin.call("intent.get", {"session_id":sid})
        ok(intent.get("trigger") == "user" and intent.get("objective") == "Recover this follow-up",
           "restart delivery preserves verified user provenance", intent)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"recovery smoke raised {type(exc).__name__}: {exc}")
    return finish(daemon, False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit("pass --jarvisd PATH")
    raise SystemExit(asyncio.run(run(binary)))
