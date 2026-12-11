#!/usr/bin/env python3
"""Authenticated live corrections reach exactly one active Codex turn."""
import argparse
import asyncio
from pathlib import Path
import shlex
import sqlite3
import sys

from chat_widgets_smoke import mcp
from smoke_lib import Daemon, FAKE_CODEX_APP_SERVER, control, find_jarvisd, finish, ok, pair_device, wait_for

SERVER = FAKE_CODEX_APP_SERVER.replace(
    '    elif method == "turn/interrupt":\n',
    '''    elif method == "turn/steer":
        with state_lock:
            if not active or params.get("expectedTurnId") != active[0] or params.get("threadId") != thread_id:
                emit(id=rid, error={"code": -32000, "message": "stale turn"})
            else:
                (Path(os.environ["HOME"]) / "steer-input.txt").write_text(params["input"][0]["text"])
                mode_file = Path(os.environ["HOME"]) / "steer-mode.txt"
                mode = mode_file.read_text().strip() if mode_file.exists() else "accept"
                if mode == "reject": emit(id=rid, error={"code": -32000, "message": "fixture rejected"})
                elif mode == "lost": os._exit(0)
                elif mode == "delay": threading.Timer(2.0, lambda request_id=rid, turn_id=active[0]: emit(id=request_id, result={"turnId": turn_id})).start()
                else: emit(id=rid, result={"turnId": active[0]})
    elif method == "turn/interrupt":
''')
FAKE = '#!/bin/sh\nexec python3 -u -c ' + shlex.quote(SERVER) + '\n'


