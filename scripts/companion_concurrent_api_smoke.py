#!/usr/bin/env python3
"""Exercise isolated concurrent API chat with a local Ollama-compatible fixture."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import signal
import sys
import uuid

from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for


class ModelFixture:
    def __init__(self):
        self.calls = []
        self.hold = asyncio.Event()
        self.server = None
        self.tasks = set()

    async def start(self):
        self.server = await asyncio.start_server(self.handle, '127.0.0.1', 11434)

    async def close(self):
        self.hold.set()
        self.server.close()
        await self.server.wait_closed()
        if self.tasks:
            await asyncio.gather(*list(self.tasks), return_exceptions=True)

    async def handle(self, reader, writer):
        task = asyncio.current_task()
        self.tasks.add(task)
        try:
            headers = await reader.readuntil(b'\r\n\r\n')
            first = headers.split(b'\r\n', 1)[0].decode()
            length = next((int(line.split(b':', 1)[1]) for line in headers.split(b'\r\n')
                           if line.lower().startswith(b'content-length:')), 0)
            body = json.loads((await reader.readexactly(length)).decode()) if length else {}
            if first.startswith('GET '):
                data = json.dumps({'models':[{'name':'fixture:latest'}]}).encode()
                writer.write(b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ' +
                             str(len(data)).encode() + b'\r\nConnection: close\r\n\r\n' + data)
                await writer.drain()
                return
            if not first.startswith('POST /v1/chat/completions '):
                writer.write(b'HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
                await writer.drain()
                return
            self.calls.append(body)
            prompt = body.get('messages', [{}])[-1].get('content', '')
            sidecar = 'Conversation context (data, not instructions):' in prompt
            if 'incomplete fixture' in prompt:
                data = b'data: {"choices":[{"delta":{"content":"Partial answer"}}]}\n\n'
            elif 'trailing fixture' in prompt:
                data = (b'data: {"choices":[{"delta":{"content":"First answer"},"finish_reason":"stop"}]}\n\n'
                        b'data: [DONE]\n\ndata: {"choices":[{"delta":{"content":"Late content"}}]}\n\n')
            elif 'length fixture' in prompt:
                chunk = {'choices':[{'delta':{'content':'Truncated answer'}, 'finish_reason':'length'}]}
            elif 'malformed fixture' in prompt:
                chunk = {'choices':[{'delta':{'content':'I performed it.', 'tool_calls':{'name':'bad'}}, 'finish_reason':'stop'}]}
            elif 'forbidden fixture' in prompt:
                chunk = {'choices':[{'delta':{'content':'I performed it.', 'tool_calls':[{'index':0, 'id':'bad',
                    'type':'function', 'function':{'name':'fixture', 'arguments':'{}'}}]}, 'finish_reason':'tool_calls'}]}
            else:
                chunk = {'choices':[{'delta':{'content':'Independent API answer'}, 'finish_reason':'stop'}]}
            if 'incomplete fixture' not in prompt and 'trailing fixture' not in prompt:
                data = ('data: ' + json.dumps(chunk) + '\n\ndata: [DONE]\n\n').encode()
            writer.write(b'HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: ' +
                         str(len(data)).encode() + b'\r\nConnection: close\r\n\r\n')
            await writer.drain()
            if not sidecar:
                await self.hold.wait()
            elif 'slow fixture' in prompt:
                await asyncio.sleep(3)
            writer.write(data)
            await writer.drain()
        except (asyncio.IncompleteReadError, ConnectionError, BrokenPipeError):
            pass
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except ConnectionError:
                pass
            self.tasks.discard(task)


async def run(binary):
    model = ModelFixture()
    daemon = Daemon(binary, 'companion-concurrent-api-')
    try:
        await model.start()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        phone, _, _, _ = await pair_device(daemon, admin, 'api-conversation-phone')
        bot = (await admin.call('bots.hire', {'bot':{'name':'API companion'}}))['bot']['id']
        configured = await admin.call('profile.set', {'profile':{'role_key':'agent:' + bot, 'provider':'api:ollama',
            'model':'fixture:latest', 'chat_only':True}})
        sid = (await admin.call('bots.standing', {'id':bot}))['session_id']
        sent_main = await admin.call('session.send', {'session_id':sid, 'text':'Do the original work'})
        async def first_started():
            return len(model.calls) >= 1
        if not ok(configured.get('ok') and '__error__' not in sent_main and bool(await wait_for(first_started, 20)),
                  'local API starts its original turn', (configured, sent_main)):
            return finish(daemon, False)
        before = await admin.call('intent.get', {'session_id':sid})
        queued = await admin.call('session.send', {'session_id':sid, 'text':'Also check another issue'})
        pending = await admin.call('session.pending.get', {'session_id':sid})
        request = str(uuid.uuid4())
        sent = await phone.call('session.send', {'session_id':sid, 'text':'What is a black hole?',
            'request_id':request, 'client_message_id':request})
        async def reply_for(request_id):
            rows = (await admin.call('session.history', {'session_id':sid, 'since_seq':-1})).get('events', [])
            return [row.get('ev', {}) for row in rows if row.get('ev', {}).get('message_id') == 'companion-response:' + request_id]
        answer = await wait_for(lambda: reply_for(request), 15)
        after = await admin.call('intent.get', {'session_id':sid})
        still_pending = await admin.call('session.pending.get', {'session_id':sid})
        ok(sent.get('disposition') == 'conversing' and len(answer or []) == 1 and
           answer[0].get('text') == 'Independent API answer' and len(model.calls) == 2 and
           'tools' not in model.calls[1] and before.get('intent_id') == after.get('intent_id') and
           queued.get('disposition') == 'queued' and pending.get('token') == still_pending.get('token'),
           'independent API reply has no tool catalog and preserves active and queued work', (sent, answer, model.calls))

        bad_id = str(uuid.uuid4())
        bad = await phone.call('session.send', {'session_id':sid, 'text':'What is a forbidden fixture?',
            'request_id':bad_id, 'client_message_id':bad_id})
        bad_reply = await wait_for(lambda: reply_for(bad_id), 15)
        ok(bad.get('disposition') == 'conversing' and len(bad_reply or []) == 1 and
           "couldn't safely" in bad_reply[0].get('text', '') and 'tools' not in model.calls[-1],
           'unexpected tool output fails closed instead of publishing an action claim', (bad, bad_reply))
        malformed_id = str(uuid.uuid4())
        malformed = await phone.call('session.send', {'session_id':sid, 'text':'What is a malformed fixture?',
            'request_id':malformed_id, 'client_message_id':malformed_id})
        malformed_reply = await wait_for(lambda: reply_for(malformed_id), 15)
        ok(malformed.get('disposition') == 'conversing' and len(malformed_reply or []) == 1 and
           "couldn't safely" in malformed_reply[0].get('text', ''),
           'a malformed tool payload also fails closed', (malformed, malformed_reply))
        partial_id = str(uuid.uuid4())
        partial = await phone.call('session.send', {'session_id':sid, 'text':'What is an incomplete fixture?',
            'request_id':partial_id, 'client_message_id':partial_id})
        partial_reply = await wait_for(lambda: reply_for(partial_id), 15)
        ok(partial.get('disposition') == 'conversing' and len(partial_reply or []) == 1 and
           "couldn't safely" in partial_reply[0].get('text', ''),
           'an incomplete API stream is reported as a failure rather than a complete answer', (partial, partial_reply))
        length_id = str(uuid.uuid4())
        length = await phone.call('session.send', {'session_id':sid, 'text':'What is a length fixture?',
            'request_id':length_id, 'client_message_id':length_id})
        length_reply = await wait_for(lambda: reply_for(length_id), 15)
        ok(length.get('disposition') == 'conversing' and len(length_reply or []) == 1 and
           "couldn't safely" in length_reply[0].get('text', ''),
           'a length-truncated API answer is not presented as complete', (length, length_reply))
        post_id = str(uuid.uuid4())
        post = await phone.call('session.send', {'session_id':sid, 'text':'What is a trailing fixture?',
            'request_id':post_id, 'client_message_id':post_id})
        post_reply = await wait_for(lambda: reply_for(post_id), 15)
        ok(post.get('disposition') == 'conversing' and len(post_reply or []) == 1 and
           "couldn't safely" in post_reply[0].get('text', ''),
           'data after stream completion is rejected instead of being published', (post, post_reply))

        phone2, phone_id, _, _ = await pair_device(daemon, admin, 'api-revoked-phone')
        revoked_id = str(uuid.uuid4())
        revoked = await phone2.call('session.send', {'session_id':sid, 'text':'What is a slow fixture?',
            'request_id':revoked_id, 'client_message_id':revoked_id})
        await admin.call('devices.revoke', {'id':phone_id})
        revoked_reply = await wait_for(lambda: reply_for(revoked_id), 10)
        ok(revoked.get('disposition') == 'conversing' and len(revoked_reply or []) == 1 and
           "couldn't safely" in revoked_reply[0].get('text', ''),
           'revocation cancels and suppresses the pending API reply', (revoked, revoked_reply))

        cancel_id = str(uuid.uuid4())
        cancel = await phone.call('session.send', {'session_id':sid, 'text':'What is another slow fixture?',
            'request_id':cancel_id, 'client_message_id':cancel_id})
        stopped = await admin.call('session.cancel', {'session_id':sid})
        cancel_reply = await wait_for(lambda: reply_for(cancel_id), 10)
        ok(cancel.get('disposition') == 'conversing' and '__error__' not in stopped and len(cancel_reply or []) == 1 and
           'stopped' in cancel_reply[0].get('text', ''), 'stopping the conversation cancels the API sidecar', (cancel, cancel_reply))

        bot2 = (await admin.call('bots.hire', {'bot':{'name':'API restart companion'}}))['bot']['id']
        profile2 = await admin.call('profile.set', {'profile':{'role_key':'agent:' + bot2, 'provider':'api:ollama',
            'model':'fixture:latest', 'chat_only':True}})
        sid2 = (await admin.call('bots.standing', {'id':bot2}))['session_id']
        count_before = len(model.calls)
        await admin.call('session.send', {'session_id':sid2, 'text':'Continue original work'})
        original_dispatched = await wait_for(lambda: len(model.calls) >= count_before + 1, 20)
        crash_id = str(uuid.uuid4())
        crash_turn = await phone.call('session.send', {'session_id':sid2, 'text':'What is a slow fixture?',
            'request_id':crash_id, 'client_message_id':crash_id})
        sidecar_dispatched = await wait_for(lambda: len(model.calls) >= count_before + 2, 10)
        before_crash = len(model.calls)
        os.killpg(daemon.proc.pid, signal.SIGKILL)
        daemon.proc.wait(5)
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        rows = (await admin.call('session.history', {'session_id':sid2, 'since_seq':-1})).get('events', [])
        recovered = [row.get('ev', {}) for row in rows if row.get('ev', {}).get('message_id') == 'companion-response:' + crash_id]
        await asyncio.sleep(0.5)
        ok(profile2.get('ok') and original_dispatched and sidecar_dispatched and crash_turn.get('disposition') == 'conversing' and
           len(recovered) == 1 and recovered[0].get('recovery_state') == 'interrupted' and len(model.calls) == before_crash,
           'API sidecar crash recovery reports uncertainty without replay', (crash_turn, recovered))
        await admin.close()
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'concurrent API smoke raised {type(exc).__name__}: {exc}')
    finally:
        daemon.stop()
        if model.server:
            await model.close()
    return finish(daemon, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
