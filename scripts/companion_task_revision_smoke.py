#!/usr/bin/env python3
"""Task corrections are saved once, attributed, and delivered to the right worker."""
import argparse
import asyncio
import os
from pathlib import Path
import shlex
import sqlite3
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, FAKE_CODEX_APP_SERVER, control, find_jarvisd, finish, ok, pair_device, wait_for

CAPTURE_SERVER = FAKE_CODEX_APP_SERVER.replace(
    '    elif method == "turn/start":\n',
    '    elif method == "turn/start":\n'
    '        (Path(os.environ["HOME"]) / "task-input.txt").write_text(params["input"][0]["text"])\n',
)
FAKE = '#!/bin/sh\nexec python3 -u -c ' + shlex.quote(CAPTURE_SERVER) + '\n'


async def run(binary):
    daemon = Daemon(binary, 'companion-revision-', fake_codex=FAKE, extra_env={'FAKE_CODEX_DELAY': '5'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        await admin.call('settings.set', {'patch': {'let_jarvis_use_computer': False}})
        phone, _, _, _ = await pair_device(daemon, admin, 'revision-phone')
        engine = await control(daemon, daemon.engine_token())
        task = await admin.call('task.create', {'title':'Revision test', 'prompt':'Fix the first bug', 'profile':'coder',
            'spec': {'not_before': int(time.time() * 1000) + 12000}})
        tid = task['id']
        first = await phone.call('task.revise', {'id':tid, 'expected_revision':0, 'text':'Also test the second bug'})
        stale = await admin.call('task.revise', {'id':tid, 'expected_revision':0, 'text':'Stale change'})
        forbidden = await engine.call('task.revise', {'id':tid, 'expected_revision':1, 'text':'Forged change'})
        second = await admin.call('task.revise', {'id':tid, 'expected_revision':1, 'text':'Preserve the original behavior'})
        await asyncio.sleep(0.1)
        notices = [e for e in phone.events if e.get('event') == 'task.changed' and e.get('data', {}).get('id') == tid]
        ok(first.get('task', {}).get('context_revision') == 1 and '__error__' in stale and '__error__' in forbidden and
           second.get('task', {}).get('context_revision') == 2 and notices, 'only current authenticated revisions are accepted and paired clients are notified',
           (first, stale, forbidden, second))
        revoked_phone, revoked_id, _, _ = await pair_device(daemon, admin, 'revoked-revision-phone')
        blocked = await admin.call('task.create', {'title':'Revoked correction', 'prompt':'Do not run yet', 'profile':'coder',
            'spec': {'not_before': int(time.time() * 1000) + 22000}})
        added = await revoked_phone.call('task.revise', {'id':blocked['id'], 'expected_revision':0, 'text':'Revoked correction'})
        revoked = await admin.call('devices.revoke', {'id':revoked_id})
        ok(added.get('task', {}).get('context_revision') == 1 and revoked.get('ok') is True,
           'a correction author can be revoked before work starts', (added, revoked))
        tampered = []
        for name in ('text', 'task', 'copy', 'missing'):
            item = await admin.call('task.create', {'title':'Proof ' + name, 'prompt':'Original ' + name, 'profile':'coder',
                'spec': {'not_before': int(time.time() * 1000) + 14000}})
            revised = await admin.call('task.revise', {'id':item['id'], 'expected_revision':0, 'text':'Authorized correction'})
            ok(revised.get('task', {}).get('context_revision') == 1, 'saved signed correction for ' + name, revised)
            tampered.append(item['id'])
        daemon.stop()
        with sqlite3.connect(Path(daemon.home, '.local/share/jarvis/jarvis.db')) as db:
            db.execute('UPDATE task_context_revisions SET text=? WHERE task_id=?', ('Changed correction', tampered[0]))
            db.execute('UPDATE work_queue SET prompt=? WHERE id=?', ('Changed original task', tampered[1]))
            proof = db.execute('SELECT proof FROM task_context_revisions WHERE task_id=?', (tampered[0],)).fetchone()[0]
            db.execute('UPDATE task_context_revisions SET proof=? WHERE task_id=?', (proof, tampered[2]))
            db.execute("UPDATE task_context_revisions SET proof='' WHERE task_id=?", (tampered[3],))
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        saved = await admin.call('task.get', {'id':tid})
        ok(saved.get('task', {}).get('context_revision') == 2, 'revision survives daemon restart', saved)
        for tampered_id in tampered:
            checked = await admin.call('task.get', {'id':tampered_id})
            further = await admin.call('task.revise', {'id':tampered_id, 'expected_revision':1, 'text':'Additional correction'})
            ok(checked.get('task', {}).get('revision_unverified') is True and
               not checked.get('task', {}).get('revision_author_revoked') and '__error__' in further,
               'changed correction, original task, copied proof, or missing proof cannot be used as user authority', (checked, further))
        path = Path(daemon.home, 'task-input.txt')
        ready = await wait_for(lambda: path.exists(), 30)
        prompt = path.read_text() if ready else ''
        ok('Fix the first bug' in prompt and 'Also test the second bug' in prompt and
           'Preserve the original behavior' in prompt and 'Stale change' not in prompt and 'Forged change' not in prompt,
           'the task worker receives the original task and accepted corrections once', prompt[-1500:])
        async def revise_running():
            response = await admin.call('task.revise', {'id':tid, 'expected_revision':2, 'text':'Change active work'})
            return None if response.get('__error__', {}).get('code') == 'not_available' else response
        running = await wait_for(revise_running, 3)
        async def delivery_unconfirmed():
            result = await admin.call('task.get', {'id':tid})
            return result if result.get('task', {}).get('revision_delivery') == 'unconfirmed' else None
        state = await wait_for(delivery_unconfirmed, 5)
        ok(running and '__error__' not in running and state and state.get('task', {}).get('context_revision') == 3,
           'an unsupported provider acknowledgment leaves the running correction unconfirmed', (running, state))
        intent = await admin.call('intent.get', {'session_id':state.get('task', {}).get('session_id', '')})
        request = intent.get('trusted_user_request', '')
        ok('Also test the second bug' in request and 'Preserve the original behavior' in request,
           'accepted corrections are included in the verified task intent', intent)
        async def blocked_after_revocation():
            task = await admin.call('task.get', {'id':blocked['id']})
            return task.get('task') if task.get('task', {}).get('status') == 'blocked' else None
        blocked_state = await wait_for(blocked_after_revocation, 20)
        ok(bool(blocked_state) and not blocked_state.get('session_id'),
           'a revoked correction author blocks work before a provider is started', blocked_state)
        for tampered_id in tampered:
            async def rejected_tampering():
                item = (await admin.call('task.get', {'id':tampered_id})).get('task', {})
                return item if item.get('status') == 'blocked' else None
            blocked_tampered = await wait_for(rejected_tampering, 20)
            ok(bool(blocked_tampered) and not blocked_tampered.get('session_id'),
               'tampered task corrections remain blocked before provider startup', blocked_tampered)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'revision smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
