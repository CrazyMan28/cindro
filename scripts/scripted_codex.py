"""A scripted, logging Codex app-server stand-in for the live jarvisd smokes.

Used by no_raw_markers_smoke.py and prompt_catalog_smoke.py. Every Cindro
session runs its own `codex app-server` process, configured with the
session's MCP gateway (`-c mcp_servers.cindro_gateway.url=...` plus the
CINDRO_GATEWAY_TOKEN env var). At each turn/start this fixture:

  * asks that gateway for tools/list, exactly as the real provider would, so
    the log holds the tool catalog (names and descriptions) the model saw;
  * logs the thread instructions in force (thread/start params) and the turn
    input to $HOME/.codex_log (JSON lines, one per turn);
  * answers with the reply of the first rule in $HOME/.codex_replies.json
    ([[needle, reply], ...]) whose needle is in the turn input, else
    "reply <n>"; the reply streams as 5-character deltas before the final item.

Import FAKE_CODEX for smoke_lib.Daemon(fake_codex=...), then read_log(home).
FAKE_CLAUDE is the same for a Claude-brain session (`claude -p`, one process
per turn, the gateway in its --mcp-config): install it as $HOME/bin/claude.
Its log entries carry the appended system prompt as instructions.
"""
from __future__ import annotations

import glob
import json
import os
import shlex

from smoke_lib import FAKE_CODEX_LEGACY_ECHO

APP_SERVER = r'''import fcntl
import json
import os
from pathlib import Path
import sys
import threading
import urllib.request

HOME = Path(os.environ["HOME"])
output_lock = threading.Lock()
state_lock = threading.Lock()
active = None
thread_id = "fake-thread-1"
thread_params = {}

def emit(**message):
    with output_lock:
        print(json.dumps(dict(jsonrpc="2.0", **message)), flush=True)

def locked_append(path, line):
    with open(path, "a") as fh:
        fcntl.flock(fh, fcntl.LOCK_EX)
        fh.write(line + "\n")

def next_turn():
    with (HOME / ".codex_turns").open("a+") as counter:
        fcntl.flock(counter, fcntl.LOCK_EX)
        counter.seek(0)
        number = int(counter.read().strip() or "0") + 1
        counter.seek(0)
        counter.truncate()
        counter.write(str(number) + "\n")
        counter.flush()
        return number

def gateway():
    url = ""
    for arg in sys.argv:
        if arg.startswith("mcp_servers.cindro_gateway.url="):
            url = arg.split("=", 1)[1].strip('"')
    return url, os.environ.get("CINDRO_GATEWAY_TOKEN", "")

def gateway_tools():
    url, token = gateway()
    if not url or not token:
        return None
    def call(method, params):
        request = urllib.request.Request(url, data=json.dumps(
            {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=20) as reply:
            return json.load(reply).get("result", {})
    try:
        call("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                            "clientInfo": {"name": "scripted-codex", "version": "1"}})
        tools = call("tools/list", {}).get("tools", [])
        return sorted(({"name": t["name"], "description": t.get("description", "")} for t in tools),
                      key=lambda t: t["name"])
    except Exception as error:
        return {"error": str(error)}

def reply_for(text, number):
    try:
        rules = json.loads((HOME / ".codex_replies.json").read_text())
    except Exception:
        rules = []
    for needle, reply in rules:
        if needle in text:
            return reply
    return f"reply {number}"

def complete(turn, number, stopped, text):
    global active
    if stopped.wait(float(os.environ.get("FAKE_CODEX_DELAY", "0.2"))):
        return
    with state_lock:
        if active != (turn, stopped) or stopped.is_set():
            return
        identity = {"threadId": thread_id, "turnId": turn}
        for i in range(0, len(text), 5):
            emit(method="item/agentMessage/delta", params={**identity, "delta": text[i:i + 5]})
        emit(method="item/completed", params={**identity, "item": {
            "id": f"m{number}", "type": "agentMessage", "text": text}})
        usage = {"inputTokens": 1, "outputTokens": 1, "cachedInputTokens": 0,
                 "reasoningOutputTokens": 0, "totalTokens": 2}
        emit(method="thread/tokenUsage/updated", params={**identity,
            "tokenUsage": {"last": usage, "total": usage}})
        emit(method="turn/completed", params={"threadId": thread_id,
            "turn": {"id": turn, "status": "completed"}})
        active = None

for line in sys.stdin:
    request = json.loads(line)
    method = request.get("method")
    rid = request.get("id")
    params = request.get("params") or {}
    if rid is None:
        continue
    if method == "initialize":
        emit(id=rid, result={"userAgent": "cindro-scripted-fixture"})
    elif method == "account/read":
        emit(id=rid, result={"account": {"type": "apiKey"}})
    elif method == "model/list":
        emit(id=rid, result={"data": [{"model": model, "displayName": model,
            "supportedReasoningEfforts": [{"reasoningEffort": effort}
                for effort in ("low", "medium", "high", "xhigh")]}
            for model in ("gpt-5.5", "gpt-5.4")]})
    elif method in ("thread/start", "thread/resume"):
        thread_id = params.get("threadId") or "fake-thread-1"
        thread_params = params
        emit(id=rid, result={"thread": {"id": thread_id}})
    elif method == "turn/start":
        text = "\n".join(item.get("text", "") for item in params.get("input", []) if isinstance(item, dict))
        with state_lock:
            if active:
                emit(id=rid, error={"code": -32000, "message": "A fixture turn is already active"})
                continue
            number = next_turn()
            turn = f"turn-{number}"
            stopped = threading.Event()
            active = (turn, stopped)
        # The catalog is read before the turn is acknowledged, like a provider
        # that refreshes its tool list for each turn.
        url, _ = gateway()
        locked_append(HOME / ".codex_log", json.dumps({
            "pid": os.getpid(), "turn": number, "gateway": url,
            "instructions": {k: v for k, v in thread_params.items()
                             if k in ("baseInstructions", "developerInstructions", "instructions")},
            "input": text, "tools": gateway_tools()}))
        emit(id=rid, result={"turn": {"id": turn, "status": "inProgress"}})
        emit(method="turn/started", params={"threadId": thread_id, "turn": {"id": turn}})
        threading.Thread(target=complete, args=(turn, number, stopped, reply_for(text, number)),
                         daemon=True).start()
    elif method == "turn/interrupt":
        with state_lock:
            emit(id=rid, result={})
            if active and params.get("turnId") == active[0]:
                turn, stopped = active
                active = None
                stopped.set()
                emit(method="turn/completed", params={"threadId": thread_id,
                    "turn": {"id": turn, "status": "interrupted"}})
    else:
        emit(id=rid, result={})
'''

