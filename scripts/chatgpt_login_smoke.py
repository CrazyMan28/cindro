#!/usr/bin/env python3
"""E14.14 live smoke: Sign in with ChatGPT inside Cindro, against a REAL jarvisd
and a fake `codex app-server` that speaks the documented JSON-RPC:

  1. auth.chatgpt.status: not signed in
  2. auth.chatgpt.login (device code) returns verificationUrl + userCode; the
     server's account/login/completed reaches the client as auth.chatgpt.login
  3. status: signed in (email + plan); limits come from account/rateLimits/read
  4. an agent (engine) can't start a sign-in
  5. a ChatGPT-profile session runs a turn on the app-server (thread/start with
     approvalPolicy=never + serviceName=cindro, turn/start, item/completed ->
     the reply), and after a daemon restart it still resumes on the app-server
  6. logout

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/chatgpt_login_smoke.py
"""

from __future__ import annotations

import asyncio
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import FAKE_CODEX_ECHO, Daemon, control, find_jarvisd, finish, ok, wait_for  # noqa: E402

FAKE_APP_SERVER = r'''
import json, sys, os, threading, time
state = os.path.join(os.environ["HOME"], ".fake_chatgpt")
log = open(os.path.join(os.environ["HOME"], "app_server.log"), "a")
def out(o):
    sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()
def signed():
    return os.path.exists(state)
for line in sys.stdin:
    try:
        m = json.loads(line)
    except Exception:
        continue
    log.write(line); log.flush()
    meth, mid, p = m.get("method"), m.get("id"), m.get("params") or {}
    if mid is None:
        continue
    if meth == "initialize":
        out({"id": mid, "result": {"userAgent": "fake/" + p.get("clientInfo", {}).get("name", "")}})
    elif meth == "account/read":
        acc = {"type": "chatgpt", "email": "me@example.com", "planType": "plus"} if signed() else None
        out({"id": mid, "result": {"account": acc, "requiresOpenaiAuth": True}})
    elif meth == "account/login/start":
        out({"id": mid, "result": {"type": p.get("type"), "loginId": "L1",
                                   "verificationUrl": "https://auth.openai.com/codex/device", "userCode": "ABCD-1234"}})
        def done():
            time.sleep(0.6)
            open(state, "w").write("1")
            out({"method": "account/login/completed", "params": {"loginId": "L1", "success": True, "error": None}})
        threading.Thread(target=done, daemon=True).start()
    elif meth == "account/rateLimits/read":
        out({"id": mid, "result": {"rateLimits": {"primary": {"usedPercent": 12, "windowDurationMins": 300, "resetsAt": 1900000000},
                                                  "secondary": {"usedPercent": 3, "windowDurationMins": 10080, "resetsAt": 1900500000}}}})
    elif meth == "account/logout":
        if signed(): os.remove(state)
        out({"id": mid, "result": {}})
    elif meth in ("thread/start", "thread/resume"):
        out({"id": mid, "result": {"thread": {"id": p.get("threadId") or "gpt-thread-1"}}})
    elif meth == "turn/start":
        out({"id": mid, "result": {"turn": {"id": "t1", "status": "inProgress"}}})
        out({"method": "turn/started", "params": {"turn": {"id": "t1"}}})
        out({"method": "item/completed", "params": {"item": {"type": "agentMessage", "id": "i1", "text": "hello from your ChatGPT plan"}}})
        out({"method": "turn/completed", "params": {"turn": {"id": "t1", "status": "completed"}}})
    else:
        out({"id": mid, "result": {}})
'''


def fake_codex(home_hint: str = "") -> str:
    # `codex app-server ...` -> the fake JSON-RPC server; anything else -> the echo exec stand-in.
    body = FAKE_CODEX_ECHO.replace("#!/bin/sh\n", "", 1)
    return ("#!/bin/sh\n"
            'for a in "$@"; do if [ "$a" = "app-server" ]; then exec python3 "$HOME/bin/fake_app_server.py"; fi; done\n'
            + body)


