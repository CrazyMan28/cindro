#!/usr/bin/env python3
"""Exercise signed fleet calls across a real jarvisd, Outpost relay, and Go agent.

env -u PYTHONPATH uv run --with websockets --with pynacl --with cryptography \
    python scripts/outpost_fleet_gateway_smoke.py --jarvisd build/daemon/jarvisd

Add --x11-size 640x480 when DISPLAY points to a disposable X11 server.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
from pathlib import Path
import re
import shlex
import struct
import subprocess
import tempfile

from mcp_gateway_smoke import gw, tool_text
from outpost_lend_toggle import http, _up
from smoke_lib import Daemon, admin_allow, control, find_jarvisd, free_port, wait_for

REPO = Path(__file__).resolve().parents[1]


def stop(process):
    if process and process.poll() is None:
        process.terminate()
        try:
            process.wait(5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def approval_id(response):
    found = re.search(r"Waiting for approval \(([^)]+)\)", tool_text(response))
    assert response["result"].get("isError") and found, tool_text(response)
    return found.group(1)


async def smoke(jarvisd, x11_size):
    with tempfile.TemporaryDirectory(prefix="outpost-fleet-smoke-") as directory:
        root = Path(directory)
        agent_binary = root / "outpost-agent"
        subprocess.run(["go", "build", "-o", str(agent_binary), "."], cwd=REPO / "outpost-agent", check=True)
        relay_port = free_port()
        relay_url = f"http://127.0.0.1:{relay_port}"
        relay_home = root / "relay"
        shared = "disposable-outpost-fixture-bearer"
        relay_settings = {"OUTPOST_CONFIG_DIR": str(relay_home), "OUTPOST_MCP_PORT": str(relay_port)}
        environment = dict(os.environ, **relay_settings, OUTPOST_MCP_HOST="127.0.0.1",
                           OUTPOST_ADVERTISE_HOST="127.0.0.1", OUTPOST_MCP_TOKEN=shared)
        daemon = Daemon(jarvisd, "core-", home_parent=root, extra_env=relay_settings | {"JARVIS_ROLE": "server"})
        with (root / "relay.log").open("w") as log:
            relay = subprocess.Popen(["uv", "run", "--frozen", "outpost-mcp"], cwd=REPO / "outpost-mcp",
                                     env=environment, stdout=log, stderr=subprocess.STDOUT)
        agent = None
        try:
            assert await wait_for(lambda: _up(relay_url), 15), "Outpost relay did not start"
            operator = (relay_home / "admin/outpost_operator_token").read_text().strip()

            async def api(method, path, body=None):
                return await asyncio.to_thread(http, method, relay_url + path, body, operator)

            _, pairing = await api("POST", "/api/pair/start", {"name": "fixture-device"})
            _, device = await api("POST", f"/pair/{pairing['bootstrap_id']}/complete", {
                "name": "fixture-device", "os": "linux", "pairing_code": pairing["pairing_code"],
            })
            machine = device["machine_id"]
            fleet_url = f"/api/fleet/{machine}"
            enrollment = {"purpose": "signed fleet smoke", "domain": "personal", "groups": ["lab"]}
            assert (await api("PUT", fleet_url, enrollment))[0] == 200
            agent_home = root / "agent-home"
            local = agent_home / ".config/outpost-agent"
            local.mkdir(parents=True)
            config = local / "agent.json"
            config.write_text(json.dumps(dict(device, allow_exec=True, allow_screenshot=bool(x11_size))))
            config.chmod(0o600)
            agent = subprocess.Popen([str(agent_binary)], env=dict(environment, HOME=str(agent_home)),
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

            async def generation():
                _, response = await api("GET", "/api/fleet")
                return next((row["connection_generation"] for row in response["machines"] if "exec" in row["caps"]), "")

            assert await wait_for(generation, 15), "Go agent never advertised exec"
            daemon.start()
            await daemon.wait_ready()
            admin = await control(daemon)
            for method, args in [
                ("settings.set", {"patch": {"let_jarvis_use_computer": True}}),
                ("mcp.add", {"name": "outpost", "transport": "http", "endpoint": relay_url + "/mcp",
                             "token": shared, "approve": True}),
                ("grants.set_agent", {"agent": "exec", "group": "fleet:lab", "mode": "a"}),
            ]:
                response = await admin.call(method, args)
                assert "__error__" not in response, (method, response)
            session = (await admin.call("bots.standing", {"id": "exec"}))["session_id"]
            await admin.call("session.send", {"session_id": session,
                "text": "Run the authorized disposable test command on fixture-device."})
            endpoint = await admin.call("mcp.gateway.token", {"session_id": session})

            async def mcp(method, params=None):
                code, response = await gw(endpoint["url"], endpoint["token"], method, params)
                assert code == 200, (method, code, response)
                return response

            async def ask_shell(marker):
                call = await mcp("tools/call", {"name": "outpost__outpost_exec", "arguments": {
                    "machine": machine, "cmd": "touch " + shlex.quote(str(marker)),
                }})
                assert not marker.exists()
                return approval_id(call)

            async def inventory():
                result = await mcp("tools/call", {"name": "remote__list_devices", "arguments": {}})
                return json.loads(tool_text(result))["devices"]

            async def approve(id_value, expected):
                allowed = await admin_allow(admin, {"approval_id": id_value})
                assert "__error__" not in allowed, allowed

                async def state():
                    response = await admin.call("approval.status", {"approval_id": id_value})
                    return response if response.get("action_state") in {"completed", "failed"} else None

                response = await wait_for(state, 15)
                assert response and response["action_state"] == expected, response
                return response

            await mcp("initialize")
            tools = await mcp("tools/list")
            assert "outpost__outpost_exec" in [tool["name"] for tool in tools["result"]["tools"]]
            route = await mcp("tools/call", {"name": "fleet__route",
                "arguments": {"machine_id": machine, "capability": "exec"}})
            assert not route["result"].get("isError"), tool_text(route)
            model_route = json.loads(tool_text(route))["machine"]
            assert "connection_generation" not in model_route and "approved_dirs" not in model_route, model_route
            print("PASS  Core MCP selected the exact enrolled Go agent", flush=True)
            known = next(row for row in await inventory() if row["device_id"] == machine)
            assert known["state"] == "ready" and known["route"] == "fleet__route", known
            assert {"name": "outpost__outpost_exec", "state": "approval_required"} in known["environments"][0]["tools"], known
            print("PASS  the same bot can see its authorized Outpost agent in the device inventory", flush=True)

            marker = root / "approved"
            await approve(await ask_shell(marker), "completed")
            assert marker.exists()
            print("PASS  signed Core approval reached the selected Go agent", flush=True)

            stale_marker = root / "stale"
            stale_approval = await ask_shell(stale_marker)
            old_generation = await generation()
            assert (await api("PUT", fleet_url, {**enrollment, "approved_dirs": [str(root)]}))[0] == 200

            async def reconnected():
                current = await generation()
                return current and current != old_generation

            assert await wait_for(reconnected, 15), "Go agent failed to reconnect"
            await approve(stale_approval, "failed")
            assert not stale_marker.exists()
            print("PASS  signed approval on the replaced connection was refused", flush=True)

            if x11_size:
                capture = {"name": "outpost__outpost_screenshot", "arguments": {"machine": machine}}
                capture_approval = approval_id(await mcp("tools/call", capture))
                receipt = await approve(capture_approval, "completed")
                response = (await mcp("tools/call", capture))["result"]
                image = next((item for item in response.get("content", []) if item["type"] == "image"), None)
                assert not response.get("isError") and image and image["mimeType"] == "image/png"
                png = base64.b64decode(image["data"], validate=True)
                assert png.startswith(b"\x89PNG\r\n\x1a\n") and struct.unpack(">II", png[16:24]) == x11_size
                assert image["data"] not in json.dumps(receipt), "approval record contains screenshot pixels"
                assert approval_id(await mcp("tools/call", capture)) != capture_approval
                print(f"PASS  signed one-use {x11_size[0]}×{x11_size[1]} PNG through Core MCP", flush=True)

            stop(agent)

            async def offline():
                for row in await inventory():
                    if row["device_id"] == machine and row["state"] == "offline":
                        return {"name": "outpost__outpost_exec", "state": "offline"} in row["environments"][0]["tools"]
                return False

            assert await wait_for(offline, 10)
            assert "__error__" not in await admin.call("grants.set_agent", {"agent": "exec", "group": "fleet:lab", "mode": "n"})
            assert all(row["device_id"] != machine for row in await inventory())
            print("PASS  an offline fleet agent stays known until its bot grant is revoked", flush=True)
        finally:
            daemon.stop()
            stop(agent)
            stop(relay)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--x11-size", help="Dimensions of the disposable X11 display, for example 640x480")
    args = parser.parse_args()
    jarvisd = find_jarvisd(args.jarvisd)
    if jarvisd is None:
        parser.error("jarvisd is required")
    if args.x11_size and not re.fullmatch(r"[1-9][0-9]*x[1-9][0-9]*", args.x11_size):
        parser.error("--x11-size must be WIDTHxHEIGHT")
    x11_size = tuple(map(int, args.x11_size.split("x"))) if args.x11_size else None
    asyncio.run(smoke(jarvisd, x11_size))


if __name__ == "__main__":
    main()
