#!/usr/bin/env python3
"""Exercise typed calendar and GitHub actions on disposable loopback services."""
from __future__ import annotations

import argparse
import asyncio
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import traceback
from urllib.parse import parse_qs, urlsplit

from native_capabilities_smoke import PROVIDER, action_outcome, call
from onboarding_smoke import start, until
from smoke_lib import Daemon, approval_phone, control, find_jarvisd, finish, ok, wait_for


CALENDAR = "/calendar/v3/calendars/primary/events"
MERGE = "/repos/example/music/pulls/17/merge"
HEAD = "1" * 40
MOVED_HEAD = "2" * 40
UNCONFIRMED_HEAD = "5" * 40


class ProviderFixture(ThreadingHTTPServer):
    def __init__(self):
        super().__init__(("127.0.0.1", 0), Handler)
        self.writes = []
        self.events = {}
        self.reconciliations = []
        self.refreshes = 0
        self.merges = 0
        self.release_refresh = threading.Event()
        self.lock = threading.Lock()

    def requests(self):
        with self.lock:
            return list(self.writes)

    def refresh_count(self):
        with self.lock:
            return self.refreshes


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body):
        wire = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(wire)))
        self.end_headers()
        self.wfile.write(wire)

    def read(self):
        return self.rfile.read(int(self.headers.get("Content-Length", "0")))

    def do_POST(self):
        if self.path == "/oauth/token":
            form = parse_qs(self.read().decode())
            if form.get("grant_type") == ["refresh_token"]:
                account = form["refresh_token"][0].removeprefix("refresh-")
                if account == "waiting":
                    with self.server.lock:
                        self.server.refreshes += 1
                    if not self.server.release_refresh.wait(15):
                        return self.reply(503, {"error": "test refresh timeout"})
                return self.reply(200, {"access_token": f"access-{account}", "expires_in": 3600})
            account = form["code"][0]
            account_payload = base64.urlsafe_b64encode(json.dumps({"email": f"{account}@fixture.invalid"}).encode()).decode().rstrip("=")
            return self.reply(200, {
                "refresh_token": f"refresh-{account}",
                "access_token": f"access-{account}",
                "id_token": f"fixture.{account_payload}.fixture",
                "expires_in": 0 if account == "waiting" else 3600,
            })
        if self.path != CALENDAR:
            return self.reply(404, {})
        body = json.loads(self.read())
        with self.server.lock:
            self.server.writes.append((self.path, self.headers.get("Authorization"), body))
            if body["summary"] == "Proven conflict":
                self.server.events[body["id"]] = body
            elif body["summary"] == "Unproven conflict":
                self.server.events[body["id"]] = {"id": body["id"]}
        if body["summary"].endswith("conflict"):
            return self.reply(409, {"error": "duplicate calendar event"})
        return self.reply(200, {"id": body["id"]})

    def do_PUT(self):
        if self.path != MERGE:
            return self.reply(404, {})
        body = json.loads(self.read())
        with self.server.lock:
            self.server.writes.append((self.path, self.headers.get("Authorization"), body))
            if body.get("sha") == HEAD:
                self.server.merges += 1
        if body.get("sha") == UNCONFIRMED_HEAD:
            return self.reply(503, {"message": "Upstream outcome unavailable"})
        if body.get("sha") != HEAD:
            return self.reply(409, {"message": "Head changed"})
        return self.reply(200, {"merged": True, "sha": "3" * 40})

    def do_GET(self):
        path = urlsplit(self.path).path
        if path.startswith(CALENDAR + "/"):
            key = path.rsplit("/", 1)[-1]
            with self.server.lock:
                self.server.reconciliations.append(key)
                event = self.server.events.get(key)
            return self.reply(200 if event else 404, event or {})
        if path == MERGE.removesuffix("/merge"):
            return self.reply(200, {"number": 17, "title": "Reviewed changes", "state": "open",
                                    "head": {"sha": HEAD}, "body": "The reviewed pull request."})
        return self.reply(200, {"items": []} if path == CALENDAR else [])


async def connect_google(admin, account):
    start_oauth = await admin.call("connector.google.oauth.begin", {
        "redirect_uri": "http://127.0.0.1:8369/oauth",
        "client_id": "fixture-client", "client_secret": "fixture-secret",
        "services": ["calendar"],
    })
    assert start_oauth.get("state"), start_oauth
    connected = await admin.call("connector.google.oauth.finish", {
        "state": start_oauth["state"], "code": account,
    })
    assert connected.get("connected") and connected.get("account") == f"{account}@fixture.invalid", connected
    return connected


