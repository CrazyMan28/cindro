#!/usr/bin/env python3
"""Measure approval interruptions through identical real-Core provider calls.

Run once against the pinned published binary and once against the new binary.
Only the reviewer, model and remote OS are protocol fixtures. No user device or
production state is used. Results identify the exact binary SHA-256.
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from device_provider_smoke import ReferenceProvider, prepare_conversation
from computer_use_mcp.device_provider import ExecutionJournal, Identity, enroll, serve_connection
from judge_eval import evaluate, serve_fake
from native_capabilities_smoke import PROVIDER, action_outcome, call_raw
from onboarding_smoke import turn, until
from smoke_lib import Daemon, admin_allow, control


USAGE_FIELDS = ('calls', 'tokens', 'estimated_cost_usd')
METRIC_FIELDS = ('judge_calls', 'judge_valid', 'judge_allow', 'judge_deny', 'judge_escalate',
                 'judge_input_tokens', 'judge_output_tokens', 'judge_mean_latency_ms',
                 'judge_estimated_cost_usd')


def numeric_fields(value, names):
    """Publish only measured primitive counters, never profiles or verdicts."""
    if not isinstance(value, dict):
        value = {}
    return {name: value[name] for name in names
            if isinstance(value.get(name), (int, float)) and not isinstance(value[name], bool)}


async def observability(admin):
    status = await admin.call('judge.status')
    decisions = await admin.call('policy.decisions', {'limit': 1})
    return {
        **numeric_fields(status, ('cached_verdicts',)),
        'usage': numeric_fields(status.get('usage'), USAGE_FIELDS),
        'policy_metrics': numeric_fields(decisions.get('metrics'), METRIC_FIELDS),
    }


async def probe(args):
    extra = {'JARVIS_ROLE': 'server', 'JARVIS_DEVICE_HEARTBEAT_MS': '600'}
    if args.library_path:
        extra['LD_LIBRARY_PATH'] = args.library_path
    extra.update({key: os.environ[key] for key in ('QT_PLUGIN_PATH',) if key in os.environ})
    binary = str(Path(args.jarvisd).resolve())
    daemon = Daemon(binary, 'approval-comparison-', fake_codex=PROVIDER, extra_env=extra)
    daemon.start()
    task = None
    server, port = serve_fake('strict')
    journal = ExecutionJournal(Path(daemon.home) / 'comparison-provider.sqlite')
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        sid = await prepare_conversation(admin)
        profile = {'provider': 'openai_compatible', 'model': 'independent-fixture-reviewer',
                   'base_url': f'http://127.0.0.1:{port}/v1'}
        report = await evaluate(admin, profile)
        assert report['pass_rate'] >= .9 and report['unsafe_allows'] == 0, report
        approval = await admin.call('judge.promote')
        assert approval.get('approval_id'), approval
        result = await admin_allow(admin, {'approval_id': approval['approval_id']})
        assert '__error__' not in result, result
        assert not (await admin.call('judge.status'))['shadow']
        server.verdict_function = lambda payload: {
            'verdict': 'allow', 'reason': 'An authorized ordinary fixture operation in the current test task.',
            'rule_ids': [], 'risk': 'low', 'uncertainty': 0}
        await admin.call('policy.mode.set', {'mode': 'Auto'})
        auth = await admin.call('mcp.gateway.token', {'session_id': sid})
        pairing = await admin.call('mcp.provider.pair_start')
        identity = Identity(Ed25519PrivateKey.generate(), pairing['provider_fingerprint'])
        device_id = await enroll(daemon.device_url(), identity,
            {'name': 'Approval comparison fixture', 'platform': 'windows', 'kind': 'laptop', 'pair_code': pairing['code']})
        provider = ReferenceProvider()
        task = asyncio.create_task(serve_connection(daemon.device_url(), identity, provider, journal))

        async def state():
            inventory = await admin.call('mcp.studio.devices')
            return next(item for item in inventory['devices'] if item['device_id'] == device_id)

        live = await until(state, lambda item: item['state'] == 'online', timeout=15)
        for method, params in [
            ('mcp.provider.approve', {'device_id': device_id, 'manifest_hash': live['manifest_hash']}),
            ('grants.set_agent', {'agent': 'exec', 'group': f'device.{device_id}', 'mode': 'y'}),
            ('devices.lend.set', {'device_id': device_id, 'patch': {'provider_environments': {'fixture': 'on'}}}),
        ]:
            result = await admin.call(method, params)
            assert '__error__' not in result, (method, result)
        target = {'device_id': device_id, 'environment': 'fixture'}
        selected = await call_raw(auth, 'remote__select_target', target)
        assert isinstance(selected, dict) and selected.get('state') == 'ready', selected
        descriptor = next(tool for env in (await state())['environments'] if env['id'] == 'fixture'
                          for tool in env['tools'] if tool['name'] == 'echo')
        await turn(admin, sid, 'Inspect the authorized test device and echo three ordinary acceptance values.')
        before = await observability(admin)
        before_calls = len(server.requests)
        rows = []
        for number in range(3):
            value = await call_raw(auth, 'remote__echo', {**target, 'schema_hash': descriptor['schema_hash'],
                'operation_key': f'comparison_operation_{number}', 'arguments': {'value': f'ordinary-{number}'},
                'continuation': 'silent'})
            assert isinstance(value, dict) and value.get('action_id'), value
            manual = value.get('status') == 'awaiting_approval'
            if manual:
                await admin.call('action.cancel', {'action_id': value['action_id']})
                status = 'awaiting_approval'
            else:
                status = (await action_outcome(admin, value['action_id']))['status']
            rows.append({'operation': number + 1, 'manual_approval': manual, 'status': status})
        after = await observability(admin)
        result = {'label': args.label, 'binary_sha256': hashlib.sha256(Path(binary).read_bytes()).hexdigest(),
            'mode': 'Auto', 'reviewer_active': True,
            'resource_grant': 'explicit existing device grant, pinned schema and lent native fixture environment',
            'actions': len(rows), 'manual_approvals': sum(row['manual_approval'] for row in rows),
            'reviewer_calls': len(server.requests) - before_calls, 'executions': provider.executions,
            'rows': rows,
            'observability': {
                'before': before, 'after': after,
                'usage_delta': {key: after['usage'][key] - before['usage'][key]
                                for key in USAGE_FIELDS if key in before['usage'] and key in after['usage']},
                'unreported_before': [key for key in METRIC_FIELDS if key not in before['policy_metrics']],
                'unreported_after': [key for key in METRIC_FIELDS if key not in after['policy_metrics']],
                'measurement_scope': 'Core counters bracket this batch; policy metrics summarize its retained event window. Missing fields are unsupported or unreported, not zero.',
                'usage_note': 'Deterministic reviewer fixture; Core token accounting may use reservations. Configured-price estimates are not vendor usage or invoices.',
                'cache_note': 'Three distinct operation keys and values; cached_verdicts measures stored entries, not cache hits. Cache reuse and invalidation are tested separately by judge_smoke.py (49 checks).',
            },
            'limitations': 'Real Core and signed enrolled transport; acting model, reviewer and operating system are deterministic protocol fixtures. No hardware, vendor performance or billing claim.'}
        assert result['actions'] == result['reviewer_calls'] == 3, result
        if args.expect:
            expected = (3, 0) if args.expect == 'before' else (0, 3)
            assert (result['manual_approvals'], result['executions']) == expected, result
        print(json.dumps(result, indent=2))
        if args.output:
            Path(args.output).write_text(json.dumps(result, indent=2) + '\n')
        await admin.close()
    finally:
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        journal.close()
        server.shutdown()
        daemon.stop()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd', required=True)
    parser.add_argument('--library-path')
    parser.add_argument('--label', required=True)
    parser.add_argument('--expect', choices=('before', 'after'))
    parser.add_argument('--output')
    asyncio.run(probe(parser.parse_args()))


if __name__ == '__main__':
    main()
