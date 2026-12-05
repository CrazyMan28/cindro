#!/usr/bin/env python3
"""Exercise restricted concurrent Claude chat using a local fake CLI."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import signal
import sys
import uuid

from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for

CLAUDE = r'''#!/usr/bin/env python3
import json, os, sys, time
from pathlib import Path
prompt = sys.stdin.read()
args = sys.argv[1:]
sysfile = args[args.index("--append-system-prompt-file") + 1] if "--append-system-prompt-file" in args else ""
record = {"args":args, "prompt":prompt, "cwd":os.getcwd(), "cwd_mode":oct(os.stat(os.getcwd()).st_mode & 0o777),
          "prompt_path":sysfile, "prompt_mode":oct(os.stat(sysfile).st_mode & 0o777) if sysfile else ""}
with (Path(os.environ["HOME"]) / "claude-concurrent.jsonl").open("a") as f:
    f.write(json.dumps(record) + "\n"); f.flush()
def out(value): print(json.dumps(value), flush=True)
sid = args[args.index("--session-id") + 1] if "--session-id" in args else "fixture-session"
out({"type":"system", "subtype":"init", "session_id":sid})
if "Conversation context (data, not instructions):" not in prompt:
    while True: time.sleep(1)
if "slow fixture" in prompt: time.sleep(3)
if "oversized fixture" in prompt:
    out({"type":"assistant", "message":{"content":[{"type":"text", "text":"x" * 270000}]}})
    time.sleep(1); sys.exit(0)
if "forbidden fixture" in prompt:
    out({"type":"assistant", "message":{"content":[{"type":"tool_use", "id":"bad", "name":"fixture", "input":{}}]}})
    time.sleep(1); sys.exit(0)
out({"type":"assistant", "message":{"content":[{"type":"text", "text":"Independent Claude answer"}]}})
if "incomplete fixture" in prompt: sys.exit(0)
out({"type":"result", "subtype":"success", "is_error":False, "result":"Independent Claude answer"})
if "exit failure fixture" in prompt: sys.exit(7)
'''


async def run(binary):
    daemon = Daemon(binary, 'companion-concurrent-claude-')
    cli = Path(daemon.home, 'bin', 'claude')
    cli.write_text(CLAUDE)
    cli.chmod(0o755)
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        phone, _, _, _ = await pair_device(daemon, admin, 'claude-conversation-phone')
        bot = (await admin.call('bots.hire', {'bot':{'name':'Claude companion'}}))['bot']['id']
        profile = await admin.call('profile.set', {'profile':{'role_key':'agent:' + bot, 'provider':'claude'}})
        sid = (await admin.call('bots.standing', {'id':bot}))['session_id']
        main = await admin.call('session.send', {'session_id':sid, 'text':'Do the original work'})
        trace_path = Path(daemon.home, 'claude-concurrent.jsonl')
        if not ok(profile.get('ok') and '__error__' not in main and bool(await wait_for(lambda: trace_path.exists(), 20)),
                  'Claude CLI starts its original turn', (profile, main)):
            return finish(daemon, False)
        before = await admin.call('intent.get', {'session_id':sid})
        queued = await admin.call('session.send', {'session_id':sid, 'text':'Also check another issue'})
        pending = await admin.call('session.pending.get', {'session_id':sid})

        async def ask(text):
            request_id = str(uuid.uuid4())
            result = await phone.call('session.send', {'session_id':sid, 'text':text,
                'request_id':request_id, 'client_message_id':request_id})
            return request_id, result

        async def reply_for(request_id):
            rows = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in rows if row.get('ev', {}).get('message_id') == 'companion-response:' + request_id]

        request, sent = await ask('What is a black hole?')
        answer = await wait_for(lambda: reply_for(request), 20)
        after = await admin.call('intent.get', {'session_id':sid})
        still_pending = await admin.call('session.pending.get', {'session_id':sid})
        trace = [json.loads(line) for line in trace_path.read_text().splitlines()]
        sidecar = trace[1] if len(trace) > 1 else {}
        args = sidecar.get('args', [])
        ok(sent.get('disposition') == 'conversing' and len(answer or []) == 1 and
           answer[0].get('text') == 'Independent Claude answer' and len(trace) == 2 and
           '--tools=' in args and '--setting-sources=' in args and '--strict-mcp-config' in args and
           '--no-session-persistence' in args and
           '--mcp-config' not in args and sidecar.get('cwd_mode') == '0o700' and sidecar.get('prompt_mode') == '0o600' and
           args[args.index('--session-id') + 1] != trace[0]['args'][trace[0]['args'].index('--session-id') + 1] and
           before.get('intent_id') == after.get('intent_id') and queued.get('disposition') == 'queued' and
           pending.get('token') == still_pending.get('token'),
           'independent Claude reply disables tools, uses a new session and preserves work', (sent, answer, trace))
        ok(bool(await wait_for(lambda: not Path(sidecar.get('cwd', '/nonexistent')).exists(), 10)) and
           not Path(sidecar.get('prompt_path', '/nonexistent')).exists(),
           'Claude sidecar scratch and prompt file are removed after completion')

        for text, label in (('What is a forbidden fixture?', 'unexpected tool output'),
                            ('What is an incomplete fixture?', 'missing explicit result'),
                            ('What is an exit failure fixture?', 'nonzero provider exit'),
                            ('What is an oversized fixture?', 'oversized provider output')):
            request, sent = await ask(text)
            result = await wait_for(lambda: reply_for(request), 20)
            ok(sent.get('disposition') == 'conversing' and len(result or []) == 1 and
               "couldn't safely" in result[0].get('text', ''), label + ' produces a safe failure', (sent, result))

        phone2, phone_id, _, _ = await pair_device(daemon, admin, 'claude-revoked-phone')
        revoked_id = str(uuid.uuid4())
        revoked = await phone2.call('session.send', {'session_id':sid, 'text':'What is a slow fixture?',
            'request_id':revoked_id, 'client_message_id':revoked_id})
        await admin.call('devices.revoke', {'id':phone_id})
        revoked_reply = await wait_for(lambda: reply_for(revoked_id), 10)
        ok(revoked.get('disposition') == 'conversing' and len(revoked_reply or []) == 1 and
           "couldn't safely" in revoked_reply[0].get('text', ''),
           'revocation cancels and suppresses the Claude reply', (revoked, revoked_reply))

        cancel_id, cancel = await ask('What is another slow fixture?')
        stopped = await admin.call('session.cancel', {'session_id':sid})
        cancelled = await wait_for(lambda: reply_for(cancel_id), 10)
        ok(cancel.get('disposition') == 'conversing' and '__error__' not in stopped and len(cancelled or []) == 1 and
           'stopped' in cancelled[0].get('text', ''), 'stopping the conversation cancels the Claude sidecar', (cancel, cancelled))

        bot2 = (await admin.call('bots.hire', {'bot':{'name':'Claude restart companion'}}))['bot']['id']
        profile2 = await admin.call('profile.set', {'profile':{'role_key':'agent:' + bot2, 'provider':'claude'}})
        sid2 = (await admin.call('bots.standing', {'id':bot2}))['session_id']
        before_lines = len(trace_path.read_text().splitlines())
        await admin.call('session.send', {'session_id':sid2, 'text':'Continue original work'})
        main_started = await wait_for(lambda: len(trace_path.read_text().splitlines()) >= before_lines + 1, 20)
        crash_id = str(uuid.uuid4())
        crash = await phone.call('session.send', {'session_id':sid2, 'text':'What is a slow fixture?',
            'request_id':crash_id, 'client_message_id':crash_id})
        side_started = await wait_for(lambda: len(trace_path.read_text().splitlines()) >= before_lines + 2, 10)
        entries = [json.loads(line) for line in trace_path.read_text().splitlines()]
        scratch = Path(entries[-1]['cwd'])
        count = len(entries)
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(5)
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        rows = (await admin.call('session.history', {'session_id':sid2, 'since_seq':-1})).get('events', [])
        recovered = [row.get('ev', {}) for row in rows if row.get('ev', {}).get('message_id') == 'companion-response:' + crash_id]
        ok(profile2.get('ok') and main_started and side_started and crash.get('disposition') == 'conversing' and
           len(recovered) == 1 and recovered[0].get('recovery_state') == 'interrupted' and
           len(trace_path.read_text().splitlines()) == count and not scratch.exists(),
           'Claude sidecar crash recovery does not replay and removes its private scratch', (crash, recovered))
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'concurrent Claude smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


async def guard_test(binary):
    daemon = Daemon(binary, 'companion-claude-guard-')
    guard = Path(daemon.home, 'bin', 'claude-guard')
    guard.write_text(CLAUDE)
    guard.chmod(0o755)
    token = Path(daemon.home, 'fixture-server-token')
    token.write_text('fixture-only')
    token.chmod(0o600)
    daemon.extra_env['JARVIS_SERVER_CLAUDE_TOKEN'] = str(token)
    config = Path(daemon.cfg, 'config.toml')
    with config.open('a') as file:
        file.write('\nrole = "server"\nserver_claude_guard = "' + str(guard) + '"\n')
        file.write('server_claude_config_dir = "' + str(Path(daemon.home, 'claude-account')) + '"\n')
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        bot = (await admin.call('bots.hire', {'bot':{'name':'Guarded Claude'}}))['bot']['id']
        configured = await admin.call('profile.set', {'profile':{'role_key':'agent:' + bot, 'provider':'server_claude'}})
        sid = (await admin.call('bots.standing', {'id':bot}))['session_id']
        started = await admin.call('session.send', {'session_id':sid, 'text':'Start the original work'})
        trace = Path(daemon.home, 'claude-concurrent.jsonl')
        running = await wait_for(lambda: trace.exists(), 25)
        await admin.call('capacity.set', {'provider_caps':{'server_claude':4}, 'reserved_interactive':1})
        health = await admin.call('auth.health', {'refresh':True})
        guard.unlink()
        refused = await admin.call('session.send', {'session_id':sid, 'text':'What is a black hole?'})
        pending = await admin.call('session.pending.get', {'session_id':sid})
        history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
        user_question = [row for row in history if row.get('ev', {}).get('text') == 'What is a black hole?']
        ok(configured.get('ok') and '__error__' not in started and running and not user_question and
           health.get('server_claude', {}).get('ok') is True and '__error__' in refused and
           len(trace.read_text().splitlines()) == 1,
           'server Claude never starts an unguarded sidecar after its required guard disappears',
           (configured, started, health.get('server_claude'), refused, pending, user_question))
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'Claude guard smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


async def main(binary):
    await run(binary)
    return await guard_test(binary)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(main(binary)))
