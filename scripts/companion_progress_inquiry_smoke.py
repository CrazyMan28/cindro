#!/usr/bin/env python3
"""A progress inquiry can be answered during a busy turn without replacing it."""
import argparse
import asyncio
import base64
import json
import os
from pathlib import Path
import sqlite3
import sys
import time
import uuid
import websockets

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for
from native_capabilities_smoke import call as native_call, catalog as native_catalog


async def run(binary):
    daemon = Daemon(binary, 'companion-progress-inquiry-', extra_env={'FAKE_CODEX_DELAY':'12'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        phone, _, _, _ = await pair_device(daemon, admin, 'progress-phone')
        sid = (await admin.call('session.create', {'profile':'coder', 'brain':'codex', 'title':'Progress inquiry'}))['session_id']
        await admin.call('session.send', {'session_id':sid, 'text':'Complete the original work'})
        before = await admin.call('intent.get', {'session_id':sid})
        queued = await admin.call('session.send', {'session_id':sid, 'text':'Also check the other issue'})
        pending = await admin.call('session.pending.get', {'session_id':sid})
        message_id = str(uuid.uuid4())
        params = {'session_id':sid, 'text':"How's it going?", 'request_id':message_id, 'client_message_id':message_id}
        answer = await phone.call('session.send', params)
        repeated = await phone.call('session.send', params)
        after = await admin.call('intent.get', {'session_id':sid})
        still_pending = await admin.call('session.pending.get', {'session_id':sid})
        history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
        events = [event.get('ev', {}) for event in history]
        questions = [event for event in events if event.get('text') == "How's it going?"]
        responses = [event for event in events if event.get('source') == 'progress_status']
        turns = [event for event in events if event.get('kind') == 'turn_started']
        ok(queued.get('disposition') == 'queued' and answer.get('disposition') == 'answered' and
           repeated.get('disposition') in ('answered', 'already_recorded') and len(questions) == 1 and
           len(responses) == 1 and len(turns) == 1 and before.get('intent_id') == after.get('intent_id') and
           pending.get('token') == still_pending.get('token'),
           'paired-phone progress inquiry is answered once without changing active or queued work',
           (answer, repeated, questions, responses, turns))
        ambiguous = await admin.call('session.send', {'session_id':sid, 'text':"How's it going? Also stop the task"})
        ok('__error__' in ambiguous, 'a progress phrase with another instruction is not silently classified as a status request', ambiguous)
        desktop = await admin.call('session.send', {'session_id':sid, 'text':'How is it going?'})
        history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
        responses = [event.get('ev', {}) for event in history if event.get('ev', {}).get('source') == 'progress_status']
        ok(desktop.get('disposition') == 'answered' and len(responses) == 2 and
           all('work' in event.get('text', '').lower() for event in responses),
           'desktop inquiry also gets a truthful status in the shared conversation', (desktop, responses))
        await admin.call('session.cancel', {'session_id':sid})
        after_stop = await admin.call('session.send', {'session_id':sid, 'text':"How's it going?"})
        ok('__error__' in after_stop,
           'a progress inquiry does not re-arm a stopped conversation or start new work', after_stop)
        bot = (await admin.call('bots.hire', {'bot': {'name':'Status owner'}}))['bot']['id']
        standing = (await admin.call('bots.standing', {'id':bot}))['session_id']
        owned = await admin.call('task.create', {'title':'Private own title', 'prompt':'Private own prompt',
            'owner_agent':bot, 'spec':{'not_before':int(time.time() * 1000) + 60000}})
        other = await admin.call('task.create', {'title':'Private other title', 'prompt':'Private other prompt',
            'owner_agent':'different-bot', 'spec':{'not_before':int(time.time() * 1000) + 60000}})
        await admin.call('session.send', {'session_id':standing, 'text':'Investigate my work'})
        own_before = await admin.call('intent.get', {'session_id':standing})
        snapshot = await admin.call('session.send', {'session_id':standing, 'text':'Any updates?'})
        own_after = await admin.call('intent.get', {'session_id':standing})
        history = (await admin.call('session.history', {'session_id':standing, 'since_seq':-1})).get('events', [])
        answers = [row.get('ev', {}).get('text', '') for row in history if row.get('ev', {}).get('source') == 'progress_status']
        answer_text = answers[-1] if answers else ''
        ok(bool(owned.get('id') and other.get('id')) and snapshot.get('disposition') == 'answered' and
           '1 pending' in answer_text and '12 recent tasks' in answer_text and
           'Private' not in answer_text and other['id'] not in answer_text and
           own_before.get('intent_id') == own_after.get('intent_id'),
           'busy standing bot reports only its own bounded task-state snapshot without altering work', (snapshot, answers))
        request_id = str(uuid.uuid4())
        new_text = 'Start a new task to inspect the second report'
        request = {'session_id':standing, 'text':new_text, 'request_id':request_id, 'client_message_id':request_id}
        created = await phone.call('session.send', request)
        duplicate = await phone.call('session.send', request)
        rows = (await admin.call('task.list', {'limit':200})).get('tasks', [])
        new_tasks = [task for task in rows if task.get('owner_agent') == bot and task.get('prompt') == new_text]
        current = await admin.call('intent.get', {'session_id':standing})
        ok(created.get('disposition') == 'answered' and len(new_tasks) == 1 and new_tasks[0].get('type') == 'user'
           and (duplicate.get('idempotent_replay') or duplicate.get('disposition') == 'already_recorded')
           and current.get('intent_id') == own_before.get('intent_id'),
           'a paired user can create one separate task without changing the active intent', (created, duplicate, new_tasks))
        if new_tasks:
            async def task_running():
                task = (await admin.call('task.get', {'id':new_tasks[0]['id']})).get('task', {})
                return task if task.get('status') == 'running' and task.get('session_id') else None
            running = await wait_for(task_running, 10)
            worker_intent = await admin.call('intent.get', {'session_id':running['session_id']}) if running else {}
            current = await admin.call('intent.get', {'session_id':standing})
            observed = (await admin.call('task.get', {'id':new_tasks[0]['id']})).get('task', {})
            task_events = await admin.call('task.events', {'id':new_tasks[0]['id']})
            ok(bool(running) and running.get('session_id') != standing and worker_intent.get('trigger') == 'user'
               and worker_intent.get('conversation_task_id') == new_tasks[0]['id']
               and current.get('intent_id') == own_before.get('intent_id'),
               'the separate user task runs under its own session while the original intent is preserved', (running, worker_intent, observed, task_events))
            await admin.call('task.cancel', {'id':new_tasks[0]['id']})
            async def cancelled():
                return (await admin.call('task.get', {'id':new_tasks[0]['id']})).get('task', {}).get('status') == 'cancelled'
            await wait_for(cancelled, 15)
        recovery_text = 'Start a new task to inspect fixture recovery'
        desktop_id = 'rq-' + str(uuid.uuid4())
        recovery_request = {'session_id':standing, 'text':recovery_text, 'request_id':desktop_id}
        database = Path(daemon.home, '.local/share/jarvis/jarvis.db')
        with sqlite3.connect(database) as db:
            db.execute("CREATE TRIGGER reject_fixture_message BEFORE INSERT ON events WHEN NEW.json LIKE '%fixture recovery%' BEGIN SELECT RAISE(FAIL, 'fixture'); END")
        refused = await admin.call('session.send', recovery_request)
        with sqlite3.connect(database) as db:
            db.execute('DROP TRIGGER reject_fixture_message')
        recovered = await admin.call('session.send', recovery_request)
        rows = (await admin.call('task.list', {'limit':200})).get('tasks', [])
        recovered_tasks = [task for task in rows if task.get('owner_agent') == bot and task.get('prompt') == recovery_text]
        ok('__error__' in refused and recovered.get('disposition') == 'answered' and len(recovered_tasks) == 1,
           'desktop retry after a failed transcript save reuses the original task', (refused, recovered, recovered_tasks))
        if recovered_tasks:
            recovered_id = recovered_tasks[0]['id']
            await admin.call('task.hold', {'id':recovered_id})
            async def held(): return (await admin.call('task.get', {'id':recovered_id})).get('task', {}).get('status') == 'held'
            await wait_for(held, 15)
            with sqlite3.connect(database) as db:
                db.execute('UPDATE work_queue SET prompt=? WHERE id=?', ('Changed after signing', recovered_id))
            tampered = await admin.call('task.resume', {'id':recovered_id})
            flagged = (await admin.call('task.get', {'id':recovered_id})).get('task', {})
            with sqlite3.connect(database) as db:
                db.execute("UPDATE work_queue SET status='pending' WHERE id=?", (recovered_id,))
            async def blocked(): return (await admin.call('task.get', {'id':recovered_id})).get('task', {}).get('status') == 'blocked'
            ok('__error__' in tampered and flagged.get('conversation_author_unverified') is True and bool(await wait_for(blocked, 15)),
               'altering a signed task prevents resume and ordinary dispatcher execution', (tampered, flagged))
            await admin.call('task.cancel', {'id':recovered_id})
        phone2, phone2_id, _, phone2_sk = await pair_device(daemon, admin, 'revoked-task-phone')
        second_id = str(uuid.uuid4())
        revoke_text = 'Create a separate task to inspect the third report'
        second = await phone2.call('session.send', {'session_id':standing, 'text':revoke_text,
            'request_id':second_id, 'client_message_id':second_id})
        rows = (await admin.call('task.list', {'limit':200})).get('tasks', [])
        second_tasks = [task for task in rows if task.get('owner_agent') == bot and task.get('prompt') == revoke_text]
        async def second_running():
            task = (await admin.call('task.get', {'id':second_tasks[0]['id']})).get('task', {}) if second_tasks else {}
            return task if task.get('status') == 'running' and task.get('session_id') else None
        second_task = await wait_for(second_running, 15)
        auth = await admin.call('mcp.gateway.token', {'session_id':second_task['session_id']}) if second_task else {}
        before_revoke = await native_call(auth, 'current_time') if auth.get('url') else None
        visible = await native_catalog(auth) if auth.get('url') else set()
        forbidden_workspace = await native_call(auth, 'workspace_list') if auth.get('url') else None
        denied_rule = await admin.call('policy.rules.add', {'rule':{'id':'conversation-clock-deny', 'layer':'deny',
            'match':{'tool':'core.time.read'}}})
        policy_denied = await native_call(auth, 'current_time') if auth.get('url') else None
        await admin.call('policy.rules.remove', {'id':'conversation-clock-deny'})
        ok(isinstance(before_revoke, dict) and {name for name in visible if name.startswith('native__')} ==
           {'native__current_time', 'native__time_now'} and isinstance(forbidden_workspace, str)
           and '__error__' not in denied_rule and isinstance(policy_denied, str),
           'a task-bound worker gets only policy-checked read-only clock tools', (visible, before_revoke, policy_denied))
        await admin.call('devices.revoke', {'id':phone2_id})
        refused_tool = await native_call(auth, 'current_time') if auth.get('url') else None
        flagged = (await admin.call('task.get', {'id':second_tasks[0]['id']})).get('task', {}) if second_tasks else {}
        ok(second.get('disposition') == 'answered' and bool(second_task) and isinstance(before_revoke, dict)
           and isinstance(refused_tool, str) and 'authorization or correction' in refused_tool
           and flagged.get('conversation_author_unverified') is True,
           'revoking the originating phone blocks the running task gateway', (second, before_revoke, flagged, refused_tool))
        pair = await admin.call('devices.pair_start', {'role':'phone'})
        async with websockets.connect(daemon.device_url(), max_size=None) as device:
            await device.send(json.dumps({'hello':True, 'device_pubkey':base64.b64encode(bytes(phone2_sk.verify_key)).decode(),
                                          'name':'revoked-task-phone', 'pair_code':pair['code']}))
            paired = json.loads(await asyncio.wait_for(device.recv(), 10))
        after_repair = (await admin.call('task.get', {'id':second_tasks[0]['id']})).get('task', {}) if second_tasks else {}
        ok(paired.get('paired') is True and paired.get('device_id') == phone2_id and
           after_repair.get('conversation_author_unverified') is True,
           're-pairing the same key does not restore an old task authorization', (paired, after_repair))
        if second_tasks: await admin.call('task.cancel', {'id':second_tasks[0]['id']})
        await phone2.close()
        await phone.close()
        await admin.close()
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        restored = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
        restored_events = [event.get('ev', {}) for event in restored]
        ok(sum(event.get('source') == 'progress_status' for event in restored_events) == 2 and
           sum(event.get('text') == "How's it going?" for event in restored_events) == 1,
           'progress questions and answers remain deduplicated after restart')
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'progress inquiry smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
