#!/usr/bin/env python3
"""Exercise a sandboxed Core worker, signed file actions and parent delivery."""
from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path

from native_capabilities_smoke import action_outcome, call, catalog
from onboarding_smoke import FIXTURE, history, start, turn, until
from smoke_lib import FAILS, Daemon, approval_phone, control, finish, find_jarvisd, ok, pair_device


WORKER = r'''
import os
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

    if "action.completed" in prompt:
        response = "Worker resumed after its signed action."
    else:
        operation = "silent" if "WORKER_SILENT" in prompt else "wait"
        roots = native("workspace_list")["roots"]
        assert len(roots) == 1, roots
        worker_tools = {tool["name"] for tool in mcp("tools/list", {})["tools"]}
        # Planning tools only shape this conversation's own checklist and plan
        # restriction; a worker's present_plan goes to its parent for review.
        planning = {"native__enter_plan_mode", "native__exit_plan_mode", "native__present_plan",
                    "native__plan_status", "native__todo_write", "native__todo_read", "native__todo_clear"}
        assert worker_tools <= {"native__current_time", "native__time_now", "native__action_get", "native__action_list",
                                "native__action_cancel", "native__workspace_list", "native__workspace_files",
                                "native__workspace_read", "native__workspace_write"} | planning, worker_tools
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
'''

PROVIDER = FIXTURE.replace('model = ""', WORKER + '\nmodel = ""', 1).replace(
    "        emit(id=rid, result=result)", PARENT + "        emit(id=rid, result=result)")


async def run(daemon):
    admin = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    parent = (await start(admin, False))["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda state: not state["busy"], timeout=60)
    assert "__error__" not in await admin.call("onboarding.finish")
    assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Auto"})
    assert "__error__" not in await admin.call("proactive.set", {"quiet_start": "", "quiet_end": ""})
    phone = await approval_phone(daemon, admin, "worker-smoke")
    # Workers act only on a task the user actually asked for: without a signed
    # user request on the parent, a worker's approved write fails closed.
    await turn(admin, parent, "Have a helper write some notes into my workspace.")
    auth = await admin.call("mcp.gateway.token", {"session_id": parent})
    manifest = await admin.call("workspace.manifest", {"bot": "exec"})
    workspace = Path(manifest["root"])
    (workspace / "seed.txt").write_text("broker-only marker", encoding="utf-8")

    async def dispatch(task, file):
        forged = await engine.call("agents.dispatch", {"parent_session_id": parent, "brain": "codex", "task": task})
        ok(forged.get("__error__", {}).get("code") == "forbidden", "shared engine cannot supply a parent identity")
        created = await admin.call("agents.dispatch", {"parent_session_id": parent, "brain": "codex", "model": "gpt-5.5",
            "cwd": str(workspace), "scope": ["workspace"], "task": task})
        assert "__error__" not in created, created
        worker = created["session_id"]

        # A worker that cannot start (for example, no usable bubblewrap sandbox)
        # ends its turn with an error and never asks. Report that error at once
        # instead of waiting out the timeout for an action that cannot come.
        async def progress():
            actions = (await admin.call("action.list", {"session_id": worker})).get("actions", [])
            errors = [row["ev"].get("message", "") for row in await history(admin, worker)
                      if row["ev"]["kind"] == "error"]
            return {"actions": actions, "errors": errors}

        state = await until(progress, lambda s: s["errors"] or
                            any(a["status"] == "awaiting_approval" for a in s["actions"]))
        assert not state["errors"], f"the {task} worker stopped before requesting its write: {state['errors']}"
        pending = next(a for a in state["actions"] if a["status"] == "awaiting_approval")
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
    except Exception as error:
        # finish() prints ALL PASS when no ok() failed; an exception is a failure too.
        FAILS.append(f"{type(error).__name__}: {error}")
        finish(daemon, True)
        raise
    raise SystemExit(finish(daemon, args.keep))


if __name__ == "__main__":
    main()
