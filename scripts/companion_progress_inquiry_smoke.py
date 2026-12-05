#!/usr/bin/env python3
"""A progress inquiry can be answered during a busy turn without replacing it."""
import argparse
import asyncio
import os
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device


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
        await admin.call('session.cancel', {'session_id':sid})
        after_stop = await admin.call('session.send', {'session_id':sid, 'text':"How's it going?"})
        ok('__error__' in after_stop,
           'a progress inquiry does not re-arm a stopped conversation or start new work', after_stop)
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
