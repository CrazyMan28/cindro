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
PLAN mode, whose mode clause names the planning tools), a specialist on a
Claude brain, the executive with "let Cindro use the computer" on (classic
and talker), executive onboarding (setup), and, with the phone server built, the phone agent that
answers a call and the talker it hands off to.

Every turn is checked against the tool names seen anywhere in the run (all
turns are collected first). A last probe adds a user MCP server and asserts
one turn lists it once: building the prompt never probes upstream servers.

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
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import websockets

from chat_widgets_smoke import mcp
from scripted_codex import FAKE_CLAUDE, FAKE_CODEX, read_log, session_of
from smoke_lib import REPO, Daemon, control, find_jarvisd, finish, free_port, idle, ok, until, wait_for

PHONE_SERVER = os.path.join(REPO, "phone", "server")

NAMESPACED = re.compile(r"(?<![\w.])([a-z][a-z0-9]*(?:_[a-z0-9]+)*__(?:\*|[a-z0-9]+(?:_[a-z0-9]+)*\*?))")
SNAKE = re.compile(r"(?<![\w.$/-])([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?![\w.]*[/=])")
CALLED = re.compile(r"\b(?:call|CALL|calls|calling)\s+`?([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`?(?=[\s,.;:)(`]|$)"
                    r"|\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\(")


ALL_TOOL_SERVERS = (("computer-use", "computer_use_mcp"), ("windows", "engine"),
                    ("outpost-mcp", "outpost_mcp"), ("proxmox-mcp", "proxmox_mcp"))


def engine_tool_names(servers=ALL_TOOL_SERVERS) -> set[str]:
    """Every tool Cindro's Python tool servers register (@mcp.tool): by
    default the computer-use and Windows engines, outpost-mcp and proxmox-mcp."""
    names: set[str] = set()
    files = []
    for pattern in servers:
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
    """Collects each session kind's logged turn, then checks them all against
    the universe of every tool name seen anywhere in the run, so an early
    kind (setup, the classic executive) is held to the same set of known
    names as the last one."""

    def __init__(self, universe: set[str], engine: set[str]):
        self.universe = set(universe)
        self.engine = set(engine)
        self.turns: list[tuple[str, dict]] = []
        self.mismatches: list[tuple[str, str, str]] = []
        self.kinds: list[str] = []

    def check(self, kind: str, entry: dict | None):
        if not ok(entry is not None, f"{kind}: a turn reached the provider"):
            return
        tools = entry.get("tools")
        if not ok(isinstance(tools, list), f"{kind}: the provider could read the session's tools/list", tools):
            return
        self.universe |= {t["name"] for t in tools}
        self.turns.append((kind, entry))

    def verify(self):
        for kind, entry in self.turns:
            names = {t["name"] for t in entry["tools"]}
            prompt = turn_text(entry)
            texts = {"prompt": prompt}
            for t in entry["tools"]:
                texts["description of " + t["name"]] = t.get("description", "")
            # A computer-use session's model also gets its engine's tools
            # straight from the engine (not through the gateway): the
            # co-work guide may name those, and only those.
            guided = "[Cindro co-work" in prompt or "[Cindro computer-use" in prompt
            missing = []
            for where, text in texts.items():
                for name in sorted(mentions(text, self.universe)):
                    if satisfied(name, names) or (guided and where == "prompt" and name in self.engine):
                        continue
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


class CountingUpstream(BaseHTTPRequestHandler):
    """A user MCP server that counts how often Cindro lists its tools."""
    lists = 0

    def log_message(self, *_):
        pass

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if request.get("id") is None:
            self.send_response(202)
            self.end_headers()
            return
        method = request.get("method")
        if method == "tools/list":
            CountingUpstream.lists += 1
            result = {"tools": [{"name": "lookup", "description": "Look a word up.",
                                 "inputSchema": {"type": "object"}}]}
        elif method == "initialize":
            result = {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}}, "serverInfo": {"name": "probe"}}
        else:
            result = {"content": [{"type": "text", "text": "ok"}]}
        body = json.dumps({"jsonrpc": "2.0", "id": request["id"], "result": result}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


async def upstream_probe(d, desktop, sid):
    server = ThreadingHTTPServer(("127.0.0.1", free_port()), CountingUpstream)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        added = await desktop.call("mcp.add", {"name": "probe", "transport": "http", "approve": True,
                                               "endpoint": f"http://127.0.0.1:{server.server_port}/mcp"})
        if not ok("__error__" not in added, "a user MCP server is added", added):
            return
        await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "classic"})
        await idle(desktop, sid)
        await say(d, desktop, sid, "Warm up.")
        before_lists, before_turns = CountingUpstream.lists, len(read_log(d.home))
        entry = await say(d, desktop, sid, "Look something up for me.")
        turns = len(read_log(d.home)) - before_turns
        listed = any(t["name"].startswith("probe__") for t in (entry or {}).get("tools") or [])
        ok(listed, "the classic executive's catalog lists the user server's tools", (entry or {}).get("tools"))
        ok(turns == 1 and CountingUpstream.lists - before_lists == 1,
           "one turn lists the user server once (the provider's own tools/list; prompt building never probes it)",
           f"{turns} turn(s), {CountingUpstream.lists - before_lists} upstream listing(s)")
    finally:
        await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "talker"})
        server.shutdown()


