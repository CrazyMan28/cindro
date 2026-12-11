#!/usr/bin/env python3
"""An unresolved revision holds the worker and descendants across restart."""
import argparse
import asyncio
from pathlib import Path
import sqlite3
import sys
import time

from chat_widgets_smoke import mcp
from companion_task_revision_smoke import FAKE
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for


async def run(binary):
    daemon = Daemon(binary, 'companion-revision-hold-', fake_codex=FAKE, extra_env={'FAKE_CODEX_DELAY': '8'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        parent = (await admin.call('bots.standing', {'id': 'exec'}))['session_id']
        child = (await admin.call('session.create', {'title': 'Revision child', 'profile': 'coder', 'parent_session_id': parent}))['session_id']
        other_bot = (await admin.call('bots.hire', {'bot': {'name': 'Unrelated fixture'}}))['bot']['id']
        other = (await admin.call('bots.standing', {'id': other_bot}))['session_id']
        async def call(sid):
            auth = await admin.call('mcp.gateway.token', {'session_id': sid})
            return (await mcp(auth, 'tools/call', {'name':'native__current_time', 'arguments':{}}))[1].get('result', {})
        baseline = await call(parent)
        ok(not baseline.get('isError'), 'an unheld session can invoke an authorized tool', baseline)
        db_path = Path(daemon.home, '.local/share/jarvis/jarvis.db')
        with sqlite3.connect(db_path) as db:
            db.execute("INSERT INTO task_revision_delivery(task_id,revision,session_id,thread_id,turn_id,state) VALUES(?,?,?,?,?,?)",
                       ('fixture-task', 1, parent, 'fixture-thread', 'fixture-turn', 'pending'))
        for sid, label in ((parent, 'worker'), (child, 'descendant')):
            result = await call(sid)
            ok(result.get('isError') and 'needs review' in str(result), f'pending revision holds the {label}', result)
        unrelated = await call(other)
        ok(not unrelated.get('isError'), 'an unrelated conversation remains usable', unrelated)
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        result = await call(parent)
        with sqlite3.connect(db_path) as db:
            state = db.execute("SELECT state FROM task_revision_delivery WHERE task_id='fixture-task'").fetchone()[0]
        ok(state == 'unconfirmed' and result.get('isError') and 'needs review' in str(result),
           'restart keeps an ambiguous delivery held without replay', (state, result))
        task_id = (await admin.call('task.create', {'title':'Revision completion fixture', 'prompt':'Do the fixture work', 'profile':'coder',
            'spec': {'not_before': int(time.time() * 1000) + 5000}}))['id']
        correction = await admin.call('task.revise', {'id':task_id, 'expected_revision':0,
            'text':'Also verify the regression fixture'})
        if not ok(correction.get('task', {}).get('context_revision') == 1, 'fixture correction is authenticated', correction):
            return finish(daemon, False)
        async def running():
            task = (await admin.call('task.get', {'id':task_id})).get('task', {})
            return task if task.get('status') == 'running' and task.get('session_id') else None
        task = await wait_for(running, 30)
        if not ok(bool(task), 'fixture task starts before the revision is staged', task):
            return finish(daemon, False)
        old_intent = await admin.call('intent.get', {'session_id':task['session_id']})
        ok(old_intent.get('authorization_active') is True, 'the running task has an active signed intent before revision', old_intent)
        await asyncio.sleep(3)
        child_of_task = (await admin.call('session.create', {'title':'Linked worker', 'profile':'coder',
                         'parent_session_id':task['session_id']}))['session_id']
        started = await admin.call('session.send', {'session_id':child_of_task, 'text':'Finish the fixture'})
        with sqlite3.connect(db_path) as db:
            db.execute("INSERT INTO task_revision_delivery(task_id,revision,session_id,thread_id,turn_id,state) VALUES(?,?,?,?,?,?)",
                       (task_id, 1, task['session_id'], 'fixture-thread', 'fixture-turn', 'pending'))
        async def stopped():
            task = (await admin.call('task.get', {'id':task_id})).get('task', {})
            return task if task.get('status') != 'running' else None
        final = await wait_for(stopped, 20)
        ok(final and final.get('status') == 'execution_unconfirmed',
           'provider completion cannot mark a task done while revision delivery is unresolved', final)
        review = await admin.call('task.reconcile', {'id':task_id, 'confirmed_stopped':True})
        ok('__error__' not in started and review.get('__error__', {}).get('code') == 'actions_unsettled',
           'review cannot clear the hold while a linked worker is still active', (started, review))
        async def child_idle():
            rows = (await admin.call('session.list', {})).get('sessions', [])
            return any(row.get('id') == child_of_task and row.get('state') == 'idle' for row in rows)
        ok(bool(await wait_for(child_idle, 20)), 'linked worker completes before review')
        with sqlite3.connect(db_path) as db:
            db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       ('fixture-child-uncertain', 'worker', child_of_task, 'fixture', 'native__fixture', 'fixture', 'hash', 1,
                        'silent', '', 'uncertain', 1, 9999999999999, 1, '{}', '{}', 'fixture'))
        uncertain = await admin.call('task.reconcile', {'id':task_id, 'confirmed_stopped':True})
        ok(uncertain.get('__error__', {}).get('code') == 'actions_unsettled',
           'an uncertain child action also prevents review', uncertain)
        with sqlite3.connect(db_path) as db:
            db.execute("UPDATE actions SET status='reviewed_uncertain' WHERE id='fixture-child-uncertain'")
        intent_file = Path(daemon.home, '.config/jarvis/intents.json')
        saved_file = intent_file.with_suffix('.fixture-backup')
        intent_file.rename(saved_file)
        intent_file.mkdir()
        try:
            failed_save = await admin.call('task.reconcile', {'id':task_id, 'confirmed_stopped':True})
            held = await admin.call('task.get', {'id':task_id})
            ok(failed_save.get('__error__', {}).get('code') == 'store_error' and
               held.get('task', {}).get('status') == 'execution_unconfirmed',
               'a failed authorization save leaves the correction and task held', (failed_save, held))
        finally:
            intent_file.rmdir()
            saved_file.rename(intent_file)
        reviewed = await admin.call('task.reconcile', {'id':task_id, 'confirmed_stopped':True})
        with sqlite3.connect(db_path) as db:
            delivery = db.execute('SELECT state FROM task_revision_delivery WHERE task_id=?', (task_id,)).fetchone()[0]
        ok(reviewed.get('task', {}).get('status') == 'held' and delivery == 'reviewed',
           'explicit review releases the revision hold but does not restart the task', (reviewed, delivery))
        retired = await admin.call('intent.get', {'session_id':task['session_id']})
        ok(retired.get('__error__', {}).get('code') == 'not_found' or retired.get('authorization_active') is False,
           'review retires the prior task authorization', retired)
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        retired = await admin.call('intent.get', {'session_id':task['session_id']})
        persisted = await admin.call('task.get', {'id':task_id})
        ok((retired.get('__error__', {}).get('code') == 'not_found' or retired.get('authorization_active') is False) and
           persisted.get('task', {}).get('status') == 'held',
           'retired authority and held task survive another restart', (retired, persisted))
        resumed = await admin.call('task.resume', {'id':task_id})
        capture = Path(daemon.home, 'task-input.txt')
        async def correction_delivered():
            return capture.exists() and 'Also verify the regression fixture' in capture.read_text()
        ok('__error__' not in resumed and bool(await wait_for(correction_delivered, 30)),
           'an explicit later resume delivers the preserved correction', resumed)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'revision hold smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
