#!/usr/bin/env python3
"""Interrupted companion replies are reported once without provider replay."""
import argparse
import asyncio
import json
from pathlib import Path
import sqlite3
import sys
import time

from smoke_lib import Daemon, control, find_jarvisd, finish, ok


async def run(binary):
    daemon = Daemon(binary, 'companion-conversation-recovery-')
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        session = (await admin.call('session.create', {'profile':'coder', 'brain':'codex', 'title':'Recovery'}))['session_id']
        daemon.stop()
        db_path = Path(daemon.home, '.local/share/jarvis/jarvis.db')
        now = int(time.time() * 1000)
        event = {'kind':'message', 'role':'user', 'text':'What do you think?', 'message_id':'fixture-request'}
        # Inject only the persisted state: no provider was actually contacted.
        with sqlite3.connect(db_path) as db:
            seq = db.execute('SELECT COALESCE(MAX(seq), -1)+1 FROM events WHERE session_id=?', (session,)).fetchone()[0]
            db.execute('INSERT INTO events(session_id,seq,json,ts,message_id) VALUES(?,?,?,?,?)',
                       (session, seq, json.dumps(event), now, 'fixture-request'))
            db.execute('INSERT INTO companion_turns(session_id,request_id,author,proof,state,user_seq,created) VALUES(?,?,?,?,?,?,?)',
                       (session, 'fixture-request', 'admin', 'fixture-proof', 'running', seq, now))
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        history = (await admin.call('session.history', {'session_id':session, 'since_seq':-1})).get('events', [])
        notices = [row.get('ev', {}) for row in history if row.get('ev', {}).get('source') == 'companion_conversation']
        with sqlite3.connect(db_path) as db:
            state = db.execute('SELECT state FROM companion_turns WHERE session_id=?', (session,)).fetchone()[0]
        turns = Path(daemon.home, '.codex_turns')
        ok(len(notices) == 1 and notices[0].get('recovery_state') == 'interrupted' and state == 'interrupted' and not turns.exists(),
           'restart records one unconfirmed-reply notice without replaying inference', (notices, state))
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        history = (await admin.call('session.history', {'session_id':session, 'since_seq':-1})).get('events', [])
        notices = [row.get('ev', {}) for row in history if row.get('ev', {}).get('source') == 'companion_conversation']
        ok(len(notices) == 1 and not turns.exists(), 'repeated restart does not duplicate the notice or invoke a provider', notices)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'companion recovery smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