def err(r):
    return (r.get("__error__") or {}).get("code") if isinstance(r, dict) else None


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())

    st = await adm.call("auth.chatgpt.status", {})
    ok(st.get("signed_in") is False, "not signed in yet", st)
    r = await eng.call("auth.chatgpt.login", {})
    ok(err(r) == "forbidden", "an agent can't start a sign-in", r)

    lg = await adm.call("auth.chatgpt.login", {"device": True})
    ok(lg.get("userCode") == "ABCD-1234" and "verificationUrl" in lg, "device code returned to the client", lg)
    await asyncio.sleep(1.2)
    st = await adm.call("auth.chatgpt.status", {})
    ok(st.get("signed_in") and st.get("plan") == "plus" and st.get("email"), "signed in with plan + email", st)
    lim = await adm.call("auth.chatgpt.limits", {})
    ok(((lim.get("rateLimits") or {}).get("primary") or {}).get("usedPercent") == 12, "rate limits from the plan", lim)

    # a ChatGPT-profile session: the executive's profile -> chatgpt
    r = await adm.call("profile.set", {"profile": {"role_key": "executive", "provider": "chatgpt"}, "force": True})
    ok("profile" in r or r.get("ok") or not err(r), "executive -> ChatGPT profile", r)
    c = await adm.call("session.create", {"title": "gpt"})
    sid = c.get("session_id")
    ok(bool(sid), "session created", c)
    await adm.call("session.send", {"session_id": sid, "text": "hi"})

    async def replied():
        h = await adm.call("session.history", {"session_id": sid, "since_seq": -1})
        return any("hello from your ChatGPT plan" in (e["ev"].get("text") or "") for e in h.get("events", []))
    ok(await wait_for(replied, 20), "the turn ran on the app-server (one process, a turn per message)")
    logtxt = open(os.path.join(d.home, "app_server.log")).read()
    ts = [json.loads(x) for x in logtxt.splitlines() if '"thread/start"' in x]
    ok(ts and ts[0]["params"].get("approvalPolicy") == "never" and ts[0]["params"].get("serviceName") == "cindro",
       "thread/start carries Cindro's settings (approvalPolicy never, serviceName cindro)", ts[:1])
    init = [json.loads(x) for x in logtxt.splitlines() if '"initialize"' in x]
    ok(init and init[0]["params"]["clientInfo"]["name"] == "cindro", "the app identifies itself as cindro", init[:1])

    # restart: the session still resumes on the app-server (profile persisted)
    d.stop()
    d.start()
    await d.wait_ready()
    adm = await control(d)
    await adm.call("session.send", {"session_id": sid, "text": "again"})

    async def replied2():
        h = await adm.call("session.history", {"session_id": sid, "since_seq": -1})
        return sum(1 for e in h.get("events", []) if "hello from your ChatGPT plan" in (e["ev"].get("text") or "")) >= 2
    ok(await wait_for(replied2, 20), "after a restart the session resumes on the app-server")
    logtxt = open(os.path.join(d.home, "app_server.log")).read()
    ok('"thread/resume"' in logtxt, "…resuming its thread", logtxt.count("thread/resume"))

    lo = await adm.call("auth.chatgpt.logout", {})
    st = await adm.call("auth.chatgpt.status", {})
    ok(not err(lo) and st.get("signed_in") is False, "sign out", st)


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--jarvisd"); ap.add_argument("--keep", action="store_true")
    args = ap.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        print("no jarvisd", file=sys.stderr); sys.exit(2)

    async def run():
        d = Daemon(binary, "chatgpt-", fake_codex=fake_codex())
        with open(os.path.join(d.home, "bin", "fake_app_server.py"), "w") as fh:
            fh.write(FAKE_APP_SERVER)
        print(f"HOME={d.home}")
        d.start()
        try:
            await d.wait_ready()
            await smoke(d)
        except Exception as exc:
            import traceback; traceback.print_exc()
            ok(False, f"raised {exc!r}")
        return finish(d, args.keep)
    sys.exit(asyncio.run(run()))


if __name__ == "__main__":
    main()
