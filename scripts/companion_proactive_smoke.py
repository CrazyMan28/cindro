#!/usr/bin/env python3
"""Scoped event-driven investigations honor preferences, grants and wake limits."""
import argparse
import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import signal
import sqlite3
import sys
import time
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for
from native_capabilities_smoke import call, call_raw, catalog


class GithubFixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get('Authorization') != 'token fixture-token':
            self.send_error(403)
            return
        if self.path == '/repos/example/project/commits/' + 'a' * 40 + '/check-runs':
            result = {'check_runs': [{'id':104, 'name':'build', 'status':'completed', 'conclusion':'failure'}]}
        elif self.path == '/repos/example/project/issues/12':
            result = {'number':12, 'title':'Fixture issue', 'body':'Investigate it.', 'state':'open'}
        else:
            self.send_error(404)
            return
        if self.server.block:
            self.server.waiting.set()
            self.server.release.wait(10)
        body = json.dumps(result).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(body)


async def run(binary):
    server = ThreadingHTTPServer(('127.0.0.1', 0), GithubFixture)
    server.block = False
    server.waiting = threading.Event()
    server.release = threading.Event()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    d = Daemon(binary, 'companion-proactive-', extra_env={'FAKE_CODEX_DELAY':'10',
        'JARVIS_GITHUB_API':f'http://127.0.0.1:{server.server_port}'})
    d.start()
    try:
        await d.wait_ready()
        admin = await control(d)
        await admin.call('proactive.set', {'quiet_start':'', 'quiet_end':''})
        await admin.call('connector.github.token.set', {'token':'fixture-token', 'account':'fixture',
            'webhook_secret':'fixture-secret', 'watch_repos':['example/project']})
        bot = (await admin.call('bots.hire', {'bot':{'name':'Fixture Engineer'}}))['bot']['id']
        standing = (await admin.call('bots.standing', {'id':bot}))['session_id']
        await admin.call('connector.grant', {'bot':bot, 'scope':'github.read'})
        prefs = await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'github_events':'on', 'proactivity':'reactive'}})
        ok(prefs.get('preferences', {}).get('github_events') == 'on', 'the user can subscribe a specific bot to GitHub events', prefs)

        async def emit(number, repo='example/project', valid=True):
            body = json.dumps({'action':'completed', 'repository':{'full_name':repo},
                'check_run':{'id':number, 'name':'CI fixture', 'conclusion':'failure', 'head_sha':'a' * 40}})
            sig = hmac.new(b'fixture-secret', body.encode(), hashlib.sha256).hexdigest() if valid else '00'
            return await admin.call('events.ingest', {'source':'github', 'body':body,
                'headers':{'X-Hub-Signature-256':'sha256='+sig, 'X-GitHub-Event':'check_run',
                           'X-GitHub-Delivery':f'fixture-{number}'}})

        async def turn_count():
            history = await admin.call('session.history', {'session_id':standing, 'since_seq':-1})
            return sum(e.get('ev', {}).get('kind') == 'turn_started' for e in history.get('events', []))

        reactive = await emit(101)
        await asyncio.sleep(1)
        ok(reactive.get('accepted') is True and await turn_count() == 0,
           'reactive mode does not wake a bot for an unsolicited signal', reactive)
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'proactivity':'proactive'}})
        rejected = await emit(102, valid=False)
        unwatched = await emit(103, repo='other/repo')
        await asyncio.sleep(1)
        ok('__error__' in rejected and unwatched.get('accepted') is True and await turn_count() == 0,
           'unsigned and unwatched-repository events do not wake the bot', (rejected, unwatched))
        rule = {'id':'fixture-deny-github', 'layer':'deny', 'match':{'tool':'github.*'}}
        denied_rule = await admin.call('policy.rules.add', {'rule':rule})
        denied_event = await emit(106)
        await asyncio.sleep(1)
        ok('__error__' not in denied_rule and denied_event.get('accepted') is True and await turn_count() == 0,
           'an explicit GitHub policy denial prevents the investigation', (denied_rule, denied_event))
        await admin.call('policy.rules.remove', {'id':rule['id']})
        open_task = await admin.call('task.create', {'title':'Existing work', 'prompt':'Do later', 'owner_agent':bot,
            'spec':{'not_before':int(time.time() * 1000) + 3600000}})
        during_work = await emit(107)
        await asyncio.sleep(1)
        ok(during_work.get('accepted') is True and await turn_count() == 0,
           'an existing task defers the autonomous investigation', during_work)
        await admin.call('connector.ungrant', {'bot':bot, 'scope':'github.read'})
        await admin.call('task.cancel', {'id':open_task['id']})
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'proactivity':'reactive'}})
        await admin.call('connector.grant', {'bot':bot, 'scope':'github.read'})
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'proactivity':'proactive'}})
        await asyncio.sleep(1)
        ok(await turn_count() == 0, 'a pending signal does not wake after its grant is revoked and reactive mode is selected')
        now = datetime.now(timezone.utc)
        minute = now.hour * 60 + now.minute
        hm = lambda value: f'{(value % 1440) // 60:02d}:{value % 60:02d}'
        await admin.call('proactive.set', {'tz':'UTC', 'quiet_start':hm(minute - 1), 'quiet_end':hm(minute + 2)})
        quiet_signal = await emit(108)
        await asyncio.sleep(1)
        ok(quiet_signal.get('accepted') is True and await turn_count() == 0,
           'quiet hours defer an unsolicited investigation')
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/proactive.db')) as db:
            db.execute("UPDATE bus_events SET ts=? WHERE key=?", (int(time.time() * 1000) - 7 * 3600000, 'gh:check:108:failure'))
        await admin.call('proactive.set', {'quiet_start':'', 'quiet_end':''})
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'proactivity':'proactive'}})
        await asyncio.sleep(1)
        ok(await turn_count() == 0, 'a queued signal with an altered old timestamp is discarded')
        await admin.call('proactive.set', {'tz':'UTC', 'quiet_start':hm(minute - 1), 'quiet_end':hm(minute + 2)})
        await emit(109)
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'github_events':'off'}})
        await admin.call('proactive.set', {'quiet_start':'', 'quiet_end':''})
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'github_events':'on'}})
        await asyncio.sleep(1)
        ok(await turn_count() == 0, 'turning off the subscription discards its queued signal')
        await admin.call('proactive.set', {'tz':'UTC', 'quiet_start':hm(minute - 1), 'quiet_end':hm(minute + 2)})
        await emit(110)
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/proactive.db')) as db:
            payload = json.loads(db.execute("SELECT payload FROM bus_events WHERE key=?", ('gh:check:110:failure',)).fetchone()[0])
            db.execute("UPDATE bus_events SET subject='Altered after authentication' WHERE key=?", ('gh:check:110:failure',))
        await admin.call('proactive.set', {'quiet_start':'', 'quiet_end':''})
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'proactivity':'proactive'}})
        await asyncio.sleep(1)
        ok(bool(payload.get('_cindro_attestation')) and payload.get('sha') == 'a' * 40 and await turn_count() == 0,
           'a saved GitHub event modified after authentication cannot wake the bot')
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/proactive.db')) as db:
            db.execute("INSERT INTO bus_events(source,kind,key,subject,payload,ts) VALUES(?,?,?,?,?,?)",
                       ('github', 'github.check.failed', 'forged-fixture', 'Forged',
                        json.dumps({'repo':'example/project', 'conclusion':'failure'}), int(time.time() * 1000)))
        await emit(111, repo='other/repo')
        await asyncio.sleep(1)
        ok(await turn_count() == 0, 'an unsigned forged stored event cannot wake the bot')
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'investigation_budget':'low'}})
        # Seed a completed wake inside the rolling 24-hour budget but outside cooldown.
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/proactive.db')) as db:
            past = int(time.time() * 1000) - 2 * 3600000
            db.execute("INSERT INTO companion_investigations(bot_id,event_seq,state,reserved_at,claimed_at) VALUES(?,?,'done',?,?)",
                       (bot, 987654321, past, past))
        first = await emit(104)
        await asyncio.sleep(1)
        ok(first.get('accepted') is True and await turn_count() == 0,
           'the low daily budget defers a second investigation')
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'investigation_budget':'standard'}})
        async def first_turn(): return await turn_count() == 1
        ok(first.get('accepted') is True and bool(await wait_for(first_turn, 20)),
           'a signed watched event wakes the subscribed authorized bot', first)
        tasks = (await admin.call('task.list', {'limit':200})).get('tasks', [])
        investigations = [task for task in tasks if task.get('owner_agent') == bot
                          and task.get('spec', {}).get('proactive_event', {}).get('kind') == 'github.check.failed']
        ok(len(investigations) == 1 and investigations[0].get('status') == 'running'
           and investigations[0].get('session_id') == standing,
           'the wake creates one durable owned investigation task', investigations)
        task_id = investigations[0]['id'] if investigations else ''
        auth = await admin.call('mcp.gateway.token', {'session_id':standing})
        offered = await catalog(auth)
        ok(offered == {'native__github_checks'}, 'discovery exposes only the scoped check tool', offered)
        allowed = await call(auth, 'github_checks', {'repo':'example/project', 'sha':'a' * 40})
        other_repo = await call(auth, 'github_checks', {'repo':'other/repo', 'sha':'a' * 40})
        other_sha = await call(auth, 'github_checks', {'repo':'example/project', 'sha':'b' * 40})
        unrelated = await call_raw(auth, 'native__current_time')
        ok(isinstance(allowed, dict) and allowed.get('checks', [{}])[0].get('conclusion') == 'failure'
           and all(isinstance(value, str) for value in (other_repo, other_sha, unrelated)),
           'the signed event permits only the triggering repository and commit evidence',
           (allowed, other_repo, other_sha, unrelated))
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/jarvis.db')) as db:
            original_spec = db.execute('SELECT spec_json FROM work_queue WHERE id=?', (task_id,)).fetchone()[0]
            changed_spec = json.loads(original_spec)
            changed_spec['proactive_event']['repo'] = 'other/repo'
            db.execute('UPDATE work_queue SET spec_json=? WHERE id=?', (json.dumps(changed_spec), task_id))
        altered = await call(auth, 'github_checks', {'repo':'example/project', 'sha':'a' * 40})
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/jarvis.db')) as db:
            db.execute('UPDATE work_queue SET spec_json=? WHERE id=?', (original_spec, task_id))
        ok(isinstance(altered, str), 'an altered task event record cannot authorize a read', altered)
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/jarvis.db')) as db:
            original_prompt = db.execute('SELECT prompt FROM work_queue WHERE id=?', (task_id,)).fetchone()[0]
            db.execute('UPDATE work_queue SET prompt=? WHERE id=?', ('Modified objective', task_id))
        altered_objective = await call(auth, 'github_checks', {'repo':'example/project', 'sha':'a' * 40})
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/jarvis.db')) as db:
            db.execute('UPDATE work_queue SET prompt=? WHERE id=?', (original_prompt, task_id))
        ok(isinstance(altered_objective, str), 'an altered task objective cannot reuse the signed authority', altered_objective)
        server.block = True
        pending = asyncio.create_task(call(auth, 'github_checks', {'repo':'example/project', 'sha':'a' * 40}))
        reached = await asyncio.to_thread(server.waiting.wait, 5)
        await admin.call('connector.ungrant', {'bot':bot, 'scope':'github.read'})
        server.release.set()
        late = await pending
        revoked = await call(auth, 'github_checks', {'repo':'example/project', 'sha':'a' * 40})
        ok(reached and isinstance(late, str) and isinstance(revoked, str),
           'revocation blocks both an in-flight reply and further investigation reads', (late, revoked))
        server.block = False
        await admin.call('connector.grant', {'bot':bot, 'scope':'github.read'})
        await admin.call('connector.github.token.set', {'token':'fixture-token', 'account':'different-account'})
        rebound = await call(auth, 'github_checks', {'repo':'example/project', 'sha':'a' * 40})
        ok(isinstance(rebound, str), 'changing the connector account invalidates the event authority', rebound)
        await admin.call('connector.github.token.set', {'token':'fixture-token', 'account':'fixture'})
        duplicate = await emit(104)
        await asyncio.sleep(1)
        ok(duplicate.get('duplicate') is True and await turn_count() == 1,
           'duplicate delivery never creates another provider turn', duplicate)
        # Kill the provider mid-investigation; a claimed event must not replay.
        os.killpg(d.proc.pid, signal.SIGKILL)
        d.proc.wait(timeout=10)
        d.start()
        await d.wait_ready()
        admin = await control(d)
        await asyncio.sleep(3)
        ok(await turn_count() == 1, 'a claimed investigation is not replayed after a crash')
        interrupted_task = await admin.call('task.get', {'id':task_id})
        resumed = await admin.call('task.resume', {'id':task_id})
        retried = await admin.call('task.retry', {'id':task_id})
        ok(interrupted_task.get('task', {}).get('status') == 'execution_unconfirmed'
           and '__error__' in resumed and '__error__' in retried,
           'the interrupted task is unconfirmed and cannot escape through resume or retry', interrupted_task)
        recovered_auth = await admin.call('mcp.gateway.token', {'session_id':standing})
        recovered = await call(recovered_auth, 'github_checks', {'repo':'example/project', 'sha':'a' * 40})
        ok(isinstance(recovered, str) and not await catalog(recovered_auth),
           'a restarted investigation cannot reuse its prior tool authority', recovered)
        history = await admin.call('session.history', {'session_id':standing, 'since_seq':-1})
        recovery = [e for e in history.get('events', []) if e.get('ev', {}).get('source') == 'proactive_recovery']
        ok(len(recovery) == 1, 'the interrupted investigation has a visible unconfirmed-outcome notice', recovery)
        d.stop()
        d.start()
        await d.wait_ready()
        admin = await control(d)
        history = await admin.call('session.history', {'session_id':standing, 'since_seq':-1})
        recovery = [e for e in history.get('events', []) if e.get('ev', {}).get('source') == 'proactive_recovery']
        ok(len(recovery) == 1, 'restarting again does not duplicate the recovery notice', recovery)
        await admin.call('bots.preferences.set', {'id':bot, 'preferences':{'proactivity':'reactive'}})
        later = await emit(105)
        await asyncio.sleep(1)
        ok(later.get('accepted') is True and await turn_count() == 1,
           'switching back to reactive prevents further unsolicited wakes')
        with sqlite3.connect(Path(d.home, '.local/share/jarvis/proactive.db')) as db:
            claims = db.execute("SELECT COUNT(*) FROM companion_investigations WHERE bot_id=? AND state='unconfirmed' AND reported=1", (bot,)).fetchone()[0]
        ok(claims == 1, 'one durable unconfirmed claim accounts for one provider wake', claims)
        blocked_bot = (await admin.call('bots.hire', {'bot':{'name':'Persistence Fixture'}}))['bot']['id']
        blocked_sid = (await admin.call('bots.standing', {'id':blocked_bot}))['session_id']
        await admin.call('connector.grant', {'bot':blocked_bot, 'scope':'github.read'})
        await admin.call('bots.preferences.set', {'id':blocked_bot, 'preferences':{'github_events':'on', 'proactivity':'reactive'}})
        intent_path = Path(d.home, '.config/jarvis/intents.json')
        saved_intent = intent_path.read_bytes() if intent_path.is_file() else None
        if intent_path.exists(): intent_path.unlink()
        intent_path.mkdir()
        try:
            await admin.call('bots.preferences.set', {'id':blocked_bot, 'preferences':{'proactivity':'proactive'}})
            await emit(120)
            await asyncio.sleep(2)
            history = await admin.call('session.history', {'session_id':blocked_sid, 'since_seq':-1})
            with sqlite3.connect(Path(d.home, '.local/share/jarvis/proactive.db')) as db:
                attempted = db.execute("SELECT COUNT(*) FROM companion_investigations WHERE bot_id=? AND state='unconfirmed'", (blocked_bot,)).fetchone()[0]
            ok(attempted == 1 and not any(e.get('ev', {}).get('kind') == 'turn_started' for e in history.get('events', [])),
               'a failed signed-intent save prevents starting the provider', (attempted, history))
        finally:
            intent_path.rmdir()
            if saved_intent is not None: intent_path.write_bytes(saved_intent)
        issue_bot = (await admin.call('bots.hire', {'bot':{'name':'Issue Fixture'}}))['bot']['id']
        issue_sid = (await admin.call('bots.standing', {'id':issue_bot}))['session_id']
        await admin.call('settings.set', {'patch':{'auto_continue':'capped'}})
        await admin.call('session.set_goals', {'session_id':issue_sid, 'goals':'A separate saved goal'})
        await admin.call('connector.grant', {'bot':issue_bot, 'scope':'github.read'})
        await admin.call('bots.preferences.set', {'id':issue_bot, 'preferences':{'github_events':'on', 'proactivity':'reactive'}})
        await admin.call('bots.preferences.set', {'id':issue_bot, 'preferences':{'proactivity':'proactive'}})
        issue_body = json.dumps({'action':'assigned', 'repository':{'full_name':'example/project'},
                                 'issue':{'number':12, 'title':'Fixture issue'}})
        issue_sig = hmac.new(b'fixture-secret', issue_body.encode(), hashlib.sha256).hexdigest()
        await admin.call('events.ingest', {'source':'github', 'body':issue_body, 'headers':{
            'X-Hub-Signature-256':'sha256='+issue_sig, 'X-GitHub-Event':'issues', 'X-GitHub-Delivery':'issue-12'}})
        async def issue_turn():
            history = await admin.call('session.history', {'session_id':issue_sid, 'since_seq':-1})
            return any(e.get('ev', {}).get('kind') == 'turn_started' for e in history.get('events', []))
        ready = await wait_for(issue_turn, 20)
        issue_auth = await admin.call('mcp.gateway.token', {'session_id':issue_sid})
        issue_read = await call(issue_auth, 'github_issue', {'repo':'example/project', 'number':12})
        other_issue = await call(issue_auth, 'github_issue', {'repo':'example/project', 'number':13})
        ok(bool(ready) and isinstance(issue_read, dict) and issue_read.get('issue', {}).get('number') == 12
           and isinstance(other_issue, str) and await catalog(issue_auth) == {'native__github_issue'},
           'an assigned issue investigation is limited to that exact issue', (issue_read, other_issue))
        async def completed_issue():
            rows = (await admin.call('task.list', {'limit':200})).get('tasks', [])
            return next((task for task in rows if task.get('owner_agent') == issue_bot
                         and task.get('status') == 'done'), None)
        completed = await wait_for(completed_issue, 20)
        ok(bool(completed) and completed.get('result', '').startswith('reply '),
           'a completed investigation records this turn’s actual reply', completed)
        await asyncio.sleep(1)
        issue_history = await admin.call('session.history', {'session_id':issue_sid, 'since_seq':-1})
        ok(sum(e.get('ev', {}).get('kind') == 'turn_started' for e in issue_history.get('events', [])) == 1,
           'a saved goal does not add an unauthorized investigation turn')
        await admin.call('settings.set', {'patch':{'auto_continue':'off'}})
        stop_bot = (await admin.call('bots.hire', {'bot':{'name':'Stop Fixture'}}))['bot']['id']
        stop_sid = (await admin.call('bots.standing', {'id':stop_bot}))['session_id']
        await admin.call('connector.grant', {'bot':stop_bot, 'scope':'github.read'})
        await admin.call('bots.preferences.set', {'id':stop_bot, 'preferences':{'github_events':'on', 'proactivity':'reactive'}})
        await admin.call('bots.preferences.set', {'id':stop_bot, 'preferences':{'proactivity':'proactive'}})
        await emit(121)
        async def active_stop_task():
            rows = (await admin.call('task.list', {'limit':200})).get('tasks', [])
            return next((task for task in rows if task.get('owner_agent') == stop_bot and task.get('status') == 'running'), None)
        stopping = await wait_for(active_stop_task, 20)
        stop_result = await admin.call('task.cancel', {'id':stopping['id']}) if stopping else {}
        async def stopped_task():
            if not stopping: return None
            task = (await admin.call('task.get', {'id':stopping['id']})).get('task', {})
            return task if task.get('status') in ('cancelled', 'stop_unconfirmed_cancel') else None
        stopped = await wait_for(stopped_task, 20)
        ok(bool(stopped) and stopped.get('status') == 'cancelled' and not stopped.get('result')
           and '__error__' not in stop_result,
           'stopping a proactive investigation never records a completed result', (stop_result, stopped))
        no_read_bot = (await admin.call('bots.hire', {'bot':{'name':'No Evidence Fixture'}}))['bot']['id']
        await admin.call('bots.standing', {'id':no_read_bot})
        await admin.call('connector.grant', {'bot':no_read_bot, 'scope':'github.read'})
        await admin.call('bots.preferences.set', {'id':no_read_bot, 'preferences':{'github_events':'on', 'proactivity':'reactive'}})
        await admin.call('bots.preferences.set', {'id':no_read_bot, 'preferences':{'proactivity':'proactive'}})
        await emit(122)
        async def no_read_result():
            rows = (await admin.call('task.list', {'limit':200})).get('tasks', [])
            return next((task for task in rows if task.get('owner_agent') == no_read_bot
                         and task.get('status') in ('done', 'execution_unconfirmed')), None)
        no_read = await wait_for(no_read_result, 20)
        ok(bool(no_read) and no_read.get('status') == 'execution_unconfirmed' and not no_read.get('result'),
           'a provider reply without a successful evidence read is unconfirmed', no_read)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'proactive smoke raised {type(exc).__name__}: {exc}')
    server.shutdown()
    return finish(d, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
