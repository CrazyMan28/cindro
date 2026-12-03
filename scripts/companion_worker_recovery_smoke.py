#!/usr/bin/env python3
"""A managed worker interrupted by a Core crash must not look successful or replay."""
import argparse
import asyncio
import os
from pathlib import Path
import signal
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from managed_worker_smoke import PROVIDER
from onboarding_smoke import history, start, turn, until
from smoke_lib import Daemon, control, find_jarvisd, finish, ok

async def run(binary):
    daemon = Daemon(binary, 'companion-worker-recovery-', fake_codex=PROVIDER, extra_env={'JARVIS_ROLE': 'server'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        parent = (await start(admin, False))['session_id']
        await until(lambda: admin.call('onboarding.get'), lambda state: not state['busy'], timeout=60)
        assert '__error__' not in await admin.call('onboarding.finish')
        await admin.call('bots.preferences.set', {'id':'exec', 'preferences':{'progress':'minimal','style':'casual'}})
        await admin.call('policy.mode.set', {'mode':'Auto'})
        workspace = Path((await admin.call('workspace.manifest', {'bot':'exec'}))['root'])
        (workspace / 'seed.txt').write_text('broker-only marker', encoding='utf-8')
        routed = await turn(admin, parent, 'START_BACKGROUND: investigate in the background.', timeout=30)
        started = next((e['ev'].get('text', '') for e in routed if e['ev'].get('text', '').startswith('Started background worker ')), '')
        if not ok(bool(started), 'worker was dispatched', routed):
            return finish(daemon, False)
        child = started.rsplit(' ', 1)[1]
        async def active():
            result = await admin.call('agents.result', {'session_id':child})
            return result if result.get('running') and result.get('live') else None
        ok(bool(await until(active, bool, 20)), 'worker is active before the crash')
        action_db = Path(daemon.home, '.local/share/jarvis/jarvis.db')
        with sqlite3.connect(action_db) as db:
            db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       ('fixture-pending', 'worker', child, 'fixture', 'native__fixture', 'fixture', 'hash', 1,
                        'silent', '', 'authorized', 1, 9999999999999, 1, '{}', '{}', 'fixture'))
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(timeout=10)
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        await asyncio.sleep(6)
        state = await admin.call('agents.result', {'session_id':child})
        ok(state.get('status') == 'worker_uncertain' and state.get('running') is False,
           'interrupted worker is explicitly uncertain rather than still running or complete', state)
        denied = await admin.call('session.send', {'session_id':child, 'text':'Continue automatically'})
        cancelled = await admin.call('session.cancel', {'session_id':child})
        after_cancel = await admin.call('agents.result', {'session_id':child})
        ok('__error__' in cancelled and after_cancel.get('status') == 'worker_uncertain',
           'cancellation cannot falsely resolve an uncertain worker', after_cancel)
        with sqlite3.connect(action_db) as db:
            action = db.execute("SELECT status FROM actions WHERE id='fixture-pending'").fetchone()
        ok('__error__' in denied and action and action[0] == 'authorized',
           'uncertain worker cannot receive a new turn or execute an outstanding action', (denied, action))
        events = [e['ev'] for e in await history(admin, parent)]
        notices = [e for e in events if e.get('recovery_state') == 'uncertain' and e.get('worker_session_id') == child]
        ok(len(notices) == 1, 'parent sees one durable uncertainty notice', notices)
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        events = [e['ev'] for e in await history(admin, parent)]
        notices = [e for e in events if e.get('recovery_state') == 'uncertain' and e.get('worker_session_id') == child]
        ok(len(notices) == 1, 'uncertainty notice is not duplicated on another restart', notices)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'worker recovery smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--jarvisd')
    args = p.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit('pass --jarvisd PATH')
    raise SystemExit(asyncio.run(run(binary)))
