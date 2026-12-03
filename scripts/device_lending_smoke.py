#!/usr/bin/env python3
"""E04 live smoke: one device model, heartbeats, lending, dual boot, revoke — against a
REAL jarvisd it starts itself (heartbeat shortened to 1 s via JARVIS_DEVICE_HEARTBEAT_MS).

  E04.01  devices.overview lists server + phone + laptop identities with kind and state
  E04.02  device.heartbeat keeps a device online; 3 missed heartbeats => offline (socket closed)
  E04.04  pairing alone lends nothing; devices.lend.set turns tools on
  E04.05  lent tools disappear when the laptop sleeps and return when it wakes (devices.changed)
  E04.09  dual-boot Victus: the Windows identity coming online takes the Fedora one offline;
          Linux-only work waits for Fedora, Windows work runs while Windows is up
  M1 exit "laptop down: bots keep working, laptop work queues; laptop back: tools return
          within one heartbeat"
  E04.03  revoke drops the live socket instantly (see also scripts/revoke_live_socket.py)

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/device_lending_smoke.py
"""

from __future__ import annotations

import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for  # noqa: E402

HB = 1.0  # seconds


async def overview(ctl):
    return await ctl.call("devices.overview")


def dev(ov, did):
    return next((d for d in ov.get("devices", []) if d["id"] == did), {})


async def heartbeat_loop(rpc, stop: asyncio.Event):
    while not stop.is_set():
        try:
            await rpc.call("device.heartbeat", {"resources": {"battery": 80}}, timeout=3)
        except Exception:
            return
        try:
            await asyncio.wait_for(stop.wait(), HB / 2)
        except asyncio.TimeoutError:
            pass


async def task_status(ctl, tid):
    return (await ctl.call("task.get", {"id": tid})).get("task", {})


