#!/usr/bin/env python3
"""A non-steerable provider preserves a correction behind a review hold."""
import argparse
import asyncio
import json
from pathlib import Path
import sys

from chat_widgets_smoke import mcp
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for

CLAUDE = '''#!/usr/bin/env python3
import json, os, sys, time
from pathlib import Path
prompt = sys.stdin.read()
with (Path(os.environ["HOME"]) / "claude-calls.jsonl").open("a") as log:
    log.write(json.dumps({"args": sys.argv[1:], "prompt": prompt, "pid": os.getpid()}) + "\\n")
    log.flush()
while not (Path(os.environ["HOME"]) / ("release-" + str(os.getpid()))).exists():
    time.sleep(1)
print(json.dumps({"type":"result", "subtype":"success", "is_error":False, "result":"Fixture complete"}), flush=True)
'''


async def run(binary):
    daemon = Daemon(binary, 'companion-boundary-revision-')
    cli = Path(daemon.home, 'bin', 'claude')
    cli.write_text(CLAUDE)
    cli.chmod(0o755)
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        engine = await control(daemon, daemon.engine_token())
        created = await admin.call('task.create', {'title':'Boundary correction', 'prompt':'Original task',
            'profile':'coder', 'brain':'claude'})
        task_id = created['id']
        calls = Path(daemon.home, 'claude-calls.jsonl')

        async def running():
            row = (await admin.call('task.get', {'id':task_id})).get('task', {})
            return row if row.get('status') == 'running' and row.get('session_id') and calls.exists() else None

        task = await wait_for(running, 30)
        if not ok(bool(task), 'non-steerable CLI starts a task', task):
            return finish(daemon, False)
        before = await admin.call('intent.get', {'session_id':task['session_id']})
        forbidden = await engine.call('task.revise', {'id':task_id, 'expected_revision':0, 'text':'Forged'})
        revised = await admin.call('task.revise', {'id':task_id, 'expected_revision':0, 'text':'Check the second bug'})
        stale = await admin.call('task.revise', {'id':task_id, 'expected_revision':0, 'text':'Stale'})
        after = await admin.call('intent.get', {'session_id':task['session_id']})
        auth = await admin.call('mcp.gateway.token', {'session_id':task['session_id']})
        blocked = (await mcp(auth, 'tools/call', {'name':'native__current_time', 'arguments':{}}))[1].get('result', {})
        lines = [json.loads(line) for line in calls.read_text().splitlines()]
        ok('__error__' in forbidden and '__error__' in stale and revised.get('delivery') == 'queued_boundary' and
           revised.get('task', {}).get('revision_delivery') == 'queued_boundary' and len(lines) == 1 and
           'Check the second bug' not in json.dumps(lines) and blocked.get('isError') and
           before.get('intent_id') == after.get('intent_id'),
           'correction is saved as unsent and holds old authority without starting another turn',
           (forbidden, revised, stale, blocked))
        stopped = await admin.call('task.hold', {'id':task_id})
        retry = await admin.call('task.resume', {'id':task_id})
        review = await admin.call('task.reconcile', {'id':task_id, 'confirmed_stopped':True})
        resumed = await admin.call('task.resume', {'id':task_id})
        async def delivered():
            lines = [json.loads(line) for line in calls.read_text().splitlines()]
            return len(lines) >= 2 and 'Check the second bug' in json.dumps(lines[-1])
        ok(stopped.get('task', {}).get('status') == 'held' and '__error__' in retry and
           review.get('task', {}).get('revision_delivery') == 'reviewed' and '__error__' not in resumed and
           bool(await wait_for(delivered, 30)),
           'only explicit stop, review and resume deliver the saved correction', (stopped, retry, review, resumed))

        previous_calls = len(calls.read_text().splitlines())
        natural = (await admin.call('task.create', {'title':'Natural boundary', 'prompt':'Wait for completion',
            'profile':'coder', 'brain':'claude'}))['id']
        async def natural_running():
            row = (await admin.call('task.get', {'id':natural})).get('task', {})
            entries = [json.loads(line) for line in calls.read_text().splitlines()]
            return (row, entries[-1]) if row.get('status') == 'running' and len(entries) > previous_calls else None
        natural_run = await wait_for(natural_running, 30)
        if not ok(bool(natural_run), 'natural-boundary fixture starts', natural_run):
            return finish(daemon, False)
        queued = await admin.call('task.revise', {'id':natural, 'expected_revision':0, 'text':'Another requirement'})
        Path(daemon.home, 'release-' + str(natural_run[1]['pid'])).touch()
        async def natural_stopped():
            row = (await admin.call('task.get', {'id':natural})).get('task', {})
            return row if row.get('status') == 'execution_unconfirmed' else None
        natural_result = await wait_for(natural_stopped, 15)
        ok(queued.get('delivery') == 'queued_boundary' and bool(natural_result) and
           natural_result.get('revision_delivery') == 'queued_boundary',
           'completion before review cannot mark a task done or claim the correction was delivered', natural_result)

        second = (await admin.call('task.create', {'title':'Restart boundary', 'prompt':'Other work',
            'profile':'coder', 'brain':'claude'}))['id']
        phone, phone_id, _, _ = await pair_device(daemon, admin, 'boundary-phone')
        async def second_running():
            row = (await admin.call('task.get', {'id':second})).get('task', {})
            return row if row.get('status') == 'running' and row.get('session_id') else None
        second_task = await wait_for(second_running, 30)
        update = await phone.call('task.revise', {'id':second, 'expected_revision':0, 'text':'Keep this after restart'})
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        restored = (await admin.call('task.get', {'id':second})).get('task', {})
        ok(bool(second_task) and update.get('delivery') == 'queued_boundary' and
           restored.get('revision_delivery') == 'queued_boundary' and restored.get('status') == 'execution_unconfirmed',
           'restart preserves an unsent correction and requires review of interrupted work', (update, restored))
        await admin.call('devices.revoke', {'id':phone_id})
        revoked = (await admin.call('task.get', {'id':second})).get('task', {})
        review = await admin.call('task.reconcile', {'id':second, 'confirmed_stopped':True})
        await admin.call('task.resume', {'id':second})
        async def revoked_blocked():
            row = (await admin.call('task.get', {'id':second})).get('task', {})
            return row if row.get('status') == 'blocked' else None
        ok(revoked.get('revision_author_revoked') is True and review.get('task', {}).get('status') == 'held' and
           bool(await wait_for(revoked_blocked, 30)),
           'revoking the author after restart prevents the saved correction from being executed', (revoked, review))
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'boundary revision smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
