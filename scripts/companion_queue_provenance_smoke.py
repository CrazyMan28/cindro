#!/usr/bin/env python3
"""Signed queued turns must reject tampering and revoked device authors."""
import argparse
import asyncio
import base64
import json
import os
from pathlib import Path
import signal
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device

async def run(binary):
    daemon = Daemon(binary, 'companion-queue-proof-', extra_env={'FAKE_CODEX_DELAY':'15'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        phone, device_id, _, _ = await pair_device(daemon, admin, 'proof-phone')
        ids = []
        for title in ('tamper', 'revoked', 'stripped', 'image'):
            sid = (await admin.call('session.create', {'profile':'coder', 'brain':'codex', 'title':title}))['session_id']
            await admin.call('session.send', {'session_id':sid, 'text':'Long task'})
            ids.append(sid)
        queued_a = await admin.call('session.send', {'session_id':ids[0], 'text':'Original follow-up'})
        queued_b = await phone.call('session.send', {'session_id':ids[1], 'text':'Phone follow-up'})
        queued_c = await admin.call('session.send', {'session_id':ids[2], 'text':'Signed follow-up'})
        queued_d = await admin.call('session.send', {'session_id':ids[3], 'text':'Image follow-up',
            'images':[{'mime':'image/png', 'b64':base64.b64encode(b'original-image').decode()}]})
        db_path = Path(daemon.home, '.local/share/jarvis/team.db')
        with sqlite3.connect(db_path) as db:
            rows = dict(db.execute("SELECT key,value FROM held WHERE kind='pending_turn' AND key IN (?,?,?,?)", ids))
        a, b, c, d = (json.loads(rows[sid]) for sid in ids)
        ok(queued_a.get('disposition') == queued_b.get('disposition') == queued_c.get('disposition') == queued_d.get('disposition') == 'queued' and all(x.get('proof') for x in (a,b,c,d)) and len(d.get('image_sha256', [])) == 1,
           'queued user turns carry signed provenance')
        revoked = await admin.call('devices.revoke', {'id':device_id})
        ok(revoked.get('ok') is True, 'paired author can be revoked', revoked)
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(timeout=10)
        a['text'] = 'Tampered follow-up'
        c['text'] = 'Stripped follow-up'
        Path(d['images'][0]).write_bytes(b'changed-image')
        for key in ('author', 'proof', 'proof_version', 'session_id'):
            c.pop(key, None)
        with sqlite3.connect(db_path) as db:
            db.execute("UPDATE held SET value=? WHERE kind='pending_turn' AND key=?", (json.dumps(a), ids[0]))
            db.execute("UPDATE held SET value=? WHERE kind='pending_turn' AND key=?", (json.dumps(c, sort_keys=True, separators=(',', ':'), ensure_ascii=False), ids[2]))
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        await asyncio.sleep(6)
        with sqlite3.connect(db_path) as db:
            held = dict(db.execute("SELECT key,value FROM held WHERE kind='pending_turn' AND key IN (?,?,?,?)", ids))
        histories = [(await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', []) for sid in ids]
        texts = [[e.get('ev', {}).get('text') for e in events] for events in histories]
        ok(all(sid in held for sid in ids) and 'Tampered follow-up' not in texts[0] and 'Phone follow-up' not in texts[1] and 'Stripped follow-up' not in texts[2] and 'Image follow-up' not in texts[3],
           'tampered, revoked, unsigned and changed-image entries remain held and do not execute', (list(held), texts))
        ok(all(sum(e.get('ev', {}).get('source') == 'queue_recovery' for e in events) == 1 for events in histories),
           'each blocked queued message has a visible recovery notice')
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        await asyncio.sleep(5)
        repeated = [(await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', []) for sid in ids]
        ok(all(sum(e.get('ev', {}).get('source') == 'queue_recovery' for e in events) == 1 for events in repeated),
           'restarting again does not duplicate the recovery notices')
        canceled = []
        for sid in ids:
            pending = await admin.call('session.pending.get', {'session_id':sid})
            canceled.append(await admin.call('session.pending.cancel', {'session_id':sid, 'token':pending.get('token', '')}))
        with sqlite3.connect(db_path) as db:
            count = db.execute("SELECT count(*) FROM held WHERE kind='pending_turn' AND key IN (?,?,?,?)", ids).fetchone()[0]
        ok(all('__error__' not in result for result in canceled) and count == 0,
           'the user can cancel blocked queued entries', canceled)
        phone2, device2, _, _ = await pair_device(daemon, admin, 'live-proof-phone')
        live_sid = (await admin.call('session.create', {'profile':'coder', 'brain':'codex', 'title':'Live revoke'}))['session_id']
        await admin.call('session.send', {'session_id':live_sid, 'text':'Long task'})
        live_queued = await phone2.call('session.send', {'session_id':live_sid, 'text':'Revoked live follow-up'})
        await admin.call('devices.revoke', {'id':device2})
        await asyncio.sleep(17)
        history = (await admin.call('session.history', {'session_id':live_sid, 'since_seq':-1})).get('events', [])
        with sqlite3.connect(db_path) as db:
            retained = db.execute("SELECT count(*) FROM held WHERE kind='pending_turn' AND key=?", (live_sid,)).fetchone()[0]
        ok(live_queued.get('disposition') == 'queued' and retained == 1 and
           not any(e.get('ev', {}).get('text') == 'Revoked live follow-up' for e in history),
           'revoked author is also blocked at a live handoff')
        pending = await admin.call('session.pending.get', {'session_id':live_sid})
        await admin.call('session.pending.cancel', {'session_id':live_sid, 'token':pending.get('token', '')})
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'queued provenance smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
