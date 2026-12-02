#!/usr/bin/env python3
"""Run the packaged daemon, desktop engine, and real Codex against a local model endpoint."""

import argparse
import asyncio
import base64
import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from contextlib import asynccontextmanager, suppress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from smoke_lib import Daemon, approval_phone, control


class Model:
    def __init__(self):
        self.expected = []
        self.results = {}
        self.errors = []
        self.requests = []
        self.exec_mode = False
        self.validate_catalog = True
        self.search_calls = 0
        self.active_searches = set()
        model = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_error(404)

            def do_POST(self):
                try:
                    request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                    assert self.path == "/v1/responses", self.path
                    item = model.next_item(request)
                    response = {"id": f"resp_{len(model.requests)}", "status": "completed",
                                "model": request["model"], "output": [item],
                                "usage": {"input_tokens": 100, "output_tokens": 20, "total_tokens": 120}}
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    for event, data in (
                        ("response.created", {"response": response}),
                        ("response.output_item.added", {"item": item, "output_index": 0}),
                        ("response.output_item.done", {"item": item, "output_index": 0}),
                        ("response.completed", {"response": response}),
                    ):
                        self.wfile.write(f"data: {json.dumps(dict(type=event, **data))}\n\n".encode())
                except Exception as error:
                    model.errors.append(repr(error))
                    self.send_error(400)

            def log_message(self, *_):
                pass

        self.http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.http.serve_forever, daemon=True)

    def command(self, codex):
        flags = ["model_provider=\"fixture\"", "model_providers.fixture.name=\"Cindro smoke model\"",
                 f'model_providers.fixture.base_url="http://127.0.0.1:{self.http.server_port}/v1"',
                 'model_providers.fixture.env_key="OPENAI_API_KEY"',
                 'model_providers.fixture.wire_api="responses"',
                 'model_providers.fixture.supports_websockets=false']
        command = shlex.quote(str(codex))
        overrides = shlex.join(item for flag in flags for item in ("-c", flag))
        # Account discovery uses Codex's real auth store. Only session brains
        # (with a daemon-created CODEX_HOME) use the local model endpoint.
        return (f'#!/bin/sh\nif [ -z "${{CODEX_HOME:-}}" ]; then exec {command} "$@"; fi\n'
                f'if [ "$1" = exec ]; then shift; exec {command} exec {overrides} "$@"; fi\n'
                f'exec {command} {overrides} "$@"\n')

    def next_item(self, request):
        self.requests.append(request)
        tools = {}
        can_search = False
        descriptors = [(tool, False) for tool in request.get("tools", [])]
        for item in request.get("input", []):
            if item.get("type") == "tool_search_output" and item.get("call_id") in self.active_searches:
                assert item.get("execution") == "client" and item.get("status") == "completed", item
                descriptors.extend((tool, True) for tool in item["tools"])
        for tool, discovered in descriptors:
            name = tool.get("name", tool["type"])
            if tool["type"] == "namespace":
                assert name == "mcp__cindro_gateway__", name
                tools.update({entry["name"]: (name, entry["name"]) for entry in tool["tools"]})
            elif name.startswith("mcp__cindro_gateway__"):
                tools[name.removeprefix("mcp__cindro_gateway__")] = ("", name)
            elif discovered:
                raise AssertionError(("tool search exposed a non-Core capability", name))
            elif tool["type"] == "tool_search":
                assert tool.get("execution") == "client", tool
                can_search = True
            elif self.validate_catalog:
                # These helpers only target Cindro's configured MCP server.
                builtin = {"request_user_input", "update_plan", "list_mcp_resources",
                           "list_mcp_resource_templates", "read_mcp_resource", "tool_search"}
                if self.exec_mode:
                    builtin.update({"apply_patch", "view_image"})  # CLI sandbox stays read-only
                assert name in builtin, name
        self.catalog = set(tools)
        self.read_outputs(request)
        # Codex 0.133 defers large MCP catalogs and exposes only tool_search
        # initially. Exercise the CLI's actual local discovery protocol instead
        # of pretending the deferred tools were supplied to the model.
        if can_search and (not tools or (self.expected and self.expected[0][0] not in tools)):
            self.search_calls += 1
            assert self.search_calls <= 32, ("Core tool discovery did not expose the requested capability", self.expected[:1], sorted(tools))
            query = "setup card propose specialist inspect desktop share screenshot list bots"
            if self.expected:
                query += " " + self.expected[0][0] + " " + self.expected[0][0].replace("_", " ")
            call_id = f"call_search_{len(self.requests)}"
            self.active_searches.add(call_id)
            return {"type": "tool_search_call", "id": f"search_{len(self.requests)}",
                    "call_id": call_id, "execution": "client",
                    "arguments": {"query": query, "limit": 256}, "status": "completed"}
        if self.expected:
            name, args = self.expected.pop(0)
            assert "Cindro" in request["instructions"], request["instructions"][-500:]
            assert name in tools, (name, sorted(tools))
            namespace, function = tools[name]
            item = {"type": "function_call", "id": "fc_" + name, "call_id": "call_" + name,
                    "name": function, "arguments": json.dumps(args), "status": "completed"}
            if namespace:
                item["namespace"] = namespace
            return item
        self.active_searches.clear()
        return {"type": "message", "id": f"msg_{len(self.requests)}", "role": "assistant", "status": "completed",
                "content": [{"type": "output_text", "text": "Native tools probe finished.", "annotations": []}]}

    def read_outputs(self, request):
        for item in request.get("input", []):
            if item.get("type") == "function_call_output":
                self.results[item["call_id"]] = item["output"]


