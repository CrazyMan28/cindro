#!/usr/bin/env python3
"""F1 live smoke: the ChatGPT device code a client shows is the one Codex is
still waiting for. Runs a REAL jarvisd against a fake `codex app-server` that
behaves like codex-cli 0.177 (codex-rs/app-server account_processor.rs and
login/src/device_code_auth.rs):

  * account/login/start {type: chatgptDeviceCode} asks auth.openai.com for a
    NEW code on every call (a network round trip), and
  * a new start DROPS the active login: the earlier code's poller stops and
    account/login/completed {loginId: <old>, success: false,
    error: "Login was not completed"} follows. The earlier code is dead: the
    user who types it in never gets signed in ("code not valid").

  1. a double click (two concurrent auth.chatgpt.login) starts ONE login: both
     callers get the same code and nothing is cancelled
  2. another client (the phone, the other desktop page) asking while that code
     is live gets the same code instead of killing it
  3. entering the shown code signs in
  4. after sign-out a new sign-in gets a fresh code
  5. Cancel ends the live code; the next sign-in gets a fresh code
  6. if the app-server dies mid-login, clients are told the code is dead and
     the next sign-in starts a fresh one that works
  7. a code Codex gave up on (15 min timeout) is never handed out again
  8. the daemon itself stops handing out a code near the end of Codex's poll
     window, even when no completion arrives (CINDRO_CHATGPT_CODE_REUSE_MS)
  9. a start Codex never answers fails with a plain error after a timeout
     (CINDRO_CHATGPT_START_TIMEOUT_MS) instead of blocking sign-in forever
 10. the phone (Contract C device socket) gets the same code and the events;
     a new code reaches every client; "Get a new code" (fresh: true) replaces
     the live one

    env -u PYTHONPATH python3 scripts/chatgpt_device_code_smoke.py --jarvisd build/daemon/jarvisd
"""

from __future__ import annotations

import asyncio
import json
import os
import signal
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import FAKE_CODEX_ECHO, Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for  # noqa: E402

# The verification page and code format the real CLI prints (device_code_auth.rs).
FAKE_APP_SERVER = r'''
import json, os, random, string, sys, threading, time, uuid
home = os.environ["HOME"]
signed = os.path.join(home, ".fake_chatgpt")
starts = os.path.join(home, "login_starts.log")
approved = os.path.join(home, "approved")
ttl = float(os.environ.get("FAKE_DEVICE_CODE_TTL", "900"))
open(os.path.join(home, "app_server.pid"), "w").write(str(os.getpid()))
lock = threading.Lock()
active = {}

def out(o):
    o["emittedAtMs"] = int(time.time() * 1000)
    with lock:
        sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()

def completed(login_id, success, error):
    out({"method": "account/login/completed",
         "params": {"loginId": login_id, "success": success, "error": error, "onboardingEntrypoint": None}})

def poll(login_id, code, cancel):
    start = time.time()
    while True:
        if cancel.is_set():
            return completed(login_id, False, "Login was not completed")
        if os.path.exists(os.path.join(approved, code)):
            open(signed, "w").write("1")
            with lock:
                if active.get("id") == login_id:
                    active.clear()
            return completed(login_id, True, None)
        if time.time() - start >= ttl:
            with lock:
                if active.get("id") == login_id:
                    active.clear()
            return completed(login_id, False, "device auth timed out after 15 minutes")
        time.sleep(0.05)

def login_start(mid):
    hang_flag = os.path.join(home, "hung_once")
    if os.environ.get("FAKE_LOGIN_HANG") and not os.path.exists(hang_flag):
        open(hang_flag, "w").close()
        return  # the usercode POST never answers (blackholed network)
    time.sleep(0.4)  # POST auth.openai.com/api/accounts/deviceauth/usercode
    code = "".join(random.choice(string.ascii_uppercase + string.digits) for _ in range(4)) + "-" + \
           "".join(random.choice(string.ascii_uppercase + string.digits) for _ in range(5))
    login_id = str(uuid.uuid4())
    cancel = threading.Event()
    with lock:
        if active:
            active["cancel"].set()  # drop(existing): the old code's poller stops
        active.clear(); active.update({"id": login_id, "cancel": cancel})
        with open(starts, "a") as fh:
            fh.write(json.dumps({"loginId": login_id, "userCode": code}) + "\n")
    threading.Thread(target=poll, args=(login_id, code, cancel), daemon=True).start()
    out({"id": mid, "result": {"type": "chatgptDeviceCode", "loginId": login_id,
                               "verificationUrl": "https://auth.openai.com/codex/device", "userCode": code}})

for line in sys.stdin:
    try:
        m = json.loads(line)
    except Exception:
        continue
    meth, mid, p = m.get("method"), m.get("id"), m.get("params") or {}
    if mid is None:
        continue
    if meth == "initialize":
        out({"id": mid, "result": {"userAgent": "fake/0.177.4", "platformFamily": "unix", "platformOs": "linux"}})
        out({"method": "remoteControl/status/changed", "params": {"status": "disabled"}})
    elif meth == "account/read":
        acc = {"type": "chatgpt", "email": "me@example.com", "planType": "plus"} if os.path.exists(signed) else None
        out({"id": mid, "result": {"account": acc, "requiresOpenaiAuth": True}})
    elif meth == "account/login/start":
        # Requests run concurrently in the real server.
        threading.Thread(target=login_start, args=(mid,), daemon=True).start()
    elif meth == "account/login/cancel":
        with lock:
            hit = active.get("id") == p.get("loginId")
            if hit:
                active["cancel"].set(); active.clear()
        out({"id": mid, "result": {"status": "canceled" if hit else "notFound"}})
    elif meth == "account/logout":
        with lock:
            if active:
                active["cancel"].set(); active.clear()
        if os.path.exists(signed): os.remove(signed)
        out({"id": mid, "result": {}})
    elif meth == "model/list":
        out({"id": mid, "result": {"data": [], "nextCursor": None}})
    else:
        out({"id": mid, "result": {}})
'''