async def run(daemon, fixture):
    admin = await control(daemon)
    await admin.call("policy.mode.set", {"mode": "Auto"})
    sid = (await start(admin, False))["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda state: not state["busy"], timeout=60)
    assert "__error__" not in await admin.call("onboarding.finish")
    phone = await approval_phone(daemon, admin, "connector-fixture-phone")
    auth = await admin.call("mcp.gateway.token", {"session_id": sid})
    event = {"description": "Bring the folder.", "start": "2027-01-12T13:30:00.125-06:00",
             "end": "2027-01-12T14:00:00-06:00"}

    async def request(tool, arguments):
        before = len(fixture.requests())
        pending = await call(auth, tool, {**arguments, "continuation": "silent"})
        assert isinstance(pending, dict) and pending.get("status") == "awaiting_approval", pending
        assert len(fixture.requests()) == before, fixture.requests()
        return pending

    async def approve(pending):
        result = await phone.approve(pending["approval_id"], session_id=sid)
        assert "__error__" not in result, result
        return await action_outcome(admin, pending["action_id"])

    await connect_google(admin, "initial")
    assert "__error__" not in await admin.call("connector.grant", {"bot": "exec", "scope": "calendar.write"})
    missing_offset = await call(auth, "calendar_create", {**event, "summary": "No offset", "start": "2027-01-12T13:30:00"})
    assert isinstance(missing_offset, str) and json.loads(missing_offset).get("code") == "bad_time", missing_offset
    created = await request("calendar_create", {**event, "summary": "Music appointment"})
    outcome = await approve(created)
    path, bearer, payload = fixture.requests()[-1]
    key = created["action_id"].removeprefix("act_").replace("-", "")
    ok(outcome["status"] == "completed" and outcome["result"]["provider_event_id"] == key and
       (path, bearer) == (CALENDAR, "Bearer access-initial") and payload == {
           "summary": "Music appointment", "description": event["description"],
           "start": {"dateTime": "2027-01-12T19:30:00.125Z"},
           "end": {"dateTime": "2027-01-12T20:00:00Z"},
           "id": key, "extendedProperties": {"private": {"cindroAction": created["action_id"]}},
       }, "calendar submits the exact approved time, content, and stable action ID")
    writes = len(fixture.requests())
    assert "__error__" in await phone.approve(created["approval_id"], session_id=sid)
    ok(len(fixture.requests()) == writes, "a repeated approval cannot send a second calendar write")

    for title, status in (("Proven conflict", "completed"), ("Unproven conflict", "uncertain")):
        pending = await request("calendar_create", {**event, "summary": title})
        result = await approve(pending)
        writes += 1
        expected_key = pending["action_id"].removeprefix("act_").replace("-", "")
        ok(result["status"] == status and len(fixture.requests()) == writes and
           expected_key in fixture.reconciliations and
           (status != "completed" or result["result"].get("reconciled")),
           f"{title} reconciles by reading the stable event ID", result["status"])

    assert "__error__" not in await admin.call("connector.github.token.set", {
        "token": "gh_fixture_token_a",
    })
    assert "__error__" not in await admin.call("connector.grant", {"bot": "exec", "scope": "github.write"})
    assert "__error__" not in await admin.call("connector.grant", {"bot": "exec", "scope": "github.read"})
    pull = {"repo": "example/music", "number": 17}
    review = await call(auth, "github_pull", pull)
    assert isinstance(review, dict) and review.get("head_sha") == HEAD, review
    short_commit = await call(auth, "github_merge", {**pull, "head_sha": "1234"})
    assert isinstance(short_commit, str) and json.loads(short_commit).get("code") == "bad_revision", short_commit
    changed = await request("github_merge", {**pull, "head_sha": MOVED_HEAD})
    changed_result = await approve(changed)
    ok(changed_result["status"] == "failed" and "head" in changed_result["error"] and not fixture.merges and
       fixture.requests()[-1] == (MERGE, "Bearer gh_fixture_token_a", {"sha": MOVED_HEAD, "merge_method": "squash"}),
       "GitHub refuses a changed head without merging a different revision", changed_result["status"])
    matching = await request("github_merge", {**pull, "head_sha": review["head_sha"]})
    match_result = await approve(matching)
    ok(match_result["status"] == "completed" and fixture.merges == 1 and
       fixture.requests()[-1] == (MERGE, "Bearer gh_fixture_token_a", {"sha": HEAD, "merge_method": "squash"}),
       "a desktop-configured GitHub token merges only the exact reviewed head", match_result["status"])

    writes = len(fixture.requests())
    ambiguous = await request("github_merge", {**pull, "head_sha": UNCONFIRMED_HEAD})
    uncertain = await approve(ambiguous)
    ok(uncertain["status"] == "uncertain" and len(fixture.requests()) == writes + 1 and fixture.merges == 1,
       "an unconfirmed GitHub result records uncertainty after one attempt", uncertain["status"])

    replaced = await request("github_merge", {**pull, "head_sha": "4" * 40})
    assert "__error__" not in await admin.call("connector.github.token.set", {
        "token": "gh_fixture_token_b",
    })
    writes = len(fixture.requests())
    replacement = await approve(replaced)
    ok(replacement["status"] == "failed" and len(fixture.requests()) == writes,
       "same-account credential replacement invalidates an older signed action", replacement["error"])

    restricted = await request("calendar_create", {**event, "summary": "Policy changed"})
    added = await admin.call("policy.rules.add", {"rule": {"id": "calendar-smoke-deny", "layer": "deny",
        "match": {"tool": "calendar.event.create"}}})
    assert "__error__" not in added, added
    denied = await phone.approve(restricted["approval_id"], session_id=sid)
    terminal = denied.get("__error__") or await action_outcome(admin, restricted["action_id"])
    ok(terminal.get("status") != "completed" and len(fixture.requests()) == writes,
       "policy changes fail closed before calendar mutation", terminal)
    assert "__error__" not in await admin.call("policy.rules.remove", {"id": "calendar-smoke-deny"})

    await connect_google(admin, "waiting")
    assert await wait_for(lambda: fixture.refresh_count() >= 1, 8), "initial refresh not observed"
    in_flight = await request("calendar_create", {**event, "summary": "Account replaced during refresh"})
    signed = await phone.approve(in_flight["approval_id"], session_id=sid)
    assert "__error__" not in signed, signed
    assert await wait_for(lambda: fixture.refresh_count() >= 2, 8), "action refresh not observed"
    await connect_google(admin, "replacement")
    fixture.release_refresh.set()
    recovered = await action_outcome(admin, in_flight["action_id"])
    ok(recovered["status"] == "failed" and len(fixture.requests()) == writes,
       "replacing a Google account during refresh blocks the approved mutation", recovered["error"])

    fresh = await request("calendar_create", {**event, "summary": "New account only"})
    fresh_result = await approve(fresh)
    ok(fresh_result["status"] == "completed" and len(fixture.requests()) == writes + 1 and
       fixture.requests()[-1][1] == "Bearer access-replacement",
       "a late refresh cannot authorize a later action on the replacement account", fresh_result["status"])
    grant = await admin.call("grants.add", {"id": "fixture-calendar-standing", "actor": "exec",
        "tool": "calendar.event.create", "target": "calendar:primary"})
    assert grant.get("state") == "needs_approval", grant
    assert "__error__" not in await phone.approve(grant["approval_id"])
    standing = await call(auth, "calendar_create", {**event, "summary": "Granted calendar write", "continuation": "silent"})
    assert isinstance(standing, dict) and not standing.get("approval_required"), standing
    granted_result = await action_outcome(admin, standing["action_id"])
    ok(granted_result["status"] == "completed" and len(fixture.requests()) == writes + 2,
       "a signed standing permission authorizes the exact calendar account and operation", granted_result["status"])
    await connect_google(admin, "replacement")
    invalidated = await request("calendar_create", {**event, "summary": "Reconnected calendar"})
    ok(invalidated["approval_required"], "reconnecting even the same calendar account invalidates the prior standing grant")
    await admin.call("action.cancel", {"action_id": invalidated["action_id"]})
    await phone.rpc.close()
    await admin.close()


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("jarvisd must be executable")
    with ProviderFixture() as fixture:
        worker = threading.Thread(target=fixture.serve_forever, daemon=True)
        worker.start()
        url = f"http://127.0.0.1:{fixture.server_port}"
        daemon = Daemon(binary, "cindro-connector-actions-", fake_codex=PROVIDER, extra_env={
            "JARVIS_ROLE": "server", "JARVIS_GOOGLE_API": url, "JARVIS_GOOGLE_TOKEN_URL": url + "/oauth/token",
            "JARVIS_GITHUB_API": url,
        })
        try:
            daemon.start()
            await daemon.wait_ready()
            await run(daemon, fixture)
        except Exception as error:
            traceback.print_exc()
            ok(False, f"connector smoke raised {type(error).__name__}: {error}",
               {"core_exit": daemon.proc.poll() if daemon.proc else None, "log": daemon.log.name})
        finally:
            fixture.release_refresh.set()
            daemon.stop()
            daemon.log.close()
            fixture.shutdown()
            worker.join()
    return finish(daemon, args.keep)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
