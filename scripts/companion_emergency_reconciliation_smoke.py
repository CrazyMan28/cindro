#!/usr/bin/env python3
"""An emergency stop must not call an uncertain durable action clean."""
import argparse
import asyncio
import os
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok


async def run(binary):
    daemon = Daemon(binary, 'companion-emergency-reconciliation-')
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        database = Path(daemon.home, '.local/share/jarvis/jarvis.db')
        with sqlite3.connect(database) as db:
            db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       ('fixture-uncertain', 'exec', 'orphan-session', '', 'fixture', 'fixture', 'hash', 1,
                        'silent', '', 'uncertain', 1, 9999999999999, 1, '{}', '{}', 'fixture'))
        stopped = await admin.call('emergency.stop', {'reason':'fixture'})
        remaining = stopped.get('report', {}).get('remaining', {})
        ok(remaining.get('unsettled_actions') is True and remaining.get('clean') is False,
           'an uncertain action keeps emergency reconciliation unconfirmed', remaining)
        with sqlite3.connect(database) as db:
            db.execute("UPDATE actions SET status='reviewed_uncertain' WHERE id='fixture-uncertain'")
        checked = await admin.call('emergency.stop', {'reason':'fixture recheck'})
        remaining = checked.get('report', {}).get('remaining', {})
        ok(remaining.get('unsettled_actions') is False and remaining.get('clean') is True,
           'the tracked-action reconciliation clears after review', remaining)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'reconciliation smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
