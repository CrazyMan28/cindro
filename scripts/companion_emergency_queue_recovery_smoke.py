#!/usr/bin/env python3
"""An emergency stop must not replay an older saved user turn after restart."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import signal
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok


async def run(binary):
    daemon = Daemon(binary, 'companion-emergency-queue-', extra_env={'FAKE_CODEX_DELAY':'30'})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        sid = (await admin.call('session.create', {'profile':'coder', 'brain':'codex', 'title':'Stop recovery'}))['session_id']
        await admin.call('session.send', {'session_id':sid, 'text':'Original work'})
        queued = await admin.call('session.send', {'session_id':sid, 'text':'Never replay after emergency stop'})
        ok(queued.get('disposition') == 'queued', 'save the follow-up before simulating a crash', queued)
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(timeout=10)
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        await admin.call('emergency.stop', {'reason':'fixture'})
        # Crash before the periodic held-queue synchronizer can retire the row.
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(timeout=10)
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        resumed = await admin.call('emergency.resume')
        await asyncio.sleep(5)
        history = await admin.call('session.history', {'session_id':sid, 'since_seq':-1})
        events = [row.get('ev', {}) for row in history.get('events', [])]
        ok('__error__' not in resumed and not any(e.get('role') == 'user' and e.get('text') == 'Never replay after emergency stop' for e in events),
           'the stopped queued turn is not dispatched after a second restart and resume', (resumed, events))
        notices = [e for e in events if e.get('source') == 'queue_recovery' and
                   e.get('message_id', '').startswith('emergency-queued:')]
        ok(len(notices) == 1, 'the stopped message has one durable recovery notice', notices)
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        await asyncio.sleep(4)
        history = await admin.call('session.history', {'session_id':sid, 'since_seq':-1})
        events = [row.get('ev', {}) for row in history.get('events', [])]
        notices = [e for e in events if e.get('source') == 'queue_recovery' and
                   e.get('message_id', '').startswith('emergency-queued:')]
        ok(len(notices) == 1 and not any(e.get('role') == 'user' and e.get('text') == 'Never replay after emergency stop' for e in events),
           'another restart neither duplicates the notice nor replays the message', notices)
        failing = (await admin.call('session.create', {'profile':'coder', 'brain':'codex', 'title':'Retirement failure'}))['session_id']
        await admin.call('session.send', {'session_id':failing, 'text':'Another running turn'})
        await admin.call('session.send', {'session_id':failing, 'text':'Retain this queued turn'})
        database = Path(daemon.home, '.local/share/jarvis/team.db')
        with sqlite3.connect(database) as db:
            db.execute("CREATE TRIGGER fail_quarantine BEFORE INSERT ON stopped_pending_turns BEGIN SELECT RAISE(ABORT, 'fixture failure'); END")
        failed_stop = await admin.call('emergency.stop', {'reason':'forced quarantine failure'})
        failed_resume = await admin.call('emergency.resume')
        failed_status = await admin.call('emergency.status')
        with sqlite3.connect(database) as db:
            retained = db.execute("SELECT count(*) FROM held WHERE kind='pending_turn' AND key=?", (failing,)).fetchone()[0]
        ok(failed_stop.get('report', {}).get('durable_queued_turns_retired') is False and
           '__error__' in failed_resume and retained == 1 and failed_status.get('remaining', {}).get('clean') is False,
           'a failed retirement preserves the turn and prevents emergency resume', (failed_stop, failed_resume, retained, failed_status))
        daemon.stop()
        latch = Path(daemon.home, '.local/share/jarvis/emergency_stop.json')
        saved_latch = json.loads(latch.read_text())
        saved_latch['last_report'] = {}  # crash after the initial latch, before the final report
        latch.write_text(json.dumps(saved_latch))
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        incomplete = await admin.call('emergency.status')
        ok(incomplete.get('engaged') is True and incomplete.get('remaining', {}).get('clean') is False,
           'a restart with an incomplete stop report remains unconfirmed', incomplete)
        with sqlite3.connect(database) as db:
            db.execute('DROP TRIGGER fail_quarantine')
        retried = await admin.call('emergency.resume')
        with sqlite3.connect(database) as db:
            retired = db.execute("SELECT count(*) FROM stopped_pending_turns WHERE session_id=?", (failing,)).fetchone()[0]
        ok('__error__' not in retried and retired == 1,
           'resume succeeds only after the saved turn is retired', (retried, retired))
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'emergency queue recovery smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
