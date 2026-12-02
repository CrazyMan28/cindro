#!/usr/bin/env python3
"""An interrupted queued dispatch must not silently replay an uncertain turn."""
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
    daemon = Daemon(binary, "companion-dispatch-crash-", extra_env={"FAKE_CODEX_DELAY": "5"})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        sid = (await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Dispatch crash"}))["session_id"]
        await admin.call("session.send", {"session_id": sid, "text": "Start first"})
        queued = await admin.call("session.send", {"session_id": sid, "text": "Uncertain follow-up"})
        ok(queued.get("disposition") == "queued", "follow-up queued", queued)
        team_db = Path(daemon.home, ".local/share/jarvis/team.db")

        def held():
            with sqlite3.connect(team_db) as db:
                return db.execute("SELECT count(*) FROM held WHERE kind='pending_turn' AND key=?", (sid,)).fetchone()[0] == 1

        async def in_gap():
            history = await admin.call("session.history", {"session_id": sid, "since_seq": -1})
            events = [entry.get("ev", {}) for entry in history.get("events", [])]
            return held() and any(e.get("role") == "user" and e.get("text") == "Uncertain follow-up" for e in events)

        reached = bool(await wait_for(in_gap, 12, step=0.02))
        ok(reached, "caught the persisted-message/held-record crash window")
        if not reached:
            return finish(daemon, False)
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(timeout=10)
        daemon.start()
        await daemon.wait_ready()
        await asyncio.sleep(5)
        admin = await control(daemon)
        history = await admin.call("session.history", {"session_id": sid, "since_seq": -1})
        events = [entry.get("ev", {}) for entry in history.get("events", [])]
        count = sum(e.get("role") == "user" and e.get("text") == "Uncertain follow-up" for e in events)
        warning = any(e.get("kind") == "error" and "may have started" in e.get("message", "") for e in events)
        ok(count == 1 and warning, "uncertain dispatch is surfaced without replay", {"copies": count, "warning": warning})
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"dispatch crash smoke raised {type(exc).__name__}: {exc}")
    return finish(daemon, False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit("pass --jarvisd PATH")
    raise SystemExit(asyncio.run(run(binary)))