async def run(d: Daemon, args, phone_port: int | None):
    checker = Checker(engine_tool_names(), engine_tool_names((ALL_TOOL_SERVERS[0],)))
    desktop = await control(d)
    try:
        if args.role == "server":
            await onboarding(d, desktop, checker)

        # --- the executive: classic, then talker
        await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "classic"})
        sid = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        await idle(desktop, sid)
        entry = await say(d, desktop, sid, "What can you do for me today?")
        checker.check("executive chat (classic)", entry)
        # The text-line card format belongs to setup; a chat that never ran
        # setup is never told about it.
        ok("CINDRO_CARD" not in json.dumps((entry or {}).get("instructions", {})) + (entry or {}).get("input", ""),
           "executive chat (classic): the setup card format is not named outside setup")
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
            entry = await say(d, desktop, psid, "Plan my week.")
            checker.check("PLAN mode: specialist (talker)", entry)
            # A talker has no plan tools and no Settings button: its mode
            # clause says what to do next instead of sending the user away.
            text = turn_text(entry or {})
            ok("change modes in Settings" not in text and "nothing changes until" in text,
               "PLAN mode: the talker's mode clause gives a next step, not a pointer to Settings",
               text[text.find("PLAN"):][:400])
            await desktop.call("bots.architecture.set", {"id": pid, "architecture": "classic"})
            checker.check("PLAN mode: specialist (classic)", await say(d, desktop, psid, "And as classic?"))
        await desktop.call("settings.set", {"patch": {"agent_mode": "coworker"}})

        # --- a Claude-brain session (classic specialist): the same gating
        # reaches the system prompt Claude is given. Laptop role only: a
        # server's Claude runs sandboxed behind its own setup-token sign-in;
        # the prompt it gets is built by the same code.
        hired = {}
        if args.role != "server":
            hired = await desktop.call("bots.hire", {"bot": {"name": "Quill", "identity": {
                "name": "Quill", "colour": "#9ccfd8", "personality": "Precise"}}})
        qid = hired.get("bot", {}).get("id", "")
        if args.role != "server" and ok(qid.startswith("b_"), "a specialist is hired for the Claude brain", hired):
            await desktop.call("bots.architecture.set", {"id": qid, "architecture": "classic"})
            qsid = (await desktop.call("bots.standing", {"id": qid}))["session_id"]
            await idle(desktop, qsid)
            switched = await desktop.call("session.switch_brain", {"session_id": qsid, "brain": "claude"})
            if ok(switched.get("ok"), "the specialist's chat runs on a Claude brain", switched):
                entry = await say(d, desktop, qsid, "Hello from Claude?")
                ok(entry is not None and entry.get("brain") == "claude", "the turn reached the Claude CLI",
                   (entry or {}).get("brain"))
                checker.check("specialist chat (classic, Claude brain)", entry)

        # --- "let Cindro use the computer": a computer-use executive, classic
        # and talker. Where a private desktop comes up, its first turn carries
        # the co-work guide, which may name only tools the session has (its
        # gateway catalog, plus the engine's own tools).
        await desktop.call("settings.set", {"patch": {"let_jarvis_use_computer": True}})
        await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "classic"})
        await idle(desktop, sid)
        checker.check("executive with computer use (classic)", await say(d, desktop, sid, "Open my calendar."))
        await desktop.call("bots.architecture.set", {"id": "exec", "architecture": "talker"})
        checker.check("executive with computer use (talker)", await say(d, desktop, sid, "And as a talker?"))
        await desktop.call("settings.set", {"patch": {"let_jarvis_use_computer": False}})

        # --- prompt building never probes upstream MCP servers: a turn lists
        # a user server only for the provider's own tools/list.
        await upstream_probe(d, desktop, sid)

        if phone_port:
            await idle(desktop, sid)
            await phone_agent(d, desktop, checker, phone_port)
        elif args.require_phone:
            ok(False, "the phone server is built (phone/server: npm ci && npm run build)")

        checker.verify()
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
            port = free_port()
            env.update({"JARVIS_PHONE_SERVER_DIR": PHONE_SERVER, "MISTRAL_REAL_AUDIO": "false",
                        "LD_LIBRARY_PATH": os.environ.get("LD_LIBRARY_PATH", "")})
        daemon = Daemon(binary, "cindro-prompts-", fake_codex=FAKE_CODEX, extra_env=env)
        claude = os.path.join(daemon.home, "bin", "claude")
        with open(claude, "w") as fh:
            fh.write(FAKE_CLAUDE)
        os.chmod(claude, 0o755)
        os.makedirs(os.path.join(daemon.home, ".claude"), exist_ok=True)
        with open(os.path.join(daemon.home, ".claude", ".claude.json"), "w") as fh:
            json.dump({"oauthAccount": {"accountUuid": "fixture"}}, fh)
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
