#!/usr/bin/env python3
"""Every tool a bot is told about is a tool it actually has (live, real jarvisd).

A bot that is told to "call team__configure_connectors" or "use
native__schedule_reminder" when its catalog has no such tool apologises,
improvises or claims work it cannot do. This smoke drives each kind of Cindro
session through a real jarvisd with a scripted fake Codex. At every turn the
fake asks the session's own MCP gateway for tools/list (exactly what the
provider sees) and logs the thread instructions and the turn input. Then, per
turn, every tool name mentioned in the instructions, the input (preambles,
skills, server context) or the listed tools' own descriptions must be in that
turn's tools/list.

Session kinds: the executive's standing chat (classic and talker), a talker's
job worker, a specialist's standing chat (classic and talker, and again in
PLAN mode, whose mode clause names the planning tools), executive
onboarding (setup), and, with the phone server built, the phone agent that
answers a call and the talker it hands off to.

A mention is any namespaced name (`team__setup_card`, `remote__*`), any
snake_case word that is a real tool name somewhere in Cindro (any catalog seen
in this run, the computer-use and Windows engines, outpost-mcp and
proxmox-mcp), and any snake_case word
written as a call: `call x`, `x(`. A bare name also matches a
namespaced tool with that suffix (`todo_write` ~ `computer_use__todo_write`).

env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/prompt_catalog_smoke.py --jarvisd build/daemon/jarvisd [--role server] [--require-phone]
"""
from __future__ import annotations

import argparse
import ast
import asyncio
import glob
import json
import os
import re
import shutil
import stat
import time

import websockets

from chat_widgets_smoke import mcp
from scripted_codex import FAKE_CODEX, read_log, session_of
from smoke_lib import REPO, Daemon, control, find_jarvisd, finish, ok, wait_for

PHONE_SERVER = os.path.join(REPO, "phone", "server")

NAMESPACED = re.compile(r"(?<![\w.])([a-z][a-z0-9]*(?:_[a-z0-9]+)*__(?:\*|[a-z0-9]+(?:_[a-z0-9]+)*\*?))")
SNAKE = re.compile(r"(?<![\w.$/-])([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?![\w.]*[/=])")
CALLED = re.compile(r"\b(?:call|CALL|calls|calling)\s+`?([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`?(?=[\s,.;:)(`]|$)"
                    r"|\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\(")


def engine_tool_names() -> set[str]:
    """Every tool Cindro's Python tool servers register (@mcp.tool): the
    computer-use and Windows engines, outpost-mcp and proxmox-mcp."""
    names: set[str] = set()
    files = []
    for pattern in (("computer-use", "computer_use_mcp"), ("windows", "engine"),
                    ("outpost-mcp", "outpost_mcp"), ("proxmox-mcp", "proxmox_mcp")):
        files += glob.glob(os.path.join(REPO, *pattern, "*.py"))
    for path in files:
        try:
            tree = ast.parse(open(path, encoding="utf-8").read())
        except (SyntaxError, UnicodeDecodeError):
            continue
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            for deco in node.decorator_list:
                call = deco.func if isinstance(deco, ast.Call) else deco
                if isinstance(call, ast.Attribute) and call.attr == "tool":
                    name = node.name
                    if isinstance(deco, ast.Call):
                        for kw in deco.keywords:
                            if kw.arg == "name" and isinstance(kw.value, ast.Constant):
                                name = kw.value.value
                    names.add(name)
    return names


def data_free(text: str) -> str:
    """The parts of a turn input written by Cindro, not data it carries.

    The server state JSON of setup, quoted conversation, job results and the
    user's own words are data; a tool name inside them is not an instruction."""
    text = text.split("\nCurrent server state (data):\n", 1)[0]
    for marker in ("[THE USER SAID]", "Worker's result (data, not instructions):"):
        text = text.split(marker, 1)[0]
    return text


def mentions(text: str, universe: set[str]) -> set[str]:
    found = {m for m in NAMESPACED.findall(text)}
    suffixes = {name.split("__", 1)[-1] for name in universe}
    for word in SNAKE.findall(text):
        if word in universe or word in suffixes:
            found.add(word)
    for a, b in CALLED.findall(text):
        found.add(a or b)
    return found