def fake_codex() -> str:
    body = FAKE_CODEX_ECHO.replace("#!/bin/sh\n", "", 1)
    return ("#!/bin/sh\n"
            'for a in "$@"; do if [ "$a" = "app-server" ]; then exec python3 "$HOME/bin/fake_app_server.py"; fi; done\n'
            + body)


def err(r):
    return (r.get("__error__") or {}).get("code") if isinstance(r, dict) else None


def starts(d) -> list[dict]:
    try:
        with open(os.path.join(d.home, "login_starts.log")) as fh:
            return [json.loads(x) for x in fh if x.strip()]
    except FileNotFoundError:
        return []


def enter_code(d, code: str) -> None:
    """What the user does on https://auth.openai.com/codex/device."""
    os.makedirs(os.path.join(d.home, "approved"), exist_ok=True)
    open(os.path.join(d.home, "approved", code), "w").close()


def login_events(c) -> list[dict]:
    return [e.get("data") or {} for e in c.events if e.get("event") == "auth.chatgpt.login"]


def got_code(c, code: str) -> bool:
    return any(e.get("userCode") == code for e in login_events(c))


STOPPED = "Sign-in stopped. Press Get a new code."


async def signed_in(c) -> bool:
    return (await c.call("auth.chatgpt.status", {})).get("signed_in") is True


