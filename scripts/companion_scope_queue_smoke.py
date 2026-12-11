#!/usr/bin/env python3
"""Queued scope and browser metadata remain signed through the upstream merge."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import signal
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for


async def run(binary):
    daemon = Daemon(binary, 'companion-scope-queue-', extra_env={'FAKE_CODEX_DELAY': '15'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        phone, _, _, _ = await pair_device(daemon, admin, 'scope-phone')
        ids = []
        for title in ('valid phone scope', 'tampered phone scope', 'tampered browser'):
            sid = (await admin.call('session.create', {'profile':'coder', 'brain':'codex', 'title':title}))['session_id']
            await admin.call('session.send', {'session_id':sid, 'text':'Long running task'})
            ids.append(sid)
        valid = await phone.call('session.send', {'session_id':ids[0], 'text':'Valid replacement', 'replace_task_scope':True})
        scope = await phone.call('session.send', {'session_id':ids[1], 'text':'Tampered replacement', 'replace_task_scope':True})
        browser = await admin.call('session.send', {'session_id':ids[2], 'text':'Browser follow-up',
                                                     'browser_context':{'title':'Trusted display label','url':'https://example.org/'}})
        team_db = Path(daemon.home, '.local/share/jarvis/team.db')
        with sqlite3.connect(team_db) as db:
            rows = dict(db.execute("SELECT key,value FROM held WHERE kind='pending_turn' AND key IN (?,?,?)", ids))
        a, b, c = (json.loads(rows[sid]) for sid in ids)
        ok(all(x.get('disposition') == 'queued' for x in (valid, scope, browser)) and
           a.get('replace_task_scope') is True and b.get('replace_task_scope') is True and
           c.get('browser_context', {}).get('title') == 'Trusted display label',
           'queued phone scope and browser metadata are saved with the signed turn')
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(timeout=10)
        b['replace_task_scope'] = False
        c['browser_context']['title'] = 'Tampered external context'
        with sqlite3.connect(team_db) as db:
            for sid, data in ((ids[1], b), (ids[2], c)):
                db.execute("UPDATE held SET value=? WHERE kind='pending_turn' AND key=?",
                           (json.dumps(data, sort_keys=True, separators=(',', ':'), ensure_ascii=False), sid))
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        async def valid_delivered():
            history = await admin.call('session.history', {'session_id':ids[0], 'since_seq':-1})
            return any(e.get('ev', {}).get('text') == 'Valid replacement' for e in history.get('events', []))
        ok(bool(await wait_for(valid_delivered, 12)), 'an intact signed scope change survives restart and is delivered')
        intent = await admin.call('intent.get', {'session_id':ids[0]})
        ok(intent.get('trigger') == 'user' and intent.get('objective') == 'Valid replacement',
           'the delivered phone message retains its authenticated user intent', intent)
        await asyncio.sleep(1)
        statuses = [await admin.call('session.pending.get', {'session_id':sid}) for sid in ids[1:]]
        ok(all(s.get('pending') is True and s.get('state') == 'unverified' for s in statuses),
           'tampering with either scope or browser metadata prevents delivery', statuses)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'scope queue smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