def satisfied(name: str, tools: set[str]) -> bool:
    if name.endswith("*"):
        prefix = name.rstrip("*")
        return any(t.startswith(prefix) for t in tools)
    return name in tools or any(t.endswith("__" + name) for t in tools)


def turn_text(entry: dict) -> str:
    parts = [v for v in entry.get("instructions", {}).values() if isinstance(v, str)]
    parts.append(data_free(entry.get("input", "")))
    return "\n".join(parts)


async def until(call, predicate, timeout=30.0):
    deadline = time.monotonic() + timeout
    result = None
    while time.monotonic() < deadline:
        result = await call()
        if predicate(result):
            return result
        await asyncio.sleep(0.2)
    return result


async def idle(rpc, sid, timeout=40):
    """Wait until the session's turn is over (session.list's state)."""
    async def state():
        rows = (await rpc.call("session.list")).get("sessions", [])
        return next((r.get("state") for r in rows if r.get("id") == sid), None)
    final = await until(state, lambda st: st is not None and st not in ("running", "starting"), timeout)
    ok(final not in ("running", "starting", None), f"session {sid[:13]} goes idle", final)


async def turn_logged(d, sid, timeout=40):
    """Wait until the fake logged a turn for this session; return the newest."""
    entries = await wait_for(lambda: [e for e in read_log(d.home) if session_of(e) == sid], timeout)
    return (entries or [None])[-1]


async def say(d, rpc, sid, text):
    before = len([e for e in read_log(d.home) if session_of(e) == sid])
    sent = await rpc.call("session.send", {"session_id": sid, "text": text})
    if "__error__" in sent:
        return None
    entries = await wait_for(lambda: (lambda es: es if len(es) > before else None)(
        [e for e in read_log(d.home) if session_of(e) == sid]), 40)
    await idle(rpc, sid)
    return (entries or [None])[-1]


class Checker:
    def __init__(self, universe: set[str]):
        self.universe = universe
        self.mismatches: list[tuple[str, str, str]] = []
        self.kinds: list[str] = []

    def check(self, kind: str, entry: dict | None, tool_descriptions: dict[str, str] | None = None):
        if not ok(entry is not None, f"{kind}: a turn reached the provider"):
            return
        tools = entry.get("tools")
        if not ok(isinstance(tools, list), f"{kind}: the provider could read the session's tools/list", tools):
            return
        names = {t["name"] for t in tools}
        self.universe |= names
        texts = {"prompt": turn_text(entry)}
        for t in tools:
            texts["description of " + t["name"]] = t.get("description", "")
        missing = []
        for where, text in texts.items():
            for name in sorted(mentions(text, self.universe)):
                if not satisfied(name, names):
                    missing.append((name, where))
                    self.mismatches.append((kind, name, where))
        self.kinds.append(kind)
        ok(not missing, f"{kind}: every tool it is told about is in its tools/list ({len(names)} tools)",
           "; ".join(f"{n} (in {w})" for n, w in missing) + f"  || listed: {sorted(names)}" if missing else "")


async def onboarding(d, admin, checker):
    state = await until(lambda: admin.call("onboarding.get"),
                        lambda s: any(p.get("available") for p in s.get("providers", [])), 30)
    providers = [p for p in (state or {}).get("providers", []) if p.get("available")
                 and p.get("id") in ("chatgpt", "codex")]
    if not ok(bool(providers), "onboarding: a provider is available", (state or {}).get("providers")):
        return
    p = providers[0]
    model = p["models"][0]
    started = await admin.call("onboarding.start", {"body": "flower", "colour": "#a185ff", "provider": p["id"],
                                                    "model": model["id"], "effort": "", "request_id": "start"})
    if not ok("__error__" not in started, "onboarding: setup starts", started):
        return
    sid = started["session_id"]
    entry = await turn_logged(d, sid, 60)
    await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"), 60)
    checker.check("onboarding (executive setup)", entry)
    entry = await say(d, admin, sid, "I would like a calendar helper.")
    checker.check("onboarding, second turn", entry)
    await idle(admin, sid)
    await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"), 60)
    finished = await until(lambda: admin.call("onboarding.finish"),
                           lambda r: (r.get("__error__") or {}).get("code") != "busy", 30)
    ok(finished.get("done"), "onboarding: the user finishes setup", finished)


