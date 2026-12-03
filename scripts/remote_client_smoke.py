#!/usr/bin/env python3
"""E43.06 live smoke: a desktop app on another machine drives cindro-core over the
device channel with its OWN device key — no control_token, no loopback.

Server = a REAL jarvisd it starts itself. Then:

  1. devices.pair_start{role:"client"} on the server; a client pairs with that code
     (the role comes from the code: a phone code never yields a client)
  2. the client calls the FULL Contract A surface through the shared dispatcher (E43.01/02):
     settings.get, session.create + send + live events with seq, task.create, devices.overview
  3. host-only methods are refused for a client (update.apply, file.get); a PHONE-role device
     cannot use the client path at all (settings.set from a phone stays on its own tier)
  4. approval cards reach the remote client (approval.requested) and it can answer them
  5. (optional, --desktop PATH) the REAL cindro-sidebar, in a separate HOME with NO local daemon
     and NO token — only remote_server.json + its device key — connects, and the server sees it
     as an online client device; a screenshot shows "Streaming from …"

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/remote_client_smoke.py \\
        [--desktop build/desktop/cindro-sidebar]

Point it at a real tailnet server instead (nightly): --server-url ws://100.x.y.z:8796/device/ws
--pair-code NNNNNN skips starting a local jarvisd and runs steps 1-4 against it.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, Rpc, control, find_jarvisd, finish, ok, pair_device, wait_for  # noqa: E402

import websockets
from nacl.signing import SigningKey


async def client_connect(url: str, sk: SigningKey, pair_code: str | None = None, *,
                         kind: str = "laptop", platform: str = "linux", machine_id: str = "victus"):
    pub = base64.b64encode(bytes(sk.verify_key)).decode()
    hello = {"hello": True, "device_pubkey": pub, "name": "victus-desktop", "kind": kind,
             "platform": platform, "machine_id": machine_id, "role": "client"}
    if pair_code:
        hello["pair_code"] = pair_code
        async with websockets.connect(url, max_size=None) as ws:
            await ws.send(json.dumps(hello))
            ack = json.loads(await asyncio.wait_for(ws.recv(), 10))
        if not ack.get("paired"):
            raise RuntimeError(f"pairing failed: {ack}")
        hello.pop("pair_code")
    ws = await websockets.connect(url, max_size=None)
    nonce = os.urandom(32)
    await ws.send(json.dumps(dict(hello, client_nonce=base64.b64encode(nonce).decode())))
    ch = json.loads(await asyncio.wait_for(ws.recv(), 10))
    from nacl.signing import VerifyKey
    VerifyKey(base64.b64decode(ch["server_pk"])).verify(
        b"cindro-server-auth-v1" + nonce + base64.b64decode(ch["challenge"]),
        base64.b64decode(ch["server_sig"]))  # raises if the server cannot prove its identity
    await ws.send(json.dumps({"sig": base64.b64encode(sk.sign(base64.b64decode(ch["challenge"])).signature).decode()}))
    authed = json.loads(await asyncio.wait_for(ws.recv(), 10))
    if not authed.get("authed"):
        raise RuntimeError(f"not authed: {authed}")
    authed["server_pk"] = ch["server_pk"]
    return Rpc(ws), authed


async def steps(d: Daemon | None, url: str, ctl: Rpc | None, pair_code: str):
    sk = SigningKey.generate()
    cli, authed = await client_connect(url, sk, pair_code)
    ok(bool(authed.get("device_id")), "client paired with a role:client code and signed in with its own key")
    authed_id = authed["device_id"]
    st = await cli.call("settings.get")
    ok("__error__" not in st and "permission_level" in st, "E43.01 client reaches the full dispatcher (settings.get)",
       st.get("__error__"))
    s = await cli.call("session.create", {"profile": "coder", "brain": "codex", "title": "from the laptop"})
    sid = s.get("session_id")
    ok(bool(sid), "client: session.create", s)
    await cli.call("session.subscribe", {"session_ids": [sid], "mode": "replace"})
    sent = await cli.call("session.send", {"session_id": sid, "text": "hello from the laptop", "request_id": "rq-1"})
    ok(sent.get("accepted") is True, "client: session.send", sent)
    got = await wait_for(lambda: [e for e in cli.session_events(sid) if e.get("ev", {}).get("kind") == "final"], 20)
    ok(bool(got) and all("seq" in e for e in cli.session_events(sid)), "client streams the session (seq-stamped)")
    t = await cli.call("task.create", {"profile": "coder", "title": "x", "prompt": "summarise"})
    ok(bool(t.get("id")), "client: task.create", t.get("__error__"))
    up = await cli.call("update.apply", {})
    ok(up.get("__error__", {}).get("code") == "forbidden", "E43.01 host-only update.apply refused for a client",
       up.get("__error__"))
    fg = await cli.call("file.get", {"path": "/etc/passwd"})
    ok(fg.get("__error__", {}).get("code") == "forbidden", "E43.01 file.get (server-local path) refused for a client")
    if ctl is not None and d is not None:
        ov = await ctl.call("devices.overview")
        me = next((x for x in ov.get("devices", []) if x["id"] == authed["device_id"]), {})
        ok(me.get("role") == "client" and me.get("online") and me.get("kind") == "laptop",
           "server sees the client as an online laptop with role client", (me.get("role"), me.get("state")))
        # approval card reaches the remote client, and it can answer
        eng = await control(d, d.engine_token())
        rejected = await eng.call("approval.request", {"kind": "tool", "question": "forged"})
        ok(rejected.get("__error__", {}).get("code") == "forbidden",
           "the shared engine cannot create remote-client approval cards")
        # Authenticated fixture request checks delivery, not model ingress.
        ask = await ctl.call("approval.request", {"session_id": sid, "kind": "tool", "question": "Allow push?"})
        card = await wait_for(lambda: [e for e in cli.events if e.get("event") == "approval.requested"], 5)
        ok(bool(card), "E43.01 approval.requested reaches the remote desktop client")
        ans = await cli.call("approval.respond", {"session_id": sid, "approval_id": ask["approval_id"], "decision": "deny"})
        ok("__error__" not in ans, "remote client answers the approval", ans)
        # a PHONE code never yields a client
        phone, pid, _, _ = await pair_device(d, ctl, "phone", {"role": "client"})
        pov = next((x for x in (await ctl.call("devices.overview"))["devices"] if x["id"] == pid), {})
        ok(pov.get("role") == "phone", "a device cannot make itself a client by saying so at hello", pov.get("role"))
        r = await phone.call("update.apply", {})
        ok(r.get("__error__") is not None, "the phone is not routed into the client path")
        # review regressions
        mint = await phone.call("devices.pair_start", {"role": "client"})
        ok(mint.get("__error__") is not None, "a phone cannot mint a client pairing code", mint.get("__error__"))
        aa = await cli.call("auth.approve", {"challenge_id": "x"})
        ok(aa.get("__error__", {}).get("code") == "forbidden", "a desktop client cannot approve its own unlock")
        hk = await cli.call("hooks.list")
        ok(hk.get("__error__", {}).get("code") == "forbidden", "hooks.* stays off a remote client")
        lend = await phone.call("devices.lend.set", {"device_id": authed_id, "patch": {"exec": True}})
        ok(lend.get("__error__", {}).get("code") == "forbidden", "a phone cannot change the laptop's lending")
    return authed["device_id"]


async def desktop_e2e(d: Daemon, ctl: Rpc, desktop: str, out_png: str | None):
    """The real cindro-sidebar on a 'laptop' HOME with no daemon and no token."""
    lap_home = tempfile.mkdtemp(prefix="laptop-home-")
    cfg = os.path.join(lap_home, ".config", "jarvis")
    os.makedirs(cfg)
    seed = os.urandom(32)
    with open(os.path.join(cfg, "client_identity.key"), "w") as fh:
        fh.write(base64.b64encode(seed).decode())
    sk = SigningKey(seed)
    pc = await ctl.call("devices.pair_start", {"role": "client"})
    url = f"ws://127.0.0.1:{d.dport}/device/ws"
    # pair exactly as the app's Settings → Server would (same key)
    cli, authed = await client_connect(url, sk, pc["code"])
    await cli.close()
    with open(os.path.join(cfg, "remote_server.json"), "w") as fh:
        json.dump({"url": url, "device_id": authed["device_id"], "fp": authed.get("fp", ""),
                   "server_name": "cindro-core", "server_pk": authed.get("server_pk", "")}, fh)
    before = next((x for x in (await ctl.call("devices.overview"))["devices"]
                   if x["id"] == authed["device_id"]), {}).get("last_heartbeat", 0)
    ok(not os.path.exists(os.path.join(cfg, "control_token"))
       and not os.path.exists(os.path.join(cfg, "admin", "admin_token")),
       "the laptop holds NO control/admin token")
    await ctl.call("settings.set", {"patch": {"setup_complete": True}})
    # the user's phone approves the desktop unlock (LockGate) like the real one would
    phone, _, _, _ = await pair_device(d, ctl, "approver-phone")

    async def approver():
        seen = set()
        while True:
            for e in list(phone.events):
                cid = e.get("data", {}).get("challenge_id") if e.get("event") == "auth.challenge" else None
                if cid and cid not in seen:
                    seen.add(cid)
                    await phone.call("auth.approve", {"challenge_id": cid})
            await asyncio.sleep(0.1)
    ap = asyncio.create_task(approver())
    env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}
    env.update({"HOME": lap_home, "QT_QPA_PLATFORM": "offscreen"})
    png = out_png or os.path.join(lap_home, "shot.png")
    proc = await asyncio.to_thread(subprocess.run, [desktop, "--shot", png], env=env,
                                   capture_output=True, text=True, timeout=60)
    seen = await ctl.call("devices.overview")
    me = next((x for x in seen.get("devices", []) if x["id"] == authed["device_id"]), {})
    # Review fix: the APP's own sign-in must move last_heartbeat past the value our
    # script's connect left (a check that could not fail before).
    ok(me.get("last_heartbeat", 0) > before and os.path.exists(png),
       "E43.03 the real desktop app signed in to the remote server with its device key",
       (me.get("state"), os.path.getsize(png) if os.path.exists(png) else 0))
    ap.cancel()
    shutil.rmtree(lap_home, ignore_errors=True)


async def main_async(args) -> int:
    if args.server_url:
        await steps(None, args.server_url, None, args.pair_code)
        return finish(None, False)
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        print("no jarvisd", file=sys.stderr)
        return 2
    d = Daemon(binary, "remote-client-")
    d.start()
    try:
        await d.wait_ready()
        ctl = await control(d)
        await ctl.call("settings.set", {"patch": {"let_jarvis_use_computer": False}})
        phone_code = await ctl.call("devices.pair_start")
        try:
            await client_connect(f"ws://127.0.0.1:{d.dport}/device/ws", SigningKey.generate(), phone_code["code"])
        except Exception:
            pass
        pc = await ctl.call("devices.pair_start", {"role": "client"})
        ok(pc.get("role") == "client", "devices.pair_start{role:client}", pc.get("role"))
        # ADR 0002: the device channel never listens on a wildcard address.
        wild = []
        for path in ("/proc/net/tcp", "/proc/net/tcp6"):
            try:
                for line in open(path).read().splitlines()[1:]:
                    local, state = line.split()[1], line.split()[3]
                    addr, port = local.rsplit(":", 1)
                    if state == "0A" and int(port, 16) == d.dport and set(addr) == {"0"}:
                        wild.append(path)
            except OSError:
                pass
        ok(not wild, "ADR 0002: device channel bound to loopback/tailnet only, never 0.0.0.0", wild)
        await steps(d, f"ws://127.0.0.1:{d.dport}/device/ws", ctl, pc["code"])
        if args.desktop:
            await desktop_e2e(d, ctl, args.desktop, args.shot)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"raised {exc!r}")
    return finish(d, args.keep)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jarvisd")
    ap.add_argument("--desktop", help="path to cindro-sidebar for the end-to-end desktop check")
    ap.add_argument("--shot", help="save the desktop screenshot here")
    ap.add_argument("--server-url")
    ap.add_argument("--pair-code", default="")
    ap.add_argument("--keep", action="store_true")
    sys.exit(asyncio.run(main_async(ap.parse_args())))


if __name__ == "__main__":
    main()
