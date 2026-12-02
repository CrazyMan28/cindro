#!/usr/bin/env python3
"""Exercise the Core boundary for legacy Outpost tools with a real relay and Go agent.

env -u PYTHONPATH uv run --with websockets --with pynacl --with cryptography \
    python scripts/outpost_fleet_gateway_smoke.py --jarvisd build/daemon/jarvisd

Add --x11-size 640x480 when DISPLAY points to a disposable X11 server.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import tempfile

from mcp_gateway_smoke import gw, tool_text
from outpost_lend_toggle import http, _up
from smoke_lib import Daemon, control, find_jarvisd, free_port, wait_for

REPO = Path(__file__).resolve().parents[1]


def stop(process):
    if process and process.poll() is None:
        process.terminate()
        try:
            process.wait(5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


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

            async def inventory():
                result = await mcp("tools/call", {"name": "remote__list_devices", "arguments": {}})
                return json.loads(tool_text(result))["devices"]

            await mcp("initialize")
            tools = await mcp("tools/list")
            tool_names = {tool["name"] for tool in tools["result"]["tools"]}
            assert {"outpost__outpost_exec", "outpost__outpost_screenshot"}.isdisjoint(tool_names)
            route = await mcp("tools/call", {"name": "fleet__route",
                "arguments": {"machine_id": machine, "capability": "exec"}})
            assert not route["result"].get("isError"), tool_text(route)
            model_route = json.loads(tool_text(route))["machine"]
            assert "connection_generation" not in model_route and "approved_dirs" not in model_route, model_route
            print("PASS  Core MCP selected the exact enrolled Go agent", flush=True)
            known = next(row for row in await inventory() if row["device_id"] == machine)
            assert known["online"] and known["operator_only"] and known["route"] == "fleet__route", known
            assert not known["environments"][0]["tools"], known
            print("PASS  the bot can see its enrolled legacy Outpost agent as operator-only", flush=True)

            marker = root / "approved"
            call = {"name": "outpost__outpost_exec", "arguments": {
                "machine": machine, "cmd": "touch " + shlex.quote(str(marker)),
            }}
            denied = await mcp("tools/call", call)
            assert denied["result"].get("isError") and not marker.exists(), denied
            if x11_size:
                capture = {"name": "outpost__outpost_screenshot", "arguments": {"machine": machine}}
                assert (await mcp("tools/call", capture))["result"].get("isError")
            operator_result = await admin.call("outpost.exec", call["arguments"])
            assert "__error__" not in operator_result and marker.exists(), operator_result
            print("PASS  cached bot calls are denied while the authenticated operator path still works", flush=True)

            stop(agent)

            async def offline():
                for row in await inventory():
                    if row["device_id"] == machine and row["state"] == "offline":
                        return row["operator_only"] and not row["environments"][0]["tools"]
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
