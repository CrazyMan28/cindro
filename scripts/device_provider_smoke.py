#!/usr/bin/env python3
"""Real Core, paired-device transport and MCP gateway with synthetic provider executors."""
from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
import os
import sys

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from websockets.asyncio.client import connect

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "computer-use"))
from computer_use_mcp.device_provider import (
    ExecutionJournal, Identity, _verified_invocation, authenticate, enroll, serve_connection,
)

from native_capabilities_smoke import PROVIDER, action_outcome, call, call_raw, catalog
from onboarding_smoke import start, turn, until
from smoke_lib import Daemon, approval_phone, control, finish, ok


class ReferenceProvider:
    def __init__(self):
        self.version = 1
        self.available = True
        self.entered = asyncio.Event()
        self.release = asyncio.Event()
        self.executions = 0

    async def report(self):
        return {"provider": "fixture", "version": "1", "environments": [{"id": "fixture", "type": "native", "tools": [
            {"name": "echo", "description": "Echo a test value", "schemaVersion": self.version, "available": self.available,
             "inputSchema": {"type": "object", "properties": {"value": {"type": "string"}}, "required": ["value"],
                             "additionalProperties": False}}
        ]}]}

    async def invoke(self, authorization, progress):
        self.executions += 1
        self.entered.set()
        await progress({"step": "accepted"})
        values = authorization["args"]["arguments"]
        if values["value"] == "block":
            await self.release.wait()
        return {"echo": values["value"]}

    async def cancel(self, authorization):
        return True  # fixture only performs interruptible async work


