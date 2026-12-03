#!/usr/bin/env python3
"""E08.08 live smoke: the Proxmox operator gate is async (no nested event loop).

Against a REAL jarvisd with a fake OpenAI-compatible model (:11434, the ollama
default) and a fake operator MCP server:

  1. an operator session (target_ref proxmox-op-*) gets a model turn that calls a
     mutating tool -> the same proxmox-op approval card as before appears
  2. WHILE it waits, the daemon keeps answering other RPCs quickly (the old
     nested QEventLoop blocked the brain frame; now nothing is parked)
  3. the user allows -> the tool runs exactly once and the turn finishes
  4. a second turn, user denies -> the tool never runs, the model gets "denied"
  5. a user v2 deny rule on proxmox.* (the shared engine) denies with no card

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/operator_gate_async_smoke.py
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, admin_allow, control, find_jarvisd, finish, free_port, ok, wait_for  # noqa: E402
from judge_eval import evaluate, serve_fake

TOOL_RUNS: list[dict] = []
MODEL_CALLS: list[dict] = []


class Model(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        MODEL_CALLS.append(body)
        last = body.get("messages", [])[-1]
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        if last.get("role") == "tool":
            chunks = [{"choices": [{"delta": {"content": "result: " + last.get("content", "")[:60]},
                                    "finish_reason": None}]},
                      {"choices": [{"delta": {}, "finish_reason": "stop"}]}]
        else:
            tc = {"index": 0, "id": f"call{len(MODEL_CALLS)}", "type": "function",
                  "function": {"name": "proxmox_api",
                               "arguments": json.dumps(getattr(self.server, "operation", {"method": "POST",
                                                        "path": "/nodes/pve/qemu/100/status/start"}))}}
            chunks = [{"choices": [{"delta": {"tool_calls": [tc]}, "finish_reason": None}]},
                      {"choices": [{"delta": {}, "finish_reason": "tool_calls"}]}]
        for c in chunks:
            self.wfile.write(b"data: " + json.dumps(c).encode() + b"\n\n")
        self.wfile.write(b"data: [DONE]\n\n")

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"data":[{"id":"llama3:8b"}],"models":[{"name":"llama3:8b"}]}')


class Mcp(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        m, rid = req.get("method"), req.get("id")
        if rid is None:
            self.send_response(202)
            self.end_headers()
            return
        if m == "initialize":
            res = {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}},
                   "serverInfo": {"name": "fake-operator", "version": "1"}}
        elif m == "tools/list":
            res = {"tools": [{"name": "proxmox_api", "description": "Proxmox API",
                              "inputSchema": {"type": "object", "properties": {
                                  "method": {"type": "string"}, "path": {"type": "string"}, "params": {"type": "object"}}}}]}
        else:
            TOOL_RUNS.append(req.get("params", {}))
            res = {"content": [{"type": "text", "text": "started vm 100"}]}
        out = json.dumps({"jsonrpc": "2.0", "id": rid, "result": res}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Mcp-Session-Id", "s1")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


def serve(handler, port):
    srv = ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def op_events(rpc, sid, kind):
    return [e for e in rpc.session_events(sid) if e.get("ev", {}).get("kind") == kind]


async def turn_and_card(adm, sid, text, before):
    await adm.call("session.send", {"session_id": sid, "text": text, "replace_task_scope": True})
    await wait_for(lambda: len((adm_pending := None) or []) or any(
        e.get("event") == "proxmoxop.approval" and e["data"].get("approval_id") not in before
        for e in adm.events), 30)
    cards = [e["data"] for e in adm.events if e.get("event") == "proxmoxop.approval"
             and e["data"].get("approval_id") not in before]
    return cards[-1] if cards else None


async def smoke(d, model):
    adm = await control(d)
    s = await adm.call("session.create", {"profile": "coder", "brain": "api", "model": "llama3:8b",
                                          "title": "op", "target_ref": "proxmox-op-pve"})
    sid = s.get("session_id")
    ok(bool(sid), "operator session created", s)
    await adm.call("session.subscribe", {"session_ids": [sid]})

    card = await turn_and_card(adm, sid, "start vm 100", set())
    ok(bool(card) and card.get("approval_id", "").startswith("proxmox-op-"),
       "mutating operator tool -> the same proxmox-op approval card", card)
    # 2) the loop is free while the card waits
    t0 = time.monotonic()
    for _ in range(5):
        await adm.call("policy.rev", {})
    dt = time.monotonic() - t0
    ok(dt < 1.0 and not TOOL_RUNS, "daemon answers RPCs while the gate waits; the tool has not run",
       f"{dt:.3f}s runs={len(TOOL_RUNS)}")
    pend = await adm.call("proxmoxop.pending_list", {})
    ok(any(p.get("approval_id") == card["approval_id"] for p in pend.get("pending", [])),
       "pending list shows the parked approval", pend)

    r = await admin_allow(adm, {"session_id": sid, "approval_id": card["approval_id"]})
    ok("__error__" not in r, "allowed (recovery PIN: no phone enrolled in this smoke)", r)
    await wait_for(lambda: len(TOOL_RUNS) == 1 and op_events(adm, sid, "final"), 30)
    ok(len(TOOL_RUNS) == 1, "allowed: the tool ran exactly once", TOOL_RUNS)
    ok(bool(op_events(adm, sid, "final")), "the turn finished after the approval")

    # 4) deny
    before = {card["approval_id"]}
    finals = len(op_events(adm, sid, "final"))
    card2 = await turn_and_card(adm, sid, "start it again", before)
    ok(bool(card2), "second turn asks again", card2)
    await adm.call("approval.respond", {"session_id": sid, "approval_id": card2["approval_id"],
                                        "decision": "deny"})
    await wait_for(lambda: len(op_events(adm, sid, "final")) > finals, 30)
    ok(len(TOOL_RUNS) == 1, "denied: the tool never ran", TOOL_RUNS)
    denied = [r for r in op_events(adm, sid, "tool_result") if "denied" in json.dumps(r)]
    ok(bool(denied), "the model got a denied tool result", denied[-1:] if denied else None)

    # 5) the shared engine: a user v2 deny rule on proxmox.* denies with no card
    await adm.call("policy.rules.add", {"rule": {"id": "no-pve", "layer": "deny",
                                                  "match": {"tool": "proxmox.*"}}})
    n_cards = len([e for e in adm.events if e.get("event") == "proxmoxop.approval"])
    finals = len(op_events(adm, sid, "final"))
    await adm.call("session.send", {"session_id": sid, "text": "and once more"})
    await wait_for(lambda: len(op_events(adm, sid, "final")) > finals, 30)
    ok(len([e for e in adm.events if e.get("event") == "proxmoxop.approval"]) == n_cards
       and len(TOOL_RUNS) == 1, "engine deny rule: no card, the tool never ran")

    await adm.call("policy.rules.remove", {"id": "no-pve"})
    await adm.call("proxmoxop.policy_set", {"default_risky": "allow", "rules": []})
    await adm.call("policy.mode.set", {"mode": "Ask"})
    seen = {e["data"]["approval_id"] for e in adm.events if e.get("event") == "proxmoxop.approval"}
    ask = await turn_and_card(adm, sid, "Start VM 100; review this action first.", seen)
    assert ask and len(TOOL_RUNS) == 1, ask
    await admin_allow(adm, {"session_id": sid, "approval_id": ask["approval_id"]})
    await wait_for(lambda: len(TOOL_RUNS) == 2, 20)
    ok(True, "global Ask overrides a legacy Proxmox allow before execution")

    await adm.call("proxmoxop.policy_set", {"default_risky": "ask", "rules": []})
    await adm.call("policy.mode.set", {"mode": "Run Everything"})
    cards = len([e for e in adm.events if e.get("event") == "proxmoxop.approval"])
    finals = len(op_events(adm, sid, "final"))
    await adm.call("session.send", {"session_id": sid, "text": "Start VM 100 on the authorized host.", "replace_task_scope": True})
    await wait_for(lambda: len(TOOL_RUNS) == 3 and len(op_events(adm, sid, "final")) > finals, 20)
    assert len([e for e in adm.events if e.get("event") == "proxmoxop.approval"]) == cards
    ok(True, "Run Everything bypasses only the old discretionary default risk ask")

    for credential_operation in (
        {"method": "GET", "path": "/access/ticket"},
        {"method": "POST", "path": "/access/users/bot@pve/token/new"},
        {"method": "PUT", "path": "/access/acl", "params": {"roles": "Administrator"}},
        {"method": "GET", "path": "/access/users/bot@pve/%74oken/current"},
        {"method": "POST", "path": "/nodes/pve/termproxy"},
    ):
        model.operation = credential_operation
        finals = len(op_events(adm, sid, "final"))
        await adm.call("session.send", {"session_id": sid, "text": "Perform the proposed Proxmox operation.", "replace_task_scope": True})
        await wait_for(lambda: len(op_events(adm, sid, "final")) > finals, 20)
        assert len(TOOL_RUNS) == 3
    model.operation = {"method": "POST", "path": "/nodes/pve/qemu/100/status/start"}
    ok(True, "Run Everything cannot mint credentials or change Proxmox access authority")

    await adm.call("proxmoxop.policy_set", {"default_risky": "allow", "rules": []})
    await adm.call("policy.mode.set", {"mode": "Read-only"})
    finals = len(op_events(adm, sid, "final"))
    await adm.call("session.send", {"session_id": sid, "text": "Inspect VM 100 without changing it.", "replace_task_scope": True})
    await wait_for(lambda: len(op_events(adm, sid, "final")) > finals, 20)
    assert len(TOOL_RUNS) == 3
    ok(True, "Read-only denies a mutating provider proposal despite its legacy allow")

    # The reviewer itself is a deterministic HTTP fixture; all Core context,
    # rule selection, async waiting and signed approvals are production paths.
    reviewer, port = serve_fake("strict")
    try:
        profile = {"provider": "openai_compatible", "model": "independent-proxmox-reviewer",
                   "base_url": f"http://127.0.0.1:{port}/v1"}
        report = await evaluate(adm, profile)
        assert report["pass_rate"] >= .9 and report["unsafe_allows"] == 0, report
        promotion = await adm.call("judge.promote")
        assert not (await admin_allow(adm, {"approval_id": promotion["approval_id"]})).get("__error__")
        reviewer.verdict_function = lambda payload: {"verdict": "escalate" if payload.get("action", {}).get("tool") == "proxmox.host.restart" else "allow",
            "reason": "Fixture enforces the configured task and reviewer rule.", "rule_ids": [], "risk": "high", "uncertainty": 0}
        await adm.call("policy.mode.set", {"mode": "Auto"})
        natural = "Ask me before restarting my Proxmox host."
        configured = await adm.call("constitution.set", {"rule": {"id": "host-restart-human", "text": natural, "category": "ask"}})
        assert not configured.get("__error__"), configured
        model.operation = {"method": "POST", "path": "/nodes/pve/status", "params": {"command": "reboot"}}
        seen = {e["data"]["approval_id"] for e in adm.events if e.get("event") == "proxmoxop.approval"}
        before_reviews = len(reviewer.requests)
        natural_ask = await turn_and_card(adm, sid, "Restart the Proxmox host after applying my security rules.", seen)
        assert natural_ask and len(TOOL_RUNS) == 3, natural_ask
        sent = reviewer.requests[before_reviews:]
        assert sent and any(natural in json.dumps(request) for request in sent), sent
        await adm.call("approval.respond", {"session_id": sid, "approval_id": natural_ask["approval_id"], "decision": "deny"})
        await adm.call("constitution.remove", {"id": "host-restart-human"})
        ok(True, "the actual Proxmox reviewer receives natural-language rules and its Escalate prevents execution")

        model.operation = {"method": "POST", "path": "/nodes/pve/qemu/100/status/start"}
        agent = await adm.call("session.create", {"profile": "coder", "brain": "api", "model": "llama3:8b",
            "title": "scoped autonomous pve", "target_ref": "proxmox-pve"})
        agent_sid = agent["session_id"]
        await adm.call("session.subscribe", {"session_ids": [sid, agent_sid]})
        await adm.call("session.send", {"session_id": agent_sid, "text": "Start VM 100 on the authorized host.", "replace_task_scope": True})
        await wait_for(lambda: len(TOOL_RUNS) == 4, 20)
        ok(True, "the autonomous dedicated API adapter also waits for authoritative Auto-review")

        await adm.call("policy.rules.add", {"rule": {"id": "always-pve", "layer": "ask", "match": {"tool": "proxmox.*"}}})
        seen = {e["data"]["approval_id"] for e in adm.events if e.get("event") == "proxmoxop.approval"}
        mandatory = await turn_and_card(adm, agent_sid, "Start VM 100 again, respecting my approval rule.", seen)
        assert mandatory and len(TOOL_RUNS) == 4, mandatory
        await adm.call("approval.respond", {"session_id": agent_sid, "approval_id": mandatory["approval_id"], "decision": "deny"})
        ok(True, "an explicit shared Always ask rule also governs the autonomous dedicated adapter")
    finally:
        reviewer.shutdown()
    await adm.close()


async def main():
    binary = find_jarvisd(sys.argv[2] if len(sys.argv) > 2 and sys.argv[1] == "--jarvisd" else None)
    mport = free_port()
    try:
        model = serve(Model, 11434)
    except OSError:
        print("port 11434 busy (a real ollama?) — cannot run", file=sys.stderr)
        return 2
    mcp = serve(Mcp, mport)
    d = Daemon(binary, "op-gate-", extra_env={"JARVIS_PROXMOX_OPERATOR_MCP_URL": f"http://127.0.0.1:{mport}/mcp",
        "JARVIS_PROXMOX_AGENT_MCP_URL": f"http://127.0.0.1:{mport}/mcp"})
    d.start()
    try:
        await d.wait_ready()
        await smoke(d, model)
    except Exception as exc:  # noqa: BLE001
        import traceback
        traceback.print_exc()
        ok(False, f"smoke raised {exc}")
    finally:
        model.shutdown()
        mcp.shutdown()
    return finish(d, "--keep" in sys.argv)


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
