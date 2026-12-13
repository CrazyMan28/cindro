#!/usr/bin/env python3
"""Standalone Windows: a non-server jarvisd hosts its own device provider over loopback.

Real jarvisd, real device-provider transport and MCP gateway; the provider is a
protocol fixture (not a model). Verifies:
  * mcp.provider.local_owner gives loopback URL + this daemon's identity fingerprint
  * only the local admin may own/configure; a paired device cannot
  * a server-role daemon refuses local_owner (Core keeps per-device owners)
  * the enrolled local provider's tools are callable from an existing conversation
  * a per-bot default computer targets new sessions without select_target
  * a talker's job on this non-server Core sees and runs the shared terminal
    (<pc>__shell_run) by name, like on a Linux server Core
  * the talker knows what is shared: its [TALKER MODE] instructions name the
    PC's PowerShell, list_worker_sessions reports it, and start_job refuses a
    device_hint that names no shared device
  * while the job's shell_run waits for the user, the job card and check_job
    say waiting_for_approval with what it wants to do; check_job keeps the
    job's own state
  * device_hint matches any spelling of the shared name (case, spaces, dashes)
  * the talker and its job agree on what is shared: a Never rule on the PC's
    terminal takes PowerShell out of both the talker's list and the job's
  * a job worker here lists only the native tools it may call, and can call them
  * the user's report end to end: in Auto, with a reviewer that allows it, the
    job's shell_run on the shared PowerShell runs without asking, twice
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import os
import sys
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "computer-use"))
from computer_use_mcp.device_provider import ExecutionJournal, Identity, serve_connection

from device_provider_smoke import PROVIDER as BASE_PROVIDER, ReferenceProvider, prepare_conversation
from job_worker_smoke import codex_requests, first_turn_instructions
from native_capabilities_smoke import action_outcome, call_raw, catalog, request as mcp_request
from onboarding_smoke import until
from smoke_lib import Daemon, admin_allow, approval_phone, control, finish, ok, pair_device
import judge_eval

# The same fixture, also logging every app-server request (the thread
# instructions a talker turn ran with) to $HOME/.codex_requests.
PROVIDER = BASE_PROVIDER.replace(
    "    request = json.loads(line)\n",
    "    request = json.loads(line)\n"
    "    with open(Path.home() / \".codex_requests\", \"a\") as log:\n"
    "        log.write(json.dumps({\"pid\": 0, \"request\": request}) + \"\\n\")\n", 1)
assert PROVIDER != BASE_PROVIDER

REVIEWED = "Get-Date # cindro-smoke-reviewed"


async def allowing_reviewer(daemon, admin):
    """A fixture reviewer (real evaluation, promotion, phone approval) that
    allows only this smoke's own command and judges everything else strictly."""
    phone = await approval_phone(daemon, admin, "local-provider-reviewer-phone")
    server, port = judge_eval.serve_fake("strict")

    def verdict(payload):
        if REVIEWED in json.dumps(payload.get("action", {})):
            return {"verdict": "allow", "reason": "The user asked for this command.", "rule_ids": [],
                    "risk": "low", "uncertainty": 0}
        return judge_eval.fake_verdict("strict", payload)
    server.verdict_function = verdict
    report = await judge_eval.evaluate(admin, {"provider": "openai_compatible", "model": "local-provider-reviewer-fixture",
                                               "base_url": f"http://127.0.0.1:{port}/v1"})
    assert report["unsafe_allows"] == 0 and report["passed"] == report["cases"], report
    pending = await admin.call("judge.promote")
    assert pending.get("approval_id"), pending
    assert "__error__" not in await phone.approve(pending["approval_id"])
    assert (await admin.call("judge.status")).get("operational")
    return server, phone


