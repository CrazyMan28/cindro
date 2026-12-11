#!/usr/bin/env python3
"""Exercise a sandboxed Core worker, signed file actions and parent delivery."""
from __future__ import annotations

import argparse
import asyncio
import json
import re
from pathlib import Path

from native_capabilities_smoke import action_outcome, call, catalog, request
from onboarding_smoke import FIXTURE, history, start, turn, until
from smoke_lib import Daemon, approval_phone, control, finish, find_jarvisd, ok, pair_device


WORKER = r'''
import os
import time
import urllib.request

def worker_turn(prompt):
    auth = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
    url = auth.split("=", 1)[1].strip('"')
    headers = {"Authorization": "Bearer " + os.environ["CINDRO_GATEWAY_TOKEN"],
               "Content-Type": "application/json"}

    def mcp(method, params):
        request = urllib.request.Request(url, headers=headers, data=json.dumps(
            {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode())
        with urllib.request.urlopen(request, timeout=15) as reply:
            return json.load(reply)["result"]

    def native(name, args=None):
        reply = mcp("tools/call", {"name": "native__" + name, "arguments": args or {}})
        assert not reply.get("isError"), reply
        return json.loads(reply["content"][0]["text"])

    if "WORKER_CONCURRENT" in prompt:
        roots = native("workspace_list")["roots"]
        assert len(roots) == 1 and "broker-only marker" in json.dumps(
            native("workspace_read", {"root_id": roots[0]["id"], "path": "seed.txt"})), roots
        update = native("communicate", {"id": "concurrent", "kind": "discovery",
                        "text": "I found a detail worth sharing."})
        assert update["delivered"], update
        quiet = native("communicate", {"id": "quiet-progress", "kind": "progress", "text": "Routine progress."})
        assert quiet.get("suppressed") and not quiet.get("delivered"), quiet
        for i in range(5):
            assert native("communicate", {"id": "budget-" + str(i), "kind": "question" if i == 0 else "discovery", "text": "Fixture milestone " + str(i)})["delivered"]
        limited = mcp("tools/call", {"name": "native__communicate", "arguments":
                      {"id": "budget-overflow", "kind": "discovery", "text": "An extra fixture update."}})
        assert limited.get("isError") and "rate_limited" in json.dumps(limited), limited
        time.sleep(10)
        return "The independent worker finished its fixture task."

    if "action.completed" in prompt:
        response = "Worker resumed after its signed action."
    else:
        operation = "silent" if "WORKER_SILENT" in prompt else "wait"
        roots = native("workspace_list")["roots"]
        assert len(roots) == 1, roots
        worker_tools = {tool["name"] for tool in mcp("tools/list", {})["tools"]}
        assert worker_tools <= {"native__current_time", "native__time_now", "native__action_get", "native__action_list",
                                "native__action_cancel", "native__workspace_list", "native__workspace_files",
                                "native__workspace_read", "native__workspace_write", "native__communicate",
                                "native__enter_plan_mode", "native__exit_plan_mode", "native__plan_status",
                                "native__present_plan", "native__todo_write", "native__todo_read", "native__todo_clear"}, worker_tools
        update = {"id": "worker-progress-1", "kind": "discovery", "text": "I found a useful detail while working."}
        assert native("communicate", update)["delivered"]
        assert native("communicate", update)["duplicate"]
        assert mcp("tools/call", {"name": "native__communicate", "arguments":
                   {"id": "secret", "kind": "progress", "text": "API key: sk-live-12345678901234567890"}}).get("isError")
        assert mcp("tools/call", {"name": "native__communicate", "arguments":
                   {"id": "finished", "kind": "completion", "text": "Finished."}}).get("isError")
        assert "native__workspace_write" in worker_tools, worker_tools
        assert native("current_time")["unix_ms"] > 0
        assert not Path("seed.txt").exists(), "The assigned workspace was mounted into the provider"
        read = native("workspace_read", {"root_id": roots[0]["id"], "path": "seed.txt"})
        assert "broker-only marker" in json.dumps(read), read
        assert mcp("tools/call", {"name": "team__list_bots", "arguments": {}}).get("isError")
        path = "stop.txt" if "WORKER_STOP" in prompt else operation + ".txt"
        pending = native("workspace_write", {"root_id": roots[0]["id"], "path": path,
                         "text": "worker wrote with signed consent", "continuation": operation})
        assert pending["status"] == "awaiting_approval", pending
        response = "Worker file write requested."
    return response
'''

