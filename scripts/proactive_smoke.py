#!/usr/bin/env python3
"""E15 / E45 / E17 live smoke: the proactive executive, the connector broker,
personal modes.

Against a REAL jarvisd with a fake Google (OAuth token endpoint, Calendar,
Gmail) and a fake GitHub API on localhost:

  E45  Google connects through a consent the CLIENT opens (PKCE, loopback
       redirect); the refresh token stays on the server; queries return data,
       never a token; a bot without the scope is refused; revoke cuts access
       at once; a merge is a bound approval that runs exactly once; a calendar
       suggestion never writes
  E15  the GitHub poller turns a new assigned issue into ONE event (re-poll and
       the webhook dedupe against it); a webhook with a bad signature is 401,
       a duplicate delivery is ignored; the morning briefing reads the real
       calendar, runs on the server with no brain, and reaches an OFFLINE phone
       when it reconnects; ten check-ins share one session; 20 background
       finals push nothing; an unattended memory write waits for review
  E17  an override holds normal notifications; returning to normal sends ONE
       consolidated backlog

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/proactive_smoke.py
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import admin_allow, control, ok, pair_device, run_main  # noqa: E402

STATE = {"merges": 0, "calendar_posts": 0, "token_calls": 0, "auth_seen": []}
NOW = int(time.time())


def iso(ts):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ts))


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, obj):
        body = json.dumps(obj).encode() if not isinstance(obj, (bytes, str)) else (obj.encode() if isinstance(obj, str) else obj)
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n).decode()
        STATE["auth_seen"].append(self.headers.get("Authorization", ""))
        if self.path.startswith("/token"):
            STATE["token_calls"] += 1
            idt = "x." + base64.urlsafe_b64encode(json.dumps({"email": "sam@example.com"}).encode()).decode().rstrip("=") + ".y"
            return self._send(200, {"access_token": "ya29.fake-access", "expires_in": 3600,
                                    "refresh_token": "1//fake-refresh", "id_token": idt})
        if "/calendar/v3/calendars/primary/events" in self.path:
            STATE["calendar_posts"] += 1
            return self._send(200, {"id": "new"})
        return self._send(404, {})

    def do_PUT(self):
        n = int(self.headers.get("Content-Length") or 0)
        self.rfile.read(n)
        if self.path.endswith("/merge"):
            STATE["merges"] += 1
            return self._send(200, {"merged": True})
        return self._send(404, {})

    def do_GET(self):
        STATE["auth_seen"].append(self.headers.get("Authorization", ""))
        p = self.path
        if p.startswith("/calendar/v3/calendars/primary/events"):
            return self._send(200, {"items": [
                {"id": "ev1", "etag": "\"1\"", "summary": "Physics exam", "location": "Room 4",
                 "start": {"dateTime": iso(NOW + 3 * 3600)}, "end": {"dateTime": iso(NOW + 5 * 3600)}}]})
        if p.startswith("/gmail/v1/users/me/messages"):
            return self._send(200, {"messages": [{"id": "m1", "threadId": "t1"}]})
        if p.startswith("/issues"):
            return self._send(200, [{"number": 12, "title": "Fix the lag spike", "html_url": "https://gh/12",
                                     "repository": {"full_name": "sam/voidcraft"}}])
        if p.startswith("/repos/sam/voidcraft/pulls") and "?" in p:
            return self._send(200, [{"number": 7, "title": "Netcode", "state": "open", "user": {"login": "sam"},
                                     "head": {"sha": "abc123", "ref": "net"}, "base": {"ref": "main"}}])
        if "/commits/abc123/check-runs" in p:
            return self._send(200, {"check_runs": [{"id": 99, "name": "build", "status": "completed", "conclusion": "failure"}]})
        return self._send(404, {"message": "nope"})


def err(r):
    return (r.get("__error__") or {}).get("code", "")


async def smoke(d):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{port}"
    d.extra_env.update({"JARVIS_GOOGLE_API": base, "JARVIS_GOOGLE_TOKEN_URL": base + "/token",
                        "JARVIS_GITHUB_API": base, "JARVIS_POLL_SECONDS": "30"})
    d.stop()
    d.start()
    await d.wait_ready()
    adm = await control(d)
    eng = await control(d, d.engine_token())
    await adm.call("proactive.set", {"quiet_start": "", "quiet_end": ""})  # the test runs at any hour

    # ---- E45: Google via a consent the client opens ------------------------------------
    b = await adm.call("connector.google.oauth.begin", {"client_id": "cid.apps", "client_secret": "csecret",
                                                        "services": ["calendar", "gmail"],
                                                        "redirect_uri": "http://127.0.0.1:53682/cb"})
    url = b.get("auth_url", "")
    ok("code_challenge_method=S256" in url and "access_type=offline" in url and "127.0.0.1:53682" in url,
       "consent URL for the client's browser: PKCE, offline, the client's loopback", url[:160])
    r = await adm.call("connector.google.oauth.begin", {"services": ["calendar"], "redirect_uri": "https://evil.example/cb"})
    ok(err(r) == "bad_request", "a non-loopback redirect is refused", r)
    f = await adm.call("connector.google.oauth.finish", {"state": b.get("state"), "code": "authcode"})
    ok(f.get("connected") and f.get("account") == "sam@example.com", "the client hands back the code; the server connects", f)
    r = await adm.call("connector.google.oauth.finish", {"state": b.get("state"), "code": "again"})
    ok(err(r) == "bad_request", "a consent state works once", r)
    lst = await adm.call("connector.list", {})
    ok("fake-refresh" not in json.dumps(lst) and "fake-access" not in json.dumps(lst), "no token in connector.list", lst)
    q = await adm.call("connector.query", {"source": "calendar", "what": "events", "days": 1})
    evs = q.get("events", [])
    ok(len(evs) == 1 and evs[0]["title"] == "Physics exam" and "fake-access" not in json.dumps(q),
       "a calendar query returns events (data, never the token)", q)
    s_forge = (await adm.call("bots.standing", {"id": (await adm.call("bots.hire", {"bot": {"name": "Forge"}}))["bot"]["id"]}))["session_id"]
    r = await eng.call("connector.query", {"source": "calendar", "what": "events", "session_id": s_forge})
    ok(err(r) == "forbidden", "a bot without calendar.read is refused", r)

    # ---- E45: GitHub (a token here; the App path signs a JWT) + webhook --------------------
    await adm.call("connector.github.token.set", {"token": "ghp_faketoken", "account": "sam",
                                                  "webhook_secret": "whsec", "watch_repos": ["sam/voidcraft"]})
    pl = await adm.call("connector.query", {"source": "github", "what": "pulls", "repo": "sam/voidcraft"})
    ok(pl.get("pulls", [{}])[0].get("number") == 7, "PR list through the broker", pl)
    m1 = await adm.call("connector.action", {"source": "github", "what": "merge", "repo": "sam/voidcraft", "number": 7})
    ok(m1.get("state") == "needs_approval", "a merge asks (even for you)", m1)
    await admin_allow(adm, {"approval_id": m1["approval_id"]})
    m2 = await adm.call("connector.action", {"source": "github", "what": "merge", "repo": "sam/voidcraft", "number": 7,
                                             "approval_id": m1["approval_id"]})
    m3 = await adm.call("connector.action", {"source": "github", "what": "merge", "repo": "sam/voidcraft", "number": 7,
                                             "approval_id": m1["approval_id"]})
    ok(m2.get("ok") and m3.get("state") == "needs_approval" and STATE["merges"] == 1,
       "the approved merge runs exactly once", (m2, m3, STATE["merges"]))
    sg = await eng.call("connector.calendar.suggest", {"event": {"summary": "Study block"}, "session_id": s_forge})
    ok(sg.get("suggested") and STATE["calendar_posts"] == 0, "a calendar suggestion never writes", sg)

    # poller: assigned issue -> ONE event; webhook for the same issue dedupes
    await adm.call("connector.poll", {})
    await asyncio.sleep(2.0)
    await adm.call("connector.poll", {})
    await asyncio.sleep(1.5)
    ev = (await adm.call("events.list", {"source": "github"})).get("events", [])
    assigned = [e for e in ev if e["kind"] == "github.issue.assigned"]
    failed = [e for e in ev if e["kind"] == "github.check.failed"]
    ok(len(assigned) == 1 and assigned[0]["subject"] == "Fix the lag spike", "a new assigned issue becomes ONE event", ev)
    ok(len(failed) == 1, "a failing check on a watched PR becomes one event", failed)
    ok(all(e.get("payload", {}).get("_cindro_attestation") for e in assigned + failed),
       "authenticated GitHub polling attests each stored signal", assigned + failed)
    body = json.dumps({"action": "assigned", "issue": {"number": 12, "title": "Fix the lag spike"},
                       "repository": {"full_name": "sam/voidcraft"}})
    sig = "sha256=" + hmac.new(b"whsec", body.encode(), hashlib.sha256).hexdigest()
    w1 = await eng.call("events.ingest", {"source": "github", "body": body,
                                          "headers": {"X-Hub-Signature-256": sig, "X-GitHub-Event": "issues", "X-GitHub-Delivery": "d-1"}})
    ok(w1.get("accepted") and w1.get("duplicate") is True, "the webhook for an already-polled issue is a duplicate", w1)
    w2 = await eng.call("events.ingest", {"source": "github", "body": body,
                                          "headers": {"X-Hub-Signature-256": "sha256=00", "X-GitHub-Event": "issues"}})
    ok(err(w2) == "unauthorized" and "401" in w2["__error__"]["message"], "a bad signature is 401", w2)
    body2 = json.dumps({"action": "opened", "repository": {"full_name": "sam/voidcraft"}})
    sig2 = "sha256=" + hmac.new(b"whsec", body2.encode(), hashlib.sha256).hexdigest()
    h = {"X-Hub-Signature-256": sig2, "X-GitHub-Event": "pull_request", "X-GitHub-Delivery": "d-2"}
    a1 = await eng.call("events.ingest", {"source": "github", "body": body2, "headers": h})
    a2 = await eng.call("events.ingest", {"source": "github", "body": body2, "headers": h})
    ok(a1.get("duplicate") is False and a2.get("duplicate") is True, "a duplicate delivery id is ignored", (a1, a2))

    # ---- E15: briefing on the server, to an OFFLINE phone on reconnect -------------------
    phone, pid, _, psk = await pair_device(d, adm, "phone", {"role": "phone", "kind": "phone"})
    await phone.close()                     # the phone goes offline
    standing = (await adm.call("bots.standing", {"id": "exec"}))["session_id"]
    await adm.call("session.subscribe", {"session_ids": [standing]})
    br = await adm.call("briefing.run_now", {"kind": "briefing"})
    text = br.get("text", "")
    ok("Physics exam" in text and "Fix the lag spike" in text and "build" in text,
       "the briefing reads the real calendar + GitHub (no brain, laptop off)", text[:400])
    hist = await adm.call("session.history", {"session_id": br.get("session_id"), "since_seq": -1})
    ok(any("Physics exam" in (e["ev"].get("text") or "") for e in hist.get("events", [])),
       "it lands in the executive's one chat", br.get("session_id"))
    ok(br.get("session_id") == standing and any(
        "Physics exam" in (item["ev"].get("text") or "") for item in adm.session_events(standing)
    ), "an already-open desktop receives the briefing in its executive conversation")
    phone2, _, _, _ = await pair_device(d, adm, "phone", {"role": "phone", "kind": "phone"}, sk=psk)
    await asyncio.sleep(1.0)
    got = [e for e in phone2.events if e.get("event") == "notify.event" and e.get("data", {}).get("kind") == "briefing"]
    ok(len(got) >= 1, "the offline phone receives the briefing on reconnect", [e.get("data", {}).get("title") for e in phone2.events][:5])
    if got:
        data = got[0]["data"]
        ok(data.get("bot_id") == "exec" and data["payload"].get("session_id") == standing,
           "the notification carries the canonical executive deep link", data.get("bot_id"))
        await phone2.call("notify.ack", {"id": got[0]["data"]["id"]})
        await phone2.close()
        phone3, _, _, _ = await pair_device(d, adm, "phone", {"role": "phone", "kind": "phone"}, sk=psk)
        await asyncio.sleep(1.0)
        again = [e for e in phone3.events if e.get("event") == "notify.event" and e.get("data", {}).get("id") == got[0]["data"]["id"]]
        ok(not again, "an acked notification is not replayed", again)
        await phone3.close()

    # ---- E15: check-ins share one session; background finals don't push --------------------
    before = [n for n in (await adm.call("notify.list", {"limit": 200})).get("notifications", []) if n["kind"] == "task_done"]
    sids = set()
    for i in range(10):
        c = await adm.call("checkin.create", {"name": f"check {i}", "when": "every 1 minute", "prompt": f"check-in {i}"})
        run = await adm.call("schedule.run_now", {"id": c["id"]})
        sids.add(run.get("session_id"))
    ok(len(sids) == 1 and None not in sids, "ten check-ins share one session", sids)
    for i in range(10):  # 10 more background finals: dispatched workers
        await eng.call("agents.dispatch", {"task": f"chore {i}", "parent_session_id": s_forge})
    await asyncio.sleep(6.0)
    after = [n for n in (await adm.call("notify.list", {"limit": 200})).get("notifications", []) if n["kind"] == "task_done"]
    ok(len(after) == len(before), "20 background finals -> 0 pushes", (len(before), len(after)))

    # ---- E15.12: an unattended memory write waits for review ---------------------------------
    standing = list(sids)[0]
    r = await eng.call("memory.add", {"text": "Sam prefers tea", "session_id": standing})
    ok(r.get("proposed") is True, "an unattended executive memory write becomes a proposal", r)
    rl = await adm.call("review.list", {})
    prop = [x for x in rl.get("proposals", []) if x["kind"] == "memory"]
    ok(len(prop) == 1, "it waits in the review queue", rl)
    ml = await adm.call("memory.list", {"limit": 50})
    ok(not any("tea" in (m.get("text") or "") for m in ml.get("memories", [])), "…not written yet")
    await adm.call("review.approve", {"id": prop[0]["id"]})
    ml = await adm.call("memory.list", {"limit": 50})
    ok(any("tea" in (m.get("text") or "") for m in ml.get("memories", [])), "approved -> written", ml)

    # ---- E17: an override holds; back to normal = one backlog -----------------------------------
    await adm.call("proactive.set", {"quiet_start": "", "quiet_end": ""})
    m = await adm.call("mode.set_override", {"mode": "focus", "minutes": 60, "reason": "deep work"})
    ok(m.get("mode") == "focus" and m.get("source") == "manual" and m.get("until"), "focus on, with an end time", m)
    ids = []
    for t in ("a", "b", "c"):
        n = await adm.call("notify.send", {"title": f"update {t}", "urgency": "normal", "kind": "checkin", "dedupe_key": f"held-{t}"})
        ids.append(n.get("id"))
    await asyncio.sleep(1.0)
    held = {n["id"]: n["state"] for n in (await adm.call("notify.list", {"limit": 50})).get("notifications", [])}
    ok(all(held.get(i) == "queued" for i in ids), "normal notifications are held during focus", [held.get(i) for i in ids])
    crit = await adm.call("notify.send", {"title": "server down", "urgency": "critical", "kind": "checkin", "dedupe_key": "crit"})
    await asyncio.sleep(1.0)
    held = {n["id"]: n["state"] for n in (await adm.call("notify.list", {"limit": 50})).get("notifications", [])}
    ok(held.get(crit.get("id")) == "sent", "critical still interrupts", held.get(crit.get("id")))
    await adm.call("mode.clear_override", {})
    await asyncio.sleep(1.5)
    ns = (await adm.call("notify.list", {"limit": 50})).get("notifications", [])
    backlog = [n for n in ns if n["kind"] == "backlog"]
    ok(len(backlog) == 1 and all(f"update {t}" in backlog[0]["body"] for t in "abc") and all(
        {n["id"]: n["state"] for n in ns}.get(i) == "digested" for i in ids),
       "back to normal: ONE consolidated backlog", [(n["kind"], n["title"]) for n in ns[:5]])

    # ---- E45: revoke cuts access at once ---------------------------------------------------
    await adm.call("connector.revoke", {"id": "google"})
    r = await adm.call("connector.query", {"source": "calendar", "what": "events"})
    ok(err(r) == "forbidden", "revoke removes access immediately", r)
    srv.shutdown()


if __name__ == "__main__":
    run_main(smoke, "proactive-", __doc__)
