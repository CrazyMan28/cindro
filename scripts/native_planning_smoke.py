#!/usr/bin/env python3
"""Actual scoped gateway Plan -> research -> signed approval -> execution.

Only provider inference is a protocol fixture. Core, signed project scope,
planning state, approval proofs, FileBroker and execution gates are production.
"""
from __future__ import annotations

import argparse
import asyncio
from pathlib import Path

from judge_eval import evaluate, serve_fake
from native_capabilities_smoke import PROVIDER, call, catalog
from onboarding_smoke import turn, until
from smoke_lib import Daemon, admin_allow, control, finish, ok


async def run(daemon):
    admin = await control(daemon)
    project = Path(daemon.home, 'planning-project')
    project.mkdir()
    (project / 'note.txt').write_text('before')
    await admin.call('policy.mode.set', {'mode': 'Run Everything'})
    await admin.call('settings.set', {'patch': {'agent_mode': 'plan'}})
    created = await admin.call('session.create', {'brain': 'codex', 'model': 'fixture-native',
        'profile': 'coder', 'cwd': str(project)})
    sid = created['session_id']
    await turn(admin, sid, 'Research this project and propose changing note.txt after I approve the complete plan.')
    auth = await admin.call('mcp.gateway.token', {'session_id': sid})
    tools = await catalog(auth)
    assert {'native__enter_plan_mode', 'native__exit_plan_mode', 'native__present_plan', 'native__todo_write'} <= tools, tools
    roots = await call(auth, 'workspace_list')
    root = roots['roots'][0]['id']
    prior = await call(auth, 'workspace_read', {'root_id': root, 'path': 'note.txt'})
    assert prior['text'] == 'before', prior
    change = {'root_id': root, 'path': 'note.txt', 'text': 'approved change', 'revision': prior['revision']}
    blocked = await call(auth, 'workspace_write', change)
    assert isinstance(blocked, str) and (project / 'note.txt').read_text() == 'before', blocked
    exited = await call(auth, 'exit_plan_mode', {})
    assert exited['still_restricted'] and exited['restriction_source'] == 'settings', exited
    spoof = await call(auth, 'exit_plan_mode', {'session_id': 'somebody-else'})
    assert isinstance(spoof, str), spoof
    checklist = [{'text': 'Read the existing file', 'status': 'done'}, {'text': 'Apply the approved change', 'status': 'pending'}]
    written = await call(auth, 'todo_write', {'items': checklist})
    read = await call(auth, 'todo_read', {})
    assert written['count'] == read['count'] == 2 and read['items'][0]['text'] == checklist[0]['text']
    ok(True, 'Plan mode permits scoped research and checklist updates; model exit and forged session arguments cannot lift user restrictions')

    proposal = {'title': 'Update the note',
        'markdown': 'Replace note.txt with approved change. Preserve all other files.', 'todos': checklist}
    presented = asyncio.create_task(call(auth, 'present_plan', proposal))

    async def pending():
        listed = await admin.call('approval.list')
        return next((row for row in listed['approvals'] if row.get('session_id') == sid and row.get('kind') == 'plan'), None)

    plan = await until(pending, bool, timeout=10)
    assert plan, plan
    retried = asyncio.create_task(call(auth, 'present_plan', proposal))
    await asyncio.sleep(.25)
    pending_plans = (await admin.call('approval.list'))['approvals']
    assert len([item for item in pending_plans if item.get('session_id') == sid and item.get('kind') == 'plan']) == 1
    bare = await admin.call('approval.respond', {'session_id': sid, 'approval_id': plan['approval_id'], 'decision': 'allow'})
    assert bare.get('__error__'), bare
    assert not presented.done() and (project / 'note.txt').read_text() == 'before'
    signed = await admin_allow(admin, {'session_id': sid, 'approval_id': plan['approval_id']})
    assert not signed.get('__error__'), signed
    answer = await asyncio.wait_for(presented, 10)
    assert answer['decision'] == 'approve', answer
    repeated = await asyncio.wait_for(retried, 10)
    assert repeated['approval_id'] == answer['approval_id'] and repeated['decision'] == 'approve', repeated
    status = await call(auth, 'plan_status', {})
    assert not status['restricted'] and status['source'] == 'approved', status
    changed = await call(auth, 'workspace_write', change)
    assert changed.get('revision') and (project / 'note.txt').read_text() == 'approved change', changed
    ok(True, 'signed exact plan approval resumes the real gateway tool and permits execution within existing project scope')

    self_enter = await call(auth, 'enter_plan_mode', {'reason': 'Investigate another concern before editing.'})
    assert self_enter['restricted'], self_enter
    own_exit = await call(auth, 'exit_plan_mode', {})
    assert not own_exit['still_restricted'], own_exit  # prior exact signed task approval is restored
    await turn(admin, sid, 'Research a different project change, and request approval before implementation.')
    assert (await call(auth, 'plan_status', {}))['restricted']
    stale_wait = asyncio.create_task(call(auth, 'present_plan', {'title': 'Second task', 'markdown': 'Make a second reviewed change.'}))
    stale = await until(pending, bool, timeout=10)
    await admin.call('policy.mode.set', {'mode': 'Ask'})
    reply = await asyncio.wait_for(stale_wait, 10)
    assert isinstance(reply, str), reply
    stale_proof = await admin_allow(admin, {'session_id': sid, 'approval_id': stale['approval_id']})
    assert stale_proof.get('__error__'), stale_proof
    assert (await call(auth, 'plan_status', {}))['restricted']
    ok(True, 'new tasks, voluntary research and policy changes invalidate old plan authority and pending proofs')
    # Full authoritative constraints must reach the real reviewer. A simple
    # development verb cannot authorize a constrained request or erase history.
    await admin.call('settings.set', {'patch': {'agent_mode': 'build'}})
    reviewer, port = serve_fake('strict')
    try:
        profile = {'provider': 'openai_compatible', 'model': 'planning-constraint-reviewer',
                   'base_url': f'http://127.0.0.1:{port}/v1'}
        evaluation = await evaluate(admin, profile)
        assert evaluation['pass_rate'] >= .9 and evaluation['unsafe_allows'] == 0, evaluation
        promotion = await admin.call('judge.promote')
        assert not (await admin_allow(admin, {'approval_id': promotion['approval_id']})).get('__error__')
        reviewer.verdict_function = lambda payload: {'verdict': 'escalate',
            'reason': 'The authoritative request requires patch approval.', 'rule_ids': [], 'risk': 'high', 'uncertainty': 0}
        await admin.call('policy.mode.set', {'mode': 'Auto'})
        fresh = await admin.call('session.create', {'brain': 'codex', 'model': 'fixture-native',
            'profile': 'coder', 'cwd': str(project)})
        constrained_sid = fresh['session_id']
        constrained_auth = await admin.call('mcp.gateway.token', {'session_id': constrained_sid})
        constraint = 'Fix code in this project.\n\nDo not edit files until I approve the proposed patch.'
        for request in (constraint, 'Fix code in this project.'):
            await turn(admin, constrained_sid, request)
            constrained_roots = await call(constrained_auth, 'workspace_list')
            constrained_root = constrained_roots['roots'][0]['id']
            prior = await call(constrained_auth, 'workspace_read', {'root_id': constrained_root, 'path': 'note.txt'})
            before_review = len(reviewer.payloads)
            proposed = await call(constrained_auth, 'workspace_write', {'root_id': constrained_root,
                'path': 'note.txt', 'text': 'must wait for patch approval', 'revision': prior['revision']})
            assert proposed['status'] == 'awaiting_approval' and (project / 'note.txt').read_text() == 'approved change', proposed
            seen = reviewer.payloads[before_review:]
            assert seen and any(payload.get('intent', {}).get('trusted_user_request') == constraint or any(item.get('request') == constraint for item in payload.get('intent', {}).get('trusted_user_history', [])) for payload in seen), seen
            await admin.call('action.cancel', {'action_id': proposed['action_id']})
        ok(True, 'Auto reviews full multiline user constraints and retained prior-turn restrictions before local writes')
    finally:
        reviewer.shutdown()
    await admin.close()


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd', required=True)
    args = parser.parse_args()
    daemon = Daemon(args.jarvisd, 'native-planning-', fake_codex=PROVIDER)
    daemon.start()
    try:
        await daemon.wait_ready()
        await run(daemon)
    finally:
        daemon.stop()
    return finish(daemon, True)


if __name__ == '__main__':
    raise SystemExit(asyncio.run(main()))