async def smoke(d: Daemon):
    ctl = await control(d)
    await ctl.call("settings.set", {"patch": {"let_jarvis_use_computer": False}})

    phone, phone_id, _, _ = await pair_device(d, ctl, "S25+", {"kind": "phone", "platform": "android"})
    fed, fed_id, _, fed_sk = await pair_device(d, ctl, "victus-fedora",
                                               {"kind": "laptop", "platform": "linux", "machine_id": "victus"})
    ov = await overview(ctl)
    ok(ov.get("server", {}).get("kind") == "server", "E04.01 overview has the server")
    ok(ov["server"].get("face_state") == "idle", "E01.05 aggregate executive face: idle",
       ov["server"].get("face_state"))
    eng0 = await control(d, d.engine_token())
    rejected = await eng0.call("approval.request", {"kind": "tool", "question": "forged"})
    ok(rejected.get("__error__", {}).get("code") == "forbidden",
       "the shared engine cannot forge an executive approval")
    ask = await ctl.call("approval.request", {"kind": "tool", "question": "Allow?", "timeout_ms": 60000})
    state = (await overview(ctl))["server"].get("face_state")
    ok(bool(ask.get("approval_id")) and state == "approval",
       "E01.05 an unanswered approval makes the executive's face show approval", state)
    await ctl.call("approval.cancel", {"approval_id": ask["approval_id"]})
    ok(dev(ov, phone_id).get("kind") == "phone" and dev(ov, fed_id).get("kind") == "laptop",
       "E04.01 overview lists phone and laptop with their kind",
       [(x["name"], x["kind"], x["state"]) for x in ov.get("devices", [])])
    ok(dev(ov, fed_id).get("online") is True and dev(ov, fed_id).get("platform") == "linux",
       "E04.01 laptop state + platform")
    ok(dev(ov, fed_id).get("tools") == [] and dev(ov, fed_id)["lend"]["files"] is False,
       "E04.04 pairing alone lends nothing", dev(ov, fed_id).get("tools"))

    # lend files + Claude Code from the laptop
    r = await ctl.call("devices.lend.set", {"device_id": fed_id, "patch": {"files": True, "claude": True}})
    ok(r.get("lend", {}).get("files") is True, "devices.lend.set", r)
    bad = await ctl.call("devices.lend.set", {"device_id": fed_id, "patch": {"root": True}})
    ok(bad.get("__error__", {}).get("code") == "bad_request", "unknown lend key refused")
    eng = await control(d, d.engine_token())
    forb = await eng.call("devices.lend.set", {"device_id": fed_id, "patch": {"exec": True}})
    ok(forb.get("__error__", {}).get("code") == "forbidden", "a bot cannot change what a device lends")
    tools = [t["tool"] for t in dev(await overview(ctl), fed_id).get("tools", [])]
    ok("laptop.files.read" in tools and "claude_session" in tools, "E04.05 lent tools listed while online", tools)

    stop_fed = asyncio.Event()
    hb = asyncio.create_task(heartbeat_loop(fed, stop_fed))
    await asyncio.sleep(HB * 4)
    ok(dev(await overview(ctl), fed_id).get("online") is True, "E04.02 heartbeats keep the laptop online")

    # laptop goes to sleep: stops heartbeating (socket stays half-open)
    stop_fed.set(); await hb
    t0 = time.monotonic()
    gone = await wait_for(lambda: _offline(ctl, fed_id), HB * 6, 0.2)
    ok(bool(gone), "E04.02 three missed heartbeats => offline", f"{time.monotonic() - t0:.1f}s")
    ok(bool(gone) and gone.get("tools") == [], "E04.05 a sleeping laptop's tools are withdrawn")
    changed = [e for e in ctl.events if e.get("event") == "devices.changed"
               and e["data"].get("device_id") == fed_id and e["data"].get("state") == "offline"]
    ok(bool(changed), "devices.changed{offline} pushed to clients")

    # bots keep working on the server; laptop work queues
    srv = await ctl.call("task.create", {"profile": "coder", "title": "server job", "prompt": "summarise the news"})
    lap = await ctl.call("task.create", {"profile": "coder", "title": "fix typo",
                                         "prompt": "Open notes.md on my laptop and fix the typo"})
    s_done = await wait_for(lambda: _status_in(ctl, srv["id"], ["done"]), 20, 0.3)
    l_wait = await wait_for(lambda: _status_in(ctl, lap["id"], ["waiting"]), 20, 0.3)
    ok(bool(s_done), "laptop down: server work still runs")
    ok(bool(l_wait), "laptop down: laptop work queues", l_wait and l_wait.get("route", {}).get("reason"))

    # laptop wakes: tools + queued work return within one heartbeat
    fed2, _, _, _ = await pair_device(d, ctl, "victus-fedora",
                                      {"kind": "laptop", "platform": "linux", "machine_id": "victus"}, sk=fed_sk)
    t1 = time.monotonic()
    back = await wait_for(lambda: _online(ctl, fed_id), HB, 0.05)
    ok(bool(back) and any(t["tool"] == "laptop.files.read" for t in back.get("tools", [])),
       "laptop back: its tools return within one heartbeat", f"{time.monotonic() - t1:.2f}s")
    released = await wait_for(lambda: _status_in(ctl, lap["id"], ["pending", "running", "done"]), 10, 0.2)
    ok(bool(released), "laptop back: its queued work is released", released and released.get("status"))

    # --- dual boot: Windows identity of the SAME machine ---------------------------------
    win, win_id, _, _ = await pair_device(d, ctl, "victus-windows",
                                          {"kind": "laptop", "platform": "windows", "machine_id": "victus"})
    ov = await overview(ctl)
    ok(dev(ov, win_id).get("online") is True and dev(ov, fed_id).get("online") is False,
       "E04.09 Windows coming online takes the Fedora identity offline (never both)",
       (dev(ov, win_id).get("state"), dev(ov, fed_id).get("state")))
    ok(dev(ov, win_id)["lend"]["files"] is False, "E04.09 each OS identity has its own lend settings")
    lx = await ctl.call("task.route", {"text": "run the linux packaging build", "spec": {"os": "linux"}})
    wn = await ctl.call("task.route", {"text": "build the installer", "spec": {"os": "windows"}})
    ok(lx.get("where") == "queue_until_online" and "windows" in lx.get("reason", ""),
       "E04.09 Linux-only work waits while Windows is up", lx.get("reason"))
    ok(wn.get("where") == "laptop", "E04.09 Windows work runs on the Windows identity", wn)

    # --- revoke drops the live socket instantly ------------------------------------------
    t2 = time.monotonic()
    rv = await ctl.call("devices.revoke", {"id": win_id})
    closed = await wait_for(lambda: win.ws.close_code is not None, 3, 0.02)
    ok(rv.get("ok") is True and bool(closed), "E04.03 revoke closes the live socket at once",
       f"{(time.monotonic() - t2) * 1000:.0f} ms")
    ok(not dev(await overview(ctl), win_id), "revoked device is gone from the overview")


async def _offline(ctl, did):
    x = dev(await overview(ctl), did)
    return x if x and not x.get("online") else None


async def _online(ctl, did):
    x = dev(await overview(ctl), did)
    return x if x.get("online") else None


async def _status_in(ctl, tid, statuses):
    t = await task_status(ctl, tid)
    return t if t.get("status") in statuses else None


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--jarvisd"); ap.add_argument("--keep", action="store_true")
    args = ap.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        print("no jarvisd", file=sys.stderr); sys.exit(2)

    async def run():
        d = Daemon(binary, "devlend-", extra_env={"JARVIS_DEVICE_HEARTBEAT_MS": str(int(HB * 1000))})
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
