#!/usr/bin/env python3
"""Scoped event-driven investigations honor preferences, grants and wake limits."""
import argparse
import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import signal
import sqlite3
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, wait_for


async def run(binary):
    d = Daemon(binary, 'companion-proactive-', extra_env={'FAKE_CODEX_DELAY':'10'})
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
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f'proactive smoke raised {type(exc).__name__}: {exc}')
    return finish(d, False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jarvisd')
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        sys.exit(2)
    sys.exit(asyncio.run(run(binary)))