async def run(binary):
    daemon = Daemon(binary, 'companion-live-revision-', fake_codex=FAKE, extra_env={'FAKE_CODEX_DELAY':'20'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        engine = await control(daemon, daemon.engine_token())
        phone, phone_id, _, _ = await pair_device(daemon, admin, 'live-revision-phone')
        task_id = (await admin.call('task.create', {'title':'Live correction', 'prompt':'Investigate the first bug', 'profile':'coder'}))['id']
        async def running():
            task = (await admin.call('task.get', {'id':task_id})).get('task', {})
            return task if task.get('status') == 'running' and task.get('session_id') and task.get('thread_id') else None
        task = await wait_for(running, 30)
        if not ok(bool(task), 'a task starts its provider turn before correction', task):
            return finish(daemon, False)
        original = await admin.call('intent.get', {'session_id':task['session_id']})
        forbidden = await engine.call('task.revise', {'id':task_id, 'expected_revision':0, 'text':'forged change'})
        async def submit():
            result = await phone.call('task.revise', {'id':task_id, 'expected_revision':0, 'text':'Also check the second bug'})
            return None if result.get('__error__', {}).get('code') == 'not_available' else result
        updated = await wait_for(submit, 8) or {'__error__': {'code':'not_available'}}
        ok('__error__' in forbidden and '__error__' not in updated,
           'only the authenticated user can submit a running correction', (forbidden, updated))
        db_path = Path(daemon.home, '.local/share/jarvis/jarvis.db')
        async def applied():
            with sqlite3.connect(db_path) as db:
                row = db.execute('SELECT state,applied_intent FROM task_revision_delivery WHERE task_id=? AND revision=1', (task_id,)).fetchone()
            return row if row and row[0] == 'applied' else None
        record = await wait_for(applied, 12)
        fresh = await admin.call('intent.get', {'session_id':task['session_id']})
        state = (await admin.call('task.get', {'id':task_id})).get('task', {})
        text = Path(daemon.home, 'steer-input.txt')
        ok(bool(record) and text.exists() and 'Also check the second bug' in text.read_text() and
           fresh.get('intent_id') != original.get('intent_id') and fresh.get('intent_id') == record[1] and
           'Also check the second bug' in fresh.get('trusted_user_request', '') and state.get('status') == 'running',
           'the acknowledged exact turn receives the correction and updated signed authority while work continues', (record, fresh, state))
        stale = await admin.call('task.revise', {'id':task_id, 'expected_revision':0, 'text':'stale change'})
        ok('__error__' in stale, 'a stale client cannot replace the active correction', stale)
        with sqlite3.connect(db_path) as db:
            db.execute('UPDATE task_context_revisions SET text=? WHERE task_id=? AND revision=1',
                       ('Changed after acceptance', task_id))
        auth = await admin.call('mcp.gateway.token', {'session_id':task['session_id']})
        tampered = (await mcp(auth, 'tools/call', {'name':'native__current_time', 'arguments':{}}))[1].get('result', {})
        flagged = (await admin.call('task.get', {'id':task_id})).get('task', {})
        ok(tampered.get('isError') and flagged.get('revision_unverified') is True and
           not flagged.get('revision_author_revoked'),
           'changing an applied correction blocks further tool calls without falsely reporting a revoked author', (tampered, flagged))
        with sqlite3.connect(db_path) as db:
            db.execute('UPDATE task_context_revisions SET text=? WHERE task_id=? AND revision=1',
                       ('Also check the second bug', task_id))
        revoked = await admin.call('devices.revoke', {'id':phone_id})
        auth = await admin.call('mcp.gateway.token', {'session_id':task['session_id']})
        blocked = (await mcp(auth, 'tools/call', {'name':'native__current_time', 'arguments':{}}))[1].get('result', {})
        ok(revoked.get('ok') is True and blocked.get('isError') and 'needs review' in str(blocked),
           'revoking a correction author blocks further task tool calls', (revoked, blocked))
        stopped = await admin.call('task.hold', {'id':task_id})
        async def interrupted():
            row = (await admin.call('task.get', {'id':task_id})).get('task', {})
            return row if row.get('status') == 'held' else None
        held_after_revoke = await wait_for(interrupted, 25)
        ok('__error__' not in stopped and bool(held_after_revoke) and held_after_revoke.get('revision_author_revoked') is True,
           'a task with revoked revision authority can be stopped and identifies the revoked author', (stopped, held_after_revoke))
        reviewed = await admin.call('task.reconcile', {'id':task_id, 'confirmed_stopped':True})
        retired = await admin.call('intent.get', {'session_id':task['session_id']})
        ok(reviewed.get('task', {}).get('status') == 'held' and retired.get('__error__', {}).get('code') == 'not_found',
           'review after author revocation retires the old signed authority', (reviewed, retired))
        await admin.call('task.resume', {'id':task_id})
        async def blocked_resume():
            row = (await admin.call('task.get', {'id':task_id})).get('task', {})
            return row if row.get('status') == 'blocked' else None
        ok(bool(await wait_for(blocked_resume, 20)), 'work cannot resume using a revoked correction author')
        mode = Path(daemon.home, 'steer-mode.txt')
        mode.write_text('reject')
        rejected_id = (await admin.call('task.create', {'title':'Rejected correction', 'prompt':'Investigate safely', 'profile':'coder'}))['id']
        async def rejected_running():
            row = (await admin.call('task.get', {'id':rejected_id})).get('task', {})
            return row if row.get('status') == 'running' and row.get('thread_id') else None
        rejected_task = await wait_for(rejected_running, 30)
        if not ok(bool(rejected_task), 'rejection fixture starts a provider turn', rejected_task):
            return finish(daemon, False)
        async def submit_rejected():
            response = await admin.call('task.revise', {'id':rejected_id, 'expected_revision':0, 'text':'Do not repeat the earlier operation'})
            return None if response.get('__error__', {}).get('code') == 'not_available' else response
        rejected = await wait_for(submit_rejected, 8)
        async def rejected_held():
            row = (await admin.call('task.get', {'id':rejected_id})).get('task', {})
            return row if row.get('revision_delivery') == 'unconfirmed' else None
        ok(bool(rejected) and '__error__' not in rejected and bool(await wait_for(rejected_held, 10)),
           'a rejected steer stays held and is never reported as applied', rejected)
        await admin.call('task.cancel', {'id':rejected_id})
        async def canceled():
            row = (await admin.call('task.get', {'id':rejected_id})).get('task', {})
            return row if row.get('status') == 'cancelled' else None
        ok(bool(await wait_for(canceled, 15)), 'the user can stop work after a rejected correction')
        retry = await admin.call('task.retry', {'id':rejected_id})
        review = await admin.call('task.reconcile', {'id':rejected_id, 'confirmed_stopped':True})
        ok('__error__' in retry and review.get('task', {}).get('status') == 'cancelled' and
           review.get('task', {}).get('revision_delivery') == 'reviewed',
           'a rejected correction requires review before retry and remains cancelled', (retry, review))
        mode.write_text('lost')
        lost_id = (await admin.call('task.create', {'title':'Lost acknowledgment', 'prompt':'Investigate another issue', 'profile':'coder'}))['id']
        async def lost_running():
            row = (await admin.call('task.get', {'id':lost_id})).get('task', {})
            return row if row.get('status') == 'running' and row.get('thread_id') else None
        if not ok(bool(await wait_for(lost_running, 30)), 'lost-ack fixture starts a provider turn'):
            return finish(daemon, False)
        async def submit_lost():
            response = await admin.call('task.revise', {'id':lost_id, 'expected_revision':0, 'text':'Also verify the release'})
            return None if response.get('__error__', {}).get('code') == 'not_available' else response
        lost = await wait_for(submit_lost, 8)
        async def lost_outcome():
            row = (await admin.call('task.get', {'id':lost_id})).get('task', {})
            return row if row.get('status') == 'execution_unconfirmed' and row.get('revision_delivery') == 'unconfirmed' else None
        ok(bool(lost) and '__error__' not in lost and bool(await wait_for(lost_outcome, 15)),
           'a lost provider acknowledgment leaves both delivery and execution unconfirmed', lost)
        mode.write_text('delay')
        delayed_id = (await admin.call('task.create', {'title':'Pending action correction', 'prompt':'Investigate safely', 'profile':'coder'}))['id']
        async def delayed_running():
            row = (await admin.call('task.get', {'id':delayed_id})).get('task', {})
            return row if row.get('status') == 'running' and row.get('thread_id') else None
        delayed_task = await wait_for(delayed_running, 30)
        if not ok(bool(delayed_task), 'pending-action fixture starts a provider turn', delayed_task):
            return finish(daemon, False)
        before = await admin.call('intent.get', {'session_id':delayed_task['session_id']})
        with sqlite3.connect(db_path) as db:
            db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       ('live-fixture-uncertain', 'worker', delayed_task['session_id'], before['intent_id'], 'native__fixture', 'fixture', 'hash', 1,
                        'silent', '', 'uncertain', 1, 9999999999999, 1, '{}', '{}', 'fixture'))
        async def submit_delayed():
            response = await admin.call('task.revise', {'id':delayed_id, 'expected_revision':0, 'text':'Also inspect the alternate case'})
            return None if response.get('__error__', {}).get('code') == 'not_available' else response
        delayed = await wait_for(submit_delayed, 8)
        exec_sid = (await admin.call('bots.standing', {'id':'exec'}))['session_id']
        exec_auth = await admin.call('mcp.gateway.token', {'session_id':exec_sid})
        await mcp(exec_auth, 'tools/call', {'name':'native__current_time', 'arguments':{}})
        waiting = (await admin.call('task.get', {'id':delayed_id})).get('task', {})
        ok(waiting.get('revision_delivery') == 'pending',
           'an unrelated tool completion does not resolve a correction before its acknowledgment', waiting)
        async def accepted():
            row = (await admin.call('task.get', {'id':delayed_id})).get('task', {})
            return row if row.get('revision_delivery') == 'accepted' else None
        held = await wait_for(accepted, 10)
        unchanged = await admin.call('intent.get', {'session_id':delayed_task['session_id']})
        ok(bool(delayed) and '__error__' not in delayed and bool(held) and unchanged.get('intent_id') == before.get('intent_id'),
           'an accepted correction waits while an earlier action is uncertain', (delayed, held))
        with sqlite3.connect(db_path) as db:
            db.execute("UPDATE actions SET status='reviewed_uncertain' WHERE id='live-fixture-uncertain'")
        async def delayed_applied():
            row = (await admin.call('task.get', {'id':delayed_id})).get('task', {})
            return row if row.get('revision_delivery') == 'applied' else None
        ok(bool(await wait_for(delayed_applied, 10)), 'the correction applies after the earlier action is settled')
        phone2, phone2_id, _, _ = await pair_device(daemon, admin, 'revoked-before-ack-phone')
        pending_id = (await admin.call('task.create', {'title':'Revoked before acknowledgment', 'prompt':'Inspect the fixture', 'profile':'coder'}))['id']
        async def pending_running():
            row = (await admin.call('task.get', {'id':pending_id})).get('task', {})
            return row if row.get('status') == 'running' and row.get('thread_id') else None
        pending_task = await wait_for(pending_running, 30)
        if not ok(bool(pending_task), 'revocation fixture starts a provider turn', pending_task):
            return finish(daemon, False)
        prior = await admin.call('intent.get', {'session_id':pending_task['session_id']})
        async def submit_phone():
            response = await phone2.call('task.revise', {'id':pending_id, 'expected_revision':0, 'text':'Also inspect the edge case'})
            return None if response.get('__error__', {}).get('code') == 'not_available' else response
        pending_update = await wait_for(submit_phone, 8)
        await admin.call('devices.revoke', {'id':phone2_id})
        async def accepted_revoked():
            row = (await admin.call('task.get', {'id':pending_id})).get('task', {})
            return row if row.get('revision_delivery') == 'unconfirmed' else None
        held_revoked = await wait_for(accepted_revoked, 10)
        current = await admin.call('intent.get', {'session_id':pending_task['session_id']})
        ok(bool(pending_update) and '__error__' not in pending_update and bool(held_revoked) and
           current.get('intent_id') == prior.get('intent_id'),
           'revoking the author before acknowledgment keeps the correction held without changing authority', held_revoked)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'live revision smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
