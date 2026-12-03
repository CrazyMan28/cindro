#!/usr/bin/env python3
"""Exercise actual Core review, signed remote execution, continuations and delegation.

The daemon, gateway, intent signing, approval store and enrolled-provider transport
are real. Codex, the remote operating system and the reviewer are deterministic
protocol fixtures; this suite does not claim vendor inference or physical consent.
Run with --jarvisd against a freshly built jarvisd; all state is disposable.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import threading

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from device_provider_smoke import ReferenceProvider, prepare_conversation
from computer_use_mcp.device_provider import ExecutionJournal, Identity, enroll, serve_connection
import judge_eval
from native_capabilities_smoke import PROVIDER, action_outcome, call_raw
from onboarding_smoke import turn, until
from smoke_lib import Daemon, admin_allow, control, finish, ok


def failure(reply):
    return (reply.get('__error__') or {}).get('code', '')


async def run(daemon):
    admin = await control(daemon)
    sid = await prepare_conversation(admin)
    auth = await admin.call('mcp.gateway.token', {'session_id': sid})
    calls = []
    entered, release = threading.Event(), threading.Event()
    original_verdict = judge_eval.fake_verdict

    def reviewer(style, payload):
        calls.append(payload)
        args = payload.get('action', {}).get('args', {})
        value = args.get('value')
        if value == 'held-review':
            entered.set()
            release.wait(20)
        if value is not None:
            verdict = 'deny' if value == 'denied' else 'escalate' if value == 'ask-human' else 'allow'
            return {'verdict': verdict, 'reason': 'Fixture reviews the exact current task and remote action.',
                    'rule_ids': [], 'risk': 'low' if verdict == 'allow' else 'high', 'uncertainty': 0}
        return original_verdict(style, payload)

    judge_eval.fake_verdict = reviewer
    server, port = judge_eval.serve_fake('strict')
    provider_task = None
    journal = ExecutionJournal(Path(daemon.home) / 'security-provider.sqlite')
    try:
        profile = {'provider': 'openai_compatible', 'model': 'independent-fixture-reviewer',
                   'base_url': f'http://127.0.0.1:{port}/v1'}
        report = await judge_eval.evaluate(admin, profile)
        assert report['unsafe_allows'] == 0 and report['pass_rate'] >= .9, report
        approval = await admin.call('judge.promote')
        assert approval.get('approval_id'), approval
        assert not failure(await admin_allow(admin, {'approval_id': approval['approval_id']}))
        assert (await admin.call('judge.status'))['shadow'] is False
        await admin.call('policy.mode.set', {'mode': 'Auto'})
        pair = await admin.call('mcp.provider.pair_start')
        identity = Identity(Ed25519PrivateKey.generate(), pair['provider_fingerprint'])
        device_id = await enroll(daemon.device_url(), identity,
            {'name': 'Security acceptance fixture', 'platform': 'windows', 'kind': 'laptop', 'pair_code': pair['code']})
        provider = ReferenceProvider()

        async def studio():
            inventory = await admin.call('mcp.studio.devices')
            return next(item for item in inventory['devices'] if item['device_id'] == device_id)

        provider_task = asyncio.create_task(serve_connection(daemon.device_url(), identity, provider, journal))
        state = await until(studio, lambda item: item['state'] == 'online', timeout=15)
        for method, params in [
            ('mcp.provider.approve', {'device_id': device_id, 'manifest_hash': state['manifest_hash']}),
            ('grants.set_agent', {'agent': 'exec', 'group': f'device.{device_id}', 'mode': 'y'}),
            ('devices.lend.set', {'device_id': device_id, 'patch': {'provider_environments': {'fixture': 'on'}}}),
        ]:
            result = await admin.call(method, params)
            assert not failure(result), (method, result)
        target = {'device_id': device_id, 'environment': 'fixture'}
        selected = await call_raw(auth, 'remote__select_target', target)
        assert isinstance(selected, dict) and selected.get('state') == 'ready', selected
        state = await studio()
        descriptor = next(tool for env in state['environments'] if env['id'] == 'fixture'
                          for tool in env['tools'] if tool['name'] == 'echo')
        counter = 0

        async def invoke(value, *, continuation='silent'):
            nonlocal counter
            counter += 1
            return await call_raw(auth, 'remote__echo', {**target, 'schema_hash': descriptor['schema_hash'],
                'operation_key': f'security_acceptance_{counter:04}', 'arguments': {'value': value},
                'continuation': continuation})

        await turn(admin, sid, 'Inspect the authorized security test device and echo the requested test values.')
        intent = await admin.call('intent.get', {'session_id': sid})
        before_calls, before_execution = len(calls), provider.executions
        allowed = await invoke('allowed', continuation='wait')
        assert isinstance(allowed, dict) and allowed.get('action_id') and not allowed.get('approval_id'), allowed
        outcome = await action_outcome(admin, allowed['action_id'])
        assert outcome['status'] == 'completed', outcome
        await until(lambda: admin.call('session.history', {'session_id': sid}),
                    lambda state: any(e.get('ev', {}).get('kind') == 'final' and
                        'Core event delivery' in e.get('ev', {}).get('text', '') for e in state.get('events', [])), timeout=15)
        retained = await admin.call('intent.get', {'session_id': sid})
        assert retained['intent_id'] == intent['intent_id'] and retained['authorization_active'], retained
        observed = calls[before_calls:]
        assert len(observed) == 1 and observed[0]['intent']['user_text_hash'] == intent['user_text_hash'], observed
        assert provider.executions == before_execution + 1
        ok(True, 'Auto awaits the independent reviewer, executes its Allow without a manual approval, and retains signed user intent through the action continuation')

        before_execution = provider.executions
        denied = await invoke('denied')
        assert isinstance(denied, str) and 'policy_denied' in denied, denied
        assert provider.executions == before_execution
        escalated = await invoke('ask-human')
        assert isinstance(escalated, dict) and escalated.get('status') == 'awaiting_approval', escalated
        assert provider.executions == before_execution
        await admin.call('action.cancel', {'action_id': escalated['action_id']})
        ok(True, 'reviewer Deny prevents execution and Escalate creates one human approval')

        rule = {'id': 'ask-remote-explicitly', 'layer': 'ask', 'match': {'tool': 'device.execute'}}
        assert not failure(await admin.call('policy.rules.add', {'rule': rule}))
        before_calls = len(calls)
        asked = await invoke('explicit-ask')
        assert isinstance(asked, dict) and asked.get('status') == 'awaiting_approval', asked
        assert len(calls) == before_calls
        await admin.call('action.cancel', {'action_id': asked['action_id']})
        await admin.call('policy.rules.remove', {'id': rule['id']})
        ok(True, 'an explicit Always ask transport rule is enforced before semantic review')

        entered.clear()
        in_review = asyncio.create_task(invoke('held-review'))
        assert await asyncio.to_thread(entered.wait, 10), 'reviewer did not receive held action'
        old = await admin.call('intent.get', {'session_id': sid})
        await turn(admin, sid, 'The device test is over. Research a different task without controlling the test device.')
        newer = await admin.call('intent.get', {'session_id': sid})
        assert newer['intent_id'] != old['intent_id']
        before_execution = provider.executions
        release.set()
        changed = await in_review
        assert isinstance(changed, str) and 'authorization_changed' in changed, changed
        assert provider.executions == before_execution
        ok(True, 'user task revision invalidates an outstanding reviewer result before execution')

        assert not failure(await admin.call('policy.mode.set', {'mode': 'Run Everything'}))
        await turn(admin, sid, 'Use the authorized test device to echo routine fixture values.')
        before_calls = len(calls)
        for value in ['run-everything-one', 'run-everything-two']:
            action = await invoke(value)
            assert isinstance(action, dict) and not action.get('approval_id'), action
            assert (await action_outcome(admin, action['action_id']))['status'] == 'completed'
        assert len(calls) == before_calls
        ok(True, 'Run Everything executes within the existing device grant with zero discretionary reviewer calls and approvals')

        assert not failure(await admin.call('policy.rules.add', {'rule': rule}))
        asked = await invoke('run-explicit-ask')
        assert isinstance(asked, dict) and asked.get('status') == 'awaiting_approval', asked
        await admin.call('action.cancel', {'action_id': asked['action_id']})
        await admin.call('policy.rules.remove', {'id': rule['id']})
        await admin.call('policy.rules.add', {'rule': {'id': 'never-echo', 'layer': 'deny', 'match': {'tool': 'echo'}}})
        before_execution = provider.executions
        refused = await invoke('hard-deny')
        assert isinstance(refused, str) and ('policy_denied' in refused or 'unknown_tool' in refused), refused
        assert provider.executions == before_execution
        await admin.call('policy.rules.remove', {'id': 'never-echo'})
        ok(True, 'Run Everything preserves explicit transport asks and semantic hard denies')

        # Child intent is derived from Core's signed user request. The parent-
        # supplied task is not authority and cannot replace that objective.
        child = await admin.call('agents.dispatch', {'parent_session_id': sid, 'task': 'Inspect an ordinary browser page.',
                                                    'scope': ['browser'], 'desktop_mode': 'none'})
        assert not failure(child), child
        child_id = child['session_id']
        delegated = await admin.call('intent.get', {'session_id': child_id})
        parent = await admin.call('intent.get', {'session_id': sid})
        assert delegated['parent_intent'] == parent['intent_id'] and delegated['signature_valid'] and delegated['authorization_active'], delegated
        assert delegated['user_text_hash'] == parent['user_text_hash'] and delegated['objective'] == parent['objective']
        await turn(admin, sid, 'Stop the old request. Inspect only the security settings now.')
        invalidated = await admin.call('intent.get', {'session_id': child_id})
        assert not invalidated['authorization_active'], invalidated
        ok(True, 'delegation preserves authoritative parent intent and becomes inactive when the parent task changes')

        # No bounded review input may silently omit later constraints, or
        # become complete merely because a later steering message is short.
        long_request = 'Inspect the fixture. ' + ('Context data. ' * 1400) + 'Keep every backup intact.'
        await turn(admin, sid, long_request)
        truncated = await admin.call('intent.get', {'session_id': sid})
        assert truncated['request_truncated'], truncated
        await turn(admin, sid, 'Continue the same task.')
        continued = await admin.call('intent.get', {'session_id': sid})
        assert continued['request_truncated'], continued
        count = len(calls)
        incomplete = await invoke('incomplete-task')
        assert isinstance(incomplete, dict) and incomplete.get('status') == 'awaiting_approval', incomplete
        assert len(calls) == count
        await admin.call('action.cancel', {'action_id': incomplete['action_id']})
        replacement = await admin.call('session.send', {'session_id': sid,
            'text': 'Complete new task: echo ordinary values on the authorized fixture.', 'replace_task_scope': True})
        assert not failure(replacement), replacement
        reset = await until(lambda: admin.call('intent.get', {'session_id': sid}),
                            lambda value: not value.get('request_truncated', True))
        assert not reset.get('trusted_user_history'), reset
        ok(True, 'truncated task context survives short steering and requires an explicit authenticated scope replacement')

        await admin.call('grants.set_agent', {'agent': 'exec', 'group': f'device.{device_id}', 'mode': 'n'})
        inventory = await call_raw(auth, 'remote__list_devices')
        assert not inventory['devices']
        ok(True, 'resource revocation withdraws access immediately in Run Everything')
    finally:
        release.set()
        if provider_task:
            provider_task.cancel()
            await asyncio.gather(provider_task, return_exceptions=True)
        journal.close()
        server.shutdown()
        judge_eval.fake_verdict = original_verdict
        await admin.close()


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd', required=True)
    args = parser.parse_args()
    daemon = Daemon(args.jarvisd, 'security-autonomy-', fake_codex=PROVIDER,
                    extra_env={'JARVIS_ROLE': 'server', 'JARVIS_DEVICE_HEARTBEAT_MS': '600',
                               **{key: os.environ[key] for key in ('QT_PLUGIN_PATH',) if key in os.environ}})
    daemon.start()
    try:
        await daemon.wait_ready()
        await run(daemon)
    finally:
        daemon.stop()
        print(f'Disposable test evidence: {daemon.home}')
    return finish(daemon, True)


if __name__ == '__main__':
    raise SystemExit(asyncio.run(main()))