async def run(daemon):
    admin = await control(daemon)
    sid = (await start(admin, False))["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda state: not state["busy"], timeout=60)
    assert "__error__" not in await admin.call("onboarding.finish")
    phone = await approval_phone(daemon, admin, "device-provider-approval-fixture")
    await turn(admin, sid, "Inspect my enrolled device when available.")
    auth = await admin.call("mcp.gateway.token", {"session_id": sid})
    assert "remote__echo" not in await catalog(auth)
    pair = await admin.call("devices.pair_start", {"role": "provider"})
    fingerprint = pair["provider_fingerprint"]
    identity = Identity(Ed25519PrivateKey.generate(), fingerprint)
    device_id = await enroll(daemon.device_url(), identity,
                             {"name": "Victus fixture", "platform": "windows", "kind": "laptop", "pair_code": pair["code"]})
    target = {"device_id": device_id, "environment": "fixture"}
    fixture = ReferenceProvider()
    journal = ExecutionJournal(Path(daemon.home) / "provider-test.sqlite")

    async def studio():
        data = await admin.call("mcp.studio.devices")
        return next(item for item in data["devices"] if item["device_id"] == device_id)

    async def launch():
        task = asyncio.create_task(serve_connection(daemon.device_url(), identity, fixture, journal))
        await until(studio, lambda device: device["state"] == "online", timeout=10)
        return task

    async def stop(task):
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        await until(studio, lambda device: device["state"] == "offline", timeout=10)

    task = await launch()
    try:
        status = await studio()
        manifest = status["manifest_hash"]
        ok(not status["pinned"] and not (await call_raw(auth, "remote__list_devices"))["devices"],
           "pairing plus capability reporting grants no model access")
        wrong_pin = await admin.call("mcp.provider.approve", {"device_id": device_id, "manifest_hash": "stale"})
        assert wrong_pin["__error__"]["code"] == "catalog_changed", wrong_pin
        for method, params in [
            ("mcp.provider.approve", {"device_id": device_id, "manifest_hash": manifest}),
            ("grants.set_agent", {"agent": "exec", "group": f"device.{device_id}", "mode": "a"}),
            ("devices.lend.set", {"device_id": device_id, "patch": {"provider_environments": {"fixture": "ask"}}}),
        ]:
            result = await admin.call(method, params)
            assert "__error__" not in result, (method, result)
        assert (await call_raw(auth, "remote__select_target", target))["state"] == "ready"
        ok("remote__echo" in await catalog(auth), "the existing permanent session discovers the selected provider")
        descriptor = (await studio())["environments"][0]["tools"][0]
        invocation = target | {"schema_hash": descriptor["schema_hash"], "operation_key": "smoke_operation_1",
                               "arguments": {"value": "verified echo"}, "continuation": "silent"}
        action = await call_raw(auth, "remote__echo", invocation)
        assert action["status"] == "awaiting_approval", action
        assert fixture.executions == 0
        response = await phone.approve(action["approval_id"], session_id=sid)
        assert "__error__" not in response, response
        complete = await action_outcome(admin, action["action_id"])
        assert complete["status"] == "completed", complete
        received = await call(auth, "action_get", {"action_id": action["action_id"]})
        ok(received["action"]["result"]["data"]["echo"] == "verified echo" and fixture.executions == 1,
           "a signed action ran through the authenticated provider and returned the result")
        assert (await call_raw(auth, "remote__echo", invocation))["action_id"] == action["action_id"]
        assert "operation_key_conflict" in await call_raw(auth, "remote__echo", invocation | {"arguments": {"value": "other"}})

        await stop(task)
        ok("remote__echo" not in await catalog(auth) and
           (await call_raw(auth, "remote__list_devices"))["devices"][0]["state"] == "offline",
           "the existing session sees an offline device and live tools are removed")
        task = await launch()
        ok("remote__echo" in await catalog(auth), "unchanged tools return after authenticated reconnection")
        fixture.entered.clear()
        blocked = await call_raw(auth, "remote__echo", invocation | {"operation_key": "smoke_operation_2", "arguments": {"value": "block"}})
        assert blocked["status"] == "awaiting_approval", blocked
        assert "__error__" not in await phone.approve(blocked["approval_id"], session_id=sid)
        await asyncio.wait_for(fixture.entered.wait(), 10)
        cancel = await admin.call("action.cancel", {"action_id": blocked["action_id"]})
        ok(cancel.get("cancellation_requested") and (await action_outcome(admin, blocked["action_id"]))["status"] == "canceled",
           "the Action Manager waits for the provider to confirm cancellation")

        await stop(task)
        wait_action = await call_raw(auth, "remote__wait_for_device", target)
        assert wait_action["continuation"] == "wait" and wait_action["status"] == "authorized", wait_action
        task = await launch()
        ok((await action_outcome(admin, wait_action["action_id"]))["status"] == "completed",
           "the durable wait action completes when the selected environment returns")
        await stop(task)

        async with connect(daemon.device_url(), proxy=None) as socket:
            channel, core_key, accepted = await authenticate(socket, identity)
            await socket.send(channel.seal({"type": "report", "report": await fixture.report()}))
            await until(studio, lambda device: device["state"] == "online", timeout=10)
            dropped = await call_raw(auth, "remote__echo", invocation | {"operation_key": "smoke_operation_3"})
            assert dropped["status"] == "awaiting_approval", dropped
            assert "__error__" not in await phone.approve(dropped["approval_id"], session_id=sid)
            envelope = channel.open(await asyncio.wait_for(socket.recv(), 10))
            request, digest = _verified_invocation(envelope, core_key, accepted, await fixture.report())
            assert journal.start(request["operation_id"], digest, request["generation"])

            async def no_progress(_):
                pass

            await fixture.invoke(request["authorization"], no_progress)
            journal.finish(request["operation_id"], "completed")
            # Deliberately lose the outcome after the provider executed and
            # committed its receipt, before Core could receive the result.
        ok((await action_outcome(admin, dropped["action_id"]))["status"] == "uncertain",
           "disconnection after dispatch records uncertainty")
        executions = fixture.executions
        task = await launch()
        await until(lambda: admin.call("action.get", {"action_id": dropped["action_id"]}),
                    lambda result: result["action"]["status"] == "completed", timeout=10)
        ok(fixture.executions == executions, "an authenticated receipt reconciles without executing again")

        await stop(task)
        async with connect(daemon.device_url(), proxy=None) as socket:
            channel, _, _ = await authenticate(socket, identity)
            report_frame = channel.seal({"type": "report", "report": await fixture.report()})
            await socket.send(report_frame)
            await socket.send(report_frame)
            await asyncio.wait_for(socket.wait_closed(), 10)
        ok((await studio())["state"] != "online", "replaying an encrypted frame retires the connection")
        task = await launch()

        fixture.version += 1
        await until(studio, lambda device: device["manifest_hash"] != manifest, timeout=10)
        ok("remote__echo" not in await catalog(auth) and "catalog_changed" in await call_raw(auth, "remote__echo", invocation),
           "schema change withdraws tools and denies stale calls without another list")
        revoke = await admin.call("devices.revoke", {"id": device_id})
        assert "__error__" not in revoke, revoke
        assert not (await call_raw(auth, "remote__list_devices"))["devices"]
        async with connect(daemon.device_url(), proxy=None) as socket:
            try:
                await authenticate(socket, identity)
            except Exception:
                ok(True, "revoked provider cannot authenticate again")
            else:
                ok(False, "revoked provider cannot authenticate again")
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        journal.close()
        await phone.rpc.close()
        await admin.close()


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    daemon = Daemon(args.jarvisd, "device-provider-smoke-", fake_codex=PROVIDER,
                    extra_env={"JARVIS_ROLE": "server", "JARVIS_DEVICE_HEARTBEAT_MS": "600",
                               **{k: os.environ[k] for k in ("QT_PLUGIN_PATH",) if k in os.environ}})
    daemon.start()
    try:
        await daemon.wait_ready()
        await run(daemon)
    finally:
        daemon.stop()
        daemon.log.close()
    return finish(daemon, args.keep)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
