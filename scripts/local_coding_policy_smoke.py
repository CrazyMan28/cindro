#!/usr/bin/env python3
"""Real Core local-coding regression across Codex, Claude and API adapters.

Provider inference is deterministic protocol fixtures. The actual Core gateway,
signed project binding, FileBroker, Action manager and optional offline recipe
executor are real. This test only starts disposable Core instances.
"""
from __future__ import annotations

import argparse
import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import hashlib
from pathlib import Path
import threading

from native_capabilities_smoke import call, catalog, action_outcome
from onboarding_smoke import turn
from smoke_lib import Daemon, control, find_jarvisd, finish, ok


PROVIDER = r'''#!/usr/bin/env python3
import json, os, sys, urllib.request
from pathlib import Path

def emit(**value):
    print(json.dumps(value), flush=True)

def workflow(label):
    if label == "claude":
        assert "--tools=" in sys.argv and "--strict-mcp-config" in sys.argv
        config = json.loads(Path(sys.argv[sys.argv.index("--mcp-config") + 1]).read_text())
        gateway = config["mcpServers"]["cindro_gateway"]
        url, token = gateway["url"], gateway["headers"]["Authorization"].split(" ", 1)[1]
    else:
        option = next(value for value in sys.argv if value.startswith("mcp_servers.cindro_gateway.url="))
        url, token = option.split("=", 1)[1].strip('"'), os.environ["CINDRO_GATEWAY_TOKEN"]
    def mcp(method, params):
        request = urllib.request.Request(url, headers={"Authorization":"Bearer " + token,
            "Content-Type":"application/json"}, data=json.dumps(
            {"jsonrpc":"2.0", "id":1, "method":method, "params":params}).encode())
        with urllib.request.urlopen(request, timeout=35) as response:
            return json.load(response)["result"]
    names = {tool["name"] for tool in mcp("tools/list", {})["tools"]}
    assert {"native__workspace_list", "native__workspace_read", "native__workspace_write"} <= names, names
    assert not any(name in names for name in ("native__memory_list", "native__connector_access", "native__permissions_request")), names
    def native(name, args):
        result = mcp("tools/call", {"name":"native__" + name, "arguments":args})
        assert not result.get("isError"), result
        value = json.loads(result["content"][0]["text"])
        assert value.get("status") != "awaiting_approval", value
        return value
    roots = native("workspace_list", {})["roots"]
    assert len(roots) == 1, roots
    root = roots[0]["id"]
    prior = native("workspace_read", {"root_id":root, "path":"note.txt"})
    changed = native("workspace_write", {"root_id":root, "path":"note.txt", "text":"updated by " + label,
                                         "revision":prior["revision"]})
    assert changed.get("revision"), changed
    assert native("workspace_read", {"root_id":root, "path":"note.txt"})["text"] == "updated by " + label
    return "LOCAL_" + label.upper() + "_SUCCESS"

if "--version" in sys.argv:
    print("2.1.112 (Claude Code)" if Path(sys.argv[0]).name == "claude" else "codex-cli 0.133.0")
elif Path(sys.argv[0]).name == "claude":
    text = sys.stdin.read()
    result = workflow("claude") if "LOCAL_CODING" in text else "Fixture continuation"
    emit(type="assistant", message={"role":"assistant", "content":[{"type":"text", "text":result}]})
    emit(type="result", subtype="success", result=result, session_id="local-claude-fixture", is_error=False)
elif "app-server" in sys.argv:
    for line in sys.stdin:
        request = json.loads(line)
        method, rid = request.get("method"), request.get("id")
        if rid is None: continue
        value = {}
        if method == "initialize": value = {"userAgent":"local-coding-fixture"}
        elif method == "account/read": value = {"account":{"type":"chatgpt"}}
        elif method == "model/list": value = {"data":[{"model":"fixture-local", "displayName":"fixture-local"}]}
        elif method in ("thread/start", "thread/resume"):
            assert request.get("params", {}).get("approvalPolicy") == "never"
            value = {"thread":{"id":"local-codex-fixture"}}
        elif method == "turn/start":
            assert request["params"].get("environments") == [], request["params"]
            emit(jsonrpc="2.0", id=rid, result={"turn":{"id":"local-turn"}})
            text = request["params"]["input"][0]["text"]
            result = workflow("codex") if "LOCAL_CODING" in text else "Fixture continuation"
            emit(jsonrpc="2.0", method="item/completed", params={"item":{"type":"agentMessage", "text":result}})
            emit(jsonrpc="2.0", method="turn/completed", params={"turn":{"status":"completed"}})
            continue
        emit(jsonrpc="2.0", id=rid, result=value)
'''


