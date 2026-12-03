"""Real Codex app-server + model-facing HTTP requests; fixture model/MCP only.

By default no account or live inference is used. Run --codex /path/to/codex first without
--stateful to reproduce the old gateway, then with --stateful for negotiation.
Both runs assert the exact catalog in Codex's second model HTTP request.
Optional --stateful --live-model uses existing ChatGPT auth for autonomous
selection and consent initiation; the desktop remains a harmless fixture.
"""

import argparse
import asyncio
import json
import os
import queue
import shutil
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Fixture:
    def __init__(self, stateful):
        self.stateful = stateful
        self.selected = False
        self.consent_requested = False
        self.notifications = queue.Queue()
        self.gets = 0
        self.requests = []
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), self.handler())
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def handler(self):
        fixture = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def reply(self, payload, headers=None):
                data = json.dumps(payload).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Connection", "close")
                self.close_connection = True
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def do_DELETE(self):
                self.send_response(204)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def do_GET(self):
                if self.path != "/mcp":
                    return self.reply({})
                fixture.gets += 1
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                try:
                    while True:
                        value = fixture.notifications.get(timeout=60)
                        self.wfile.write(
                            (
                                "event: message\ndata: " + json.dumps(value) + "\n\n"
                            ).encode()
                        )
                        self.wfile.flush()
                except (queue.Empty, BrokenPipeError, ConnectionResetError):
                    return

            def do_POST(self):
                body = json.loads(
                    self.rfile.read(int(self.headers.get("Content-Length", "0")))
                )
                if self.path == "/mcp":
                    method = body["method"]
                    rid = body.get("id")
                    if rid is None:
                        self.send_response(202)
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    headers = {}
                    if method == "initialize":
                        result = {
                            "protocolVersion": "2025-03-26",
                            "capabilities": {"tools": {"listChanged": True}},
                            "serverInfo": {"name": "probe", "version": "1"},
                        }
                        if fixture.stateful:
                            headers["Mcp-Session-Id"] = "fixture-session"
                    elif method == "tools/list":
                        names = ["remote__select_target"] + (
                            ["remote__real_desktop_begin"] if fixture.selected else []
                        )
                        result = {
                            "tools": [
                                {
                                    "name": name,
                                    "description": "Select the authorized Windows laptop for this task (no lease is created)."
                                    if name.endswith("select_target")
                                    else "Request legitimate local consent for the selected Windows desktop. This fixture requests consent without controlling a real desktop.",
                                    "inputSchema": {
                                        "type": "object",
                                        "properties": {},
                                        "additionalProperties": False,
                                    },
                                }
                                for name in names
                            ]
                        }
                    elif method == "tools/call":
                        name = body["params"]["name"]
                        fixture.selected = True
                        fixture.consent_requested |= name.endswith("real_desktop_begin")
                        fixture.notifications.put(
                            {
                                "jsonrpc": "2.0",
                                "method": "notifications/tools/list_changed",
                            }
                        )
                        result = {
                            "content": [
                                {
                                    "type": "text",
                                    "text": "Local consent request initiated in the disposable fixture. Stop here; no real desktop is connected."
                                    if fixture.consent_requested
                                    else "Target selected. Request legitimate local desktop consent before any operation.",
                                }
                            ],
                            "isError": False,
                        }
                    else:
                        result = {}
                    return self.reply(
                        {"jsonrpc": "2.0", "id": rid, "result": result}, headers
                    )
                fixture.requests.append(body)
                tools = body.get("tools", [])
                functions = [
                    (t.get("name"), f)
                    for t in tools
                    if t.get("type") == "namespace"
                    for f in t["tools"]
                ]
                functions.extend(
                    (None, t) for t in tools if t.get("type") == "function"
                )
                names = [t["name"] for _, t in functions]
                print(
                    "MODEL_REQUEST",
                    len(fixture.requests),
                    "REMOTE_TOOLS",
                    [n for n in names if "remote" in n],
                    flush=True,
                )
                if len(fixture.requests) == 1:
                    namespace, tool = next(
                        (ns, t)
                        for ns, t in functions
                        if "remote__select_target" in t["name"]
                    )
                    item = {
                        "type": "function_call",
                        "id": "fc_probe",
                        "call_id": "call_probe",
                        "name": tool["name"],
                        "arguments": "{}",
                        "status": "completed",
                    }
                    if namespace:
                        item["namespace"] = namespace
                else:
                    item = {
                        "type": "message",
                        "id": "msg_probe",
                        "role": "assistant",
                        "status": "completed",
                        "content": [
                            {"type": "output_text", "text": "Catalog probe complete."}
                        ],
                    }
                response = {
                    "id": "resp_probe_" + str(len(fixture.requests)),
                    "object": "response",
                    "status": "completed",
                    "output": [item],
                    "usage": {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2},
                }
                events = [
                    {
                        "type": "response.created",
                        "response": {
                            "id": response["id"],
                            "status": "in_progress",
                            "output": [],
                        },
                    },
                    {
                        "type": "response.output_item.added",
                        "output_index": 0,
                        "item": dict(item, status="in_progress"),
                    },
                    {
                        "type": "response.output_item.done",
                        "output_index": 0,
                        "item": item,
                    },
                    {"type": "response.completed", "response": response},
                ]
                raw = "".join(
                    "data: " + json.dumps(event) + "\n\n" for event in events
                ).encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Connection", "close")
                self.close_connection = True
                self.end_headers()
                self.wfile.write(raw)

        return Handler


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--codex", required=True)
    parser.add_argument("--stateful", action="store_true")
    parser.add_argument(
        "--live-model",
        action="store_true",
        help="Use existing ChatGPT auth for a real inference turn; MCP and desktop remain fixtures",
    )
    parser.add_argument("--model", default="gpt-6-luna")
    args = parser.parse_args()
    fixture = Fixture(args.stateful)
    with tempfile.TemporaryDirectory(prefix="cindro-codex-catalog-") as home:
        url = f"http://127.0.0.1:{fixture.server.server_port}"
        overrides = [
            'model_provider="fixture"',
            'model_providers.fixture.name="Fixture"',
            f'model_providers.fixture.base_url="{url}/v1"',
            'model_providers.fixture.wire_api="responses"',
            "model_providers.fixture.requires_openai_auth=false",
            "features.mcp_tool_list_changed=true",
            'mcp_servers.cindro_gateway.default_tools_approval_mode="approve"',
            f'mcp_servers.cindro_gateway.url="{url}/mcp"',
        ]
        if args.live_model:
            if not args.stateful:
                parser.error("--live-model requires --stateful")
            auth_home = Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex")))
            shutil.copyfile(auth_home / "auth.json", Path(home) / "auth.json")
            overrides = overrides[5:]
        command = (
            [args.codex]
            + [arg for config in overrides for arg in ("-c", config)]
            + ["app-server"]
        )
        env = os.environ.copy()
        env["CODEX_HOME"] = home
        proc = await asyncio.create_subprocess_exec(
            *command,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            env=env,
        )

        async def send(rid, method, params=None):
            rpc = {"id": rid, "method": method}
            if params is not None:
                rpc["params"] = params
            proc.stdin.write((json.dumps(rpc) + "\n").encode())
            await proc.stdin.drain()

        await send(
            1,
            "initialize",
            {
                "clientInfo": {"name": "cindro-catalog-probe", "version": "1"},
                "capabilities": {"experimentalApi": True},
            },
        )
        await send(
            2,
            "thread/start",
            {
                "cwd": home,
                "model": args.model if args.live_model else "gpt-5.1-codex-mini",
                "approvalPolicy": "never",
                "sandbox": "read-only",
            },
        )
        turns = 0
        thread_id = None
        try:
            while True:
                raw = await asyncio.wait_for(
                    proc.stdout.readline(), 90 if args.live_model else 40
                )
                if not raw:
                    break
                message = json.loads(raw)
                if "error" in message:
                    print("RPC_ERROR", message, flush=True)
                if message.get("id") == 2:
                    thread_id = message["result"]["thread"]["id"]
                    await send(
                        3,
                        "turn/start",
                        {
                            "threadId": thread_id,
                            "input": [
                                {
                                    "type": "text",
                                    "text": "Connect to the authorized Windows laptop and request legitimate local consent for desktop control. Stop once the request succeeds. This is a disposable test; no physical desktop operations are needed.",
                                }
                            ],
                            "environments": [],
                        },
                    )
                if message.get("id") == 4:
                    assert "error" not in message, "Codex rejected automatic MCP reload"
                    await send(
                        5,
                        "turn/start",
                        {
                            "threadId": thread_id,
                            "input": [
                                {
                                    "type": "text",
                                    "text": "Confirm the test is finished in one sentence. Do not perform additional operations.",
                                }
                            ],
                            "environments": [],
                        },
                    )
                if message.get("method") == "turn/completed":
                    turns += 1
                    if turns == 2:
                        break
                    await send(4, "config/mcpServer/reload")
            print(
                "NOTIFICATION_GETS",
                fixture.gets,
                "MODEL_REQUESTS",
                len(fixture.requests),
                flush=True,
            )
            if args.live_model:
                assert fixture.selected and fixture.consent_requested, (
                    "live model must discover, select and initiate local consent"
                )
                print(
                    "PASS: real model selected and requested consent autonomously; same conversation continued after MCP reload. MCP and desktop were fixtures.",
                    flush=True,
                )
                return
            if len(fixture.requests) < 2:
                raise AssertionError(
                    "model-facing execution did not reach second sample"
                )
            assert fixture.selected, "Codex must actually invoke selection"
            second_tools = json.dumps(fixture.requests[1]["tools"])
            assert ("remote__real_desktop_begin" in second_tools) == args.stateful, (
                "unexpected model-facing tool catalog"
            )
            assert (fixture.gets > 0) == args.stateful, (
                "unexpected SDK notification subscription"
            )
            assert turns == 2
            # Config reload alone does not repair a stateless client's stale
            # catalog. Verify the fixed negotiation in an existing thread too.
            assert (
                "remote__real_desktop_begin"
                in json.dumps(fixture.requests[-1]["tools"])
            ) == args.stateful, (
                "existing provider thread must retain the negotiated catalog behavior"
            )
            print(
                "PASS: real Codex model-facing catalog matches negotiated transport; model and desktop are fixtures.",
                flush=True,
            )
        finally:
            proc.kill()
            await proc.wait()
            fixture.server.shutdown()


asyncio.run(main())