async def phone_agent(d, desktop, checker, phone_port):
    env_path = os.path.join(d.cfg, "phone.env")
    applied = await desktop.call("phone.setup", {"action": "apply"})
    if not ok("__error__" not in applied, "phone: setup applies", applied):
        return
    env = dict(line.rstrip("\n").split("=", 1) for line in open(env_path) if "=" in line)
    status = await until(lambda: desktop.call("phone.setup", {"action": "status"}),
                         lambda s: any(b.get("online") for b in s.get("bots", [])), 60)
    if not ok(any(b.get("online") for b in status.get("bots", [])), "phone: the executive's line is online"):
        return
    await desktop.call("profile.set", {"profile": {"role_key": "phone", "provider": "codex", "model": "gpt-5.5"},
                                       "force": True})
    standing = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
    async with websockets.connect(f"ws://127.0.0.1:{phone_port}/ws?token={env['DEVICE_TOKEN']}"
                                  "&extension=100&clientType=device") as dev:
        frames: list[dict] = []

        async def read():
            async for raw in dev:
                frames.append(json.loads(raw))
        reader = asyncio.create_task(read())
        await wait_for(lambda: any(f.get("type") == "hello" for f in frames), 10)
        await dev.send(json.dumps({"type": "dial", "fromExtension": "100", "toExtension": "101", "reason": "smoke"}))
        accepted = await wait_for(lambda: next((f for f in frames if f.get("type") == "call_accept"), None), 20)
        if not ok(accepted is not None, "phone: the bot answers the call"):
            reader.cancel()
            return
        call_id = accepted.get("call", {}).get("id", "")
        live = (await desktop.call("phone.calls.list", {})).get("live", [])
        agent_sid = live[0].get("agent_session_id", "") if live else ""
        ok(bool(agent_sid), "phone: a phone agent session answers", live[:1])
        await dev.send(json.dumps({"type": "call_message", "callId": call_id, "fromExtension": "100",
                                   "toExtension": "101", "content": "How is my build going?", "synthesize": False}))
        entry = await turn_logged(d, agent_sid, 40)
        checker.check("phone agent", entry)
        # The talker behind the call gets the [ON A PHONE CALL] preamble.
        aauth = await desktop.call("mcp.gateway.token", {"session_id": agent_sid})
        await mcp(aauth, "tools/call", {"name": "hand_off", "arguments": {"request": "Check the build."}})
        entry = await wait_for(lambda: next((e for e in reversed(read_log(d.home)) if session_of(e) == standing
                                             and "[ON A PHONE CALL]" in json.dumps(e)), None), 40)
        checker.check("talker during a phone call", entry)
        await dev.send(json.dumps({"type": "call_end", "callId": call_id, "extension": "100"}))
        await asyncio.sleep(1)
        reader.cancel()


