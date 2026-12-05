#!/usr/bin/env python3
"""Emergency reconciliation tracks separately cancelled conversation providers."""
import argparse
import asyncio
import os
import shlex
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from companion_concurrent_opinion_smoke import FAKE, SERVER
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for


async def run(binary):
    daemon = Daemon(binary, 'companion-sidecar-stop-', fake_codex=FAKE)
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        bot = (await admin.call('bots.hire', {'bot':{'name':'Separate reply fixture'}}))['bot']['id']
        sid = (await admin.call('bots.standing', {'id':bot}))['session_id']
        await admin.call('session.send', {'session_id':sid, 'text':'Work on a long task'})
        sidecar = await admin.call('session.send', {'session_id':sid, 'text':'What is a black hole?'})
        stopped = await admin.call('emergency.stop', {'reason':'fixture sidecar stop'})
        remaining = stopped.get('report', {}).get('remaining', {})
        ok(sidecar.get('disposition') == 'conversing' and remaining.get('separate_replies_stopping', 0) >= 1 and
           remaining.get('clean') is False,
           'the stop snapshot does not claim a retiring separate provider is clear', (sidecar, remaining))
        await asyncio.sleep(2)
        checked = await admin.call('emergency.stop', {'reason':'fixture sidecar recheck'})
        remaining = checked.get('report', {}).get('remaining', {})
        ok(remaining.get('separate_replies_stopping') == 0,
           'the separate provider leaves reconciliation after its object is retired', remaining)
        daemon.stop()
        shorter = SERVER.replace('(45 if number == 1 else (0.5 if number == 2 else 3))',
                                 '(0.5 if number == 1 else 45)')
        assert shorter != SERVER
        second = '#!/bin/sh\nexec python3 -u -c ' + shlex.quote(shorter) + ' "$@"\n'
        daemon = Daemon(binary, 'companion-sidecar-stop-after-main-', fake_codex=second)
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        bot = (await admin.call('bots.hire', {'bot':{'name':'Separate reply after main'}}))['bot']['id']
        sid = (await admin.call('bots.standing', {'id':bot}))['session_id']
        await admin.call('session.send', {'session_id':sid, 'text':'A short main task'})
        sidecar = await admin.call('session.send', {'session_id':sid, 'text':'What is a black hole?'})
        async def main_finished():
            state = await admin.call('emergency.status')
            return state.get('busy_sessions') == 0
        finished = await wait_for(main_finished, 10)
        stopped = await admin.call('emergency.stop', {'reason':'sidecar after main'})
        remaining = stopped.get('report', {}).get('remaining', {})
        ok(sidecar.get('disposition') == 'conversing' and bool(finished) and
           remaining.get('separate_replies_stopping', 0) >= 1 and remaining.get('clean') is False,
           'global stop cancels a separate reply even after its main turn finishes', (sidecar, finished, remaining))
        await asyncio.sleep(2)
        checked = await admin.call('emergency.stop', {'reason':'sidecar after main recheck'})
        remaining = checked.get('report', {}).get('remaining', {})
        ok(remaining.get('separate_replies_stopping') == 0,
           'the orphaned separate reply is retired after global stop', remaining)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'sidecar stop smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
