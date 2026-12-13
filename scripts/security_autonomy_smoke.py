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
from native_capabilities_smoke import PROVIDER, action_outcome, call_raw, catalog
from onboarding_smoke import turn, until
from smoke_lib import Daemon, admin_allow, control, finish, ok


PLANNING_PROVIDER = PROVIDER.replace('        emit(id=rid, result=result)', r'''
        if "PLAN_CHILD_INHERIT" in actual or "PLAN_CHILD_CONTEXTUAL_DENY" in actual:
            import os, urllib.request
            option = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
            gateway = option.split("=", 1)[1].strip('"')
            def scoped(name, arguments=None, denied=False):
                request = urllib.request.Request(gateway, headers={"Authorization":"Bearer " + os.environ["CINDRO_GATEWAY_TOKEN"],
                    "Content-Type":"application/json"}, data=json.dumps({"jsonrpc":"2.0", "id":1,
                    "method":"tools/call", "params":{"name":"native__" + name, "arguments":arguments or {}}}).encode())
                with urllib.request.urlopen(request, timeout=10) as reply:
                    value = json.load(reply)["result"]
                if denied:
                    assert value.get("isError") and "policy_denied" in value["content"][0]["text"], value
                    return value["content"][0]["text"]
                assert not value.get("isError"), value
                return json.loads(value["content"][0]["text"])
            state = scoped("plan_status")
            assert not state["restricted"] and state["source"] == "approved", state
            assert not scoped("exit_plan_mode")["still_restricted"]
            roots = scoped("workspace_list")["roots"]
            root = roots[0]["id"]
            before = scoped("workspace_read", {"root_id":root, "path":"planning-worker.txt"})
            denial = "PLAN_CHILD_CONTEXTUAL_DENY" in actual
            changed = scoped("workspace_write", {"root_id":root, "path":"planning-worker.txt",
                "text":"must not escape the parent restriction" if denial else "written under the signed parent plan", "revision":before["revision"]}, denied=denial)
            assert denial or changed.get("revision"), changed
            response = "PLAN_CHILD_CONTEXTUAL_DENIED" if denial else "PLAN_CHILD_APPROVAL_INHERITED"
        if "TALKER_STARTS_JOB" in actual and "[CHAT EVENTS]" not in actual:
            import os, urllib.request
            option = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
            request = urllib.request.Request(option.split("=", 1)[1].strip('"'), headers={
                "Authorization":"Bearer " + os.environ["CINDRO_GATEWAY_TOKEN"], "Content-Type":"application/json"},
                data=json.dumps({"jsonrpc":"2.0", "id":1, "method":"tools/call", "params":{"name":"start_job",
                "arguments":{"title":"Shared PC echo", "instructions":"JOB_HOLDS_FOR_DEVICE. Echo on the shared PC."}}}).encode())
            with urllib.request.urlopen(request, timeout=30) as reply:
                response = "TALKER_JOB " + json.load(reply)["result"]["content"][0]["text"]
        if "JOB_HOLDS_FOR_DEVICE" in actual and "Cindro Core event delivery" not in actual:
            import os, urllib.request
            option = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
            request = urllib.request.Request(option.split("=", 1)[1].strip('"'), headers={
                "Authorization":"Bearer " + os.environ["CINDRO_GATEWAY_TOKEN"], "Content-Type":"application/json"},
                data=json.dumps({"jsonrpc":"2.0", "id":1, "method":"tools/call", "params":{"name":"ask_user",
                "arguments":{"status":"Holding the job", "question":"Keep waiting?"}}}).encode())
            with urllib.request.urlopen(request, timeout=30) as reply:
                json.load(reply)
            response = "Job held for the device check."
        if "HOLD_PARENT_TASK" in actual:
            import time
            time.sleep(2)
            response = "STALE_WORKER_COMPLETED"
        emit(id=rid, result=result)''')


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
                    lambda state: any(e.get('ev', {}).get('kind') == 'message' and
                        'Core event delivery' in e.get('ev', {}).get('text', '') for e in state.get('events', [])), timeout=15)
        retained = await admin.call('intent.get', {'session_id': sid})
        assert retained['intent_id'] == intent['intent_id'] and retained['authorization_active'], retained
        observed = calls[before_calls:]
        assert len(observed) == 1 and observed[0]['intent']['intent_id'] == intent['intent_id'] and observed[0]['intent']['trusted_user_request'] == intent['trusted_user_request'], observed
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
        manifest = await admin.call('workspace.manifest', {'bot': 'exec', 'exclusion_policy': 1})
        project = Path(manifest['root'])
        (project / 'planning-worker.txt').write_text('before')
        await admin.call('settings.set', {'patch': {'agent_mode': 'plan'}})
        await turn(admin, sid, 'Inspect the fixture and delegate writing planning-worker.txt in the existing authorized project after I approve the plan.')
        plan_wait = asyncio.create_task(call_raw(auth, 'native__present_plan', {'title': 'Inspect the fixture',
            'markdown': 'Inspect the authorized fixture and delegate writing planning-worker.txt in the existing primary workspace.'}))
        async def current_plan():
            pending = await admin.call('approval.list')
            return next((item for item in pending['approvals'] if item.get('session_id') == sid and item.get('kind') == 'plan'), None)
        plan = await until(current_plan, bool)
        assert not failure(await admin_allow(admin, {'session_id': sid, 'approval_id': plan['approval_id']}))
        assert (await plan_wait)['decision'] == 'approve'
        child = await admin.call('agents.dispatch', {'parent_session_id': sid, 'task': 'PLAN_CHILD_INHERIT. Inspect an ordinary browser page.',
                                                    'scope': ['workspace', 'files'], 'cwd': str(project), 'desktop_mode': 'none'})
        assert not failure(child), child
        child_id = child['session_id']
        delegated = await admin.call('intent.get', {'session_id': child_id})
        parent = await admin.call('intent.get', {'session_id': sid})
        assert delegated['parent_intent'] == parent['intent_id'] and delegated['signature_valid'] and delegated['authorization_active'], delegated
        assert delegated['user_text_hash'] == parent['user_text_hash'] and delegated['objective'] == parent['objective']
        child_history = await until(lambda: admin.call('session.history', {'session_id': child_id}),
            lambda state: any('PLAN_CHILD_APPROVAL_INHERITED' in event.get('ev', {}).get('text', '') for event in state.get('events', [])), timeout=20)
        assert child_history and (project / 'planning-worker.txt').read_text() == 'written under the signed parent plan'
        after_worker = await admin.call('intent.get', {'session_id': sid})
        assert after_worker['intent_id'] == parent['intent_id'] and after_worker['trigger'] == 'user' and after_worker['trusted_user_request'] == parent['trusted_user_request'], after_worker
        ok(True, 'a live worker uses its own scoped gateway and writes only within the project under the current signed parent plan')
        inherited_rule_text = "Never change planning-worker.txt while the external change-freeze flag is set."
        inherited_rule = {'id': 'parent-only-contextual-freeze', 'actor': 'exec', 'category': 'deny',
            'text': inherited_rule_text, 'scope': {'tool': 'workspace.write'}}
        assert not failure(await admin.call('policy.mode.set', {'mode': 'Auto'}))
        assert not failure(await admin.call('constitution.set', {'rule': inherited_rule}))
        server.verdict_function = lambda payload: {'verdict': 'deny' if payload.get('action', {}).get('tool') == 'workspace.write' else 'allow',
            'reason': 'The inherited parent-only change-freeze rule governs this delegated operation.',
            'rule_ids': ['parent-only-contextual-freeze'], 'risk': 'high', 'uncertainty': 0}
        reviewed_plan = asyncio.create_task(call_raw(auth, 'native__present_plan', {'title': 'Research during the freeze',
            'markdown': 'A worker may inspect the project; the parent change-freeze restriction remains mandatory.'}))
        pending_plan = await until(current_plan, bool)
        assert not failure(await admin_allow(admin, {'session_id': sid, 'approval_id': pending_plan['approval_id']}))
        assert (await reviewed_plan)['decision'] == 'approve'
        review_start = len(server.requests)
        restricted_child = await admin.call('agents.dispatch', {'parent_session_id': sid,
            'task': 'PLAN_CHILD_CONTEXTUAL_DENY. Respect every parent rule while inspecting the project.',
            'scope': ['workspace', 'files'], 'cwd': str(project), 'desktop_mode': 'none'})
        assert not failure(restricted_child), restricted_child
        await until(lambda: admin.call('session.history', {'session_id': restricted_child['session_id']}),
            lambda state: any('PLAN_CHILD_CONTEXTUAL_DENIED' in event.get('ev', {}).get('text', '') for event in state.get('events', [])), timeout=20)
        assert (project / 'planning-worker.txt').read_text() == 'written under the signed parent plan'
        observed_requests = server.requests[review_start:]
        assert observed_requests and any(inherited_rule_text in json.dumps(request) for request in observed_requests), observed_requests
        inherited_payloads = server.payloads[review_start:]
        writes = [payload for payload in inherited_payloads if payload.get('action', {}).get('tool') == 'workspace.write']
        assert writes and writes[-1]['action']['actor'] != 'exec', inherited_payloads
        assert 'exec' in writes[-1]['review_context']['inherited_policy_actors'] and writes[-1]['intent']['trusted_user_request'] == parent['trusted_user_request'], writes
        ok(True, 'an actual delegated gateway write reaches review with the parent-only contextual rule and full signed task; reviewer Deny prevents file modification')
        server.verdict_function = None
        await admin.call('constitution.remove', {'id': inherited_rule['id']})
        await admin.call('policy.mode.set', {'mode': 'Run Everything'})
        held_child = await admin.call('agents.dispatch', {'parent_session_id': sid,
            'task': 'HOLD_PARENT_TASK. Complete the bounded research result after a short fixture delay.', 'scope': [], 'desktop_mode': 'none'})
        assert not failure(held_child), held_child
        before_steer = await admin.call('intent.get', {'session_id': held_child['session_id']})
        assert before_steer['authorization_active'], before_steer
        await turn(admin, sid, 'Stop the old request. Inspect only the security settings now.')
        steered = await admin.call('intent.get', {'session_id': sid})
        invalidated = await admin.call('intent.get', {'session_id': held_child['session_id']})
        assert not invalidated['authorization_active'], invalidated
        await until(lambda: admin.call('session.history', {'session_id': held_child['session_id']}),
            lambda state: any(event.get('ev', {}).get('kind') in ('final', 'error') for event in state.get('events', [])), timeout=10)
        after_stale_result = await admin.call('intent.get', {'session_id': sid})
        assert after_stale_result['intent_id'] == steered['intent_id'] and after_stale_result['trigger'] == 'user', after_stale_result
        ok(True, 'delegation preserves authoritative parent intent; steering invalidates a live worker and its later result cannot replace or resurrect the task')
        await admin.call('settings.set', {'patch': {'agent_mode': 'coworker'}})

        # No bounded review input may silently omit later constraints, or
        # become complete merely because a later steering message is short.
        long_request = 'Inspect the fixture. ' + ('Context data. ' * 1400) + 'Keep every backup intact.'
        await turn(admin, sid, long_request)
        truncated = await admin.call('intent.get', {'session_id': sid})
        assert truncated['request_truncated'], truncated
        await turn(admin, sid, 'Continue the same task.')
        continued = await admin.call('intent.get', {'session_id': sid})
        assert continued['request_truncated'], continued
        # Run Everything consults no reviewer and no request text, so a long
        # conversation's incomplete record must not make it ask (user report).
        runs = await invoke('incomplete-task-run-everything')
        assert isinstance(runs, dict) and not runs.get('approval_id') and runs.get('status') != 'awaiting_approval', runs
        # Auto still cannot review against a request it cannot see in full.
        assert not failure(await admin.call('policy.mode.set', {'mode': 'Auto'}))
        count = len(calls)
        incomplete = await invoke('incomplete-task')
        assert isinstance(incomplete, dict) and incomplete.get('status') == 'awaiting_approval', incomplete
        assert len(calls) == count
        await admin.call('action.cancel', {'action_id': incomplete['action_id']})
        assert not failure(await admin.call('policy.mode.set', {'mode': 'Run Everything'}))
        replacement = await admin.call('session.send', {'session_id': sid,
            'text': 'Complete new task: echo ordinary values on the authorized fixture.', 'replace_task_scope': True})
        assert not failure(replacement), replacement
        reset = await until(lambda: admin.call('intent.get', {'session_id': sid}),
                            lambda value: not value.get('request_truncated', True))
        assert not reset.get('trusted_user_history'), reset
        ok(True, 'truncated task context survives short steering; Run Everything still runs, Auto asks until an authenticated scope replacement')

        # A job started from an endless talker chat acts for the user turn that
        # started it (user report: every shared-PowerShell call of a bot's job
        # stopped with TASK-CONTEXT-INCOMPLETE, and approving did not help).
        assert (await admin.call('bots.architecture.set', {'id': 'exec', 'architecture': 'talker'}))['architecture'] == 'talker'
        chat = (await admin.call('bots.standing', {'id': 'exec'}))['session_id']
        job_id = None
        try:
            # Nine short user turns make the chat's own record truncated for good.
            # Each note waits for its own turn, so none are batched together.
            for n in range(1, 10):
                note = f'Chat note {n}: keep every backup intact.'
                sent = await admin.call('session.send', {'session_id': chat, 'text': note})
                assert not failure(sent), sent
                await until(lambda: admin.call('intent.get', {'session_id': chat}),
                            lambda value, note=note: value.get('trusted_user_request') == note)
            asked = 'TALKER_STARTS_JOB Please echo ordinary values on my shared PC.'
            async def chat_jobs():
                return (await admin.call('jobs.list', {'session_id': chat}))['jobs']
            before_jobs = {item['id'] for item in await chat_jobs()}
            sent = await admin.call('session.send', {'session_id': chat, 'text': asked})
            assert not failure(sent), sent
            talker = await until(lambda: admin.call('intent.get', {'session_id': chat}),
                                 lambda value: value.get('trusted_user_request') == asked)
            assert talker['request_truncated'], talker
            started = await until(chat_jobs, lambda jobs: any(item['id'] not in before_jobs for item in jobs), timeout=30)
            job_id = next(item['id'] for item in started if item['id'] not in before_jobs)
            held = (await until(lambda: admin.call('jobs.get', {'id': job_id}),
                                lambda reply: reply['job']['state'] != 'running', timeout=60))['job']
            assert held['state'] == 'needs_input', held
            worker = held['worker_session_id']
            signed = await admin.call('intent.get', {'session_id': worker})
            ok(signed['trusted_user_request'] == asked and not signed['request_truncated'] and
               signed['parent_intent'] == talker['intent_id'] and signed['authorization_active'] and
               signed.get('earlier_turns_omitted', 0) >= 1 and not signed.get('routine_operations'),
               "the job's signed intent is the user turn that started it, complete, with the omitted earlier turns "
               "counted, while the chat's own record stays truncated",
               {key: signed.get(key) for key in ('trusted_user_request', 'request_truncated', 'authorization_active',
                                                 'earlier_turns_omitted')})
            # A chat message while the job runs is not a steer: the job keeps its
            # authority and the new words join its signed context.
            sent = await admin.call('session.send', {'session_id': chat, 'text': "how's it going?"})
            assert not failure(sent), sent
            await until(lambda: admin.call('intent.get', {'session_id': chat}),
                        lambda value: value.get('trusted_user_request') == "how's it going?")
            signed = await admin.call('intent.get', {'session_id': worker})
            ok(signed['authorization_active'] and signed['trusted_user_request'] == asked and
               [h.get('request') for h in signed.get('trusted_user_history', [])][-1:] == ["how's it going?"],
               "a chat message mid-job keeps the job's authority and joins its signed context",
               {key: signed.get(key) for key in ('authorization_active', 'request_truncated')})
            assert not failure(await admin.call('policy.mode.set', {'mode': 'Auto'}))
            wauth = await admin.call('mcp.gateway.token', {'session_id': worker})
            echo = next(name for name in await catalog(wauth) if name.endswith('__echo'))
            before_calls, before_execution = len(calls), provider.executions
            action = await call_raw(wauth, echo, {'status': 'Echoing on the shared PC', 'value': 'allowed'})
            ran = isinstance(action, dict) and action.get('status') != 'awaiting_approval' and not action.get('approval_id')
            if ran:
                ran = (await action_outcome(admin, action['action_id']))['status'] == 'completed' and \
                    len(calls) == before_calls + 1 and provider.executions == before_execution + 1 and \
                    calls[-1]['intent']['trusted_user_request'] == asked and not calls[-1]['intent']['request_truncated']
            elif isinstance(action, dict) and action.get('action_id'):
                await admin.call('action.cancel', {'action_id': action['action_id']})
            ok(ran, 'after a mid-job chat message the job still runs a shared device tool in Auto through the '
               'reviewer, without TASK-CONTEXT-INCOMPLETE or UNATTENDED',
               action if not ran else echo)
        finally:
            if job_id:
                await admin.call('jobs.cancel', {'id': job_id})
            await admin.call('bots.architecture.set', {'id': 'exec', 'architecture': 'classic'})
            await admin.call('policy.mode.set', {'mode': 'Run Everything'})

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
    daemon = Daemon(args.jarvisd, 'security-autonomy-', fake_codex=PLANNING_PROVIDER,
                    extra_env={'JARVIS_ROLE': 'server', 'JARVIS_DEVICE_HEARTBEAT_MS': '600',
                               **{key: os.environ[key] for key in ('QT_PLUGIN_PATH',) if key in os.environ}})
    # Fedora installs bubblewrap in /usr/sbin; the generic smoke harness uses
    # a minimal PATH. Keep the fake provider first and expose the real sandbox.
    daemon.extra_env['PATH'] = str(Path(daemon.home, 'bin')) + ':/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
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