async def smoke(d):
    desk = await control(d)
    other = await control(d)  # a second surface: the other page, the phone
    ok((await desk.call("auth.chatgpt.status", {})).get("signed_in") is False, "not signed in yet")

    # 1. double click
    a, b = await asyncio.gather(desk.call("auth.chatgpt.login", {"device": True}),
                                desk.call("auth.chatgpt.login", {"device": True}))
    ok(bool(a.get("userCode")) and a.get("userCode") == b.get("userCode") and a.get("loginId") == b.get("loginId"),
       "a double click shows ONE code", [a, b])
    await asyncio.sleep(0.6)
    ok(len(starts(d)) == 1, "…and Codex was asked for one code", starts(d))
    ok(not any(e.get("success") is False for e in login_events(desk)), "…so no code was cancelled", login_events(desk))

    # 2. a second surface during the live login
    c = await other.call("auth.chatgpt.login", {"device": True})
    ok(c.get("userCode") == a.get("userCode") and c.get("verificationUrl") == "https://auth.openai.com/codex/device",
       "another client gets the live code instead of killing it", c)
    await asyncio.sleep(0.6)
    ok(len(starts(d)) == 1 and starts(d)[-1]["userCode"] == a.get("userCode"),
       "…Codex is still waiting for exactly that code", starts(d))

    # 2b. the phone, over the Contract C device socket
    phone, _, _, _ = await pair_device(d, desk, "Pixel")
    pc = await phone.call("auth.chatgpt.login", {"device": True})
    ok(pc.get("userCode") == a.get("userCode") and pc.get("loginId") == a.get("loginId"),
       "the phone gets the same live code", pc)
    ok(len(starts(d)) == 1, "…without a second Codex start", starts(d))

    # 3. the user types the code they were shown
    enter_code(d, a.get("userCode", "?"))
    ok(await wait_for(lambda: signed_in(desk), 10), "entering the shown code signs in")
    ok(any(e.get("success") is True and e.get("loginId") == a.get("loginId") for e in login_events(desk)),
       "…and every client hears the sign-in completed", login_events(desk))
    ok(await wait_for(lambda: any(e.get("success") is True and e.get("loginId") == a.get("loginId")
                                  for e in login_events(phone)), 5),
       "…the phone too", login_events(phone))

    # 4. sign out, sign in again: a fresh code, not the finished one
    await desk.call("auth.chatgpt.logout", {})
    ok(not await signed_in(desk), "signed out")
    e = await desk.call("auth.chatgpt.login", {"device": True})
    ok(e.get("userCode") and e.get("userCode") != a.get("userCode") and e.get("loginId") != a.get("loginId"),
       "a new sign-in after sign-out gets a fresh code", e)
    ok(await wait_for(lambda: got_code(other, e.get("userCode")) and got_code(phone, e.get("userCode")), 5),
       "…and the new code reaches every client, the phone included", [login_events(other)[-1:], login_events(phone)[-1:]])

    # 4b. "Get a new code": fresh replaces the live code
    n = await phone.call("auth.chatgpt.login", {"device": True, "fresh": True})
    ok(n.get("userCode") and n.get("userCode") != e.get("userCode"), "Get a new code (fresh) gives a new code", n)
    ok(await wait_for(lambda: got_code(desk, n.get("userCode")), 5), "…which every client is shown", login_events(desk)[-2:])
    again = await desk.call("auth.chatgpt.login", {"device": True})
    ok(again.get("userCode") == n.get("userCode"), "…and is the one handed out from then on", again)
    e = n

    # 5. Cancel, then sign in again
    r = await desk.call("auth.chatgpt.cancel", {"login_id": e.get("loginId")})
    ok(not err(r), "cancel", r)
    f = await desk.call("auth.chatgpt.login", {"device": True})
    ok(f.get("userCode") and f.get("userCode") != e.get("userCode"), "after Cancel the next sign-in gets a fresh code", f)

    # 6. the app-server dies with a code on screen
    seen = len(login_events(desk))
    pid = int(open(os.path.join(d.home, "app_server.pid")).read())
    os.kill(pid, signal.SIGKILL)
    dead = await wait_for(lambda: [x for x in login_events(desk)[seen:]
                                   if x.get("loginId") == f.get("loginId") and x.get("success") is False], 5)
    ok(bool(dead) and dead[0].get("error") == STOPPED, "clients are told, in plain words, that the code stopped",
       login_events(desk)[seen:])
    ok(await wait_for(lambda: any(x.get("loginId") == f.get("loginId") and x.get("success") is False
                                  for x in login_events(phone)), 5), "…the phone too")
    g = await desk.call("auth.chatgpt.login", {"device": True})
    ok(g.get("userCode") and g.get("userCode") != f.get("userCode"), "…and the next sign-in starts a fresh one", g)
    enter_code(d, g.get("userCode", "?"))
    ok(await wait_for(lambda: signed_in(desk), 10), "…which signs in")
    await desk.call("auth.chatgpt.logout", {})