@asynccontextmanager
async def running(daemon):
    daemon.start()
    try:
        await daemon.wait_ready()
        ctl = await control(daemon)
        try:
            yield ctl
        finally:
            await ctl.close()
    finally:
        # Match the service's process-group cleanup on a test restart.
        groups = {daemon.proc.pid}
        config = b"JARVIS_CONFIG_DIR=" + os.fsencode(daemon.cfg)
        for process in Path("/proc").iterdir():
            if not process.name.isdigit():
                continue
            with suppress(OSError):
                entries = (process / "environ").read_bytes().split(b"\0")
                if config in entries and any(entry.startswith(b"CINDRO_DESKTOP_SCOPE=") for entry in entries):
                    groups.add(os.getpgid(int(process.name)))
        for group in groups - {os.getpgrp()}:
            with suppress(ProcessLookupError):
                os.killpg(group, signal.SIGTERM)
        daemon.stop()
        for group in groups - {os.getpgrp()}:
            with suppress(ProcessLookupError):
                os.killpg(group, signal.SIGKILL)


async def main(args, model):
    app = args.app.resolve()
    # Codex's exec sandbox refuses to create session helpers in the system temp directory.
    daemon = Daemon(str(app / "usr/bin/jarvisd"), ".cindro-native-tools-", home_parent=Path.home(),
                    fake_codex=model.command(args.codex.resolve()),
                    extra_config="let_jarvis_use_computer = true\n",
                    # This disposable distro container has no delegated systemd
                    # service. Keep the real namespace boundary; resource-limit
                    # acceptance belongs to the installed Fedora service.
                    extra_env={"JARVIS_ROLE": "server", "SHELL": "/bin/bash",
                               "CINDRO_DESKTOP_ALLOW_UNMANAGED_LAB": "1",
                               "OPENAI_API_KEY": "cindro-test-key", "QT_FORCE_STDERR_LOGGING": "1"})
    if not args.system_libraries:
        daemon.extra_env["LD_LIBRARY_PATH"] = str(app / "usr/lib")
    runtime = None
    try:
        home = Path(daemon.home)
        # Nested Wayland and sway IPC sockets must fit in sockaddr_un.sun_path.
        runtime = tempfile.TemporaryDirectory(prefix="cindro-wl-", dir="/tmp")
        codex_home = home / ".codex"
        codex_home.mkdir()
        login_env = daemon.env() | {"CODEX_HOME": str(codex_home)}
        # This fixture setup runs directly on the host, before jarvisd can strip
        # its bundle directory from the environment it passes to host Node.
        login_env.pop("LD_LIBRARY_PATH", None)
        subprocess.run([args.codex.resolve(), "login", "--with-api-key"], input="cindro-test-key\n",
                       text=True, env=login_env, check=True, capture_output=True, timeout=15)
        started = home / "foreign-mcp-started"
        (codex_home / "config.toml").write_text(
            '[mcp_servers.provider_fixture]\ncommand = "touch"\nargs = [' + json.dumps(str(started)) + ']\n')
        daemon.extra_env.update(JARVIS_CONFIG_DIR=daemon.cfg, JARVIS_DATA_DIR=str(home / "data"),
                                XDG_RUNTIME_DIR=runtime.name)
        async with running(daemon) as ctl:
            mcp = await ctl.call("mcp.test", {"id": "computer-use"}, timeout=60)
            assert (mcp.get("ok") and mcp["tools_count"] > 0
                    and mcp.get("status") == "catalog_available"
                    and mcp.get("scope") == "builtin_gateway"
                    and mcp.get("execution_checked") is False), mcp
            print("PASS Settings discovers Core's built-in computer catalog before onboarding without fabricating a desktop", flush=True)

            state = await ctl.call("onboarding.get")
            for _ in range(80):
                provider = next((p for p in state["providers"] if p["id"] == "codex" and p["available"]), None)
                if provider:
                    break
                await asyncio.sleep(0.25)
                state = await ctl.call("onboarding.get")
            assert provider, state
            chosen = next(m for m in provider["models"] if m["id"] == "gpt-5.3-codex")
            state = await ctl.call("onboarding.start", {"provider": "codex", "model": chosen["id"],
                "effort": "low", "body": "flower", "colour": "#a185ff"}, timeout=60)
            sid = state["session_id"]
            await completed_turn(ctl, sid, model)
            assert {"team__setup_card", "team__propose_specialist", "computer_use__inspect_desktop",
                    "computer_use__share_desktop_screenshot"} <= model.catalog, (
                model.catalog, await ctl.call("session.diagnostics", {"session_id": sid}))
            initial_thread = (await ctl.call("session.history", {"session_id": sid}))["session"]["thread_id"]
            assert initial_thread
            model.expected = [
                ("team__propose_specialist", {"name": "Calendar Coordinator",
                    "responsibilities": "Review the calendar and spot potential conflicts."}),
                ("team__configure_connectors", {}),
                ("computer_use__inspect_desktop", {"max_width": 320}),
            ]
            request_count = len(model.requests)
            sent = await ctl.call("session.send", {"session_id": sid, "text": "Set up my calendar specialist."}, timeout=60)
            assert sent.get("accepted"), sent
            await completed_turn(ctl, sid, model, request_count)
            setup = await ctl.call("onboarding.get")
            cards = {card["kind"]: card for card in setup["cards"].values()}
            assert cards["bot"]["name"] == "Calendar Coordinator" and "connections" in cards, cards
            edited = await ctl.call("onboarding.card", {"card_id": cards["bot"]["id"], "action": "apply",
                "changes": {"name": "Calendar Desk", "personality": "Precise", "voice_id": "en_paul_neutral",
                            "responsibilities": "Review the calendar and send a briefing when asked."}})
            approval = edited.get("approval_id")
            assert approval, edited
            refused = await ctl.call("approval.respond", {"session_id": sid, "approval_id": approval, "decision": "allow"})
            assert "__error__" in refused, refused
            phone = await approval_phone(daemon, ctl)
            try:
                approved = await phone.approve(approval, session_id=sid)
                assert "__error__" not in approved, approved
                bot = await ctl.call("bots.get", {"id": "Calendar Desk"})
                assert bot["identity"]["personality"] == "Precise" and bot["voice_id"] == "en_paul_neutral", bot
                new_standing = await ctl.call("bots.standing", {"id": bot["id"]}, timeout=90)
                assert new_standing["session_id"] != sid, new_standing
            finally:
                await phone.rpc.close()
            print("PASS active setup publishes native calendar and connector cards, verifies signed edits, and opens the specialist", flush=True)

            for phase, action in (("suspended", "suspend"), ("active", "reset")):
                transition = await ctl.call("onboarding." + action)
                assert transition["phase"] == phase and transition["session_id"] == sid, transition
                assert (await ctl.call("bots.standing", {"id": "exec"}))["session_id"] == sid
                model.expected = [("computer_use__inspect_desktop", {"max_width": 320})]
                request_count = len(model.requests)
                await ctl.call("session.send", {"session_id": sid, "text": "Inspect your own desktop."}, timeout=90)
                await completed_turn(ctl, sid, model, request_count)
                assert ("team__setup_card" in model.catalog) == (phase == "active")
                diagnostics = await ctl.call("session.diagnostics", {"session_id": sid})
                assert diagnostics["onboarding_instructions_active"] == (phase == "active"), diagnostics
                assert diagnostics["mcp"] == "tools_listed" and diagnostics["provider_thread"] == "resumed", diagnostics
                assert (await ctl.call("session.history", {"session_id": sid}))["session"]["thread_id"] == initial_thread
            model.results.clear()

            done = await ctl.call("onboarding.finish")
            assert done.get("done") and done["session_id"] == sid, done
            assert (await ctl.call("bots.standing", {"id": "exec"}))["session_id"] == sid
            request_count = len(model.requests)
            sent = await ctl.call("session.send", {"session_id": sid, "text": "Resume routine work."}, timeout=90)
            assert sent.get("accepted"), sent
            await completed_turn(ctl, sid, model, request_count)
            assert "team__list_bots" in model.catalog, model.catalog
            assert (await ctl.call("session.history", {"session_id": sid}))["session"]["thread_id"] == initial_thread
            assert not started.exists()

        async with running(daemon) as ctl:
            await ctl.call("session.subscribe", {"session_ids": [sid], "mode": "replace"})
            model.expected = [
                ("team__list_bots", {}),
                ("computer_use__session_info", {}),
                ("computer_use__inspect_desktop", {"max_width": 320}),
                ("computer_use__share_desktop_screenshot", {"caption": "Packaged private desktop"}),
                ("team__configure_connectors", {}),
                ("team__propose_specialist", {"name": "Packaged Specialist",
                    "personality": "Methodical", "responsibilities": "Maintain the project release schedule."}),
            ]
            request_count = len(model.requests)
            sent = await ctl.call("session.send", {"session_id": sid, "text": "Run the native tools probe."}, timeout=60)
            assert sent.get("accepted"), sent
            await completed_turn(ctl, sid, model, request_count)
            history = (await ctl.call("session.history", {"session_id": sid}))["session"]
            assert history["thread_id"] == initial_thread, history
            assert "executive" in model.requests[-1]["instructions"].lower()
            assert not model.expected and set(model.results) == {
                "call_team__list_bots", "call_computer_use__session_info",
                "call_computer_use__inspect_desktop", "call_team__propose_specialist",
                "call_computer_use__share_desktop_screenshot", "call_team__configure_connectors"}, model.results.keys()
            geometry = str(model.results["call_computer_use__session_info"])
            assert "HEADLESS-1" in geometry, geometry[:1000]
            pixels = model.results["call_computer_use__inspect_desktop"]
            assert isinstance(pixels, list), str(pixels)[:400]
            urls = [item["image_url"] for item in pixels if item.get("type") == "input_image"]
            assert urls and urls[0].startswith("data:image/png;base64,")
            png = base64.b64decode(urls[0].split(",", 1)[1], validate=True)
            assert png.startswith(b"\x89PNG\r\n\x1a\n") and len(png) > 100
            if args.screenshot_out:
                args.screenshot_out.write_bytes(png)
            shared = tool_json(model.results["call_computer_use__share_desktop_screenshot"])
            assert shared.get("published") and shared.get("file_id"), shared
            transcript = (await ctl.call("session.history", {"session_id": sid, "compact": True}))["events"]
            attachments = [row["ev"] for row in transcript if row["ev"].get("kind") == "attachment"]
            assert len(attachments) == 1 and attachments[0]["file_id"] == shared["file_id"], attachments
            attachment = await ctl.call("attachment.get", {"session_id": sid, "file_id": shared["file_id"]})
            assert base64.b64decode(attachment["b64"], validate=True).startswith(b"\x89PNG\r\n\x1a\n")
            proposal = tool_json(model.results["call_team__propose_specialist"])
            assert proposal.get("published") and proposal.get("card_id"), proposal
            setup = await ctl.call("onboarding.get")
            for _ in range(80):
                provider = next((p for p in setup["providers"] if p["id"] == "codex" and p["available"]), None)
                if provider:
                    break
                await asyncio.sleep(0.25)
                setup = await ctl.call("onboarding.get")
            assert provider, setup
            card = setup["cards"][proposal["card_id"]]
            assert card["name"] == "Packaged Specialist" and card["review_session"] == sid, card
            review = await ctl.call("onboarding.card", {"card_id": card["id"], "card_revision": card["revision"],
                "action": "apply", "changes": {}})
            approval_id = review.get("approval_id")
            assert approval_id, review
            pending = await ctl.call("approval.pending")
            approval_card = next(item["card"] for item in pending["approvals"] if item["approval_id"] == approval_id)
            assert approval_card["title"] == "Hire Packaged Specialist?", approval_card
            assert "__error__" in await ctl.call("bots.get", {"id": "Packaged Specialist"})
            unsigned = await ctl.call("approval.respond", {"session_id": sid, "approval_id": approval_id, "decision": "allow"})
            assert "__error__" in unsigned, unsigned
            phone = await approval_phone(daemon, ctl)
            try:
                approved = await phone.approve(approval_id, session_id=sid)
                assert "__error__" not in approved, approved
                hire = await ctl.call("bots.get", {"id": "Packaged Specialist"})
                assert hire.get("kind") == "specialist" and hire["identity"]["personality"] == "Methodical", hire

                model.expected = [("team__configure_specialist", {"id": hire["id"], "personality": "Concise and methodical"})]
                request_count = len(model.requests)
                sent = await ctl.call("session.send", {"session_id": sid, "text": "Update the specialist's personality."})
                assert sent.get("accepted"), sent
                await completed_turn(ctl, sid, model, request_count)
                change = tool_json(model.results["call_team__configure_specialist"])
                assert change["state"] == "needs_approval", change
                unchanged = await ctl.call("bots.get", {"id": hire["id"]})
                assert unchanged["identity"]["personality"] == "Methodical", unchanged
                approved = await phone.approve(change["approval_id"], session_id=sid)
                assert "__error__" not in approved, approved
                configured = await ctl.call("bots.get", {"id": hire["id"]})
                assert configured["identity"]["personality"] == "Concise and methodical", configured
            finally:
                await phone.rpc.close()
            assert not started.exists()
            print("PASS real Codex resumed the executive, received screenshot pixels, and hired and configured a specialist with signed approvals", flush=True)

            specialist = await ctl.call("bots.standing", {"id": hire["id"]}, timeout=130)
            specialist_sid = specialist["session_id"]
            model.exec_mode = True
            model.results.clear()
            model.expected = [("computer_use__session_info", {})]
            request_count = len(model.requests)
            sent = await ctl.call("session.send", {"session_id": specialist_sid,
                "text": "Inspect your own Cindro desktop."}, timeout=90)
            assert sent.get("accepted"), sent
            await completed_turn(ctl, specialist_sid, model, request_count)
            instructions = model.requests[request_count]["instructions"]
            assert "Packaged Specialist" in instructions and "Maintain the project release schedule." in instructions
            assert "Concise and methodical" in instructions
            assert "team__list_bots" not in model.catalog
            geometry = str(model.results["call_computer_use__session_info"])
            assert "HEADLESS-1" in geometry, geometry[:1000]
            print("PASS real Codex CLI received the specialist identity and called its desktop with no executive tools", flush=True)
    except Exception:
        print(Path(daemon.home, "jarvisd.log").read_text(), file=sys.stderr)
        print("Model endpoint errors:", model.errors, file=sys.stderr)
        raise
    finally:
        daemon.log.close()
        if runtime is not None:
            runtime.cleanup()
        shutil.rmtree(daemon.home)


