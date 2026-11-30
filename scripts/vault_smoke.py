#!/usr/bin/env python3
"""E12 live smoke: the agent logs in and never sees the password.

Against a REAL jarvisd and a REAL headless Chromium in a vault-bound profile:

  1. the user saves a login (typed outside any transcript); the password is never
     in vault.json, the audit log, the event log or the daemon log
  2. browser profiles belong to a bot + trust domain: another bot's unshared
     profile is refused, sharing works, one session holds the lock
  3. the agent asks vault.login: the first use of a site asks (fingerprint
     approval); after it, the DAEMON fills the page over DevTools; the agent's
     answer is only ok / not ok
  4. origin binding: a page on another origin is never filled
  5. on a vault-bound profile the agent cannot eval / CDP / snapshot, and no
     screenshot right after a fill
  6. "ask me each time" asks again; "log in by itself" does not
  7. recovery: the vault key is exported (recovery PIN) and restored
  8. Vaultwarden: only the "Cindro" collection syncs; un-sharing removes it

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/vault_smoke.py
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import websockets

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import RECOVERY_PIN, admin_allow, control, free_port, ok, run_main  # noqa: E402

PASSWORD = "Tr0ub4dor&3-vault-smoke"
CHROME = shutil.which("chromium") or "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome"
LOGIN = b"""<!doctype html><title>login</title><form>
<input type=email name=user autocomplete=username><input type=password name=pw></form>"""


class Site(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(LOGIN)


def err(r):
    return (r.get("__error__") or {}).get("code", "")


async def page_values(port_file, origin):
    port = open(port_file).read().split()[0]
    import urllib.request
    pages = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list").read())
    page = next(p for p in pages if p["type"] == "page" and p["url"].startswith(origin))
    async with websockets.connect(page["webSocketDebuggerUrl"], max_size=None) as ws:
        await ws.send(json.dumps({"id": 7, "method": "Runtime.evaluate", "params": {
            "expression": "JSON.stringify([document.querySelector('input[type=email]').value,"
                          " document.querySelector('input[type=password]').value])", "returnByValue": True}}))
        while True:
            m = json.loads(await ws.recv())
            if m.get("id") == 7:
                return json.loads(m["result"]["result"]["value"])


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())
    await adm.call("recovery_pin.set", {"pin": RECOVERY_PIN})
    site_port = free_port()
    srv = ThreadingHTTPServer(("127.0.0.1", site_port), Site)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{site_port}"
    chrome = None
    try:
        # ---- 2) profiles -----------------------------------------------------------------
        prof = await adm.call("browser.profile.create", {"bot_id": "cindro", "domain": "personal", "vault_bound": True})
        pid, pdir = prof["id"], prof["dir"]
        s = await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "shop"})
        sid = s["session_id"]
        r_other = await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "r", "agent": "researcher"})
        r = await eng.call("browser.profile.acquire", {"profile_id": pid, "session_id": r_other["session_id"]})
        ok(err(r) == "forbidden", "another bot's unshared profile is refused", r)
        r = await eng.call("browser.profile.acquire", {"profile_id": pid, "session_id": sid})
        ok(r.get("dir") == pdir, "its own bot gets the profile", r)
        s2 = await adm.call("session.create", {"profile": "coder", "brain": "codex", "title": "second"})
        r = await eng.call("browser.profile.acquire", {"profile_id": pid, "session_id": s2["session_id"]})
        ok(err(r) == "forbidden", "a second session cannot take a held profile", r)

        # ---- 1) the user saves a login ---------------------------------------------------------
        r = await eng.call("vault.add", {"origin": origin, "username": "u@x.y", "password": "x"})
        ok(err(r) == "forbidden", "an agent cannot add credentials", r)
        r = await adm.call("vault.add", {"origin": origin + "/login", "username": "issac@example.com",
                                         "password": PASSWORD, "profile_id": pid, "mode": "ask"})
        vid = r.get("id")
        ok(bool(vid), "the user saves a login", r)
        lst = await eng.call("vault.list", {})
        ok(PASSWORD not in json.dumps(lst) and lst["entries"][0]["origin"] == origin, "the agent sees metadata only", lst)

        chrome = subprocess.Popen([CHROME, "--headless=new", "--no-sandbox", f"--user-data-dir={pdir}",
                                   "--remote-debugging-port=0", "--no-first-run", f"{origin}/login"],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        port_file = os.path.join(pdir, "DevToolsActivePort")
        for _ in range(100):
            if os.path.exists(port_file):
                break
            await asyncio.sleep(0.1)
        await asyncio.sleep(1.0)
        ok(os.path.exists(port_file), "the vault-bound browser is up (DevTools for the daemon)")

        # ---- 3) first use asks; then the daemon fills -----------------------------------------
        r = await eng.call("vault.login", {"origin": origin, "session_id": sid})
        ok(err(r) == "needs_approval", "first login to a site asks first", r)
        aid = r["__error__"]["message"].split("(")[1].split(")")[0]
        await admin_allow(adm, {"approval_id": aid})
        r = await eng.call("vault.login", {"origin": origin, "session_id": sid})
        ok(r.get("ok") is True and PASSWORD not in json.dumps(r), "filled; the agent's answer has no password", r)
        vals = await page_values(port_file, origin)
        ok(vals == ["issac@example.com", PASSWORD], "the page really has the username + password", vals[0])

        # ---- 5) the agent cannot read that browser; no frames right after a fill -----------------
        for tool in ("browser.eval", "browser.cdp", "browser.snapshot"):
            r = await eng.call("policy.decide", {"action": {"tool": tool, "args": {"js": "document.body.innerHTML"}},
                                                 "session_id": sid})
            ok(r.get("decision") == "deny" and r.get("rule_ids", [""])[0] in ("VAULT-BOUND", "VAULT-BLACKOUT"),
               f"{tool} denied on a vault-bound profile", r)
        r = await eng.call("policy.decide", {"action": {"tool": "screen.screenshot"}, "session_id": sid})
        ok(r.get("rule_ids") == ["VAULT-BLACKOUT"], "no screenshot right after a fill", r)

        # ---- 6) ask me each time vs log in by itself -----------------------------------------------
        r = await eng.call("vault.login", {"origin": origin, "session_id": sid})
        ok(err(r) == "needs_approval", "'ask me each time' asks again", r)
        await adm.call("vault.update", {"id": vid, "mode": "auto", "username": "issac@example.com", "profile_id": pid})
        r = await eng.call("vault.login", {"origin": origin, "session_id": sid})
        ok(r.get("ok") is True, "'log in by itself' fills without asking (site already confirmed)", r)

        # ---- 4) origin binding ---------------------------------------------------------------------
        await adm.call("vault.add", {"origin": "https://bank.example", "username": "me", "password": "bank-pass-123456",
                                     "profile_id": pid, "mode": "auto"})
        r = await eng.call("vault.login", {"origin": "https://bank.example", "session_id": sid})
        if err(r) == "needs_approval":
            await admin_allow(adm, {"approval_id": r["__error__"]["message"].split("(")[1].split(")")[0]})
            r = await eng.call("vault.login", {"origin": "https://bank.example", "session_id": sid})
        ok(r.get("ok") is False and "open the" in r.get("message", ""), "a credential is never filled into another origin's page", r)
        vals = await page_values(port_file, origin)
        ok("bank-pass" not in json.dumps(vals), "the open page did not get the other site's password")

        # ---- 1b) nowhere in logs ---------------------------------------------------------------------
        audit = json.dumps(await adm.call("audit.list", {"limit": 500}))
        ev = json.dumps(await adm.call("events.since", {"since": 0, "limit": 2000}))
        log = open(os.path.join(d.home, "jarvisd.log"), errors="replace").read()
        vault_json = open(os.path.join(d.cfg, "vault", "vault.json")).read()
        ok(PASSWORD not in audit and PASSWORD not in ev and PASSWORD not in log and PASSWORD not in vault_json,
           "the password is in no audit row, event, log line or the vault file")

        # ---- 7) recovery -------------------------------------------------------------------------------
        r = await adm.call("vault.recovery.export", {"pin": "000000"})
        ok(err(r) == "bad_pin", "recovery export needs the recovery PIN", r)
        blob = (await adm.call("vault.recovery.export", {"pin": RECOVERY_PIN})).get("blob", "")
        ok(len(blob) > 40, "recovery blob exported")
        r = await adm.call("vault.recovery.restore", {"blob": blob, "pin": RECOVERY_PIN})
        ok(r.get("ok") is True, "recovery blob restores the key", r)

        # ---- 8) Vaultwarden -------------------------------------------------------------------------------
        bwdir = os.path.join(d.home, "bin")  # on the daemon's PATH
        os.makedirs(bwdir, exist_ok=True)
        items = os.path.join(bwdir, "items.json")
        json.dump([
            {"id": "it1", "collectionIds": ["COLL"], "login": {"username": "a", "password": "vw-pass-1-xxxxxx",
                                                               "uris": [{"uri": "https://git.example/login"}]},
             "fields": [{"name": "cindro_mode", "value": "auto"}]},
            {"id": "it2", "collectionIds": ["PRIVATE"], "login": {"username": "me", "password": "private-pass-yyy",
                                                                  "uris": [{"uri": "https://private.example"}]}},
        ], open(items, "w"))
        fake = os.path.join(bwdir, "bw")
        open(fake, "w").write(f"""#!/bin/sh
