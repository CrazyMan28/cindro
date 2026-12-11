#!/usr/bin/env python3
"""A user can control one unambiguous owned task without stopping other work."""
import argparse
import asyncio
import os
from pathlib import Path
import sqlite3
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for


async def run(binary):
    daemon = Daemon(binary, 'companion-named-stop-', extra_env={'FAKE_CODEX_DELAY':'30'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        phone, _, _, _ = await pair_device(daemon, admin, 'named-stop-phone')
        bot = (await admin.call('bots.hire', {'bot':{'name':'Report companion'}}))['bot']['id']
        other_bot = (await admin.call('bots.hire', {'bot':{'name':'Other companion'}}))['bot']['id']
        sid = (await admin.call('bots.standing', {'id':bot}))['session_id']
        await admin.call('session.send', {'session_id':sid, 'text':'Continue the original independent work'})
        original = await admin.call('intent.get', {'session_id':sid})

        async def create(title, owner=bot, future=True):
            p = {'title':title, 'prompt':'Fixture work', 'owner_agent':owner}
            if future: p['spec'] = {'not_before':9999999999999}
            return (await admin.call('task.create', p))['id']
        async def task(tid): return (await admin.call('task.get', {'id':tid})).get('task', {})

        report = await create('Prepare report')
        unrelated = await create('Unrelated work')
        other_report = await create('Prepare report', other_bot)
        request_id = str(uuid.uuid4())
        params = {'session_id':sid, 'text':'Cancel the task Prepare report', 'request_id':request_id, 'client_message_id':request_id}
        event_start = len(phone.events)
        stopped = await phone.call('session.send', params)
        retry = await phone.call('session.send', params)
        current = await task(report)
        after = await admin.call('intent.get', {'session_id':sid})
        ok(stopped.get('disposition') == 'answered' and current.get('status') == 'cancelled' and
           (retry.get('disposition') == 'already_recorded' or retry.get('idempotent_replay') is True) and
           (await task(unrelated)).get('status') == 'pending' and (await task(other_report)).get('status') == 'pending' and
           original.get('intent_id') == after.get('intent_id'),
           'an exact owned title cancels only that task and preserves the active conversation', (stopped, retry, current))
        async def task_events(tid, since, minimum):
            rows = [e for e in phone.events[since:] if e.get('event') == 'task.changed' and e.get('data', {}).get('id') == tid]
            return rows if len(rows) >= minimum else None
        ok(bool(await wait_for(lambda: task_events(report, event_start, 1), 5)),
           'paired devices receive the saved cancellation change')
        pausable = await create('Prepare slides')
        pause_id = str(uuid.uuid4())
        pause_params = {'session_id':sid, 'text':'Pause the task Prepare slides',
                        'request_id':pause_id, 'client_message_id':pause_id}
        paused = await phone.call('session.send', pause_params)
        paused_row = await task(pausable)
        resumed = await admin.call('session.send', {'session_id':sid, 'text':'Resume task ' + pausable})
        replayed = await phone.call('session.send', pause_params)
        current_intent = await admin.call('intent.get', {'session_id':sid})
        ok(paused.get('disposition') == 'answered' and paused_row.get('status') == 'held' and
           resumed.get('disposition') == 'answered' and (await task(pausable)).get('status') == 'pending' and
           (replayed.get('disposition') == 'already_recorded' or replayed.get('idempotent_replay') is True) and
           (await task(unrelated)).get('status') == 'pending' and current_intent.get('intent_id') == original.get('intent_id'),
           'exact pause and resume affect only the chosen task and preserve the active conversation', (paused, resumed, replayed))
        foreign = await phone.call('session.send', {'session_id':sid, 'text':'Stop task ' + other_report})
        pending = await admin.call('session.pending.get', {'session_id':sid})
        removed = await admin.call('session.pending.cancel', {'session_id':sid, 'token':pending.get('token', '')})
        ok(foreign.get('disposition') == 'queued' and removed.get('removed') is True and
           (await task(other_report)).get('status') == 'pending',
           'another bot\'s task is not stopped through this conversation', (foreign, removed))

        first = await create('Audit invoices')
        second = await create('Audit invoices')
        ambiguous_pause = await admin.call('session.send', {'session_id':sid, 'text':'Pause audit invoices'})
        ok(ambiguous_pause.get('disposition') == 'answered' and (await task(first)).get('status') == 'pending' and
           (await task(second)).get('status') == 'pending',
           'an ambiguous pause does not select either task', ambiguous_pause)
        ambiguous = await admin.call('session.send', {'session_id':sid, 'text':'Stop audit invoices'})
        history = await admin.call('session.history', {'session_id':sid, 'since_seq':-1})
        events = [row.get('ev', {}) for row in history.get('events', [])]
        clarification = [e for e in events if e.get('source') == 'progress_status' and 'More than one' in e.get('text', '')]
        ok(ambiguous.get('disposition') == 'answered' and len(clarification) == 2 and
           (await task(first)).get('status') == 'pending' and (await task(second)).get('status') == 'pending',
           'duplicate titles ask for a task ID without cancelling either', (ambiguous, clarification))
        plain = await create('Review')
        qualified = await create('Task Review')
        ambiguous_prefix = await admin.call('session.send', {'session_id':sid, 'text':'Stop task Review'})
        ok(ambiguous_prefix.get('disposition') == 'answered' and (await task(plain)).get('status') == 'pending' and
           (await task(qualified)).get('status') == 'pending',
           'a task-name prefix cannot silently select between two exact titles', ambiguous_prefix)
        compound_task = await create('Review and notify Ada')
        compound = await admin.call('session.send', {'session_id':sid, 'text':'Stop Review and notify Ada'})
        pending = await admin.call('session.pending.get', {'session_id':sid})
        removed = await admin.call('session.pending.cancel', {'session_id':sid, 'token':pending.get('token', '')})
        ok(compound.get('disposition') == 'queued' and removed.get('removed') is True and
           (await task(compound_task)).get('status') == 'pending',
           'a compound request is held rather than interpreted as a task title', (compound, removed))
        generic_task = await create('Task')
        generic = await admin.call('session.send', {'session_id':sid, 'text':'Stop the task'})
        pending = await admin.call('session.pending.get', {'session_id':sid})
        removed = await admin.call('session.pending.cancel', {'session_id':sid, 'token':pending.get('token', '')})
        ok(generic.get('disposition') == 'queued' and removed.get('removed') is True and
           (await task(generic_task)).get('status') == 'pending',
           'a generic task reference is not mistaken for an exact title', (generic, removed))
        chosen = await admin.call('session.send', {'session_id':sid, 'text':'Stop task ' + first})
        ok(chosen.get('disposition') == 'answered' and (await task(first)).get('status') == 'cancelled' and
           (await task(second)).get('status') == 'pending', 'an exact ID resolves an ambiguous title', chosen)

        completed = await create('Finished report')
        database = Path(daemon.home, '.local/share/jarvis/jarvis.db')
        with sqlite3.connect(database) as db:
            db.execute("UPDATE work_queue SET status='done',result='Verified result' WHERE id=?", (completed,))
        finished = await admin.call('session.send', {'session_id':sid, 'text':'Stop task ' + completed})
        row = await task(completed)
        ok(finished.get('disposition') == 'answered' and row.get('status') == 'done' and row.get('result') == 'Verified result',
           'a finished task keeps its result', (finished, row))

        event_start = len(phone.events)
        running = await create('Running work', future=False)
        async def is_running():
            row = await task(running)
            return row if row.get('status') == 'running' and row.get('session_id') else None
        worker = await wait_for(is_running, 35)
        if ok(bool(worker), 'a worker begins the task to be stopped', worker):
            ok(bool(await wait_for(lambda: task_events(running, event_start, 2), 5)),
               'paired devices receive task creation and worker-start changes')
            with sqlite3.connect(database) as db:
                db.execute("UPDATE work_queue SET status='blocked' WHERE id=?", (running,))
            blocked = await admin.call('session.send', {'session_id':sid, 'text':'Stop task ' + running})
            blocked_state = await task(running)
            ok(blocked.get('disposition') == 'answered' and blocked_state.get('status') == 'blocked',
               'a blocked task with a live worker is not falsely marked cancelled', (blocked, blocked_state))
            child = await admin.call('session.create', {'profile':'coder', 'brain':'codex', 'title':'Linked child',
                                                       'parent_session_id':worker['session_id']})
            child_id = child.get('session_id', '')
            if not ok(bool(child_id), 'create a linked child for stop reconciliation', child):
                return finish(daemon, False)
            with sqlite3.connect(database) as db:
                db.execute("UPDATE work_queue SET status='running' WHERE id=?", (running,))
                db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                           ('named-stop-uncertain', bot, worker['session_id'], running, 'fixture', 'fixture', 'hash', 1,
                            'silent', '', 'uncertain', 1, 9999999999999, 1, '{}', '{}', 'fixture'))
                db.execute("INSERT INTO actions (id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,status,created_at,expires_at,updated_at,details,args,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                           ('named-child-uncertain', bot, child_id, running, 'fixture', 'fixture', 'hash-child', 1,
                            'silent', '', 'uncertain', 1, 9999999999999, 1, '{}', '{}', 'fixture-child'))
            event_start = len(phone.events)
            live = await admin.call('session.send', {'session_id':sid, 'text':'Stop task ' + running})
            state = await task(running)
            ok(live.get('disposition') == 'answered' and state.get('status') == 'stopping_cancel' and
               (await task(unrelated)).get('status') == 'pending',
               'a running task stays unconfirmed while an action is uncertain', (live, state))
            with sqlite3.connect(database) as db:
                db.execute("UPDATE actions SET status='completed' WHERE id='named-stop-uncertain'")
            await asyncio.sleep(1)
            state = await task(running)
            ok(state.get('status') == 'stopping_cancel', 'an uncertain linked-child action also prevents a false cancellation', state)
            with sqlite3.connect(database) as db:
                db.execute("UPDATE actions SET status='completed' WHERE id='named-child-uncertain'")
            async def is_cancelled(): return (await task(running)).get('status') == 'cancelled'
            ok(bool(await wait_for(is_cancelled, 15)), 'the task becomes cancelled after its action settles')
            ok(bool(await wait_for(lambda: task_events(running, event_start, 2), 5)),
               'paired devices receive both stopping and confirmed cancellation changes')
        active_pause = await create('Pauseable running work', future=False)
        async def pause_is_running():
            row = await task(active_pause)
            return row if row.get('status') == 'running' and row.get('session_id') else None
        pausing_worker = await wait_for(pause_is_running, 35)
        if ok(bool(pausing_worker), 'a second worker starts for pause reconciliation', pausing_worker):
            pause_reply = await admin.call('session.send', {'session_id':sid, 'text':'Pause task ' + active_pause})
            async def is_held(): return (await task(active_pause)).get('status') == 'held'
            held = await wait_for(is_held, 15)
            ok(pause_reply.get('disposition') == 'answered' and bool(held),
               'a running task reaches held only after its provider stops', pause_reply)
            restart = await admin.call('session.send', {'session_id':sid, 'text':'Resume task ' + active_pause})
            ok(restart.get('disposition') == 'answered' and bool(await wait_for(pause_is_running, 35)),
               'a held task resumes through the existing dispatcher', restart)
            await admin.call('task.cancel', {'id':active_pause})
        emergency_task = await create('Emergency held task')
        await admin.call('task.hold', {'id':emergency_task})
        await admin.call('emergency.stop', {'reason':'fixture'})
        emergency_resume = await admin.call('session.send', {'session_id':sid, 'text':'Resume task ' + emergency_task})
        ok((await task(emergency_task)).get('status') == 'held' and emergency_resume.get('disposition') != 'answered',
           'chat cannot resume a task while the emergency stop is active', emergency_resume)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'named stop smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary: sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
