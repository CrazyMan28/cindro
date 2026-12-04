#!/usr/bin/env python3
"""An unresolved revision holds the worker and descendants across restart."""
import argparse
import asyncio
from pathlib import Path
import sqlite3
import sys

from chat_widgets_smoke import mcp
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for


async def run(binary):
    daemon = Daemon(binary, 'companion-revision-hold-', extra_env={'FAKE_CODEX_DELAY': '8'})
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
            ok(result.get('isError') and 'awaiting safe delivery' in str(result), f'pending revision holds the {label}', result)
        unrelated = await call(other)
        ok(not unrelated.get('isError'), 'an unrelated conversation remains usable', unrelated)
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        result = await call(parent)
        with sqlite3.connect(db_path) as db:
            state = db.execute("SELECT state FROM task_revision_delivery WHERE task_id='fixture-task'").fetchone()[0]
        ok(state == 'unconfirmed' and result.get('isError') and 'awaiting safe delivery' in str(result),
           'restart keeps an ambiguous delivery held without replay', (state, result))
        task_id = (await admin.call('task.create', {'title':'Revision completion fixture', 'prompt':'Do the fixture work', 'profile':'coder'}))['id']
        async def running():
            task = (await admin.call('task.get', {'id':task_id})).get('task', {})
            return task if task.get('status') == 'running' and task.get('session_id') else None
        task = await wait_for(running, 30)
        if not ok(bool(task), 'fixture task starts before the revision is staged', task):
            return finish(daemon, False)
        with sqlite3.connect(db_path) as db:
            db.execute("INSERT INTO task_revision_delivery(task_id,revision,session_id,thread_id,turn_id,state) VALUES(?,?,?,?,?,?)",
                       (task_id, 1, task['session_id'], 'fixture-thread', 'fixture-turn', 'pending'))
        async def stopped():
            task = (await admin.call('task.get', {'id':task_id})).get('task', {})
            return task if task.get('status') != 'running' else None
        final = await wait_for(stopped, 20)
        ok(final and final.get('status') == 'execution_unconfirmed',
           'provider completion cannot mark a task done while revision delivery is unresolved', final)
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