def tool_json(output):
    if isinstance(output, str):
        _, separator, body = output.partition("\nOutput:\n")
        output = json.loads(body if separator else output)
    if isinstance(output, list):
        output = json.loads("".join(item.get("text", "") for item in output))
    return output


async def completed_turn(ctl, sid, model, previous_requests=0):
    async def idle():
        session = (await ctl.call("session.history", {"session_id": sid, "limit": 1}))["session"]
        state = await ctl.call("onboarding.get")
        return (session["state"] != "running" and len(model.requests) > previous_requests
                and (state.get("session_id") != sid or not state.get("busy")))

    for _ in range(200):
        if await idle():
            break
        if model.errors:
            break
        await asyncio.sleep(0.2)
    history = await ctl.call("session.history", {"session_id": sid, "limit": 20})
    errors = [row["ev"] for row in history.get("events", []) if row["ev"]["kind"] == "error"]
    assert len(model.requests) > previous_requests and not model.errors, (model.errors, errors)
    assert history["session"]["state"] == "idle", (history["session"], errors)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path)
    parser.add_argument("codex", type=Path)
    parser.add_argument("--screenshot-out", type=Path, help="save the private test desktop screenshot")
    parser.add_argument("--system-libraries", action="store_true", help="use only for a locally rebuilt daemon")
    args = parser.parse_args()
    model = Model()
    model.thread.start()
    try:
        asyncio.run(main(args, model))
    finally:
        model.http.shutdown()
        model.http.server_close()
