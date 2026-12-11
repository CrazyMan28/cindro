#!/usr/bin/env python3
"""Link the coding provider in this container to the Core next to it, over Core's
control WebSocket with its admin token (the same flow as scripts/device_provider_smoke.py):

    core_link.py pair      mcp.provider.pair_start -> `cindro-coding-provider pair` (skipped once paired)
    core_link.py approve   wait until the provider is online, then mcp.provider.approve (pin its
                           tool manifest) -> grants.set_agent -> devices.lend.set {coding: ask}
    core_link.py status    what Core sees: the device, its environments and tools (JSON)

Environment: CINDRO_CONTROL_URL (ws://127.0.0.1:8795/control/ws), CINDRO_DEVICE_URL
(ws://127.0.0.1:8796/device/ws), CINDRO_CORE_CONFIG (/core-config: Core's ~/.config/jarvis,
read-only), CINDRO_GRANT_AGENTS (bots that may use it, default "exec"), CODING_DEVICE_NAME.
Runs with the provider venv's Python (websockets is there).
"""
from __future__ import annotations

import argparse
import asyncio
import itertools
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from websockets.asyncio.client import connect

CONTROL = os.environ.get("CINDRO_CONTROL_URL", "ws://127.0.0.1:8795/control/ws")
DEVICE = os.environ.get("CINDRO_DEVICE_URL", "ws://127.0.0.1:8796/device/ws")
CORE_CONFIG = Path(os.environ.get("CINDRO_CORE_CONFIG", "/core-config"))
PROVIDER = os.environ.get("CINDRO_CODING_PROVIDER", "cindro-coding-provider")
ENVIRONMENT = "coding"


def say(*parts) -> None:
    print("[core-link]", *parts, file=sys.stderr, flush=True)


def admin_token() -> str:
    for path in (CORE_CONFIG / "admin" / "admin_token", CORE_CONFIG / "control_token"):
        try:
            return path.read_text().strip()
        except OSError:
            continue
    return ""


class Control:
    def __init__(self, ws):
        self.ws, self.ids = ws, itertools.count(1)

    @classmethod
    async def open(cls, timeout: float = 120.0) -> "Control":
        deadline, last = time.monotonic() + timeout, "no admin token yet"
        while time.monotonic() < deadline:
            token = admin_token()
            if token:
                try:
                    control = cls(await connect(f"{CONTROL}?token={token}", max_size=None, open_timeout=5))
                    await control.call("ping")
                    return control
                except Exception as exc:  # Core still starting
                    last = repr(exc)
            await asyncio.sleep(1)
        raise SystemExit(f"Core's control socket did not answer at {CONTROL}: {last}")

    async def call(self, method: str, params: dict | None = None) -> dict:
        mid = next(self.ids)
        await self.ws.send(json.dumps({"v": 1, "id": mid, "method": method, "params": params or {}}))
        while True:
            message = json.loads(await asyncio.wait_for(self.ws.recv(), 30))
            if message.get("id") == mid:
                if message.get("ok"):
                    return message.get("result", {})
                raise RuntimeError(f"{method}: {message.get('error')}")

    async def close(self) -> None:
        await self.ws.close()


def provider_status() -> dict:
    out = subprocess.run([PROVIDER, "status", "--json"], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


async def device_entry(control: Control, device_id: str) -> dict:
    devices = (await control.call("mcp.studio.devices")).get("devices", [])
    return next((d for d in devices if d.get("device_id") == device_id), {})


async def pair(_args) -> int:
    status = provider_status()
    if status["paired"]:
        say(f"already paired as {status['name']!r} ({status['device_id']})")
        return 0
    control = await Control.open()
    try:
        started = await control.call("mcp.provider.pair_start")
    finally:
        await control.close()
    name = os.environ.get("CODING_DEVICE_NAME", "Docker coding worker")
    say(f"pairing {name!r} with code {started['code']}")
    done = subprocess.run([PROVIDER, "pair", "--url", DEVICE, "--code", started["code"],
                           "--fingerprint", started["provider_fingerprint"], "--name", name])
    return done.returncode


async def approve(args) -> int:
    device_id = provider_status()["device_id"]
    control = await Control.open()
    try:
        deadline, entry = time.monotonic() + args.timeout, {}
        while time.monotonic() < deadline:
            entry = await device_entry(control, device_id)
            if entry.get("state") == "online" and entry.get("manifest_hash"):
                break
            await asyncio.sleep(0.5)
        else:
            say(f"the provider did not come online within {args.timeout:.0f}s: {json.dumps(entry)[:400]}")
            return 1
        if not entry.get("pinned"):
            await control.call("mcp.provider.approve", {"device_id": device_id, "manifest_hash": entry["manifest_hash"]})
            say(f"approved tool manifest {entry['manifest_hash'][:12]}")
        for agent in filter(None, os.environ.get("CINDRO_GRANT_AGENTS", "exec").split(",")):
            await control.call("grants.set_agent", {"agent": agent.strip(), "group": f"device.{device_id}", "mode": "a"})
        await control.call("devices.lend.set", {"device_id": device_id,
                                                "patch": {"provider_environments": {ENVIRONMENT: "ask"}}})
        entry = await device_entry(control, device_id)
        environments = [e.get("id") for e in entry.get("environments", [])]
        say(f"device {device_id} is {entry.get('state')}, environments {environments}, pinned={entry.get('pinned')}")
        return 0 if ENVIRONMENT in environments else 1
    finally:
        await control.close()


async def status(args) -> int:
    local = provider_status()
    control = await Control.open(timeout=args.timeout)
    try:
        entry = await device_entry(control, local["device_id"]) if local["device_id"] else {}
        result = {"provider": {k: local[k] for k in ("paired", "device_id", "name", "core", "enabled", "folders")},
                  "core_device": entry}
        try:  # Core's coding RPC (docs/CODING_WORKERS.md), when this Core has it
            result["coding.agents"] = await control.call("coding.agents")
        except Exception as exc:
            result["coding.agents"] = {"unavailable": str(exc)[:200]}
    finally:
        await control.close()
    if args.summary:
        coding = next((e for e in entry.get("environments", []) if e.get("id") == ENVIRONMENT), {})
        print(json.dumps({"device_id": entry.get("device_id"), "state": entry.get("state"), "pinned": entry.get("pinned"),
                          "environment": coding.get("id"), "type": coding.get("type"),
                          "tools": {t.get("name"): t.get("state") for t in coding.get("tools", [])}}, indent=2))
    else:
        print(json.dumps(result, indent=2))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("pair")
    approve_p = sub.add_parser("approve")
    approve_p.add_argument("--timeout", type=float, default=90.0)
    status_p = sub.add_parser("status")
    status_p.add_argument("--timeout", type=float, default=30.0)
    status_p.add_argument("--summary", action="store_true", help="Only the coding environment and its tool states")
    args = parser.parse_args()
    return asyncio.run({"pair": pair, "approve": approve, "status": status}[args.command](args))


if __name__ == "__main__":
    sys.exit(main())