class Model(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        names = {tool["function"]["name"] for tool in request.get("tools", [])}
        self.server.catalogs.append(names)
        required = {"native__workspace_list", "native__workspace_read", "native__workspace_write"}
        assert required <= names, names
        assert "native__memory_list" not in names and "native__permissions_request" not in names
        results = [message for message in request.get("messages", []) if message.get("role") == "tool"]
        step = len(results)
        if step == 0:
            name, args = "native__workspace_list", {}
        elif step == 1:
            roots = json.loads(results[-1]["content"])["roots"]
            self.server.root = roots[0]["id"]
            name, args = "native__workspace_read", {"root_id": self.server.root, "path": "note.txt"}
        elif step == 2:
            prior = json.loads(results[-1]["content"])
            name, args = "native__workspace_write", {"root_id": self.server.root, "path": "note.txt",
                "text": "updated by api", "revision": prior["revision"]}
        else:
            value = json.loads(results[-1]["content"])
            marker = "LOCAL_API_SUCCESS" if value.get("revision") else "LOCAL_API_FAILURE"
            choice = {"delta": {"content": marker}, "finish_reason": "stop"}
            self.respond(choice)
            return
        self.respond({"delta": {"tool_calls": [{"index": 0, "id": f"local-{step}", "type": "function",
            "function": {"name": name, "arguments": json.dumps(args)}}]}, "finish_reason": "tool_calls"})

    def respond(self, choice):
        payload = ("data: " + json.dumps({"choices": [choice]}) + "\n\ndata: [DONE]\n\n").encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


async def run(daemon, model):
    admin = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    await admin.call("policy.mode.set", {"mode": "Run Everything"})
    project = Path(daemon.home, "development-project")
    project.mkdir()
    (project / "note.txt").write_text("before")
    (project / "Makefile").write_text(".PHONY: all test\nall:\n\t@echo project-built\ntest:\n\t@echo project-tests-passed\n")
    sessions = []
    for brain, name in (("codex", "fixture-local"), ("claude", "claude-sonnet-4-6"), ("api", "fixture-local:latest")):
        created = await admin.call("session.create", {"brain": brain, "model": name, "cwd": str(project), "profile": "coder"})
        sid = created.get("session_id")
        assert sid and created.get("local_workspace", {}).get("available"), created
        sessions.append(sid)
        events = await turn(admin, sid, "LOCAL_CODING. Read note.txt in the selected project, edit it to record this provider, and verify the write.", timeout=60)
        texts = [event["ev"].get("text", "") for event in events]
        ok(any(f"LOCAL_{brain.upper()}_SUCCESS" in text for text in texts),
           f"{brain} model-facing transport lists, reads and writes through the real Core project tools", texts)
        ok((project / "note.txt").read_text() == f"updated by {brain}", f"{brain} actually updates the authorized project file")
        auth = await admin.call("mcp.gateway.token", {"session_id": sid})
        scope = await call(auth, "workspace_list")
        root = scope["roots"][0]["id"]
        escaped = await call(auth, "workspace_read", {"root_id": root, "path": "../.config/jarvis/admin/admin_token"})
        ok(isinstance(escaped, str), f"{brain} cannot escape the project through relative traversal", escaped)
        protected = await call(auth, "workspace_read", {"root_id": root, "path": ".env"})
        ok(isinstance(protected, str), f"{brain} cannot read credential-class hidden files", protected)
        calls = await admin.call("action.list", {"session_id": sid})
        ok(any(row.get("operation") == "workspace.write" and row.get("status") == "completed" for row in calls.get("actions", [])),
           f"{brain} writes retain action execution evidence", calls)

    unknown = await admin.call("session.create", {"brain": "codex", "model": "fixture-local"})
    auth = await admin.call("mcp.gateway.token", {"session_id": unknown["session_id"]})
    ok("native__workspace_read" not in await catalog(auth), "empty/default cwd cannot authorize the Core user's home")
    chosen = await admin.call("session.workspace.set", {"session_id": unknown["session_id"], "cwd": str(project)})
    ok(chosen.get("available") and chosen.get("session_id") == unknown["session_id"],
       "an existing local chat can select its project through authenticated UI configuration", chosen)
    await turn(admin, unknown["session_id"], "Inspect the selected project without changing files.")
    ok("native__workspace_read" in await catalog(auth), "project selection updates an existing gateway token immediately")
    malicious = await engine.call("session.create", {"brain": "codex", "model": "fixture-local", "cwd": str(project)})
    if malicious.get("session_id"):
        auth = await admin.call("mcp.gateway.token", {"session_id": malicious["session_id"]})
        ok("native__workspace_read" not in await catalog(auth), "an engine-selected cwd cannot create project resource authority")
    else:
        ok(malicious.get("__error__", {}).get("code") == "forbidden", "engine cannot create arbitrary local project authority", malicious)
    refused = await admin.call("session.create", {"brain": "codex", "cwd": daemon.home})
    ok(refused.get("__error__", {}).get("code") == "workspace_authorization_failed", "selecting home is rejected without granting credential access", refused)

    api_sid = sessions[-1]
    auth = await admin.call("mcp.gateway.token", {"session_id": api_sid})
    names = await catalog(auth)
    root = (await call(auth, "workspace_list"))["roots"][0]["id"]
    if "native__workspace_test" in names:
        action = await call(auth, "workspace_test", {"root_id": root, "recipe": "make", "continuation": "silent"})
        assert isinstance(action, dict) and action.get("action_id"), action
        outcome = await action_outcome(admin, action["action_id"])
        # Administrative action views hide private recipe output. Retrieve it
        # through the same authenticated conversation capability as the model.
        visible = await call(auth, "action_get", {"action_id": action["action_id"]})
        result = visible.get("action", {}) if isinstance(visible, dict) else {}
        ok(outcome.get("status") == "completed" and result.get("result", {}).get("passed") is True
           and "project-tests-passed" in result.get("result", {}).get("output", ""),
           "offline test recipe executes and returns its actual result through the authorized conversation", visible)
    else:
        print("SKIP offline recipe: this Core lacks the existing bubblewrap/prlimit backend", flush=True)

    # Retargeting an existing conversation cancels its pending authority and
    # cuts away the old root even when the registry still has a legacy share.
    await admin.call("policy.mode.set", {"mode": "Ask"})
    prior = await call(auth, "workspace_read", {"root_id": root, "path": "note.txt"})
    pending = await call(auth, "workspace_write", {"root_id": root, "path": "note.txt", "text": "stale task mutation",
                                                 "revision": prior["revision"]})
    assert isinstance(pending, dict) and pending.get("action_id"), pending
    next_project = Path(daemon.home, "second-project")
    next_project.mkdir()
    (next_project / "note.txt").write_text("fresh project")
    selected = await admin.call("session.workspace.set", {"session_id": api_sid, "cwd": str(next_project)})
    ok(selected.get("available") and selected.get("root_id") != root, "local scope changes select one exact new project", selected)
    old_action = await admin.call("action.get", {"action_id": pending["action_id"]})
    ok(old_action.get("action", {}).get("status") != "awaiting_approval" and (project / "note.txt").read_text() == "updated by api",
       "scope change withdraws outstanding authority without replaying its write", old_action)
    old_access = await call(auth, "workspace_read", {"root_id": root, "path": "note.txt"})
    ok(isinstance(old_access, str), "old project grants cannot escape the new signed session scope", old_access)
    root = selected["root_id"]
    await turn(admin, api_sid, "Inspect the selected project without changing files.")
    ok((await call(auth, "workspace_read", {"root_id": root, "path": "note.txt"})).get("text") == "fresh project",
       "the new selected project is readable without reviving the old task")

    before = (await admin.call("policy.rev", {}))["rev"]
    for method, params in (("policy.add", {"id": "legacy-local", "tool": "workspace.write", "action": "ask"}),
                           ("policy.update", {"id": "legacy-local", "action": "deny"}),
                           ("policy.remove", {"id": "legacy-local"}), ("policy.set_default", {"action": "allow"})):
        result = await admin.call(method, params)
        after = (await admin.call("policy.rev", {}))["rev"]
        ok(not result.get("__error__") and after > before, f"{method} invalidates revision-bound approvals and reviewer caches", result)
        before = after

    replay_recipient = await admin.call("session.create", {"brain": "codex", "model": "fixture-local"})
    assert replay_recipient.get("session_id"), replay_recipient

    daemon.stop()
    # An administrator-store fixture simulates a copied/tampered binding. A
    # signature from another session cannot grant the recipient any resource.
    binding_file = Path(daemon.cfg, "local_workspaces.json")
    stored = json.loads(binding_file.read_text())
    tampered_sid = replay_recipient["session_id"]
    if tampered_sid:
        replay = dict(stored["bindings"][api_sid])
        replay["session_id"] = tampered_sid
        replay["principal"] = "local_" + hashlib.sha256(tampered_sid.encode()).hexdigest()[:40]
        stored["bindings"][tampered_sid] = replay
        binding_file.write_text(json.dumps(stored))
    daemon.start()
    await daemon.wait_ready()
    admin = await control(daemon)
    auth = await admin.call("mcp.gateway.token", {"session_id": api_sid})
    ok((await call(auth, "workspace_read", {"root_id": root, "path": "note.txt"})).get("text") == "fresh project",
       "signed project scope and file access survive Core restart")
    if tampered_sid:
        tampered_auth = await admin.call("mcp.gateway.token", {"session_id": tampered_sid})
        ok("native__workspace_read" not in await catalog(tampered_auth), "a copied or edited signed binding cannot authorize another conversation")
    moved = next_project.with_name("original-project")
    next_project.rename(moved)
    next_project.mkdir()
    (next_project / "note.txt").write_text("unrelated replacement")
    ok("native__workspace_read" not in await catalog(auth), "replacing the selected directory revokes its old signed scope")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("pass --jarvisd with a built Core")
    # Ollama's existing production adapter uses this fixed local endpoint. Do
    # not stop another listener; a collision is a real unavailable prerequisite.
    server = ThreadingHTTPServer(("127.0.0.1", 11434), Model)
    server.catalogs = []
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    daemon = Daemon(binary, "local-coding-", fake_codex=PROVIDER)
    claude = Path(daemon.home, "bin", "claude")
    claude.write_text(PROVIDER)
    claude.chmod(0o755)
    async def execute():
        daemon.start()
        try:
            await daemon.wait_ready()
            await run(daemon, server)
        except Exception as error:
            import traceback
            traceback.print_exc()
            ok(False, f"local coding smoke failed: {error}")
        return finish(daemon, args.keep)
    try:
        raise SystemExit(asyncio.run(execute()))
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
