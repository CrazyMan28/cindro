#!/usr/bin/env python3
"""phone.ws.send over the REAL phone server and a REAL jarvisd (F13, review B1).

The desktop app's CorePhoneBridge acts through Core's own ext-100 phone socket:
phone.ws.send writes one allow-listed frame there, so the hub tells the other
party (the REST call verbs only write the call database). Hermetic: a temp
HOME, free ports, the vendored phone server (phone/server/dist, built with
`npm ci && npm run build`) started by the daemon itself (phone.setup apply).

Proves:
  - phone.event.subscribe says bridge_ready once the hub accepted Core as 100
  - phone.ws.send dial rings a live agent socket (incoming_call reaches it)
    and the desktop hears dial_result; the agent's call_accept reaches the
    desktop as phone.event; call_message and call_end reach the agent
  - the hub's refusal of a frame Core wrote comes back as a phone.event error
  - phone.ws.send refuses auth and another extension (bad_request); phone.http
    refuses an admin route (forbidden); a tool the server refuses is
    phone_tool_error with the server's message

env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/phone_ws_send_smoke.py --jarvisd build/daemon/jarvisd
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import time

import websockets

from smoke_lib import Daemon, control, find_jarvisd, finish, free_port, ok

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHONE_SERVER = os.path.join(REPO, "phone", "server")


def read_env(path: str) -> dict:
    out = {}
    for line in open(path):
        if "=" in line:
            k, v = line.rstrip("\n").split("=", 1)
            out[k] = v
    return out


class Peer:
    """A test agent on its own phone-server socket."""

    def __init__(self, ws):
        self.ws = ws
        self.frames: list[dict] = []
        self._reader = asyncio.create_task(self._read())

    async def _read(self):
        try:
            async for raw in self.ws:
                self.frames.append(json.loads(raw))
        except Exception:
            pass

    async def send(self, **frame):
        await self.ws.send(json.dumps(frame))

    async def wait(self, pred, timeout=20.0):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            for f in self.frames:
                if pred(f):
                    return f
            await asyncio.sleep(0.05)
        return None


async def phone_event(desktop, pred, timeout=20.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        for e in desktop.events:
            if e.get("event") == "phone.event" and pred(e.get("data", {})):
                return e["data"]
        await asyncio.sleep(0.05)
    return None


async def run(daemon: Daemon) -> None:
    desktop = await control(daemon)
    applied = await desktop.call("phone.setup", {"action": "apply"})
    ok("__error__" not in applied, "phone.setup apply succeeds", applied)
    env = read_env(os.path.join(daemon.cfg, "phone.env"))
    port = env["SERVER_PORT"]

    ready = None
    end = time.monotonic() + 60
    while time.monotonic() < end:
        ready = await desktop.call("phone.event.subscribe", {"on": True})
        if ready.get("bridge_ready"):
            break
        await asyncio.sleep(0.5)
    ok(bool(ready) and ready.get("bridge_ready") is True, "Core's ext-100 socket is accepted (bridge_ready)", ready)

    refused = await desktop.call("phone.ws.send", {"frame": {"type": "auth", "token": "t", "extension": "100"}})
    ok(refused.get("__error__", {}).get("code") == "bad_request", "phone.ws.send never sends auth", refused)
    spoof = await desktop.call("phone.ws.send", {"frame": {"type": "dial", "fromExtension": "103", "toExtension": "101"}})
    ok(spoof.get("__error__", {}).get("code") == "bad_request", "phone.ws.send cannot dial as another extension", spoof)
    audit = await desktop.call("phone.http", {"method": "GET", "path": "/api/audit"})
    ok(audit.get("__error__", {}).get("code") == "forbidden", "phone.http refuses an admin route", audit)
    tool = await desktop.call("phone.mcp", {"name": "send_call_message",
                                            "arguments": {"call_id": "no-such-call", "message": "x"}})
    ok(tool.get("__error__", {}).get("code") == "phone_tool_error"
       and "call not found" in tool.get("__error__", {}).get("message", ""),
       "a refused tool is phone_tool_error with the server's words", tool)

    agent = Peer(await websockets.connect(
        f"ws://127.0.0.1:{port}/ws?token={env['ADMIN_TOKEN']}&extension=103&clientType=agent"))
    ok(await agent.wait(lambda f: f.get("type") == "hello", 10) is not None, "a test agent connects as 103")

    sent = await desktop.call("phone.ws.send", {"frame": {"type": "dial", "fromExtension": "100",
                                                          "toExtension": "103", "reason": "smoke"}})
    ok(sent.get("ok") is True, "phone.ws.send dial is written", sent)
    ring = await agent.wait(lambda f: f.get("type") == "incoming_call")
    ok(ring is not None and ring["call"]["from_extension"] == "100", "the agent hears incoming_call (B1)", ring)
    call_id = (ring or {}).get("call", {}).get("id", "")
    heard = await phone_event(desktop, lambda d: d.get("type") == "dial_result" and d.get("call", {}).get("id") == call_id)
    ok(heard is not None, "the desktop hears dial_result as phone.event", heard)

    await agent.send(type="call_accept", callId=call_id, extension="103")
    accepted = await phone_event(desktop, lambda d: d.get("type") == "call_accept")
    ok(accepted is not None and accepted["call"]["state"] == "active", "the agent's accept reaches the desktop", accepted)

    await desktop.call("phone.ws.send", {"frame": {"type": "call_message", "callId": call_id,
                                                   "fromExtension": "100", "content": "check the build"}})
    words = await agent.wait(lambda f: f.get("type") == "call_message" and f.get("content") == "check the build")
    ok(words is not None, "the desktop's words reach the agent", words)

    await desktop.call("phone.ws.send", {"frame": {"type": "call_end", "callId": call_id, "extension": "100"}})
    ended = await agent.wait(lambda f: f.get("type") == "call_end")
    ok(ended is not None and ended["call"]["state"] == "ended", "the agent is told the call ended", ended)
    mine = await phone_event(desktop, lambda d: d.get("type") == "call_end")
    ok(mine is not None, "and so is the desktop", mine)

    await desktop.call("phone.ws.send", {"frame": {"type": "call_accept", "callId": call_id, "extension": "100"}})
    err = await phone_event(desktop, lambda d: d.get("type") == "error")
    ok(err is not None and "cannot be accepted" in err.get("message", ""),
       "the hub's refusal comes back as a phone.event error", err)

    await agent.ws.close()
    await desktop.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("no built jarvisd found; pass --jarvisd")
    if not os.path.exists(os.path.join(PHONE_SERVER, "dist", "main.js")) or not shutil.which("node"):
        parser.error("build the phone server first: cd phone/server && npm ci && npm run build")

    async def main():
        port = free_port()
        node = shutil.which("node")
        daemon = Daemon(binary, "cindro-phone-ws-",
                        extra_env={"LD_LIBRARY_PATH": os.environ.get("LD_LIBRARY_PATH", ""),
                                   "JARVIS_PHONE_SERVER_DIR": PHONE_SERVER,
                                   "MISTRAL_REAL_AUDIO": "false"})
        with open(os.path.join(daemon.cfg, "mistral_api_key"), "w") as fh:
            fh.write("test-mistral-key\n")
        daemon.extra_env["PATH"] = ":".join([os.path.join(daemon.home, "bin"), os.path.dirname(node),
                                             "/usr/local/bin", "/usr/bin", "/bin"])
        with open(os.path.join(daemon.cfg, "phone.env"), "w") as fh:
            fh.write(f"SERVER_PORT={port}\n")
        os.chmod(os.path.join(daemon.cfg, "phone.env"), 0o600)
        daemon.start()
        try:
            await daemon.wait_ready()
            await run(daemon)
        except Exception as error:
            import traceback
            traceback.print_exc()
            ok(False, f"smoke raised {type(error).__name__}: {error}")
        return finish(daemon, args.keep)

    raise SystemExit(asyncio.run(main()))
