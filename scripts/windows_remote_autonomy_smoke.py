#!/usr/bin/env python3
"""Actual Codex -> Core gateway -> signed Windows adapter execution regression.

Inference and the Windows OS desktop are controlled fixtures. Codex app-server,
Core authorization/action continuation, provider signatures, the production
WindowsRealDesktop lease/consent implementation and MCP handlers are real.
No account, physical desktop or production configuration is used.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
from concurrent.futures import Future
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import types
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "computer-use"), str(ROOT / "windows/engine")]
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from computer_use_mcp.device_provider import ExecutionJournal, Identity, serve_connection
import backend_windows
import real_desktop_tools
from real_desktop_provider import WindowsRealDesktop
from device_provider_smoke import PROVIDER, prepare_conversation
from native_capabilities_smoke import action_outcome, call_raw
from smoke_lib import Daemon, approval_phone, control, pair_device
from onboarding_smoke import until, history


class DesktopFixture:
    def __init__(self):
        self.consent = True
        self.prompts = 0

    def available(self): return True
    def foreground_window(self): return 10, "a" * 64

    def watch(self, lease, approved: Future, valid):
        self.prompts += 1
        if not self.consent or not valid():
            approved.set_result(False)
            return
        lease.ready.set()
        approved.set_result(True)
        while valid(): lease.revoked.wait(.005)


class WindowsAdapter:
    def __init__(self):
        self.desktop = DesktopFixture()
        # On Windows the shared registration omits Linux's advanced-input
        # wrappers. Reproduce that platform branch without altering host sys.platform
        # (which would break Python's own Linux transports and subprocess support).
        platform = real_desktop_tools.tools_desktop.sys
        real_desktop_tools.tools_desktop.sys = types.SimpleNamespace(platform="win32")
        try: self.real = WindowsRealDesktop(lambda: (True, 1), self.desktop)
        finally: real_desktop_tools.tools_desktop.sys = platform
        self.invocations = []

    async def report(self):
        return {"provider": "windows", "version": "regression-fixture", "environments": [await self.real.report(),
            {"id": "windows_inventory", "type": "native", "tools": []},
            {"id": "windows_chrome", "type": "real", "tools": []},
            {"id": "windows_workspace", "type": "native", "tools": []}]}

    async def invoke(self, auth, progress):
        self.invocations.append((auth["args"]["tool"], auth["operation_id"]))
        try: return await self.real.invoke(auth, progress)
        except Exception as error:
            print("Controlled Windows adapter refusal:", type(error).__name__, str(error), flush=True)
            raise

    async def cancel(self, auth): return await self.real.cancel(auth)
    async def revoked(self, session): await self.real.revoked(session)
    async def disconnected(self): await self.real.disconnected()


def action_payloads(value, depth=0):
    if depth > 20: return []
    if isinstance(value, str):
        try: return action_payloads(json.loads(value), depth + 1)
        except (ValueError, TypeError): return []
    if isinstance(value, dict):
        own = [value] if "action_id" in value and "status" in value else []
        return own + [row for item in value.values() for row in action_payloads(item, depth + 1)]
    if isinstance(value, list):
        return [row for item in value for row in action_payloads(item, depth + 1)]
    return []


class ModelFixture:
    def __init__(self, target, schemas):
        self.target, self.schemas = target, schemas
        self.requests = 0
        self.selected = False
        self.step = 0
        self.waiting = False
        self.error = None
        self.completed = []
        self.tools = ["real_desktop_begin", "mouse_position", "real_desktop_end"]
        fixture = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *args): pass
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                try: item = fixture.next(body)
                except Exception as error:
                    fixture.error = repr(error)
                    item = {"type": "message", "id": "failed", "role": "assistant", "status": "completed", "content": [{"type": "output_text", "text": "Fixture failed; inspect the test assertion."}]}
                response = {"id": f"response_{fixture.requests}", "object": "response", "status": "completed", "output": [item], "usage": {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}}
                events = [{"type": "response.created", "response": {"id": response["id"], "status": "in_progress", "output": []}},
                          {"type": "response.output_item.added", "output_index": 0, "item": dict(item, status="in_progress")},
                          {"type": "response.output_item.done", "output_index": 0, "item": item},
                          {"type": "response.completed", "response": response}]
                raw = "".join("data: " + json.dumps(event) + "\n\n" for event in events).encode()
                self.send_response(200); self.send_header("Content-Type", "text/event-stream")
                self.send_header("Content-Length", str(len(raw))); self.send_header("Connection", "close")
                self.end_headers(); self.wfile.write(raw); self.close_connection = True
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def next(self, body):
        self.requests += 1
        functions = [(tool.get("name"), fn) for tool in body.get("tools", []) if tool.get("type") == "namespace" for fn in tool["tools"]]
        functions += [(None, tool) for tool in body.get("tools", []) if tool.get("type") == "function"]
        def invoke(suffix, arguments):
            namespace, tool = next((namespace, tool) for namespace, tool in functions if tool["name"].endswith(suffix))
            item = {"type": "function_call", "id": f"fc_{self.requests}", "call_id": f"call_{self.requests}", "name": tool["name"], "arguments": json.dumps(arguments), "status": "completed"}
            if namespace: item["namespace"] = namespace
            return item
        if not self.selected:
            self.selected = True
            return invoke("remote__select_target", self.target)
        if self.waiting:
            outcomes = action_payloads(body.get("input", []))
            assert outcomes, "Codex must receive the real Core action result"
            outcome = outcomes[-1]
            assert outcome["status"] != "awaiting_approval", outcome
            if outcome["status"] != "completed":
                assert outcome["status"] in ("authorized", "queued", "executing"), outcome
                return invoke("native__action_get", {"action_id": outcome["action_id"]})
            self.completed.append(outcome)
            self.step += 1
            self.waiting = False
        if self.step == len(self.tools):
            return {"type": "message", "id": "done", "role": "assistant", "status": "completed", "content": [{"type": "output_text", "text": "The authorized Windows workflow completed and local control was released."}]}
        name = self.tools[self.step]
        self.waiting = True
        return invoke("remote__execute_tool", self.target | {"tool": name, "schema_hash": self.schemas[name], "operation_key": f"codex_autonomy_{self.step:04d}", "arguments": {}})


async def serve_model(path):
    config = json.loads(path.read_text())
    fixture = ModelFixture(config["target"], config["schemas"])
    ready = path.with_suffix(".ready")
    report = path.with_suffix(".result")
    ready.write_text(str(fixture.server.server_port))
    try:
        while not path.with_suffix(".stop").exists():
            snapshot = {"requests": fixture.requests, "completed": fixture.completed, "error": fixture.error}
            temporary = report.with_suffix(".tmp")
            temporary.write_text(json.dumps(snapshot))
            temporary.replace(report)
            await asyncio.sleep(.05)
    finally: fixture.server.shutdown()


def write_codex_wrapper(path, binary, port):
    configs = ['model_provider="fixture"', 'model_providers.fixture.name="Fixture"',
        f'model_providers.fixture.base_url="http://127.0.0.1:{port}/v1"',
        'model_providers.fixture.wire_api="responses"', 'model_providers.fixture.requires_openai_auth=false']
    arguments = [binary] + [arg for config in configs for arg in ("-c", config)]
    path.write_text("#!/usr/bin/env python3\nimport os,sys\nos.execv(" + repr(binary) + ", " + repr(arguments) + " + sys.argv[1:])\n")
    path.chmod(0o755)


async def run(core, codex):
    admin = await control(core)
    await prepare_conversation(admin)
    hired = await admin.call("bots.hire", {"bot": {"name": "Windows execution regression", "provider": "chatgpt", "model": "fixture-a", "effort": "low"}})
    assert "bot" in hired, hired
    bot_id = hired["bot"]["id"]
    sid = (await admin.call("bots.standing", {"id": bot_id}))["session_id"]
    phone = await approval_phone(core, admin, "Windows authorization regression fixture")
    desktop, client_id, _, _ = await pair_device(core, admin, "Disposable Windows owner", {"platform": "windows", "kind": "laptop"}, role="client")
    adapter = WindowsAdapter()
    # The OS API alone is replaced. Production adapter, lease, MCP dispatch and
    # provider signature checks execute unchanged; no real input is injected.
    original_release, original_position = backend_windows.release_all, backend_windows.mouse_position
    backend_windows.release_all = lambda: {"pending": 0}
    backend_windows.mouse_position = lambda: {"x": 12, "y": 34}
    public = base64.b64decode(Path(core.cfg, "identity.key").read_bytes())[:32]
    private = Ed25519PrivateKey.generate()
    device_id = hashlib.sha256(private.public_key().public_bytes_raw()).hexdigest()[:16]
    identity = Identity(private, hashlib.sha256(public).hexdigest(), device_id)
    registration = {"device_id": device_id, "public_key": base64.b64encode(private.public_key().public_bytes_raw()).decode(),
        "proof": base64.b64encode(private.sign(b"cindro-provider-owner-v1\0" + client_id.encode() + b"\0" + device_id.encode())).decode(),
        "report": await adapter.report(), "setup_revision": 1, "sync_only": False, "enabled": True, "bots": [bot_id],
        "environments": {"windows_real": "ask"}, "directories": []}
    journal = ExecutionJournal(Path(core.home, "windows-provider.sqlite"))
    provider = None
    model_process = None
    model_path = Path(core.home, "codex-model.json")
    try:
        assert "__error__" not in await admin.call("settings.set", {"patch": {"let_jarvis_use_computer": True}})
        reply = await desktop.call("mcp.provider.self.configure", registration); assert "__error__" not in reply, reply
        provider = asyncio.create_task(serve_connection(core.device_url(), identity, adapter, journal))
        async def status(): return next(row for row in (await admin.call("mcp.studio.devices"))["devices"] if row["device_id"] == device_id)
        try: state = await until(status, lambda row: row["ready_tools"] > 0, timeout=30)
        except AssertionError:
            state = await status()
            print("Provider readiness:", {k: v for k, v in state.items() if k != "environments"}, flush=True)
            print("Environments:", [{k: v for k, v in env.items() if k != "tools"} for env in state["environments"]], flush=True)
            if provider.done(): print("Provider transport outcome:", repr(provider.exception()), flush=True)
            raise
        assert state["grants"][bot_id] == "y" and state["grant_origins"][bot_id] == "sharing_default", state
        assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Run Everything"})
        assert "__error__" not in await admin.call("policy.mode.set", {"bot_id": bot_id, "mode": "inherit", "adopt_global": True})
        modes = await admin.call("policy.mode.get")
        effective = next(bot for bot in modes["bots"] if bot["id"] == bot_id)
        assert effective["inherits_global"] and effective["effective_mode"] == "Run Everything", effective
        auth = await admin.call("mcp.gateway.token", {"session_id": sid})
        if hasattr(core, "relay"):
            gateway = urlsplit(auth["url"])
            port = gateway.port
            proxy = await asyncio.start_server(lambda r, w: core.relay(r, w, port), "127.0.0.1", 0)
            core.proxies.append(proxy)
            auth["url"] = gateway._replace(netloc=f"127.0.0.1:{proxy.sockets[0].getsockname()[1]}").geturl()
        target = {"device_id": device_id, "environment": "windows_real"}
        schemas = {tool["name"]: tool["schema_hash"] for env in state["environments"] for tool in env["tools"]}
        model_path.write_text(json.dumps({"target": target, "schemas": schemas}))
        command = (core.docker() + ["python3"]) if hasattr(core, "docker") else [sys.executable]
        model_process = await asyncio.create_subprocess_exec(*command, str(Path(__file__).resolve()), "--serve-model", str(model_path), stdout=asyncio.subprocess.DEVNULL)
        async def model_ready(): return model_path.with_suffix(".ready").exists()
        await until(model_ready, bool, timeout=20)
        binary = codex
        if hasattr(core, "docker"):
            binary = str(ROOT / "build/remote-regression-codex")
            if not Path(binary).exists(): shutil.copy2(codex, binary)
        write_codex_wrapper(Path(core.home, "bin", "codex"), binary, int(model_path.with_suffix(".ready").read_text()))
        # The old compatibility DEFAULT Ask is discretionary; it is not an
        # explicit rule or an operation-level/device permission override.
        assert "__error__" not in await admin.call("policy.set_default", {"action": "ask"})
        before = len(await history(admin, sid))
        sent = await admin.call("session.send", {"session_id": sid, "text": "Inspect my authorized Windows desktop, request local consent, read the mouse position, and release control.", "replace_task_scope": True, "request_id": "windows-autonomy-real-codex"})
        assert "__error__" not in sent, sent
        # A real provider may emit transient reconnect notices before finishing.
        # Those are not turn completion and must not abort its active lease.
        async def turn_events(): return {"events": (await history(admin, sid))[before:]}
        events = await until(turn_events, lambda result: any(row["ev"]["kind"] == "final" for row in result["events"]), timeout=100)
        async def model_result(): return json.loads(model_path.with_suffix(".result").read_text())
        snapshot = await until(model_result, lambda result: bool(result["error"]) or len(result["completed"]) == 3, timeout=5)
        assert not snapshot["error"], snapshot
        assert len(snapshot["completed"]) == 3, snapshot
        diagnostics = await admin.call("session.diagnostics", {"session_id": sid})
        assert diagnostics["adapter"] == "codex-app-server" and diagnostics["standing_bot_id"] == bot_id, diagnostics
        assert adapter.desktop.prompts == 1 and [name for name, _ in adapter.invocations] == ["real_desktop_begin", "mouse_position", "real_desktop_end"]
        assert not (await phone.rpc.call("approval.pending"))["approvals"], "Run Everything must not request discretionary phone approvals"
        print("PASS real Codex -> actual Core -> signed production Windows adapter: local consent, MCP mouse read, hand-back; no per-action phone asks", flush=True)
        async def invoke(name, key):
            return await call_raw(auth, "remote__execute_tool", target | {"tool": name, "schema_hash": schemas[name], "operation_key": key, "arguments": {}})
        async def deny_pending(name, key):
            before = len(adapter.invocations)
            action = await invoke(name, key)
            assert action["status"] == "awaiting_approval", action
            assert "__error__" not in await phone.approve(action["approval_id"], session_id=sid, decision="deny")
            assert (await action_outcome(admin, action["action_id"]))["status"] == "denied"
            assert len(adapter.invocations) == before, "A denied action must not reach the local provider"
        # Explicit operation and natural-language asks remain constraints even
        # when the old compatibility default is superseded by Run Everything.
        explicit = {"id": "remote-explicit-ask", "layer": "ask", "match": {"tool": "device.execute"}}
        assert "__error__" not in await admin.call("policy.rules.add", {"rule": explicit})
        await deny_pending("real_desktop_begin", "explicit_tool_ask_01")
        assert "__error__" not in await admin.call("policy.rules.remove", {"id": explicit["id"]})
        natural = {"id": "remote-natural-ask", "category": "ask", "text": "Ask me before using this Windows desktop.", "enabled": True, "match": {"tool": "device.execute"}}
        assert "__error__" not in await admin.call("constitution.set", {"rule": natural})
        await deny_pending("real_desktop_begin", "natural_rule_ask_01")
        assert "__error__" not in await admin.call("constitution.remove", {"id": natural["id"]})
        before = len(adapter.invocations)
        assert "__error__" not in await admin.call("policy.set_default", {"action": "deny"})
        assert isinstance(await invoke("real_desktop_begin", "legacy_default_deny_01"), str)
        assert "__error__" not in await admin.call("policy.set_default", {"action": "ask"})
        deny_rule = explicit | {"id": "remote-explicit-deny", "layer": "deny"}
        assert "__error__" not in await admin.call("policy.rules.add", {"rule": deny_rule})
        assert isinstance(await invoke("real_desktop_begin", "explicit_tool_deny_01"), str)
        assert "__error__" not in await admin.call("policy.rules.remove", {"id": deny_rule["id"]})
        assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Ask"})
        await deny_pending("real_desktop_begin", "global_mode_ask_01")
        assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Read-only"})
        assert isinstance(await invoke("real_desktop_begin", "global_readonly_01"), str)
        assert len(adapter.invocations) == before
        assert "__error__" not in await admin.call("policy.mode.set", {"mode": "Run Everything"})
        adapter.desktop.consent = False
        refused = await invoke("real_desktop_begin", "local_consent_deny_01")
        assert refused["status"] != "awaiting_approval", refused
        refused = await action_outcome(admin, refused["action_id"])
        assert refused["status"] == "failed" and "Signed Core approval does not approve" in refused["error"], refused
        adapter.desktop.consent = True
        assert "__error__" not in await admin.call("grants.set_agent", {"agent": bot_id, "group": f"device.{device_id}", "mode": "a", "approval_only": True})
        asked = await invoke("real_desktop_begin", "signed_resume_begin_01")
        assert asked["status"] == "awaiting_approval", asked
        before = adapter.desktop.prompts
        assert "__error__" not in await phone.approve(asked["approval_id"], session_id=sid)
        complete = await action_outcome(admin, asked["action_id"])
        assert complete["status"] == "completed" and adapter.desktop.prompts == before + 1, complete
        assert (await status())["grant_origins"][bot_id] == "user"
        # A UI approval-only edit cannot regrant a withdrawn resource.
        assert "__error__" not in await admin.call("grants.set_agent", {"agent": bot_id, "group": f"device.{device_id}", "mode": "n"})
        blocked = await admin.call("grants.set_agent", {"agent": bot_id, "group": f"device.{device_id}", "mode": "y", "approval_only": True})
        assert blocked.get("__error__", {}).get("code") == "permission_denied", blocked
        print("PASS explicit tool/natural/device asks, default/explicit denies, Ask/Read-only, local refusal diagnostics, genuine signed resume, provenance and revoked-resource guard", flush=True)
        return {"result": "pass", "execution": "genuine Core-managed Codex app-server -> actual Core MCP gateway -> signed production Windows provider and desktop adapter",
            "model_requests": snapshot["requests"], "adapter": diagnostics["adapter"], "global_mode": modes["global_mode"],
            "bot_inherits_global": effective["inherits_global"], "effective_mode": effective["effective_mode"], "legacy_default": "ask",
            "default_device_grant": state["grants"][bot_id], "default_grant_origin": state["grant_origins"][bot_id],
            "operations": [row["tool"] for row in snapshot["completed"]], "outcomes": [row["status"] for row in snapshot["completed"]],
            "discretionary_phone_approvals": 0, "signed_ask_resume": complete["status"],
            "checks": ["explicit tool Ask", "natural-language Ask", "saved device Ask", "legacy default Deny", "explicit tool Deny", "global Ask", "Read-only", "local consent denial recovery", "fresh local consent after signed Core approval", "persisted grant provenance", "approval-only edit cannot regrant withdrawn access"],
            "fixtures": ["model inference", "local consent interaction", "OS primitives", "setup/provider-discovery metadata", "software phone signing key"],
            "production_state_modified": False, "physical_desktop_controlled": False}
    finally:
        if model_process:
            model_path.with_suffix(".stop").touch()
            try: await asyncio.wait_for(model_process.wait(), 5)
            except asyncio.TimeoutError: model_process.kill(); await model_process.wait()
        if provider: provider.cancel(); await asyncio.gather(provider, return_exceptions=True)
        await adapter.disconnected()
        adapter.real.worker.shutdown(wait=True)
        journal.close()
        backend_windows.release_all, backend_windows.mouse_position = original_release, original_position
        await desktop.close(); await phone.rpc.close(); await admin.close()


async def main(args):
    if args.container:
        from android_security_ui_smoke import ContainerCore
        core = ContainerCore(args.jarvisd, args.container)
        core.extra_env["JARVIS_ROLE"] = "server"
        # Setup/discovery is deterministic. Before the new permanent bot's first
        # human turn, replace this executable with a genuine Codex wrapper; Core
        # owns that process, its MCP connection and the entire turn lifecycle.
        Path(core.home, "bin", "codex").write_text(PROVIDER)
    else:
        core = Daemon(args.jarvisd, "windows-remote-autonomy-", fake_codex=PROVIDER, extra_env={"JARVIS_ROLE": "server"})
    try:
        if args.container: await core.open_proxies()
        core.start(); await core.wait_ready(timeout=90)
        report = await run(core, args.codex)
        if args.report:
            args.report.parent.mkdir(parents=True, exist_ok=True)
            args.report.write_text(json.dumps(report, indent=2) + "\n")
    finally:
        core.stop()
        if args.container: await core.close_proxies()
        core.log.close()
        if args.keep: print("Retained isolated Core home:", core.home)
        else: shutil.rmtree(core.home)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serve-model", type=Path)
    parser.add_argument("--jarvisd")
    parser.add_argument("--codex")
    parser.add_argument("--container")
    parser.add_argument("--keep", action="store_true")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if args.serve_model: asyncio.run(serve_model(args.serve_model))
    else:
        if not args.jarvisd or not args.codex: parser.error("--jarvisd and --codex are required")
        asyncio.run(main(args))
