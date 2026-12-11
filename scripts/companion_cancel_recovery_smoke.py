#!/usr/bin/env python3
"""A user can cancel a saved queued turn before restart recovery dispatches it."""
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
    daemon = Daemon(binary, "companion-cancel-recovery-", extra_env={"FAKE_CODEX_DELAY": "15"})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        sid = (await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Recovery stop"}))["session_id"]
        await admin.call("session.send", {"session_id": sid, "text": "Long task"})
        queued = await admin.call("session.send", {"session_id": sid, "text": "Do not replay"})
        ok(queued.get("disposition") == "queued", "follow-up queued", queued)
        db_path = Path(daemon.home, ".local/share/jarvis/team.db")

        def held():
            with sqlite3.connect(db_path) as db:
                return db.execute("SELECT count(*) FROM held WHERE kind='pending_turn' AND key=?", (sid,)).fetchone()[0] == 1

        ok(bool(await wait_for(held, 8)), "follow-up saved before crash")
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(timeout=10)
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        stopped = await admin.call("session.cancel", {"session_id": sid})
        ok("__error__" not in stopped, "cancel saved work before restart dispatch", stopped)
        await asyncio.sleep(4)
        history = await admin.call("session.history", {"session_id": sid, "since_seq": -1})
        events = [e.get("ev", {}) for e in history.get("events", [])]
        ok(not held() and not any(e.get("text") == "Do not replay" for e in events),
           "canceled work is removed and never replayed")
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"cancellation recovery smoke raised {type(exc).__name__}: {exc}")
    return finish(daemon, False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit("pass --jarvisd PATH")
    raise SystemExit(asyncio.run(run(binary)))
