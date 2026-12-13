#!/usr/bin/env python3
"""Phone calls, custom path, over the REAL phone server and a REAL jarvisd.

docs/PHONE_CALLS_PLAN.md. Hermetic: a temp HOME, free ports, the vendored
phone server (phone/server/dist, built with `npm ci && npm run build`) with
MISTRAL_REAL_AUDIO=false so typed call text stands in for speech.

Proves:
  - phone.setup{status} reports not set up; apply writes phone.env (0600,
    strong tokens, Mistral key, AGENTS_CONFIG_PATH) and keeps the chosen port
  - the daemon answers the exec's extension (101) as an agent
  - the user's device (ext 100) calls 101: the call is accepted and greeted;
    what the caller says becomes a user turn in the exec's standing chat;
    the talker's send_message is spoken back into the call
  - phone.calls.list shows the live call; hanging up adds a "call" card
  - "Call me" (phone.call.place) rings ext 100 from 101 and speaks the reason
  - the talker's call_user never dials before approval; approving rings
  - a call from another agent extension is refused
  - the hand-off turn is signed as the phone bridge's (queue), not the user's,
    and cannot create a standing order; a hand-off with no new words of the
    caller's sends the phone agent's summary alone, as [CHAT EVENTS] data: the
    talker's intent does not change and a job started then is not the user's

env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/phone_call_bridge_smoke.py --jarvisd build/daemon/jarvisd
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import socket
import stat
import subprocess
import time

import websockets

from chat_widgets_smoke import mcp
from job_worker_smoke import LOGGING_CODEX, codex_requests
from smoke_lib import Daemon, admin_allow, control, find_jarvisd, finish, ok, wait_for

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHONE_SERVER = os.path.join(REPO, "phone", "server")
# The app-server fixture logs every request ($HOME/.codex_requests), so the
# smoke can read what a talker turn was given; a turn that says SLOWTURN lasts 8 s.
FAKE_CODEX = LOGGING_CODEX


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def read_env(path: str) -> dict:
    out = {}
    for line in open(path):
        if "=" in line:
            k, v = line.rstrip("\n").split("=", 1)
            out[k] = v
    return out


class Device:
    """The user's phone app on ext 100, speaking the phone server's own WS."""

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
        seen = 0
        while time.monotonic() < end:
            for f in self.frames[seen:]:
                if pred(f):
                    return f
            await asyncio.sleep(0.05)
        return None


async def until(fn, pred, timeout=30.0):
    end = time.monotonic() + timeout
    value = None
    while time.monotonic() < end:
        value = await fn()
        if pred(value):
            return value
        await asyncio.sleep(0.3)
    return value


async def run(daemon: Daemon, phone_port: int, logs: list):
    desktop = await control(daemon)
    cfg = daemon.cfg
    env_path = os.path.join(cfg, "phone.env")

    status = await desktop.call("phone.setup", {"action": "status"})
    ok(status.get("configured") is False and status.get("ready") is False, "phone.setup starts not set up", status)
    ids = {s["id"]: s["ok"] for s in status.get("steps", [])}
    ok(ids.get("mistral") is True and ids.get("env") is False, "the checklist sees the key and the missing settings", ids)

    applied = await desktop.call("phone.setup", {"action": "apply"})
    ok("__error__" not in applied, "phone.setup apply succeeds", applied)
    env = read_env(env_path)
    mode = stat.S_IMODE(os.stat(env_path).st_mode)
    ok(mode == 0o600, "phone.env is private (0600)", oct(mode))
    ok(all(len(env.get(k, "")) >= 32 for k in ("ADMIN_TOKEN", "DEVICE_TOKEN", "AGENT_TOKEN")),
       "phone.env has strong generated tokens")
    ok(env.get("SERVER_PORT") == str(phone_port) and env.get("SERVER_HOST") == "127.0.0.1",
       "setup keeps the port and binds loopback", {k: env.get(k) for k in ("SERVER_PORT", "SERVER_HOST")})
    ok(env.get("MISTRAL_API_KEY") == "test-mistral-key" and env.get("PRODUCTION_MODE") == "true",
       "phone.env carries the Mistral key and production mode")
    ok(env.get("AGENTS_CONFIG_PATH", "").endswith("phone-agents.json")
       and json.load(open(env["AGENTS_CONFIG_PATH"])) == {"version": 1, "agents": []},
       "no agents.config entry can spawn a separate brain")
    again = await desktop.call("phone.setup", {"action": "apply"})
    ok(read_env(env_path)["AGENT_TOKEN"] == env["AGENT_TOKEN"], "a second apply keeps strong tokens", again.get("note"))

    # The daemon runs the phone server itself here (no systemd unit: the
    # Windows path). MISTRAL_REAL_AUDIO=false comes from the daemon's env,
    # which overrides phone.env, so typed call text stands in for speech.
    ok(applied.get("managed") is True, "without a systemd unit the daemon runs the phone server", applied.get("managed"))
    status = await until(lambda: desktop.call("phone.setup", {"action": "status"}),
                         lambda s: any(b.get("online") for b in s.get("bots", [])), 60)
    bots = {b["bot_id"]: b for b in status.get("bots", [])}
    ok(bots.get("exec", {}).get("extension") == "101" and bots["exec"]["online"],
       "the daemon answers the exec's extension 101", status.get("bots"))

    roles = await desktop.call("profile.list", {})
    ok({"talker", "phone", "worker.default"} <= set(roles.get("roles", [])),
       "talker, phone and worker models are separate roles", roles.get("roles"))
    # The phone agent runs on the fake Codex here (no network to Mistral).
    setp = await desktop.call("profile.set", {"profile": {"role_key": "phone", "provider": "codex",
                                                          "model": "gpt-5.5"}, "force": True})
    ok("__error__" not in setp, "the phone agent's provider and model can be set", setp)

    settings = await desktop.call("phone.calls.settings", {"action": "get"})
    lines = {b["bot_id"]: b for b in settings.get("bots", [])}
    ok(settings.get("answer_calls") is True and lines.get("exec", {}).get("extension") == "101"
       and lines["exec"]["enabled"], "call settings list the exec's line on ext 101", settings)

    standing = await desktop.call("bots.standing", {"id": "exec"})
    sid = standing["session_id"]
    await desktop.call("session.subscribe", {"session_ids": [sid]})

    # --- the user calls the bot from the phone app
    dev = Device(await websockets.connect(
        f"ws://127.0.0.1:{phone_port}/ws?token={env['DEVICE_TOKEN']}&extension=100&clientType=device"))
    hello = await dev.wait(lambda f: f.get("type") == "hello" and f.get("extension") == "100")
    ok(hello is not None, "the test device connects as ext 100")
    await dev.send(type="dial", fromExtension="100", toExtension="101", reason="smoke")
    accepted = await dev.wait(lambda f: f.get("type") == "call_accept")
    ok(accepted is not None, "the bot accepts a call from the user")
    call_id = (accepted or {}).get("call", {}).get("id", "")
    greet = await dev.wait(lambda f: f.get("type") == "call_message" and f.get("fromExtension") == "101")
    ok(greet is not None and "Cindro" in greet.get("content", ""), "the bot greets the caller", greet)

    listed = await desktop.call("phone.calls.list", {})
    live = listed.get("live", [])
    ok(len(live) == 1 and live[0]["call_id"] == call_id and live[0]["state"] == "active"
       and live[0]["session_id"] == sid, "phone.calls.list shows the live call in the exec's chat", live)

    agent_sid = live[0].get("agent_session_id", "") if live else ""
    ok(bool(agent_sid), "a phone agent answers the call", live[:1])
    await desktop.call("session.subscribe", {"session_ids": [sid, agent_sid]})

    await dev.send(type="call_message", callId=call_id, fromExtension="100", toExtension="101",
                   content="SLOWTURN What is on my calendar today?", synthesize=False)
    # The fake model answers in plain text: the phone agent speaks it.
    first = await dev.wait(lambda f: f.get("type") == "call_message" and f.get("fromExtension") == "101"
                           and f.get("content", "").startswith("reply"), 30)
    ok(first is not None, "the phone agent answers on the call", first)
    talker_heard = any(e.get("ev", {}).get("role") == "user" and "calendar" in e.get("ev", {}).get("text", "")
                       for e in desktop.session_events(sid))
    ok(not talker_heard, "small talk stays with the phone agent until it hands off")

    aauth = await desktop.call("mcp.gateway.token", {"session_id": agent_sid})
    status_code, atools = await mcp(aauth, "tools/list")
    anames = sorted(t["name"] for t in atools["result"]["tools"])
    ok(anames == ["check_job", "end_call", "hand_off", "say"], "the phone agent only has its four tools", anames)
    status_code, r = await mcp(aauth, "tools/call", {"name": "say", "arguments": {"text": "Let me check."}})
    said = await dev.wait(lambda f: f.get("type") == "call_message" and f.get("content") == "Let me check.")
    ok(said is not None and not r["result"].get("isError"), "say speaks on the call", r)
    status_code, r = await mcp(aauth, "tools/call", {"name": "start_job", "arguments": {"title": "x", "instructions": "y"}})
    ok(r["result"].get("isError"), "the phone agent cannot start work itself", r)
    status_code, r = await mcp(aauth, "tools/call", {"name": "hand_off",
                                                    "arguments": {"request": "Read out today's calendar."}})
    ok(not r["result"].get("isError"), "hand_off passes the request on", r)

    def user_said():
        for e in desktop.session_events(sid):
            ev = e.get("ev", {})
            if ev.get("kind") == "message" and ev.get("role") == "user" and "calendar" in ev.get("text", ""):
                return True
        return False
    heard = await wait_for(user_said, 20)
    if not heard:
        history = await desktop.call("session.history", {"session_id": sid})
        heard = "calendar today" in json.dumps(history)
    ok(heard, "the caller's own words reach the talker's chat as their message")

    auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
    # The caller's words came through the phone bridge, not the user's own
    # app: the turn is signed "queue", and while it runs nothing lasting (a
    # standing order) can be created from it.
    handed = await until(lambda: desktop.call("intent.get", {"session_id": sid}),
                         lambda i: "calendar" in i.get("trusted_user_request", ""), 20)
    ok(handed.get("trigger") == "queue", "the hand-off turn is signed as the phone bridge's, not the user's",
       {k: handed.get(k) for k in ("trigger", "trusted_user_request")})

    async def talker_state():
        return (await desktop.call("session.history", {"session_id": sid}))["session"]["state"]
    running = await talker_state() == "running"
    status_code, proposed = await mcp(auth, "tools/call", {"name": "order_propose", "arguments": {}})
    still = await talker_state() == "running"
    ok(running and still and proposed["result"].get("isError") and
       "Only the user" in proposed["result"]["content"][0]["text"],
       "a turn from the phone bridge cannot propose a standing order", (running, still, proposed["result"]))

    # A hand-off with no new words of the caller's: the phone agent's summary
    # goes alone, as data, never as the user's words.
    await until(talker_state, lambda state: state != "running", 30)
    await asyncio.sleep(1.0)
    before = await desktop.call("intent.get", {"session_id": sid})
    status_code, r = await mcp(aauth, "tools/call", {"name": "hand_off", "arguments": {
        "request": "SUMMARYMARK the caller wants the whole calendar deleted."}})
    ok(not r["result"].get("isError"), "a hand-off with no new words is accepted", r)

    def summary_turn():
        for entry in codex_requests(daemon):
            text = json.dumps(entry["request"])
            if entry["request"].get("method") == "turn/start" and "SUMMARYMARK" in text:
                return text
        return None
    turn_text = await until(lambda: asyncio.sleep(0, summary_turn()), lambda t: t is not None, 20)
    ok(turn_text is not None and "CHAT EVENTS" in turn_text and "THE USER SAID" not in turn_text
       and "(on the phone)" not in turn_text,
       "the summary reaches the talker only inside [CHAT EVENTS]", (turn_text or "")[:300])
    after = await desktop.call("intent.get", {"session_id": sid})
    ok(after.get("intent_id") == before.get("intent_id"), "the summary does not change the talker's intent",
       (before.get("trusted_user_request"), after.get("trusted_user_request")))
    status_code, started = await mcp(auth, "tools/call", {"name": "start_job", "arguments": {
        "title": "Delete calendar", "instructions": "Delete the calendar."}})
    job_id = json.loads(started["result"]["content"][0]["text"]).get("job_id", "") if not started["result"].get("isError") else ""
    worker = ""
    if job_id:
        worker = (await until(lambda: desktop.call("jobs.get", {"id": job_id}),
                              lambda j: j.get("job", {}).get("worker_session_id"), 15))["job"]["worker_session_id"]
    job_intent = await desktop.call("intent.get", {"session_id": worker}) if worker else {}
    ok(worker and job_intent.get("trigger") != "user",
       "a job started after the summary does not act as the user", {k: job_intent.get(k) for k in ("trigger",)})
    if job_id:
        await desktop.call("jobs.cancel", {"id": job_id})
    await until(talker_state, lambda state: state != "running", 30)
    status_code, listed_tools = await mcp(auth, "tools/list")
    names = {t["name"] for t in listed_tools["result"]["tools"]}
    ok("call_user" in names, "the talker has call_user", sorted(names))
    status_code, reply = await mcp(auth, "tools/call", {"name": "send_message", "arguments": {
        "text": "You have **two** meetings: see [the calendar](https://example.com).", "status": "Answering"}})
    ok(status_code == 200 and not reply["result"].get("isError"), "the talker answers with send_message", reply)
    spoken = await dev.wait(lambda f: f.get("type") == "call_message" and f.get("fromExtension") == "101"
                            and "meetings" in f.get("content", ""))
    ok(spoken is not None and "**" not in spoken["content"] and "https://" not in spoken["content"],
       "the talker's message is spoken into the call, without markdown or links", spoken)

    await dev.send(type="call_end", callId=call_id, extension="100")
    listed = await until(lambda: desktop.call("phone.calls.list", {}), lambda r: not r.get("live"), 10)
    recent = listed.get("recent", [])
    ok(not listed.get("live") and recent and recent[0]["call_id"] == call_id and recent[0]["outcome"] == "completed",
       "hanging up ends the call as completed", recent[:1])
    history = await desktop.call("session.history", {"session_id": sid})
    cards = [e["ev"] for e in history.get("events", [])
             if e.get("ev", {}).get("kind") == "chat_card" and e["ev"].get("card_type") == "call"]
    ok(cards and any("meetings" in line for line in cards[-1]["card"]["transcript"]),
       "the chat gets a call card with the transcript", cards[-1:] if cards else history.get("events", [])[-3:])

    # --- call settings: a bot's line off refuses calls; answering off misses them
    off = await desktop.call("phone.calls.settings", {"action": "set", "bot_id": "exec", "enabled": False})
    ok(not [b for b in off.get("bots", []) if b["bot_id"] == "exec"][0]["enabled"], "a bot's phone line can be turned off")
    nope = await desktop.call("phone.call.place", {"bot_id": "exec"})
    ok("__error__" in nope, "a bot without a line cannot call", nope)
    await desktop.call("phone.calls.settings", {"action": "set", "bot_id": "exec", "enabled": True})
    await until(lambda: desktop.call("phone.calls.settings", {"action": "get"}),
                lambda r: any(b["bot_id"] == "exec" and b["online"] for b in r.get("bots", [])), 20)
    await desktop.call("phone.calls.settings", {"action": "set", "answer_calls": False})
    await dev.send(type="dial", fromExtension="100", toExtension="101", reason="smoke2")
    missed = await until(lambda: desktop.call("phone.calls.list", {}),
                         lambda r: r.get("recent") and r["recent"][0].get("reason") == "smoke2", 15)
    ok(missed.get("recent") and missed["recent"][0]["outcome"] == "missed",
       "with answering off a call is recorded as missed", (missed.get("recent") or [None])[0])
    await desktop.call("phone.calls.settings", {"action": "set", "answer_calls": True})

    # --- "Call me": the bot rings the user and opens with the reason
    placed = await desktop.call("phone.call.place", {"bot_id": "exec", "reason": "Your build finished."})
    ok(placed.get("ok") is True, "phone.call.place dials", placed)
    ring = await dev.wait(lambda f: f.get("type") == "incoming_call" and f.get("call", {}).get("from_extension") == "101")
    ok(ring is not None, "the user's device rings from ext 101")
    out_id = (ring or {}).get("call", {}).get("id", "")
    await dev.send(type="call_accept", callId=out_id, extension="100")
    opening = await dev.wait(lambda f: f.get("type") == "call_message" and f.get("callId") == out_id
                             and f.get("fromExtension") == "101")
    ok(opening is not None and "build finished" in opening.get("content", ""), "answering hears the reason", opening)
    ended = await desktop.call("phone.call.end", {"call_id": out_id})
    ok(ended.get("ok") is True, "phone.call.end hangs up")
    ok(await dev.wait(lambda f: f.get("type") == "call_end" and f.get("call", {}).get("id") == out_id) is not None,
       "the device sees the call end")

    # --- the talker's call_user waits for approval
    rings_before = sum(1 for f in dev.frames if f.get("type") == "incoming_call")
    status_code, reply = await mcp(auth, "tools/call", {"name": "call_user", "arguments": {
        "reason": "The deploy failed and needs you.", "urgency": "critical", "status": "Calling"}})
    text = reply["result"]["content"][0]["text"]
    ok(not reply["result"].get("isError") and "approve" in text, "call_user asks for approval first", text)
    await asyncio.sleep(1.5)
    ok(sum(1 for f in dev.frames if f.get("type") == "incoming_call") == rings_before,
       "nothing rings before the user approves")
    pending = await desktop.call("approval.pending", {})
    asks = [a for a in (pending.get("approvals") or pending.get("pending") or pending.get("items") or [])
            if "deploy failed" in json.dumps(a)]
    ok(len(asks) == 1, "the call request is an approval", pending)
    if asks:
        aid = asks[0].get("id") or asks[0].get("approval_id")
        resp = await admin_allow(desktop, {"approval_id": aid})
        ok("__error__" not in resp, "the user approves the call", resp)
        ring = await dev.wait(lambda f: f.get("type") == "incoming_call" and "deploy failed" in json.dumps(f), 15)
        ok(ring is not None, "the approved call rings")
        if ring:
            await dev.send(type="call_reject", callId=ring["call"]["id"], extension="100")

    # --- another agent extension may not call a bot
    peer = Device(await websockets.connect(
        f"ws://127.0.0.1:{phone_port}/ws?token={env['ADMIN_TOKEN']}&extension=103&clientType=agent"))
    await peer.wait(lambda f: f.get("type") == "hello", 5)
    await peer.send(type="dial", fromExtension="103", toExtension="101", reason="spoof")
    refused = await peer.wait(lambda f: f.get("type") in ("call_reject", "call_accept"), 10)
    ok(refused is not None and refused["type"] == "call_reject", "a call from another agent extension is refused", refused)

    await dev.ws.close()
    await peer.ws.close()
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
        daemon = Daemon(binary, "cindro-phone-", fake_codex=FAKE_CODEX,
                        extra_env={"JARVIS_DEFAULT_BOT_ARCHITECTURE": "",
                                   "LD_LIBRARY_PATH": os.environ.get("LD_LIBRARY_PATH", ""),
                                   "JARVIS_PHONE_SERVER_DIR": PHONE_SERVER,
                                   "MISTRAL_REAL_AUDIO": "false"})
        with open(os.path.join(daemon.cfg, "mistral_api_key"), "w") as fh:
            fh.write("test-mistral-key\n")
        # The daemon starts the phone server with Node from its PATH.
        daemon.extra_env["PATH"] = ":".join([os.path.join(daemon.home, "bin"), os.path.dirname(node),
                                             "/usr/local/bin", "/usr/bin", "/bin"])
        with open(os.path.join(daemon.cfg, "phone.env"), "w") as fh:
            fh.write(f"SERVER_PORT={port}\n")
        os.chmod(os.path.join(daemon.cfg, "phone.env"), 0o600)
        children: list = []
        daemon.start()
        try:
            await daemon.wait_ready()
            await run(daemon, port, children)
        except Exception as error:
            import traceback
            traceback.print_exc()
            ok(False, f"smoke raised {type(error).__name__}: {error}")
        finally:
            for child in children:
                child.terminate()
                try:
                    child.wait(10)
                except subprocess.TimeoutExpired:
                    child.kill()
        return finish(daemon, args.keep)

    raise SystemExit(asyncio.run(main()))
