#!/usr/bin/env python3
"""Task status must wait for an asynchronous provider interrupt to finish."""
import argparse
import asyncio
import os
import signal
import sqlite3
from pathlib import Path
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chatgpt_login_smoke import FAKE_APP_SERVER, fake_codex
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for

old = '''        out({"method": "item/completed", "params": {"item": {"type": "agentMessage", "id": "i1", "text": "hello from your ChatGPT plan"}}})
        out({"method": "turn/completed", "params": {"turn": {"id": "t1", "status": "completed"}}})'''
new = '''    elif meth == "turn/interrupt":
        out({"id": mid, "result": {}})
        def interrupted():
            while not os.path.exists(os.path.join(os.environ["HOME"], "release_interrupt")):
                time.sleep(0.05)
            out({"method": "turn/completed", "params": {"turn": {"id": "t1", "status": "interrupted"}}})
        threading.Thread(target=interrupted, daemon=True).start()'''
assert old in FAKE_APP_SERVER

async def run(binary):
    d = Daemon(binary, 'companion-task-stop-', fake_codex=fake_codex())
    Path(d.home, 'bin', 'fake_app_server.py').write_text(FAKE_APP_SERVER.replace(old, new))
    Path(d.home, '.fake_chatgpt').write_text('1')
    d.start()
    try:
        await d.wait_ready()
        admin = await control(d)
        profile = await admin.call('profile.set', {'profile': {'role_key':'worker.default', 'provider':'chatgpt', 'effort':'medium'}})
        ok(profile.get('ok') is True, 'configure fixture worker provider', profile)
        terminal_db = Path(d.home, '.local/share/jarvis/jarvis.db')
        for terminal_status in ('done', 'error'):
            terminal = await admin.call('task.create', {'title':'Already finished', 'prompt':'Do not repeat',
                'spec':{'not_before':9999999999999}})
            with sqlite3.connect(terminal_db) as db:
                db.execute('UPDATE work_queue SET status=?,result=? WHERE id=?', (terminal_status, 'Existing result', terminal['id']))
            refused = await admin.call('task.cancel', {'id':terminal['id']})
            current = (await admin.call('task.get', {'id':terminal['id']})).get('task', {})
            ok('__error__' in refused and current.get('status') == terminal_status and current.get('result') == 'Existing result',
               'cancelling cannot overwrite an already finished task', (terminal_status, refused, current))
        created = await admin.call('task.create', {'title':'Long task', 'prompt':'Investigate this problem', 'profile':'coder'})
        tid = created['id']
        async def running():
            row = (await admin.call('task.get', {'id':tid})).get('task', {})
            log = Path(d.home, 'app_server.log')
            return row if row.get('status') == 'running' and row.get('session_id') and log.exists() and 'turn/start' in log.read_text() else None
        task = await wait_for(running, 35)
        if not ok(bool(task), 'task runs on asynchronous provider', task):
            return finish(d, False)
        answer = await admin.call('task.hold', {'id':tid})
        state = answer.get('task', {}).get('status')
        ok(state == 'stopping_hold', 'hold reports stopping until provider confirms', answer)
        await asyncio.sleep(1)
        before = (await admin.call('task.get', {'id':tid})).get('task', {})
        ok(before.get('status') == 'stopping_hold', 'task does not claim to be held while provider is running', before)
        duplicate = await admin.call('task.cancel', {'id': tid})
        send = await admin.call('session.send', {'session_id': task['session_id'], 'text': 'New instruction'})
        delete = await admin.call('session.delete', {'session_id': task['session_id']})
        ok(duplicate.get('__error__', {}).get('code') == 'stop_pending' and '__error__' in send and '__error__' in delete,
           'stopping task rejects conflicting controls, new turns and session deletion', (duplicate, send, delete))
        action_db = Path(d.home, '.local/share/jarvis/jarvis.db')
        with sqlite3.connect(action_db) as db:
            db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       ('fixture-uncertain', 'exec', task['session_id'], tid, 'fixture', 'fixture', 'hash', 1,
                        'silent', '', 'uncertain', 1, 9999999999999, 1, '{}', '{}', 'fixture'))
        Path(d.home, 'release_interrupt').touch()
        await asyncio.sleep(1)
        state = (await admin.call('task.get', {'id': tid})).get('task', {})
        ok(state.get('status') == 'stopping_hold', 'uncertain action keeps the task stop unconfirmed', state)
        with sqlite3.connect(action_db) as db:
            db.execute("UPDATE actions SET status='completed' WHERE id='fixture-uncertain'")
        async def held():
            row = (await admin.call('task.get', {'id':tid})).get('task', {})
            return row if row.get('status') == 'held' else None
        ok(bool(await wait_for(held, 12)), 'task becomes held after the interrupt and action settle')
        Path(d.home, 'release_interrupt').unlink()
        second = await admin.call('task.create', {'title':'Second task', 'prompt':'Investigate independently', 'profile':'coder'})
        second_id = second['id']
        async def second_running():
            row = (await admin.call('task.get', {'id':second_id})).get('task', {})
            return row if row.get('status') == 'running' and row.get('session_id') and row.get('thread_id') else None
        worker = await wait_for(second_running, 35)
        if ok(bool(worker), 'second task starts', worker):
            await asyncio.sleep(0.3)
            with sqlite3.connect(action_db) as db:
                db.execute("UPDATE work_queue SET status='waiting' WHERE id=?", (second_id,))
                db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                           ('waiting-uncertain', 'exec', worker['session_id'], second_id, 'fixture', 'fixture', 'hash', 1,
                            'silent', '', 'uncertain', 1, 9999999999999, 1, '{}', '{}', 'fixture'))
            answer = await admin.call('queue.cancel', {'id':second_id})
            ok(answer.get('task', {}).get('status') == 'stopping_cancel', 'queue cancel stops a waiting worker before confirming cancellation', answer)
            Path(d.home, 'release_interrupt').touch()
            await asyncio.sleep(1)
            waiting = (await admin.call('task.get', {'id':second_id})).get('task', {})
            ok(waiting.get('status') == 'stopping_cancel', 'an uncertain waiting action prevents a false cancellation', waiting)
            with sqlite3.connect(action_db) as db:
                db.execute("UPDATE actions SET status='completed' WHERE id='waiting-uncertain'")
            async def cancelled():
                row = (await admin.call('task.get', {'id':second_id})).get('task', {})
                return row if row.get('status') == 'cancelled' else None
            ok(bool(await wait_for(cancelled, 10)), 'task becomes canceled after interrupt completes')
            repeated = await admin.call('task.cancel', {'id':second_id})
            ok(repeated.get('task', {}).get('status') == 'cancelled', 'repeating cancellation leaves the terminal outcome unchanged', repeated)
            Path(d.home, 'release_interrupt').unlink()
        third = await admin.call('task.create', {'title':'Third task', 'prompt':'Investigate another problem', 'profile':'coder'})
        third_id = third['id']
        async def third_running():
            row = (await admin.call('task.get', {'id':third_id})).get('task', {})
            return row if row.get('status') == 'running' and row.get('session_id') and row.get('thread_id') else None
        worker = await wait_for(third_running, 35)
        if ok(bool(worker), 'third task starts', worker):
            await asyncio.sleep(0.3)
            answer = await admin.call('session.cancel', {'session_id':worker['session_id']})
            ok(answer.get('task', {}).get('status') == 'stopping_cancel', 'session cancel stops before confirmation', answer)
            emergency = await admin.call('emergency.stop', {'reason': 'fixture'})
            state = (await admin.call('task.get', {'id': third_id})).get('task', {})
            ok('__error__' not in emergency and state.get('status') == 'stopping_cancel',
               'emergency stop does not make an unconfirmed task retryable', (emergency, state))
            os.killpg(d.proc.pid, signal.SIGKILL)
            d.proc.wait(timeout=10)
            d.start()
            await d.wait_ready()
            admin = await control(d)
            resumed = await admin.call('emergency.resume')
            ok('__error__' not in resumed, 'emergency stop can be cleared after restart', resumed)
            await asyncio.sleep(6)
            state = (await admin.call('task.get', {'id':third_id})).get('task', {})
            send = await admin.call('session.send', {'session_id': worker['session_id'], 'text':'Do more work'})
            ok(state.get('status') == 'stop_unconfirmed_cancel' and 'not been confirmed' in send.get('__error__', {}).get('message', ''),
               'restart leaves an unconfirmed stop non-runnable', (state, send))
            reviewed = await admin.call('task.reconcile', {'id':third_id, 'confirmed_stopped':True})
            ok(reviewed.get('task', {}).get('status') == 'cancelled', 'review preserves the original cancellation request', reviewed)
        fourth_id = (await admin.call('task.create', {'title':'Emergency task', 'prompt':'Investigate another task', 'profile':'coder'}))['id']
        async def fourth_running():
            row = (await admin.call('task.get', {'id':fourth_id})).get('task', {})
            return row if row.get('status') == 'running' and row.get('session_id') and row.get('thread_id') else None
        if ok(bool(await wait_for(fourth_running, 35)), 'emergency test task starts'):
            await admin.call('emergency.stop', {'reason':'fixture direct stop'})
            state = (await admin.call('task.get', {'id':fourth_id})).get('task', {})
            ok(state.get('status') == 'stopping_cancel', 'emergency stop does not mark a live task retryable', state)
            Path(d.home, 'release_interrupt').touch()
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'task stop smoke raised {type(exc).__name__}: {exc}')
    return finish(d, False)