case "$1" in
  unlock) echo fake-session-token ;;
  list) cat {items} ;;
  *) exit 0 ;;
esac
""")
        os.chmod(fake, 0o755)
        r = await adm.call("vault.vaultwarden.configure", {"server": "https://vault.example", "collection_id": "COLL",
                                                           "client_id": "user.x", "client_secret": "s", "master_password": "m",
                                                           "profile_id": pid})
        ok(r.get("ok"), "Vaultwarden service login configured", r)
        r = await eng.call("vault.vaultwarden.sync", {})
        ok(err(r) == "forbidden", "an agent cannot sync / read the vault", r)
        r = await adm.call("vault.vaultwarden.sync", {})
        lst = (await eng.call("vault.list", {}))["entries"]
        origins = sorted(e["origin"] for e in lst if e["source"] == "vaultwarden")
        ok(r.get("added") == 1 and origins == ["https://git.example"], "only the Cindro collection syncs", (r, origins))
        json.dump([], open(items, "w"))
        r = await adm.call("vault.vaultwarden.sync", {})
        lst = (await eng.call("vault.list", {}))["entries"]
        ok(r.get("removed") == 1 and not any(e["source"] == "vaultwarden" for e in lst), "un-sharing removes access", r)
    finally:
        srv.shutdown()
        if chrome:
            chrome.terminate()


if __name__ == "__main__":
    run_main(smoke, "vault-", __doc__)