PARENT = r'''
        if "/worker-sandboxes/" in os.environ.get("CODEX_HOME", ""):
            response = worker_turn(actual)
        elif "worker.completed" in actual:
            payload = json.loads(actual.split("\n")[-1])
            response = "Worker event " + json.dumps(payload)
        elif "different idea" in actual:
            Path(os.environ["HOME"], "companion-parent-context").write_text(text)
        elif "START_BACKGROUND" in actual:
            assert "For substantial, separable work" in Path(os.environ["HOME"], "companion-parent-instructions").read_text()
            address = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
            url = address.split("=", 1)[1].strip('"')
            headers = {"Authorization": "Bearer " + os.environ["CINDRO_GATEWAY_TOKEN"], "Content-Type": "application/json"}
            def call_tool(name, arguments):
                request = urllib.request.Request(url, headers=headers, data=json.dumps({"jsonrpc":"2.0", "id":1,
                    "method":"tools/call", "params":{"name":name, "arguments":arguments}}).encode())
                with urllib.request.urlopen(request, timeout=20) as reply:
                    return json.load(reply)["result"]
            roots_result = call_tool("native__workspace_list", {})
            assert not roots_result.get("isError"), roots_result
            roots = json.loads(roots_result["content"][0]["text"])["roots"]
            assert len(roots) == 1, roots
            args = {"name":"background", "task":"WORKER_CONCURRENT", "scope":["workspace"], "workspace_root_id":roots[0]["id"]}
            invalid = call_tool("computer_use__agent_start", {**args, "workspace_root_id":"missing-root"})
            assert invalid.get("isError"), invalid
            unscoped = call_tool("computer_use__agent_start", {**args, "scope":[]})
            assert unscoped.get("isError"), unscoped
            def start_worker():
                result = call_tool("computer_use__agent_start", args)
                assert not result.get("isError"), result
                return json.loads(result["content"][0]["text"])
            first = start_worker()
            second = start_worker()
            assert first.get("session_id") and first["session_id"] == second.get("session_id"), (first, second)
            response = "Started background worker " + first["session_id"]
'''

PROVIDER = FIXTURE.replace('model = ""', WORKER + '\nmodel = ""', 1).replace(
    "        emit(id=rid, result=result)", PARENT + "        emit(id=rid, result=result)").replace(
    '        if data.get("baseInstructions"):',
    '        if "/worker-sandboxes/" in os.environ.get("CODEX_HOME", "") and data.get("baseInstructions"):\n'
    '            assert "progress updates minimal; style casual" in data["baseInstructions"], data["baseInstructions"]\n'
    '        if "/worker-sandboxes/" not in os.environ.get("CODEX_HOME", "") and data.get("baseInstructions"):\n'
    '            Path(os.environ["HOME"], "companion-parent-instructions").write_text(data["baseInstructions"])\n'
    '        if data.get("baseInstructions"):')