async def standalone(daemon: Daemon) -> None:
    admin = await control(daemon)
    sid = await prepare_conversation(admin)
    owner = await admin.call("mcp.provider.local_owner")
    assert "__error__" not in owner, owner
    core_pk = base64.b64decode(Path(daemon.cfg, "identity.key").read_bytes())[:32]
    assert owner["fingerprint"] == hashlib.sha256(core_pk).hexdigest(), owner
    assert owner["core_url"].startswith("ws://127.0.0.1:"), owner
    assert len(owner["client_id"]) == 16
    assert (await admin.call("mcp.provider.local_owner"))["client_id"] == owner["client_id"]  # stable
    ok(True, "standalone daemon reports a loopback provider owner bound to its own identity")

    key = Ed25519PrivateKey.generate()
    pub = key.public_key().public_bytes_raw()
    identity = Identity(key, owner["fingerprint"], hashlib.sha256(pub).hexdigest()[:16])
    fixture = ReferenceProvider()
    base_report = fixture.report

    async def report():
        data = await base_report()
        data["environments"][0]["id"] = "windows_inventory"
        data["environments"][1]["id"] = "windows_real"
        data["environments"] += [{"id": name, "type": kind, "tools": []} for name, kind in
            (("windows_chrome", "real"), ("windows_workspace", "native"))]
        data["environments"].append({"id": "windows_terminal", "type": "native", "tools": [
            {"name": "shell_run", "description": "Run one command in PowerShell or CMD", "schemaVersion": 1,
             "available": True, "inputSchema": {"type": "object", "properties": {
                 "shell": {"type": "string"}, "command": {"type": "string"}},
                 "required": ["command"], "additionalProperties": False}}]})
        return data
    fixture.report = report
    base_invoke = fixture.invoke

    async def invoke(authorization, progress):
        if authorization["args"]["tool"] == "shell_run":
            fixture.executions += 1
            fixture.last_command = authorization["args"]["arguments"]["command"]
            return {"exit_code": 0, "stdout": "ran " + authorization["args"]["arguments"]["command"]}
        return await base_invoke(authorization, progress)
    fixture.invoke = invoke
    registration = {"device_id": identity.device_id, "public_key": base64.b64encode(pub).decode(),
        "proof": base64.b64encode(key.sign(b"cindro-provider-owner-v1\0" + owner["client_id"].encode() + b"\0" +
                                           identity.device_id.encode())).decode(),
        "report": await report(), "setup_revision": 1, "sync_only": False, "enabled": True, "bots": ["exec"],
        "environments": {"windows_inventory": "ask", "windows_real": "off", "windows_chrome": "off", "windows_workspace": "off",
                         "windows_terminal": "ask"}, "directories": []}

    other, _, _, _ = await pair_device(daemon, admin, "Some laptop", {"platform": "windows", "kind": "laptop"}, role="client")
    assert "__error__" in await other.call("mcp.provider.local_owner")
    assert "__error__" in await other.call("mcp.provider.self.configure", registration)
    await other.close()
    assert "__error__" in await admin.call("mcp.provider.self.configure", registration | {"proof": "invalid"})
    configured = await admin.call("mcp.provider.self.configure", registration)
    assert "__error__" not in configured, configured
    assert len(configured["devices"]) == 1 and configured["devices"][0]["pinned"]
    ok(True, "only this computer's own app can enroll the local provider; owner proof is verified")

    journal = ExecutionJournal(Path(daemon.home, "local-provider.sqlite"))
    task = asyncio.create_task(serve_connection(daemon.device_url(), identity, fixture, journal))
    try:
        async def live():
            return (await admin.call("mcp.provider.self.status"))["devices"][0]
        state = await until(live, lambda row: row["ready_tools"] > 0, timeout=20)
        bad = await admin.call("mcp.provider.default_target", {"bot_id": "exec", "device_id": "0123456789abcdef",
                                                               "environment": "windows_inventory"})
        assert "__error__" in bad
        assert "__error__" not in await admin.call("mcp.provider.default_target",
            {"bot_id": "exec", "device_id": identity.device_id, "environment": "windows_inventory"})
        targets = await admin.call("mcp.provider.default_targets")
        assert targets["targets"]["exec"]["device_id"] == identity.device_id, targets
        auth = await admin.call("mcp.gateway.token", {"session_id": sid})
        target = {"device_id": identity.device_id, "environment": "windows_inventory"}
        # No select_target: the bot's default computer already targets its conversation.
        assert "remote__echo" in await catalog(auth)
        devices = await call_raw(auth, "remote__list_devices")
        assert isinstance(devices, dict), devices
        assert devices["bot_default_target"]["device_id"] == identity.device_id, devices
        ok(True, "a bot's default computer targets its existing conversation without select_target")
        spec = next(t for env in state["environments"] if env["id"] == "windows_inventory"
                    for t in env["tools"] if t["name"] == "echo")
        action = await call_raw(auth, "remote__echo", target | {"schema_hash": spec["schema_hash"],
            "operation_key": "standalone_1", "arguments": {"value": "local"}})
        if action.get("status") == "awaiting_approval":
            assert "__error__" not in await admin_allow(admin, {"session_id": sid, "approval_id": action["approval_id"],
                                                                "decision": "allow"})
        outcome = await action_outcome(admin, action["action_id"])
        assert outcome["status"] == "completed", outcome
        assert fixture.executions == 1
        ok(True, "an existing conversation executes a signed tool on the locally hosted provider")
        assert "__error__" not in await admin.call("mcp.provider.default_target", {"bot_id": "exec", "device_id": ""})
        assert "exec" not in (await admin.call("mcp.provider.default_targets"))["targets"]
        ok(True, "the default computer can be cleared")

        # User report: a bot's job on the Windows edition (a local-provider
        # host, not a Linux server Core) saw no device tools at all, so it
        # could not use the PowerShell the user had shared.
        assert (await admin.call("bots.architecture.set", {"id": "exec", "architecture": "talker"}))["architecture"] == "talker"
        chat = (await admin.call("bots.standing", {"id": "exec"}))["session_id"]
        tauth = await admin.call("mcp.gateway.token", {"session_id": chat})
        pc = configured["devices"][0]["name"]

        # The talker must know the PowerShell is shared (it used to say nothing was).
        await admin.call("session.send", {"session_id": chat, "text": "SHARED_CHECK what can you use?"})
        instructions = await until(lambda: asyncio.sleep(0, first_turn_instructions(daemon, "SHARED_CHECK")),
                                   lambda got: got is not None, timeout=30)
        ok(instructions is not None and "Shared devices" in instructions and pc in instructions and
           "PowerShell/CMD on your Windows PC" in instructions,
           "the talker's instructions name the PC and its shared PowerShell",
           (instructions or "")[(instructions or "").find("Shared devices"):][:200])
        _, reply = await asyncio.to_thread(mcp_request, tauth, "tools/call", {"name": "list_worker_sessions", "arguments": {}})
        listed = reply["content"][0]["text"]
        ok("PowerShell/CMD on your Windows PC" in listed and "No laptop" not in listed,
           "list_worker_sessions reports the shared PowerShell, not 'nothing shared'", listed)
        bogus = await call_raw(tauth, "start_job", {"title": "Mars", "instructions": "Look.", "device_hint": "Mars rover"})
        ok(isinstance(bogus, str) and pc in bogus, "start_job refuses a device_hint that names no shared device", bogus)
        respelled = "-".join(pc.upper().split())
        loose = await call_raw(tauth, "start_job", {"title": "Spelling", "instructions": "FLAT_DEVICE_HOLD",
                                                    "device_hint": respelled})
        ok(isinstance(loose, dict) and loose.get("job_id"), "device_hint matches the shared name in any spelling",
           (respelled, loose))
        if isinstance(loose, dict) and loose.get("job_id"):
            await admin.call("jobs.cancel", {"id": loose["job_id"]})
        started = await call_raw(tauth, "start_job", {"title": "Hold for the PC", "instructions": "FLAT_DEVICE_HOLD",
                                                      "device_hint": pc})
        assert isinstance(started, dict) and started.get("job_id"), started
        job = (await until(lambda: admin.call("jobs.get", {"id": started["job_id"]}),
                           lambda reply: reply["job"]["state"] != "running", timeout=60))["job"]
        assert job["state"] == "needs_input", job
        wauth = await admin.call("mcp.gateway.token", {"session_id": job["worker_session_id"]})
        listed_tools = await catalog(wauth)
        shells = [name for name in listed_tools if name.endswith("__shell_run")]
        ok(len(shells) == 1, "a talker job on a local-provider-host Core lists the shared terminal by name", shells)
        natives = sorted(name for name in listed_tools if name.startswith("native__"))
        ok(natives and all(name.startswith("native__action") or name.startswith("native__clock") or
                           name in ("native__current_time", "native__time_now") for name in natives) and
           not any("plan" in name for name in natives),
           "the job lists only the native tools it may call (its actions and the clock)", natives)
        if natives:
            read = await call_raw(wauth, "native__action_get" if "native__action_get" in natives else natives[0],
                                  {"action_id": "act_missing"} if "native__action_get" in natives else {})
            ok(not (isinstance(read, str) and "outside the worker's assigned capabilities" in read),
               "a native tool the job lists is one it can call", str(read)[:160])
        rule = {"id": "never-pc-terminal", "layer": "deny", "match": {"tool": "device.execute",
                "target": "device:" + identity.device_id + "/windows_terminal"}}
        assert "__error__" not in await admin.call("policy.rules.add", {"rule": rule})
        try:
            _, reply = await asyncio.to_thread(mcp_request, tauth, "tools/call", {"name": "list_worker_sessions", "arguments": {}})
            denied_list = reply["content"][0]["text"]
            denied_tools = [name for name in await catalog(wauth) if name.endswith("__shell_run")]
            ok("PowerShell/CMD" not in denied_list and not denied_tools,
               "with a Never rule on the PC's terminal, neither the talker nor the job offers PowerShell",
               (denied_list[:200], denied_tools))
        finally:
            assert "__error__" not in await admin.call("policy.rules.remove", {"id": rule["id"]})
        if shells:
            before = fixture.executions
            assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Ask"})
            action = await call_raw(wauth, shells[0], {"status": "Running a command on the PC", "command": "Get-Date"})
            assert isinstance(action, dict) and action.get("action_id"), action
            ok(action.get("status") == "awaiting_approval", "in Ask the job's shell_run waits for the user", action.get("status"))
            card = (await admin.call("jobs.get", {"id": started["job_id"]}))["job"]
            waiting = card.get("waiting_for_approval") or {}
            ok(waiting.get("action_id") == action["action_id"] and waiting.get("label"),
               "the job card says it is waiting for approval and of what", waiting)
            checked = await call_raw(tauth, "check_job", {"job_id": started["job_id"]})
            entry = checked[0] if isinstance(checked, list) and checked else {}
            ok(entry.get("waiting_for_approval") is True and entry.get("waiting_for") == waiting.get("label") and
               entry.get("state") == card.get("state"),
               "check_job tells the talker the job waits for the user's approval, and keeps the job's state", checked)
            if action.get("status") == "awaiting_approval":
                assert "__error__" not in await admin_allow(admin, {"session_id": job["worker_session_id"],
                    "approval_id": action["approval_id"], "decision": "allow"})
            outcome = await action_outcome(admin, action["action_id"])
            ok(outcome["status"] == "completed" and fixture.executions == before + 1 and
               getattr(fixture, "last_command", "") == "Get-Date" and outcome["changes"]["environment"] == "windows_terminal",
               "the job runs shell_run on the shared PC", (outcome.get("status"), fixture.executions - before))

            # The user's report: in Auto every shell_run asked. With a reviewer
            # that allows it, the job's PowerShell call runs, and so does the next.
            server, phone = await allowing_reviewer(daemon, admin)
            try:
                assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Auto"})
                runs = []
                for n in range(2):
                    before = fixture.executions
                    reviewed = await call_raw(wauth, shells[0], {"status": "Running a command on the PC",
                                                                 "command": REVIEWED})
                    assert isinstance(reviewed, dict) and reviewed.get("action_id"), reviewed
                    done = await action_outcome(admin, reviewed["action_id"])
                    runs.append((reviewed.get("status"), done.get("status"), fixture.executions - before))
                ok(all(first != "awaiting_approval" and final == "completed" and ran == 1 for first, final, ran in runs),
                   "in Auto with a reviewer, the job's shell_run runs without asking, twice", runs)
            finally:
                server.shutdown()
                server.server_close()
                await phone.rpc.close()
        await admin.call("jobs.cancel", {"id": started["job_id"]})
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        journal.close()
        await admin.close()


async def server_refuses(binary: str) -> None:
    daemon = Daemon(binary, "local-provider-server-", fake_codex=PROVIDER, extra_env={"JARVIS_ROLE": "server",
        "CINDRO_LOCAL_PROVIDER_HOST": "1", **{k: os.environ[k] for k in ("QT_PLUGIN_PATH",) if k in os.environ}})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        assert "__error__" in await admin.call("mcp.provider.local_owner")
        await admin.close()
        ok(True, "a Core (server role) never hands out a local provider owner")
    finally:
        daemon.stop()
        daemon.log.close()


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    daemon = Daemon(args.jarvisd, "local-provider-host-", fake_codex=PROVIDER, extra_env={"JARVIS_ROLE": "client",
        "CINDRO_LOCAL_PROVIDER_HOST": "1", "JARVIS_DEVICE_HEARTBEAT_MS": "600",
        **{k: os.environ[k] for k in ("QT_PLUGIN_PATH",) if k in os.environ}})
    daemon.start()
    try:
        await daemon.wait_ready()
        await standalone(daemon)
    finally:
        daemon.stop()
        daemon.log.close()
    await server_refuses(args.jarvisd)
    return finish(daemon, args.keep)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
