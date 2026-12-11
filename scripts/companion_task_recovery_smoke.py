#!/usr/bin/env python3
"""An interrupted active task must not silently replay after Core restarts."""
import argparse
import asyncio
import os
from pathlib import Path
import signal
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chatgpt_login_smoke import FAKE_APP_SERVER, fake_codex
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for

old = '''        out({"method": "item/completed", "params": {"item": {"type": "agentMessage", "id": "i1", "text": "hello from your ChatGPT plan"}}})
        out({"method": "turn/completed", "params": {"turn": {"id": "t1", "status": "completed"}}})'''
assert old in FAKE_APP_SERVER

async def run(binary):
    daemon = Daemon(binary, 'companion-task-recovery-', fake_codex=fake_codex())
    Path(daemon.home, 'bin', 'fake_app_server.py').write_text(FAKE_APP_SERVER.replace(old, '        pass'))
    Path(daemon.home, '.fake_chatgpt').write_text('1')
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        await admin.call('profile.set', {'profile': {'role_key': 'worker.default', 'provider': 'chatgpt', 'effort': 'medium'}})
        tid = (await admin.call('task.create', {'title': 'Crash test', 'prompt': 'Carry out the work', 'profile': 'coder'}))['id']
        async def running():
            row = (await admin.call('task.get', {'id': tid})).get('task', {})
            log = Path(daemon.home, 'app_server.log')
            return row if row.get('status') == 'running' and row.get('session_id') and log.exists() and 'turn/start' in log.read_text() else None
        task = await wait_for(running, 35)
        if ok(bool(task), 'task was actively running before crash', task):
            log = Path(daemon.home, 'app_server.log')
            starts = log.read_text().count('turn/start')
            action_db = Path(daemon.home, '.local/share/jarvis/jarvis.db')
            with sqlite3.connect(action_db) as db:
                db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                           ('fixture-pending', 'exec', task['session_id'], tid, 'fixture', 'fixture', 'hash', 1,
                            'silent', '', 'authorized', 1, 9999999999999, 1, '{}', '{}', 'fixture'))
                db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                           ('fixture-unknown', 'exec', task['session_id'], tid, 'fixture', 'fixture', 'hash2', 1,
                            'wait', '', 'executing', 1, 9999999999999, 1, '{}', '{}', 'fixture2'))
            os.killpg(daemon.proc.pid, signal.SIGKILL)
            daemon.proc.wait(timeout=10)
            daemon.start()
            await daemon.wait_ready()
            admin = await control(daemon)
            await asyncio.sleep(7)
            state = (await admin.call('task.get', {'id': tid})).get('task', {})
            ok(state.get('status') == 'execution_unconfirmed' and log.read_text().count('turn/start') == starts,
               'restart does not silently replay an interrupted active task', state)
            send = await admin.call('session.send', {'session_id': task['session_id'], 'text': 'Continue'})
            cancel = await admin.call('session.cancel', {'session_id': task['session_id']})
            queue_cancel = await admin.call('queue.cancel', {'id': tid})
            with sqlite3.connect(action_db) as db:
                action = db.execute("SELECT status FROM actions WHERE id='fixture-pending'").fetchone()
            ok('__error__' in send and '__error__' in cancel and '__error__' in queue_cancel and action == ('authorized',),
               'uncertain execution cannot accept turns, claim cancellation or execute pending actions', (send, cancel, queue_cancel, action))
            unconfirmed = await admin.call('task.reconcile', {'id': tid})
            pending = await admin.call('task.reconcile', {'id': tid, 'confirmed_stopped': True})
            engine = await control(daemon, daemon.engine_token())
            unauthorized = await engine.call('task.reconcile', {'id': tid, 'confirmed_stopped': True})
            ok('__error__' in unconfirmed and '__error__' in pending and '__error__' in unauthorized,
               'reconciliation requires a person, an explicit confirmation and settled actions', (unconfirmed, pending, unauthorized))
            canceled_action = await admin.call('action.cancel', {'action_id': 'fixture-pending'})
            uncertain = await admin.call('task.reconcile', {'id': tid, 'confirmed_stopped': True})
            ok(uncertain.get('__error__', {}).get('code') == 'actions_unsettled',
               'unknown action outcome still blocks reconciliation', uncertain)
            phone, _, _, _ = await pair_device(daemon, admin, 'reconciliation-phone')
            missing = await admin.call('action.reconcile', {'action_id':'fixture-unknown'})
            forbidden = await engine.call('action.reconcile', {'action_id':'fixture-unknown', 'confirmed_reviewed':True})
            reviewed = await phone.call('action.reconcile', {'action_id':'fixture-unknown', 'confirmed_reviewed':True})
            action = reviewed.get('action', {})
            ok('__error__' in missing and '__error__' in forbidden and action.get('status') == 'reviewed_uncertain' and
               action.get('continuation_acknowledged') is True,
               'a user can review an unknown action without claiming it succeeded or waking its worker', (missing, forbidden, reviewed))
            reconciled = await phone.call('task.reconcile', {'id': tid, 'confirmed_stopped': True})
            await asyncio.sleep(6)
            state = (await admin.call('task.get', {'id': tid})).get('task', {})
            ok('__error__' not in canceled_action and reconciled.get('task', {}).get('status') == 'held' and
               state.get('status') == 'held' and log.read_text().count('turn/start') == starts,
               'checked work becomes held without automatically starting a new turn', (canceled_action, reconciled, state))
            resume = await phone.call('task.resume', {'id': tid})
            async def explicitly_resumed():
                row = (await admin.call('task.get', {'id': tid})).get('task', {})
                return row if row.get('status') == 'running' and log.read_text().count('turn/start') > starts else None
            resumed = await wait_for(explicitly_resumed, 25)
            ok('__error__' not in resume and bool(resumed) and resumed.get('attempt') == 2,
               'reviewed work resumes only after an explicit user request', resumed)
            await engine.close()
            await phone.close()
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'task recovery smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
