#!/usr/bin/env python3
"""A restricted opinion reply can run beside a busy standing Codex turn."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import shlex
import signal
import sqlite3
import sys
import time
import uuid

from smoke_lib import Daemon, FAKE_CODEX_APP_SERVER, control, find_jarvisd, finish, ok, pair_device, wait_for

SERVER = FAKE_CODEX_APP_SERVER.replace('thread_id = "fake-thread-1"', 'thread_id = f"fake-thread-{os.getpid()}"', 1)
SERVER = SERVER.replace('thread_id = params.get("threadId") or "fake-thread-1"',
                        'thread_id = params.get("threadId") or f"fake-thread-{os.getpid()}"')
SERVER = SERVER.replace('if stopped.wait(float(os.environ.get("FAKE_CODEX_DELAY", "0.2"))):',
                        'if stopped.wait(45 if number == 1 else (0.5 if number == 2 else 3)):' )
SERVER = SERVER.replace('    elif method in ("thread/start", "thread/resume"):\n',
    '    elif method in ("thread/start", "thread/resume"):\n'
    '        with (Path(os.environ["HOME"]) / "companion-provider.jsonl").open("a") as f:\n'
    '            f.write(json.dumps({"method": method, "params": params, "args": sys.argv, "cwd_mode": oct(os.stat(os.getcwd()).st_mode & 0o777), '
    '"config": (Path(os.environ.get("CODEX_HOME", "")) / "config.toml").read_text()}) + "\\n")\n')
SERVER = SERVER.replace('    elif method == "turn/start":\n',
    '    elif method == "turn/start":\n'
    '        with (Path(os.environ["HOME"]) / "companion-provider.jsonl").open("a") as f:\n'
    '            f.write(json.dumps({"method": method, "params": params}) + "\\n")\n')
SERVER = SERVER.replace('            emit(method="turn/started", params={"threadId": thread_id, "turn": {"id": turn}})\n',
    '            emit(method="turn/started", params={"threadId": thread_id, "turn": {"id": turn}})\n'
    '            if "forbidden tools" in params["input"][0]["text"]:\n'
    '                emit(method="item/started", params={"threadId": thread_id, "turnId": turn, '
    '"item": {"type": "commandExecution", "id": "unexpected", "command": "fixture"}})\n')
FAKE = '#!/bin/sh\nexec python3 -u -c ' + shlex.quote(SERVER) + ' "$@"\n'


async def run(binary):
    daemon = Daemon(binary, 'companion-concurrent-opinion-', fake_codex=FAKE)
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        phone, _, _, _ = await pair_device(daemon, admin, 'opinion-phone')
        bot = (await admin.call('bots.hire', {'bot': {'name':'Opinion companion'}}))['bot']['id']
        sid = (await admin.call('bots.standing', {'id':bot}))['session_id']
        memory = await admin.call('memory.add', {'text':'The user likes ships painted cobalt', 'kind':'preference'})
        private_memory = await admin.call('memory.add', {'text':'Private ship plans for another bot', 'kind':'fact', 'owner':'different-bot', 'private':True})
        business_memory = await admin.call('memory.add', {'text':'Private ship business strategy', 'kind':'fact', 'domain':'business'})
        own = await admin.call('task.create', {'title':'Private own title', 'prompt':'Private own prompt',
            'owner_agent':bot, 'spec':{'not_before':int(time.time() * 1000) + 60000}})
        other = await admin.call('task.create', {'title':'Private other title', 'prompt':'Private other prompt',
            'owner_agent':'different-bot', 'spec':{'not_before':int(time.time() * 1000) + 60000}})
        await admin.call('session.send', {'session_id':sid, 'text':'Investigate the original problem'})
        await admin.call('capacity.set', {'provider_caps':{'codex':1, 'chatgpt':1}, 'reserved_interactive':1})
        limited = await admin.call('session.send', {'session_id':sid, 'text':'What do you think about purple ships?'})
        limited_pending = await admin.call('session.pending.get', {'session_id':sid})
        removed = await admin.call('session.pending.cancel', {'session_id':sid, 'token':limited_pending.get('token', '')})
        await admin.call('capacity.set', {'provider_caps':{'codex':4, 'chatgpt':4}, 'reserved_interactive':1})
        ok(limited.get('disposition') == 'queued' and '__error__' not in removed,
           'when the provider is at capacity the question remains in the ordinary queue', (limited, removed))
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'conversation_while_working':'off'}})
        disabled = await phone.call('session.send', {'session_id':sid, 'text':'What is a ship?'})
        disabled_pending = await admin.call('session.pending.get', {'session_id':sid})
        disabled_removed = await admin.call('session.pending.cancel', {'session_id':sid, 'token':disabled_pending.get('token', '')})
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'conversation_while_working':'on'}})
        ok(disabled.get('disposition') == 'queued' and '__error__' not in disabled_removed,
           'disabling conversation while working queues the question', (disabled, disabled_removed))
        queued = await admin.call('session.send', {'session_id':sid, 'text':'Also check the other issue'})
        pending = await admin.call('session.pending.get', {'session_id':sid})
        before = await admin.call('intent.get', {'session_id':sid})
        db_path = Path(daemon.home, '.local/share/jarvis/jarvis.db')
        with sqlite3.connect(db_path) as db:
            seq = db.execute('SELECT COALESCE(MAX(seq),-1)+1 FROM events WHERE session_id=?', (sid,)).fetchone()[0]
            report = {'kind':'message', 'role':'assistant', 'source':'worker_communication', 'text':'A worker reported a discovery'}
            db.execute('INSERT INTO events(session_id,seq,json,ts) VALUES(?,?,?,?)', (sid, seq, json.dumps(report), int(time.time() * 1000)))
        request_id = str(uuid.uuid4())
        params = {'session_id':sid, 'text':'What do you think about adding another ship?',
                  'request_id':request_id, 'client_message_id':request_id}
        sent = await phone.call('session.send', params)
        again = await phone.call('session.send', params)
        async def result():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('source') == 'companion_conversation' and
                    row.get('ev', {}).get('role') == 'assistant']
        answers = await wait_for(result, 15)
        async def phone_reply():
            return [frame for frame in phone.session_events(sid) if
                    frame.get('ev', {}).get('message_id') == 'companion-response:' + request_id]
        live_phone = await wait_for(phone_reply, 5)
        after = await admin.call('intent.get', {'session_id':sid})
        still_pending = await admin.call('session.pending.get', {'session_id':sid})
        usage = await admin.call('usage.by_agent', {'hours':1})
        trace = [json.loads(line) for line in Path(daemon.home, 'companion-provider.jsonl').read_text().splitlines()]
        starts = [entry for entry in trace if entry['method'] == 'turn/start']
        sidecar_start = starts[1] if len(starts) > 1 else {}
        threads = [entry for entry in trace if entry['method'] == 'thread/start']
        sidecar_thread = threads[1] if len(threads) > 1 else {}
        context = json.dumps(sidecar_start.get('params', {}).get('input', []))
        ok(queued.get('disposition') == 'queued' and sent.get('disposition') == 'conversing' and
           (again.get('disposition') == 'already_recorded' or again.get('idempotent_replay') is True) and len(answers or []) == 1 and
           len(live_phone or []) == 1 and live_phone[0].get('ev') == answers[0] and
           before.get('intent_id') == after.get('intent_id') and pending.get('token') == still_pending.get('token') and
           len(starts) == 2 and starts[0]['params']['threadId'] != sidecar_start['params']['threadId'] and
           sidecar_start['params'].get('environments') == [] and
           not any(line.strip().startswith('[mcp_servers') for line in sidecar_thread.get('config', '').splitlines()) and
           (os.name == 'nt' or sidecar_thread.get('cwd_mode') == '0o700') and
           'features.hooks=false' in sidecar_thread.get('args', []) and 'web_search="disabled"' in sidecar_thread.get('args', []) and
           'mcp_servers={}' in sidecar_thread.get('args', []) and
           own.get('id', '!missing') in context and other.get('id', '!missing') not in context and 'Private' not in context and
           'worker_report' in context and 'A worker reported a discovery' in context and
           memory.get('id') and private_memory.get('id') and business_memory.get('id') and 'ships painted cobalt' in context,
           'paired opinion receives one isolated tool-free reply without changing active or queued work',
           (sent, again, answers, starts, sidecar_thread))
        ok(any(row.get('agent') == bot and row.get('in_tokens', 0) >= 1 for row in usage.get('rows', [])),
           'independent provider usage is attributed to the same bot', usage)
        temporary = Path(sidecar_thread.get('params', {}).get('cwd', '/nonexistent-sidecar'))
        ok(bool(await wait_for(lambda: not temporary.exists(), 10)),
           'temporary provider state is removed after the sidecar exits', str(temporary))
        general_id = str(uuid.uuid4())
        general = await phone.call('session.send', {'session_id':sid, 'text':'What is a black hole?',
            'request_id':general_id, 'client_message_id':general_id})
        async def general_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + general_id]
        ordinary = await wait_for(general_reply, 15)
        after_general = await admin.call('intent.get', {'session_id':sid})
        pending_general = await admin.call('session.pending.get', {'session_id':sid})
        ok(general.get('disposition') == 'conversing' and len(ordinary or []) == 1 and
           ordinary[0].get('text', '').startswith('reply ') and after_general.get('intent_id') == before.get('intent_id') and
           pending_general.get('token') == pending.get('token'),
           'an unrelated information question receives an independent reply while work continues', (general, ordinary))
        greeting_id = str(uuid.uuid4())
        greeting = await phone.call('session.send', {'session_id':sid, 'text':'Hello!',
            'request_id':greeting_id, 'client_message_id':greeting_id})
        async def greeting_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + greeting_id]
        greeted = await wait_for(greeting_reply, 15)
        ok(greeting.get('disposition') == 'conversing' and len(greeted or []) == 1 and
           greeted[0].get('text', '').startswith('reply '), 'a casual greeting can be answered while work continues', (greeting, greeted))
        sensitive = await admin.call('memory.add', {'text':'The user likes green ships', 'kind':'preference'})
        mem_id = str(uuid.uuid4())
        mem_turn = await phone.call('session.send', {'session_id':sid, 'text':'What do you think about green ships?',
            'request_id':mem_id, 'client_message_id':mem_id})
        edited = await admin.call('memory.edit', {'id':sensitive.get('id'), 'text':'The user now likes red ships'})
        async def memory_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + mem_id]
        memory_notice = await wait_for(memory_reply, 15)
        ok(mem_turn.get('disposition') == 'conversing' and '__error__' not in edited and len(memory_notice or []) == 1 and
           "couldn't safely" in memory_notice[0].get('text', ''),
           'a reply based on an edited memory is suppressed', (mem_turn, edited, memory_notice))
        shared = await admin.call('memory.add', {'text':'Turquoise vessels are the preferred design', 'kind':'fact', 'owner':'different-bot'})
        revoke_id = str(uuid.uuid4())
        memory_turn = await phone.call('session.send', {'session_id':sid, 'text':'What do you think about turquoise vessels?',
            'request_id':revoke_id, 'client_message_id':revoke_id})
        unshared = await admin.call('memory.share', {'id':shared.get('id'), 'shared':False})
        async def unshared_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + revoke_id]
        unshared_notice = await wait_for(unshared_reply, 15)
        ok(memory_turn.get('disposition') == 'conversing' and unshared.get('ok') is True and len(unshared_notice or []) == 1 and
           "couldn't safely" in unshared_notice[0].get('text', ''),
           'revoking access to a memory suppresses an in-flight reply', (memory_turn, unshared, unshared_notice))
        ambiguous = await admin.call('session.send', {'session_id':sid, 'text':'What do you think about the ship? Also stop the task?'})
        mixed = await admin.call('session.send', {'session_id':sid, 'text':'What do you think about the ship and cancel the task?'})
        mixed_general = await admin.call('session.send', {'session_id':sid, 'text':'What is a ship and delete the task?'})
        ok('__error__' in ambiguous and '__error__' in mixed and '__error__' in mixed_general,
           'mixed questions and action instructions are not silently treated as casual chat', (ambiguous, mixed, mixed_general))

        phone2, phone_id, _, _ = await pair_device(daemon, admin, 'opinion-revoked-phone')
        req2 = str(uuid.uuid4())
        launched = await phone2.call('session.send', {'session_id':sid, 'text':'What do you think about blue ships?',
            'request_id':req2, 'client_message_id':req2})
        await admin.call('devices.revoke', {'id':phone_id})
        async def revoked_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + req2]
        notice = await wait_for(revoked_reply, 15)
        ok(launched.get('disposition') == 'conversing' and len(notice or []) == 1 and
           "couldn't safely" in notice[0].get('text', ''),
           'revoking the requesting phone prevents its generated reply from being published', (launched, notice))

        req3 = str(uuid.uuid4())
        changed = await phone.call('session.send', {'session_id':sid, 'text':'What do you think about silver ships?',
            'request_id':req3, 'client_message_id':req3})
        with sqlite3.connect(db_path) as db:
            raw = db.execute('SELECT json FROM events WHERE session_id=? AND message_id=?', (sid, req3)).fetchone()[0]
            event = json.loads(raw)
            event['text'] = 'Changed after authentication'
            db.execute('UPDATE events SET json=? WHERE session_id=? AND message_id=?', (json.dumps(event), sid, req3))
        async def changed_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + req3]
        changed_notice = await wait_for(changed_reply, 15)
        ok(changed.get('disposition') == 'conversing' and len(changed_notice or []) == 1 and
           "couldn't safely" in changed_notice[0].get('text', ''),
           'a changed persisted question cannot receive a model reply as authenticated', (changed, changed_notice))

        req_model = str(uuid.uuid4())
        model_turn = await phone.call('session.send', {'session_id':sid, 'text':'What do you think about bronze ships?',
            'request_id':req_model, 'client_message_id':req_model})
        with sqlite3.connect(db_path) as db:
            original_model = db.execute('SELECT model FROM sessions WHERE id=?', (sid,)).fetchone()[0]
            db.execute('UPDATE sessions SET model=? WHERE id=?', ('changed-model', sid))
        async def model_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + req_model]
        model_notice = await wait_for(model_reply, 15)
        with sqlite3.connect(db_path) as db:
            db.execute('UPDATE sessions SET model=? WHERE id=?', (original_model, sid))
        ok(model_turn.get('disposition') == 'conversing' and len(model_notice or []) == 1 and
           "couldn't safely" in model_notice[0].get('text', ''),
           'a reply from an outdated model configuration is not published', (model_turn, model_notice))

        req_identity = str(uuid.uuid4())
        identity_turn = await phone.call('session.send', {'session_id':sid, 'text':'What do you think about copper ships?',
            'request_id':req_identity, 'client_message_id':req_identity})
        identity_change = await admin.call('bots.identity.set', {'id':bot, 'identity':{'personality':'Updated personality'}})
        async def identity_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + req_identity]
        identity_notice = await wait_for(identity_reply, 15)
        ok(identity_turn.get('disposition') == 'conversing' and '__error__' not in identity_change and
           len(identity_notice or []) == 1 and "couldn't safely" in identity_notice[0].get('text', ''),
           'a reply using an outdated bot identity is not published', (identity_turn, identity_notice))

        req_tool = str(uuid.uuid4())
        tool_turn = await phone.call('session.send', {'session_id':sid, 'text':'What do you think about forbidden tools?',
            'request_id':req_tool, 'client_message_id':req_tool})
        async def tool_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + req_tool]
        tool_notice = await wait_for(tool_reply, 15)
        ok(tool_turn.get('disposition') == 'conversing' and len(tool_notice or []) == 1 and
           "couldn't safely" in tool_notice[0].get('text', ''),
           'an unexpected provider tool request cancels the sidecar and yields a safe failure', (tool_turn, tool_notice))

        req_cancel = str(uuid.uuid4())
        started = await phone.call('session.send', {'session_id':sid, 'text':'What do you think about green ships?',
            'request_id':req_cancel, 'client_message_id':req_cancel})
        stopped = await admin.call('session.cancel', {'session_id':sid})
        async def stopped_reply():
            history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + req_cancel]
        cancelled = await wait_for(stopped_reply, 10)
        ok(started.get('disposition') == 'conversing' and '__error__' not in stopped and len(cancelled or []) == 1 and
           'stopped' in cancelled[0].get('text', ''), 'stopping the session cancels its independent reply', (started, stopped, cancelled))
        await asyncio.sleep(0.5)
        followup = await admin.call('session.send', {'session_id':sid, 'text':'Continue our conversation'})
        async def prior_context():
            records = [json.loads(line) for line in Path(daemon.home, 'companion-provider.jsonl').read_text().splitlines()]
            for entry in reversed(records):
                if entry.get('method') != 'turn/start':
                    continue
                text = entry.get('params', {}).get('input', [{}])[0].get('text', '')
                if 'Continue our conversation' in text:
                    return text
            return None
        followup_text = await wait_for(prior_context, 10)
        ok('__error__' not in followup and bool(followup_text) and
           'RECENT SEPARATE CONVERSATION' in followup_text and 'green ships' in followup_text and
           'separate conversation reply was stopped' in followup_text,
           'the next main turn receives bounded separate-conversation history as context', followup)
        await admin.call('session.cancel', {'session_id':sid})

        counter = Path(daemon.home, '.codex_turns')
        baseline_turns = int(counter.read_text().strip())
        bot2 = (await admin.call('bots.hire', {'bot': {'name':'Restart companion'}}))['bot']['id']
        sid2 = (await admin.call('bots.standing', {'id':bot2}))['session_id']
        await admin.call('session.send', {'session_id':sid2, 'text':'Continue the original work'})
        req4 = str(uuid.uuid4())
        inflight = await phone.call('session.send', {'session_id':sid2, 'text':'What do you think about yellow ships?',
            'request_id':req4, 'client_message_id':req4})
        async def sidecar_dispatched():
            return counter.exists() and int(counter.read_text().strip()) >= baseline_turns + 2
        did_dispatch = await wait_for(sidecar_dispatched, 10)
        crash_trace = [json.loads(line) for line in Path(daemon.home, 'companion-provider.jsonl').read_text().splitlines()]
        crash_threads = [entry for entry in crash_trace if entry.get('method') == 'thread/start']
        crash_scratch = Path(crash_threads[-1]['params']['cwd']) if crash_threads else Path('/nonexistent-sidecar')
        scratch_before = crash_scratch.exists()
        turns_before = int(counter.read_text().strip()) if counter.exists() else -1
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(5)
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        history = (await admin.call('session.history', {'session_id':sid2, 'since_seq':-1})).get('events', [])
        interrupted = [row.get('ev', {}) for row in history if row.get('ev', {}).get('message_id') == 'companion-response:' + req4]
        prior_history = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
        prior_answers = [row.get('ev', {}) for row in prior_history if row.get('ev', {}).get('message_id') == 'companion-response:' + request_id]
        ok(inflight.get('disposition') == 'conversing' and did_dispatch and len(interrupted) == 1 and
           interrupted[0].get('recovery_state') == 'interrupted' and len(prior_answers) == 1 and
           prior_answers[0] == answers[0] and int(counter.read_text().strip()) == turns_before and
           scratch_before and not crash_scratch.exists(),
           'crash recovery reports an interrupted sidecar once without replaying inference', (inflight, interrupted))
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'concurrent opinion smoke raised {type(exc).__name__}: {exc}')
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
