#!/usr/bin/env python3
"""E22.02 live smoke: the Windows PC as a lending client, against a REAL jarvisd.
The PC connects the way cindro-sidebar.exe does on Windows (RemoteServer::hello:
kind "pc", platform "windows", role client) and then:

  1. saves what it lends (devices.lend.set on ITSELF: files, Windows apps in an
     isolated desktop, Claude Code, real screen ask) — the lend settings page
  2. the router selects the PC for Claude Code and files, reports unavailable
     GUI backends, and keeps explicit Fedora work waiting for the Fedora boot
  3. turning a lend off is honoured (that kind of work isn't placed there)
  4. the PC goes offline -> work for it queues until it's back

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/pc_route_smoke.py
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import sys

import websockets
from nacl.signing import SigningKey, VerifyKey

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Rpc, control, ok, run_main, wait_for  # noqa: E402


async def pc_connect(d, ctl):
    sk = SigningKey.generate()
    pub = base64.b64encode(bytes(sk.verify_key)).decode()
    hello = {"hello": True, "device_pubkey": pub, "name": "VICTUS", "kind": "pc", "platform": "windows",
             "machine_id": "victus", "role": "client"}
    code = (await ctl.call("devices.pair_start", {"role": "client"}))["code"]
    async with websockets.connect(d.device_url(), max_size=None) as ws:
        await ws.send(json.dumps(dict(hello, pair_code=code)))
        ack = json.loads(await asyncio.wait_for(ws.recv(), 10))
    ok(bool(ack.get("paired")), "the Windows PC pairs as a client", ack.get("device_id"))
    ws = await websockets.connect(d.device_url(), max_size=None)
    nonce = os.urandom(32)
    await ws.send(json.dumps(dict(hello, client_nonce=base64.b64encode(nonce).decode())))
    ch = json.loads(await asyncio.wait_for(ws.recv(), 10))
    VerifyKey(base64.b64decode(ch["server_pk"])).verify(
        b"cindro-server-auth-v1" + nonce + base64.b64decode(ch["challenge"]), base64.b64decode(ch["server_sig"]))
    await ws.send(json.dumps({"sig": base64.b64encode(sk.sign(base64.b64decode(ch["challenge"])).signature).decode()}))
    authed = json.loads(await asyncio.wait_for(ws.recv(), 10))
    ok(bool(authed.get("authed")), "and signs in with its own key", authed.get("device_id"))
    return Rpc(ws), authed["device_id"], ws


async def smoke(d):
    ctl = await control(d)
    pc, pid, ws = await pc_connect(d, ctl)
    r = await pc.call("devices.lend.set", {"device_id": pid, "patch": {"files": True, "desktop": True, "claude": True, "real": "ask"}})
    ok((r.get("lend") or {}).get("desktop") is True, "the PC saves what it lends (its own lend settings)", r)
    ov = await ctl.call("devices.overview", {})
    me = next((x for x in ov.get("devices", []) if x.get("id") == pid), {})
    ok(me.get("kind") == "pc" and me.get("online"), "the server sees the PC online", me)
    tools = [t.get("tool") for t in me.get("tools") or me.get("lent") or []]
    ok("claude_session" in tools and "laptop.desktop.open" not in tools, "the paired client has no isolated desktop backend", me)

    async def route(spec=None, text=""):
        return await ctl.call("task.route", {"text": text, "spec": spec or {}})

    r = await route({"needs": "claude-code"})
    ok(r.get("where") == "laptop" and r.get("ok"), "router: Claude Code -> the PC", r)
    r = await route({"needs": "laptop-app", "os": "windows"})
    ok(r.get("where") == "laptop_desktop" and not r.get("ok"), "router: a Windows-only app requires the unavailable isolated backend", r)
    r = await route(text="Open Excel on my Windows laptop")
    ok(r.get("where") == "laptop_desktop" and not r.get("ok"), "a named Office launch requires the isolated backend", r)
    r = await route({"needs": "real-screen", "os": "windows"})
    ok(r.get("where") == "real_screen" and not r.get("ok"), "router: real-screen work stays unavailable without a takeover backend", r)
    r = await route({"needs": "laptop-files"})
    ok(r.get("ok") and r.get("where") in ("laptop", "laptop_files"), "router: laptop files -> the PC", r)
    r = await route({"needs": "laptop-app", "os": "linux"})
    ok(not r.get("ok") and r.get("where") == "queue_until_online", "a linux-only task waits for the laptop booted into linux", r)
    await pc.call("devices.lend.set", {"device_id": pid, "patch": {"exec": True}})
    r = await route(text="Run a PowerShell command on my Windows laptop")
    ok(r.get("where") == "laptop" and r.get("needs") == "laptop-exec" and not r.get("ok"),
       "a shell request waits for an exact Outpost binding and stays separate from the desktop", r)

    task = await ctl.call("task.create", {"profile": "coder", "title": "Windows browser",
        "prompt": "Click Next in the browser on my Windows laptop",
        "spec": {"needs": "laptop-app", "os": "windows"}})

    async def blocked_remote_gui():
        row = (await ctl.call("task.get", {"id": task["id"]})).get("task", {})
        return row if row.get("status") == "blocked" else None

    row = await wait_for(blocked_remote_gui, 10, 0.15)
    ok(bool(row) and not row.get("session_id") and row.get("location") == "laptop_desktop",
       "an unavailable laptop GUI task never starts a Core worker", row)

    await pc.call("devices.lend.set", {"device_id": pid, "patch": {"desktop": False}})
    r = await route({"needs": "laptop-app", "os": "windows"})
    ok(r.get("where") == "none" and not r.get("ok"), "apps lend off -> never placed on the PC", r)

    await ws.close()
    for _ in range(40):
        if not next((x for x in (await ctl.call("devices.overview", {})).get("devices", []) if x.get("id") == pid), {}).get("online"):
            break
        await asyncio.sleep(0.25)
    r = await route({"needs": "claude-code"})
    ok(r.get("where") == "queue_until_online", "the PC offline -> Claude Code work queues until it's back", r)


if __name__ == "__main__":
    run_main(smoke, "cindro-pcroute-", __doc__)