async def expiry(d):
    desk = await control(d)
    a = await desk.call("auth.chatgpt.login", {"device": True})
    ok(bool(a.get("userCode")), "a code", a)
    timed_out = await wait_for(lambda: [x for x in login_events(desk)
                                        if x.get("loginId") == a.get("loginId") and x.get("success") is False], 8)
    ok(bool(timed_out), "Codex gives up on the code after its timeout", login_events(desk))
    b = await desk.call("auth.chatgpt.login", {"device": True})
    ok(b.get("userCode") and b.get("userCode") != a.get("userCode"), "an expired code is never handed out again", b)
    enter_code(d, b.get("userCode", "?"))
    ok(await wait_for(lambda: signed_in(desk), 10), "…the fresh one signs in")


async def reuse_window(d):
    """No completion ever arrives: the daemon's own cut-off must retire the code."""
    desk = await control(d)
    a = await desk.call("auth.chatgpt.login", {"device": True})
    b = await desk.call("auth.chatgpt.login", {"device": True})
    ok(a.get("userCode") and b.get("userCode") == a.get("userCode"), "inside the window the live code is reused", [a, b])
    await asyncio.sleep(2.0)
    c = await desk.call("auth.chatgpt.login", {"device": True})
    ok(c.get("userCode") and c.get("userCode") != a.get("userCode"),
       "past the reuse window the daemon starts a fresh code, even with no completion event", c)
    enter_code(d, c.get("userCode", "?"))
    ok(await wait_for(lambda: signed_in(desk), 10), "…which signs in")


async def hung_start(d):
    desk = await control(d)
    t0 = asyncio.get_running_loop().time()
    a, b = await asyncio.gather(desk.call("auth.chatgpt.login", {"device": True}),
                                desk.call("auth.chatgpt.login", {"device": True}))
    took = asyncio.get_running_loop().time() - t0
    ok(err(a) == "chatgpt" and err(b) == "chatgpt" and took < 10,
       "a start Codex never answers fails every caller after the timeout", [a, b, round(took, 1)])
    msg = (a.get("__error__") or {}).get("message", "")
    ok("try again" in msg.lower() and "codex" not in msg.lower(), "…in plain words", msg)
    c = await desk.call("auth.chatgpt.login", {"device": True})
    ok(bool(c.get("userCode")), "…and the next sign-in works", c)
    enter_code(d, c.get("userCode", "?"))
    ok(await wait_for(lambda: signed_in(desk), 10), "…and signs in")


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--jarvisd"); ap.add_argument("--keep", action="store_true")
    args = ap.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        print("no jarvisd", file=sys.stderr); sys.exit(2)

    async def run(prefix, test, env=None):
        d = Daemon(binary, prefix, fake_codex=fake_codex(), extra_env=env)
        with open(os.path.join(d.home, "bin", "fake_app_server.py"), "w") as fh:
            fh.write(FAKE_APP_SERVER)
        print(f"HOME={d.home}")
        d.start()
        try:
            await d.wait_ready()
            await test(d)
        except Exception as exc:
            import traceback; traceback.print_exc()
            ok(False, f"raised {exc!r}")
        return d

    async def all_runs():
        d1 = await run("chatgpt-code-", smoke)
        finish_one(d1)
        print("-- Codex gives up after its timeout (shortened to 2 s)")
        finish_one(await run("chatgpt-code-ttl-", expiry, {"FAKE_DEVICE_CODE_TTL": "2"}))
        print("-- the daemon's own reuse cut-off (shortened to 1.5 s), Codex never completes")
        finish_one(await run("chatgpt-code-reuse-", reuse_window, {"CINDRO_CHATGPT_CODE_REUSE_MS": "1500"}))
        print("-- a start Codex never answers (start timeout shortened to 1.5 s)")
        return await run("chatgpt-code-hang-", hung_start,
                         {"FAKE_LOGIN_HANG": "1", "CINDRO_CHATGPT_START_TIMEOUT_MS": "1500"})

    def finish_one(d):
        d.stop()
        if not args.keep:
            import shutil
            shutil.rmtree(d.home, ignore_errors=True)

    d = asyncio.run(all_runs())
    sys.exit(finish(d, args.keep))


if __name__ == "__main__":
    main()
