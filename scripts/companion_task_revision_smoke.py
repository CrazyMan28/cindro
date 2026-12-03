#!/usr/bin/env python3
"""Task corrections are saved once, attributed, and delivered to the right worker."""
import argparse
import asyncio
import os
from pathlib import Path
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for

FAKE = r'''#!/bin/sh
for a in "$@"; do
  if [ "$a" = "exec" ]; then
    cat > "$HOME/task-input.txt"
    echo '{"type":"thread.started","thread_id":"revision-thread"}'
    echo '{"type":"turn.started"}'
    sleep 5
    echo '{"type":"item.completed","item":{"id":"m1","type":"agent_message","text":"Done"}}'
    echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'
    exit 0
  fi
done
'''


async def run(binary):
    daemon = Daemon(binary, 'companion-revision-', fake_codex=FAKE)
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        await admin.call('settings.set', {'patch': {'let_jarvis_use_computer': False}})
        phone, _, _, _ = await pair_device(daemon, admin, 'revision-phone')
        engine = await control(daemon, daemon.engine_token())
        task = await admin.call('task.create', {'title':'Revision test', 'prompt':'Fix the first bug', 'profile':'coder',
            'spec': {'not_before': int(time.time() * 1000) + 12000}})
        tid = task['id']
        first = await phone.call('task.revise', {'id':tid, 'expected_revision':0, 'text':'Also test the second bug'})
        stale = await admin.call('task.revise', {'id':tid, 'expected_revision':0, 'text':'Stale change'})
        forbidden = await engine.call('task.revise', {'id':tid, 'expected_revision':1, 'text':'Forged change'})
        second = await admin.call('task.revise', {'id':tid, 'expected_revision':1, 'text':'Preserve the original behavior'})
        ok(first.get('task', {}).get('context_revision') == 1 and '__error__' in stale and '__error__' in forbidden and
           second.get('task', {}).get('context_revision') == 2, 'only current authenticated revisions are accepted',
           (first, stale, forbidden, second))
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        saved = await admin.call('task.get', {'id':tid})
        ok(saved.get('task', {}).get('context_revision') == 2, 'revision survives daemon restart', saved)
        path = Path(daemon.home, 'task-input.txt')
        ready = await wait_for(lambda: path.exists(), 30)
        prompt = path.read_text() if ready else ''
        ok('Fix the first bug' in prompt and 'Also test the second bug' in prompt and
           'Preserve the original behavior' in prompt and 'Stale change' not in prompt and 'Forged change' not in prompt,
           'the task worker receives the original task and accepted corrections once', prompt[-1500:])
        running = await admin.call('task.revise', {'id':tid, 'expected_revision':2, 'text':'Change active work'})
        state = await admin.call('task.get', {'id':tid})
        ok(running.get('__error__', {}).get('code') == 'not_available' and
           state.get('task', {}).get('context_revision') == 2,
           'running work rejects corrections until live authority can be revised safely', (running, state))
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'revision smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
