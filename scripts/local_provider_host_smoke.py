#!/usr/bin/env python3
"""Standalone Windows: a non-server jarvisd hosts its own device provider over loopback.

Real jarvisd, real device-provider transport and MCP gateway; the provider is a
protocol fixture (not a model). Verifies:
  * mcp.provider.local_owner gives loopback URL + this daemon's identity fingerprint
  * only the local admin may own/configure; a paired device cannot
  * a server-role daemon refuses local_owner (Core keeps per-device owners)
  * the enrolled local provider's tools are callable from an existing conversation
  * a per-bot default computer targets new sessions without select_target
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import os
import sys
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "computer-use"))
from computer_use_mcp.device_provider import ExecutionJournal, Identity, serve_connection

from device_provider_smoke import ReferenceProvider, prepare_conversation
from native_capabilities_smoke import PROVIDER, action_outcome, call_raw, catalog
from onboarding_smoke import until
from smoke_lib import Daemon, admin_allow, control, finish, ok, pair_device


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
        return data
    fixture.report = report
    registration = {"device_id": identity.device_id, "public_key": base64.b64encode(pub).decode(),
        "proof": base64.b64encode(key.sign(b"cindro-provider-owner-v1\0" + owner["client_id"].encode() + b"\0" +
                                           identity.device_id.encode())).decode(),
        "report": await report(), "setup_revision": 1, "sync_only": False, "enabled": True, "bots": ["exec"],
        "environments": {"windows_inventory": "ask", "windows_real": "off", "windows_chrome": "off", "windows_workspace": "off"}, "directories": []}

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
        auth = await admin.call("mcp.gateway.token", {"session_id": sid})
        target = {"device_id": identity.device_id, "environment": "windows_inventory"}
        assert (await call_raw(auth, "remote__select_target", target))["state"] == "ready"
        assert "remote__echo" in await catalog(auth)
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

        bad = await admin.call("mcp.provider.default_target", {"bot_id": "exec", "device_id": "0123456789abcdef",
                                                               "environment": "windows_inventory"})
        assert "__error__" in bad
        assert "__error__" not in await admin.call("mcp.provider.default_target",
            {"bot_id": "exec", "device_id": identity.device_id, "environment": "windows_inventory"})
        targets = await admin.call("mcp.provider.default_targets")
        assert targets["targets"]["exec"]["device_id"] == identity.device_id, targets
        sid2 = (await admin.call("session.create", {"agent": "exec"})).get("session_id") or sid
        auth2 = await admin.call("mcp.gateway.token", {"session_id": sid2})
        devices = await call_raw(auth2, "remote__list_devices")
        assert devices.get("bot_default_target", {}).get("device_id") == identity.device_id, devices
        assert "__error__" not in await admin.call("mcp.provider.default_target", {"bot_id": "exec", "device_id": ""})
        ok(True, "a bot's default computer targets its conversations without select_target and can be cleared")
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