async def run_sync(binary):
    # Codex now uses the app-server on Core. Exercise the distinct synchronous
    # CLI stop path with Claude on a disposable client-role daemon instead.
    stubborn = '#!/bin/sh\ntrap "" TERM\nexec sleep 600\n'
    d = Daemon(binary, 'companion-task-sync-stop-', fake_codex=stubborn)
    Path(d.home, 'bin', 'claude').symlink_to('codex')
    d.start()
    try:
        await d.wait_ready()
        admin = await control(d)
        tid = (await admin.call('task.create', {'title': 'CLI task', 'prompt': 'Long running work', 'profile': 'coder', 'brain':'claude'}))['id']
        async def running():
            row = (await admin.call('task.get', {'id': tid})).get('task', {})
            return row if row.get('status') == 'running' and row.get('session_id') else None
        if ok(bool(await wait_for(running, 30)), 'CLI fixture task starts'):
            answer = await admin.call('task.hold', {'id': tid})
            ok(answer.get('task', {}).get('status') == 'held', 'CLI task is held after a forced process exit', answer)
        tid = (await admin.call('task.create', {'title': 'CLI emergency task', 'prompt': 'Long running work', 'profile': 'coder', 'brain':'claude'}))['id']
        if ok(bool(await wait_for(running, 30)), 'CLI emergency task starts'):
            await admin.call('emergency.stop', {'reason':'fixture'})
            state = (await admin.call('task.get', {'id':tid})).get('task', {})
            ok(state.get('status') == 'cancelled', 'confirmed CLI emergency stop is not overwritten with an error', state)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'synchronous task stop smoke raised {type(exc).__name__}: {exc}')
    return finish(d, False)

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--jarvisd')
    args = p.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit('pass --jarvisd PATH')
    async def main():
        first = await run(binary)
        second = await run_sync(binary)
        return first or second
    raise SystemExit(asyncio.run(main()))
