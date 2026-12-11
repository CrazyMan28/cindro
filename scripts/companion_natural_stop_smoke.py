#!/usr/bin/env python3
"""Explicit user stop uses emergency controls without treating mixed text as a stop."""
import argparse
import asyncio
import os
from pathlib import Path
import sqlite3
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device


async def run(binary):
    daemon = Daemon(binary, 'companion-natural-stop-', extra_env={'FAKE_CODEX_DELAY':'30'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        phone, _, _, _ = await pair_device(daemon, admin, 'natural-stop-phone')
        bot = (await admin.call('bots.hire', {'bot':{'name':'Stop fixture'}}))['bot']['id']
        sid = (await admin.call('bots.standing', {'id':bot}))['session_id']
        await admin.call('session.send', {'session_id':sid, 'text':'Work on the original task'})
        mixed = await phone.call('session.send', {'session_id':sid, 'text':'Stop everything and then resume'})
        status = await admin.call('emergency.status')
        ok(mixed.get('disposition') == 'queued' and status.get('engaged') is False,
           'a compound instruction is not interpreted as the global stop', (mixed, status))
        engine = await control(daemon, daemon.engine_token())
        forbidden = await engine.call('session.send', {'session_id':sid, 'text':'Stop everything'})
        await engine.close()
        ok('__error__' in forbidden, 'a model cannot issue the user global stop through chat', forbidden)
        request_id = str(uuid.uuid4())
        params = {'session_id':sid, 'text':'Stop everything!', 'request_id':request_id, 'client_message_id':request_id}
        stopped = await phone.call('session.send', params)
        repeated = await phone.call('session.send', params)
        state = await admin.call('emergency.status')
        history = await admin.call('session.history', {'session_id':sid, 'since_seq':-1})
        events = [row.get('ev', {}) for row in history.get('events', [])]
        questions = [e for e in events if e.get('message_id') == request_id]
        answers = [e for e in events if e.get('source') == 'progress_status' and 'Stop requested' in e.get('text', '')]
        ok(stopped.get('disposition') == 'answered' and state.get('engaged') is True and
           (repeated.get('disposition') == 'already_recorded' or repeated.get('idempotent_replay') is True) and
           len(questions) == 1 and len(answers) == 1,
           'a paired user stops globally and retry does not duplicate the answer', (stopped, repeated, state, questions, answers))
        pending = await admin.call('session.pending.get', {'session_id':sid})
        ok(pending.get('pending') is False, 'global stop retires the queued compound message', pending)
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        state = await admin.call('emergency.status')
        ok(state.get('engaged') is True, 'global stop remains engaged after restart', state)
        await admin.call('emergency.resume')
        idle_stop = await admin.call('session.send', {'session_id':sid, 'text':'stop everything'})
        state = await admin.call('emergency.status')
        ok(idle_stop.get('disposition') == 'answered' and state.get('engaged') is True,
           'an admin can request global stop even when this conversation is idle', (idle_stop, state))
        await admin.call('emergency.resume')
        await admin.call('session.send', {'session_id':sid, 'text':'Another active turn'})
        await admin.call('session.send', {'session_id':sid, 'text':'Another queued turn'})
        database = Path(daemon.home, '.local/share/jarvis/team.db')
        with sqlite3.connect(database) as db:
            db.execute("CREATE TRIGGER fail_quarantine BEFORE INSERT ON stopped_pending_turns BEGIN SELECT RAISE(ABORT, 'fixture failure'); END")
        failed_stop = await admin.call('session.send', {'session_id':sid, 'text':'Stop everything'})
        history = await admin.call('session.history', {'session_id':sid, 'since_seq':-1})
        events = [row.get('ev', {}) for row in history.get('events', [])]
        warning = [e for e in events if e.get('source') == 'progress_status' and 'could not save part of the stop' in e.get('text', '')]
        ok(failed_stop.get('disposition') == 'answered' and len(warning) == 1,
           'the chat reply warns when durable stop retirement fails', (failed_stop, warning))
        with sqlite3.connect(database) as db:
            db.execute('DROP TRIGGER fail_quarantine')
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'natural stop smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