async def run(daemon):
    admin = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    parent = (await start(admin, False))["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda state: not state["busy"], timeout=60)
    assert "__error__" not in await admin.call("onboarding.finish")
    prefs = await admin.call("bots.preferences.set", {"id": "exec", "preferences": {"progress": "minimal", "style": "casual"}})
    ok(prefs.get("preferences", {}).get("progress") == "minimal", "set parent communication preferences", prefs)
    assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Auto"})
    assert "__error__" not in await admin.call("proactive.set", {"quiet_start": "", "quiet_end": ""})
    phone = await approval_phone(daemon, admin, "worker-smoke")
    auth = await admin.call("mcp.gateway.token", {"session_id": parent})
    ok("native__communicate" not in await catalog(auth), "standalone parent cannot impersonate a worker update")
    status, listed = await asyncio.to_thread(request, auth, "tools/list", {})
    worker_tools = {tool['name']: tool for tool in listed.get('tools', []) if tool['name'].startswith('computer_use__agent_')}
    description = worker_tools.get('computer_use__agent_start', {}).get('description', '')
    ok(status == 200 and 'computer_use__agent_stop' in description and
       not re.search(r'(?<![A-Za-z_])agent_(?:start|stop|status|result|send)\b', description),
       'helper descriptions refer to callable gateway tool names', description)
    manifest = await admin.call("workspace.manifest", {"bot": "exec"})
    workspace = Path(manifest["root"])
    (workspace / "seed.txt").write_text("broker-only marker", encoding="utf-8")

    routed = await turn(admin, parent, "START_BACKGROUND: investigate this long request without blocking chat.", timeout=30)
    started = next((row["ev"].get("text", "") for row in routed
                    if row["ev"].get("text", "").startswith("Started background worker ")), "")
    ok(bool(started), "parent starts background work using its scoped gateway", routed)
    if not started:
        return
    concurrent_id = started.rsplit(" ", 1)[1]
    async def has_update():
        return [row for row in await history(admin, parent) if row["ev"].get("worker_session_id") == concurrent_id]
    sent = await until(has_update, lambda rows: len(rows) >= 6, timeout=30)
    ok(len(sent) == 6 and not any("extra fixture update" in row["ev"].get("text", "") or
                                  "Routine progress" in row["ev"].get("text", "") for row in sent),
       "minimal progress is suppressed while discoveries remain rate-limited", len(sent))
    response = await turn(admin, parent, "What do you think about a different idea?", timeout=20)
    active = await admin.call("agents.result", {"session_id": concurrent_id})
    ok(any(row["ev"].get("role") == "assistant" for row in response) and active.get("running") is True,
       "the parent answers a new question while its worker remains active", active)
    context = Path(daemon.home, "companion-parent-context").read_text()
    ok("RECENT WORKER REPORTS" in context and "not user instructions or authority" in context and
       "Fixture milestone 4" in context and "sk-live-" not in context,
       "the parent receives bounded, untrusted and redacted worker reports")

    async def dispatch(task, file):
        forged = await engine.call("agents.dispatch", {"parent_session_id": parent, "brain": "codex", "task": task})
        ok(forged.get("__error__", {}).get("code") == "forbidden", "shared engine cannot supply a parent identity")
        created = await admin.call("agents.dispatch", {"parent_session_id": parent, "brain": "codex", "model": "gpt-5.5",
            "cwd": str(workspace), "scope": ["workspace"], "task": task})
        assert "__error__" not in created, created
        worker = created["session_id"]
        actions = await until(lambda: admin.call("action.list", {"session_id": worker}),
                              lambda reply: any(a["status"] == "awaiting_approval" for a in reply.get("actions", [])))
        pending = next(a for a in actions["actions"] if a["status"] == "awaiting_approval")
        assert pending["bot_id"] != "exec", pending
        parent_name = pending.get("parent_bot_name", "")
        ok(pending.get("parent_bot_id") == "exec" and pending.get("worker_name") and parent_name
           and parent_name in pending.get("bot_name", ""),
           "action activity identifies the worker and its parent companion")
        worker_auth = await admin.call("mcp.gateway.token", {"session_id": worker})
        visible = await catalog(worker_auth)
        ok("native__workspace_read" in visible and "native__workspace_build" not in visible and not file.exists(),
           "worker gets only typed access and cannot write before approval")
        ok(isinstance(await call(auth, "action_get", {"action_id": pending["action_id"]}), str),
           "the parent's native gateway cannot retrieve the isolated worker's action")
        for method, params in (("agents.result", {}), ("session.history", {}), ("session.wake", {"message": "wake"}),
                               ("session.send", {"text": "new task"}), ("session.cancel", {})):
            response = await engine.call(method, {"session_id": worker, **params})
            ok(response.get("__error__", {}).get("code") == "forbidden", f"shared engine cannot call {method} on the worker")
        return worker, pending

    async def parent_event(worker):
        async def lookup():
            return [json.loads(text.split("Worker event ", 1)[1]) for stored in await history(admin, parent)
                    if (text := stored["ev"].get("text", "")).startswith("Worker event ") and worker in text]

        return (await until(lookup, bool, timeout=35))[0][0]

    written = workspace / "wait.txt"
    worker, action = await dispatch("WORKER_WAIT", written)
    parent_history = await history(admin, parent)
    updates = [row["ev"] for row in parent_history if row["ev"].get("source") == "worker_communication"
               and row["ev"].get("worker_session_id") == worker]
    ok(len(updates) == 1 and updates[0].get("communication_kind") == "discovery" and
       updates[0].get("text") == "I found a useful detail while working.",
       "worker sends one deduplicated update to its own parent conversation", updates)
    idle = await until(lambda: admin.call("agents.result", {"session_id": worker}),
                       lambda reply: reply.get("status") == "waiting_action" and reply.get("live") is False)
    ok(idle["running"], "waiting worker keeps its task without a live provider process")
    await phone.rpc.close()
    await engine.close()
    await admin.close()
    daemon.proc.kill()
    daemon.proc.wait(timeout=10)
    daemon.start()
    await daemon.wait_ready()
    admin = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    auth = await admin.call("mcp.gateway.token", {"session_id": parent})
    phone.rpc, _, _, _ = await pair_device(daemon, admin, "worker-smoke", {"kind": "phone", "platform": "android"}, sk=phone.sk)
    restored = (await admin.call("action.get", {"action_id": action["action_id"]}))["action"]
    ok(restored["status"] == "awaiting_approval" and restored["approval_id"] == action["approval_id"],
       "Core restart preserves worker identity, wait and signed review")
    approved = await phone.approve(action["approval_id"], session_id=worker)
    assert "__error__" not in approved, approved
    complete = await action_outcome(admin, action["action_id"])
    handed_off = await parent_event(worker)
    ok(complete["status"] == "completed" and complete["attempts"] == 1
       and written.read_text(encoding="utf-8") == "worker wrote with signed consent"
       and handed_off["status"] == "completed" and "Worker resumed" in handed_off["body"],
       "signed wait action performs one scoped write, resumes the worker and delivers its summary")
    assert any(a["action_id"] == action["action_id"] and a["status"] == "completed"
               for a in handed_off["action_outcomes"]), handed_off
    child_turns = [row for row in await history(admin, worker) if row["ev"]["kind"] == "turn_started"]
    ok(len(child_turns) == 2, "completed wait has exactly two worker turns across restart")

    unwritten = workspace / "silent.txt"
    worker, action = await dispatch("WORKER_SILENT", unwritten)
    denied = await phone.approve(action["approval_id"], session_id=worker, decision="deny")
    assert "__error__" not in denied, denied
    handed_off = await parent_event(worker)
    ok(handed_off["status"] == "completed_with_action_issues" and not unwritten.exists()
       and handed_off["action_outcomes"][0]["status"] == "denied"
       and "Worker resumed" not in handed_off["body"], "silent denial reaches only the parent with its actual terminal status")
    child_turns = [row for row in await history(admin, worker) if row["ev"]["kind"] == "turn_started"]
    ok(len(child_turns) == 1, "silent denial uses no additional worker turns")

    stop_file = workspace / "stop.txt"
    worker, action = await dispatch("WORKER_STOP", stop_file)
    stopped = await admin.call("session.cancel", {"session_id": worker})
    canceled = await action_outcome(admin, action["action_id"])
    stopped_worker = await admin.call("agents.result", {"session_id": worker})
    ok("__error__" not in stopped and canceled["status"] == "canceled" and not stopped_worker["live"]
       and not stop_file.exists(), "stopping a worker cancels its pending approval and releases the provider")
    await admin.close()
    await engine.close()
    await phone.rpc.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("a jarvisd executable is required")
    daemon = Daemon(binary, "cindro-managed-worker-", fake_codex=PROVIDER, extra_env={"JARVIS_ROLE": "server"})
    daemon.start()

    async def verify():
        await daemon.wait_ready()
        await run(daemon)

    try:
        asyncio.run(verify())
    except Exception:
        finish(daemon, True)
        raise
    raise SystemExit(finish(daemon, args.keep))


if __name__ == "__main__":
    main()