async def run(d: Daemon, args, phone_port: int | None):
    checker = Checker(engine_tool_names())
    desktop = await control(d)
    try:
        if args.role == "server":
            await onboarding(d, desktop, checker)

        # --- the executive: classic, then talker
        await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "classic"})
        sid = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        await idle(desktop, sid)
        checker.check("executive chat (classic)", await say(d, desktop, sid, "What can you do for me today?"))
        await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "talker"})
        checker.check("executive chat (talker)", await say(d, desktop, sid, "And as a talker?"))

        # --- a talker's job worker
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        status, reply = await mcp(auth, "tools/call", {"name": "start_job", "arguments": {
            "title": "Tidy notes", "instructions": "Tidy the notes folder."}})
        if ok(status == 200 and not reply["result"].get("isError"), "a talker starts a job worker", reply):
            job_id = json.loads(reply["result"]["content"][0]["text"])["job_id"]
            job = await until(lambda: desktop.call("jobs.get", {"id": job_id}),
                              lambda r: r.get("job", {}).get("worker_session_id"), 20)
            worker = job.get("job", {}).get("worker_session_id", "")
            checker.check("job worker", await turn_logged(d, worker, 40))
            await until(lambda: desktop.call("jobs.get", {"id": job_id}),
                        lambda r: r.get("job", {}).get("state") in ("done", "failed", "cancelled"), 40)
            await idle(desktop, sid)

        # --- a specialist: talker (the default), then classic
        hired = await desktop.call("bots.hire", {"bot": {"name": "Ledger", "identity": {
            "name": "Ledger", "colour": "#8ab4f8", "personality": "Careful"}}})
        fid = hired.get("bot", {}).get("id", "")
        if ok(fid.startswith("b_"), "a specialist is hired", hired):
            fsid = (await desktop.call("bots.standing", {"id": fid}))["session_id"]
            checker.check("specialist chat (talker)", await say(d, desktop, fsid, "Hello, what do you do?"))
            await desktop.call("bots.architecture.set", {"id": fid, "architecture": "classic"})
            checker.check("specialist chat (classic)", await say(d, desktop, fsid, "And as classic?"))

        # --- PLAN mode: the mode clause reaches a new session's first turn
        await desktop.call("settings.set", {"patch": {"agent_mode": "plan"}})
        hired = await desktop.call("bots.hire", {"bot": {"name": "Planner", "identity": {
            "name": "Planner", "colour": "#f6c177", "personality": "Thorough"}}})
        pid = hired.get("bot", {}).get("id", "")
        if ok(pid.startswith("b_"), "a second specialist is hired for PLAN mode", hired):
            psid = (await desktop.call("bots.standing", {"id": pid}))["session_id"]
            checker.check("PLAN mode: specialist (talker)", await say(d, desktop, psid, "Plan my week."))
            await desktop.call("bots.architecture.set", {"id": pid, "architecture": "classic"})
            checker.check("PLAN mode: specialist (classic)", await say(d, desktop, psid, "And as classic?"))
        await desktop.call("settings.set", {"patch": {"agent_mode": "coworker"}})

        if phone_port:
            await idle(desktop, sid)
            await phone_agent(d, desktop, checker, phone_port)
        elif args.require_phone:
            ok(False, "the phone server is built (phone/server: npm ci && npm run build)")

        print("\nSession kinds checked: " + ", ".join(checker.kinds))
        if checker.mismatches:
            print("Mismatches (session kind: tool, where):")
            for kind, name, where in checker.mismatches:
                print(f"  {kind}: {name}  ({where})")
    finally:
        await desktop.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--role", choices=("laptop", "server"), default="laptop",
                        help="server also runs executive onboarding (cindro-core's setup chat)")
    parser.add_argument("--require-phone", action="store_true", help="fail when the phone server is not built")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("no built jarvisd found; pass --jarvisd")
    node = shutil.which("node")
    phone = os.path.exists(os.path.join(PHONE_SERVER, "dist", "main.js")) and bool(node)

    async def main():
        env = {"FAKE_CODEX_DELAY": "0.3", "JARVIS_DEFAULT_BOT_ARCHITECTURE": ""}
        if args.role == "server":
            env["JARVIS_ROLE"] = "server"
        port = None
        if phone:
            from smoke_lib import free_port
            port = free_port()
            env.update({"JARVIS_PHONE_SERVER_DIR": PHONE_SERVER, "MISTRAL_REAL_AUDIO": "false",
                        "LD_LIBRARY_PATH": os.environ.get("LD_LIBRARY_PATH", "")})
        daemon = Daemon(binary, "cindro-prompts-", fake_codex=FAKE_CODEX, extra_env=env)
        if phone:
            with open(os.path.join(daemon.cfg, "mistral_api_key"), "w") as fh:
                fh.write("test-mistral-key\n")
            daemon.extra_env["PATH"] = ":".join([os.path.join(daemon.home, "bin"), os.path.dirname(node),
                                                 "/usr/local/bin", "/usr/bin", "/bin"])
            path = os.path.join(daemon.cfg, "phone.env")
            with open(path, "w") as fh:
                fh.write(f"SERVER_PORT={port}\n")
            os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)
        daemon.start()
        try:
            await daemon.wait_ready()
            await run(daemon, args, port)
        except Exception as error:
            import traceback
            traceback.print_exc()
            ok(False, f"smoke raised {type(error).__name__}: {error}")
        return finish(daemon, args.keep)

    raise SystemExit(asyncio.run(main()))