FAKE_CODEX = FAKE_CODEX_LEGACY_ECHO.rsplit("exit 0", 1)[0] + (
    'case " $* " in *" app-server "*) exec python3 -u -c ' + shlex.quote(APP_SERVER) + ' "$@";; esac\nexit 0\n')

FAKE_CLAUDE = r'''#!/usr/bin/env python3
import fcntl
import json
import os
import sys
import urllib.request
from pathlib import Path

args = sys.argv[1:]
if "--version" in args:
    print("2.1.112")
    sys.exit(0)
HOME = Path(os.environ["HOME"])

def value(flag):
    return args[args.index(flag) + 1] if flag in args else ""

system = ""
if value("--append-system-prompt-file"):
    system = Path(value("--append-system-prompt-file")).read_text()
elif value("--append-system-prompt"):
    system = value("--append-system-prompt")
url, headers = "", {}
if value("--mcp-config"):
    server = json.loads(Path(value("--mcp-config")).read_text()).get("mcpServers", {}).get("cindro_gateway", {})
    url, headers = server.get("url", ""), server.get("headers", {})
text = sys.stdin.read()

def call(method, params):
    request = urllib.request.Request(url, data=json.dumps(
        {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
        headers={**headers, "Content-Type": "application/json"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=20) as reply:
        return json.load(reply).get("result", {})

tools = None
if url:
    try:
        call("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                            "clientInfo": {"name": "scripted-claude", "version": "1"}})
        tools = sorted(({"name": t["name"], "description": t.get("description", "")}
                        for t in call("tools/list", {}).get("tools", [])), key=lambda t: t["name"])
    except Exception as error:
        tools = {"error": str(error)}
with (HOME / ".codex_turns").open("a+") as counter:
    fcntl.flock(counter, fcntl.LOCK_EX)
    counter.seek(0)
    number = int(counter.read().strip() or "0") + 1
    counter.seek(0)
    counter.truncate()
    counter.write(str(number) + "\n")
with open(HOME / ".codex_log", "a") as log:
    fcntl.flock(log, fcntl.LOCK_EX)
    log.write(json.dumps({"pid": os.getpid(), "turn": number, "gateway": url, "brain": "claude",
                          "instructions": {"systemPrompt": system}, "input": text, "tools": tools}) + "\n")
reply = f"reply {number}"
print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": reply}]}}), flush=True)
print(json.dumps({"type": "result", "subtype": "success", "result": reply,
                  "usage": {"input_tokens": 1, "output_tokens": 1}}), flush=True)
'''


def set_replies(home: str, rules: list[tuple[str, str]]) -> None:
    """Script the fixture: the first needle found in a turn's input picks its reply."""
    path = os.path.join(home, ".codex_replies.json")
    with open(path + ".tmp", "w") as fh:
        json.dump([list(rule) for rule in rules], fh)
    os.replace(path + ".tmp", path)


def read_log(home: str) -> list[dict]:
    """Every logged turn: the daemon's HOME and, on a server, each sandboxed
    worker's own HOME (worker-sandboxes/<session>/state)."""
    paths = [os.path.join(home, ".codex_log")] + sorted(glob.glob(os.path.join(
        home, ".local", "share", "jarvis", "worker-sandboxes", "*", "state", ".codex_log")))
    entries: list[dict] = []
    for path in paths:
        try:
            with open(path) as fh:
                entries += [json.loads(line) for line in fh if line.strip()]
        except FileNotFoundError:
            pass
    return entries


def session_of(entry: dict) -> str:
    """The Cindro session a logged turn belongs to (the gateway URL names it)."""
    url = entry.get("gateway", "")
    return url.rstrip("/").rsplit("/", 1)[-1] if url else ""
