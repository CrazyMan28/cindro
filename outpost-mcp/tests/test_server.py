import asyncio
import json
import logging
import os
import socket
import sys

import httpx
import pytest
import websockets


def _free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


@pytest.fixture
async def server(tmp_path):
    port = _free_port()
    token = "selftest-operator"
    admin_dir = tmp_path / "admin"
    admin_dir.mkdir(mode=0o700)
    operator_credential = admin_dir / "outpost_operator_token"
    operator_credential.write_text(token)
    operator_credential.chmod(0o600)
    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    env.update({
        "OUTPOST_MCP_TOKEN": "selftest-mcp", "OUTPOST_MCP_PORT": str(port),
        "OUTPOST_MCP_HOST": "127.0.0.1", "OUTPOST_ADVERTISE_HOST": "127.0.0.1",
        "OUTPOST_CONFIG_DIR": str(tmp_path),
    })
    proc = await asyncio.create_subprocess_exec(
        sys.executable, "-m", "outpost_mcp.server", env=env,
        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"
    async with httpx.AsyncClient() as hc:
        for _ in range(60):
            try:
                if (await hc.get(f"{base}/health", timeout=1)).status_code == 200:
                    break
            except Exception:
                pass
            await asyncio.sleep(0.25)
        else:
            proc.terminate()
            raise AssertionError("outpost-mcp did not become healthy")
    try:
        yield base, port, token
    finally:
        proc.terminate()
        try:
            await asyncio.wait_for(proc.wait(), timeout=5)
        except asyncio.TimeoutError:
            proc.kill()


async def test_health_open_and_machines_gated(server):
    base, _, token = server
    async with httpx.AsyncClient() as hc:
        assert (await hc.get(f"{base}/health")).json()["service"] == "outpost-mcp"
        assert (await hc.get(f"{base}/api/machines")).status_code == 401
        r = await hc.get(f"{base}/api/machines", headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 200 and r.json() == {"machines": []}


async def test_pair_download_gate_and_exec_roundtrip(server):
    base, port, token = server
    auth = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as hc:
        start = (await hc.post(f"{base}/api/pair/start", headers=auth, json={"name": "box"})).json()
        bid = start["bootstrap_id"]
        # the sh script is served open and embeds the bootstrap id
        sh = await hc.get(f"{base}/pair/{bid}/sh")
        assert sh.status_code == 200 and bid in sh.text
        # no binary built for this target -> 404 (gate passed, file missing)
        dl = await hc.get(f"{base}/agent/download/{bid}/windows/riscv64")
        assert dl.status_code == 404
        # complete the pairing (open, one-shot)
        # E04.06: the wrong pairing code is refused
        assert (await hc.post(f"{base}/pair/{bid}/complete",
                              json={"name": "box", "pairing_code": "x"})).status_code == 403
        done = (await hc.post(f"{base}/pair/{bid}/complete",
                              json={"name": "box", "os": "linux", "arch": "amd64",
                                    "pairing_code": start["pairing_code"]})).json()
        assert done["machine_id"] and done["token"]
        assert done["ws_url"] == f"ws://127.0.0.1:{port}/agent/ws"
        # second completion is rejected (one-shot)
        assert (await hc.post(f"{base}/pair/{bid}/complete", json={})).status_code == 403

        # connect a fake agent and answer one exec
        machine_id, mtoken = done["machine_id"], done["token"]

        async def fake_agent():
            async with websockets.connect(f"{done['ws_url']}?token={mtoken}") as ws:
                await ws.send(json.dumps({"type": "hello", "machine_id": machine_id,
                                          "os": "linux", "caps": ["exec", "screenshot"],
                                          "lend": {"exec": True, "screenshot": True},
                                          "version": "0.2.0"}))
                req = json.loads(await ws.recv())
                assert req["type"] == "exec"
                await ws.send(json.dumps({
                    "type": "exec_result", "req_id": req["req_id"], "ok": True,
                    "exit_code": 0, "output": "pong", "error": ""}))
                await asyncio.sleep(0.2)

        agent_task = asyncio.create_task(fake_agent())
        await asyncio.sleep(0.4)  # let the agent register
        machines = (await hc.get(f"{base}/api/machines", headers=auth)).json()["machines"]
        assert machines[0]["caps"] == ["exec"]  # legacy default capture is not opt-in
        res = (await hc.post(f"{base}/api/exec", headers=auth,
                             json={"machine": "box", "cmd": "echo pong"})).json()
        assert res == {"ok": True, "exit_code": 0, "output": "pong", "error": ""}
        await agent_task


async def test_exec_rejects_malformed_json_body(server):
    base, _, token = server
    auth = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as hc:
        r = await hc.post(f"{base}/api/exec",
                          headers={**auth, "Content-Type": "application/json"},
                          content=b"not json")
        assert r.status_code == 400
        assert r.json()["error"] == "bad_request"


async def test_exec_rejects_missing_cmd(server):
    base, _, token = server
    auth = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as hc:
        r = await hc.post(f"{base}/api/exec", headers=auth, json={"machine": "box"})
        assert r.status_code == 400
        assert r.json()["error"] == "bad_request"


# --- Finding 4: POST /api/machines/{id}/revoke must also tear down the hub
# connection, matching its two siblings (the body-param /api/revoke route and
# the outpost_revoke MCP tool). Exercised in-process (not via the subprocess
# `server` fixture) so the test can inspect AgentHub state directly, which
# isn't observable from outside the process.

def test_api_revoke_by_id_route_tears_down_hub_connection(tmp_path, monkeypatch):
    # A single TestClient/lifespan is used for both assertions below: the
    # module-level FastMCP session manager can only be `.run()` once per
    # process, so a second `with TestClient(server_module.app)` block in the
    # same test session raises "can only be called once per instance".
    from starlette.testclient import TestClient

    from outpost_mcp import server as server_module
    from outpost_mcp.agent_hub import AgentConnection, AgentHub
    from outpost_mcp.registry import MachineRegistry

    reg = MachineRegistry(tmp_path / "m.json")
    row = reg.add("box", "linux")["row"]
    hub = AgentHub(reg)
    hub.register(AgentConnection(row["id"], object()))
    assert hub.online(row["id"]) is True

    # Point the module's globals at this test's isolated registry/hub —
    # route closures look these up dynamically each call, so this is
    # sufficient without re-importing the module.
    monkeypatch.setattr(server_module, "registry", reg)
    monkeypatch.setattr(server_module, "hub", hub)
    operator_credential = tmp_path / "admin" / "outpost_operator_token"
    monkeypatch.setattr(server_module.config, "OPERATOR_TOKEN_FILE", operator_credential)
    operator = server_module.config.get_operator_bearer_token()
    auth = {"Authorization": f"Bearer {operator}"}

    with TestClient(server_module.app) as client:
        resp = client.post(f"/api/machines/{row['id']}/revoke", headers=auth)
        assert resp.status_code == 200
        assert resp.json() == {"ok": True, "revoked": True}
        # Before the fix, api_revoke_id only called registry.revoke() and left
        # the AgentConnection registered in the hub — a stale live socket for
        # a machine that no longer exists in the registry.
        assert hub.online(row["id"]) is False
        assert reg.list() == []

        # Unknown machine: still a clean no-op (matches the two siblings).
        resp2 = client.post("/api/machines/ghost/revoke", headers=auth)
        assert resp2.status_code == 200
        assert resp2.json() == {"ok": False, "revoked": False}


async def test_repair_same_name_replaces_old_row(server):
    """Re-pairing a host must replace its registry row, not append a
    same-name duplicate — get()-by-name returns the FIRST match, so a stale
    duplicate would shadow the new machine forever."""
    base, _, token = server
    auth = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as hc:
        ids = []
        for _ in range(2):
            st = (await hc.post(f"{base}/api/pair/start", headers=auth,
                                json={"name": "box"})).json()
            bid = st["bootstrap_id"]
            done = (await hc.post(f"{base}/pair/{bid}/complete",
                                  json={"name": "box", "os": "linux",
                                        "pairing_code": st["pairing_code"]})).json()
            ids.append(done["machine_id"])
        machines = (await hc.get(f"{base}/api/machines", headers=auth)).json()["machines"]
        boxes = [m for m in machines if m["name"] == "box"]
        assert len(boxes) == 1 and boxes[0]["id"] == ids[1]


def test_pairing_routes_refuse_off_tailnet_plain_http():
    """E04.06: no plain-HTTP curl|bash off the tailnet."""
    from starlette.requests import Request
    from outpost_mcp.server import _pairing_peer_ok

    def req(host, scheme="http", headers=()):
        return Request({"type": "http", "scheme": scheme, "path": "/pair/x/sh", "client": (host, 1),
                        "headers": [(k.encode(), v.encode()) for k, v in headers], "query_string": b""})
    assert _pairing_peer_ok(req("127.0.0.1"))
    assert _pairing_peer_ok(req("100.101.102.103"))           # tailnet (CGNAT range)
    assert not _pairing_peer_ok(req("192.168.1.20"))          # LAN, plain http
    assert not _pairing_peer_ok(req("203.0.113.9"))           # internet, plain http
    assert _pairing_peer_ok(req("203.0.113.9", "https"))      # TLS is fine
    # a spoofed X-Forwarded-Proto from a LAN peer is not trusted
    assert not _pairing_peer_ok(req("10.0.0.2", headers=[("x-forwarded-proto", "https")]))


def test_legacy_websocket_credentials_are_removed_from_logs():
    from outpost_mcp.server import _RelayCredentialFilter

    record = logging.LogRecord("uvicorn.error", logging.INFO, __file__, 1,
        '%s - "WebSocket %s" [accepted]', ("127.0.0.1", "/agent/ws?token=disposable-test-token"), None)
    assert _RelayCredentialFilter().filter(record)
    assert record.getMessage() == '127.0.0.1 - "WebSocket /agent/ws" [accepted]'


async def test_fleet_enrollment_requires_admin_credential(server):
    base, _, token = server
    auth = {"Authorization": "Bearer selftest-mcp"}
    admin = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as hc:
        start = (await hc.post(f"{base}/api/pair/start", headers=admin, json={"name": "builder"})).json()
        paired = (await hc.post(f"{base}/pair/{start['bootstrap_id']}/complete", json={
            "pairing_code": start["pairing_code"], "os": "linux"})).json()
        enrollment = f"{base}/api/fleet/{paired['machine_id']}"
        payload = {"purpose": "CI runner", "domain": "personal", "groups": ["ci"],
                   "labels": ["runner"], "approved_dirs": ["/srv/ci"]}
        assert (await hc.get(f"{base}/api/fleet", headers=auth)).json() == {"machines": []}
        assert (await hc.put(enrollment, headers=auth, json=payload)).status_code == 401
        assert (await hc.get(f"{base}/api/machines", headers=auth)).status_code == 401
        assert (await hc.post(f"{base}/api/exec", headers=auth, json={
            "machine": paired["machine_id"], "cmd": "status"})).status_code == 401
        assert (await hc.post(f"{base}/api/screenshot", headers=auth, json={
            "machine": paired["machine_id"]})).status_code == 401
        denied_path = (await hc.put(enrollment, headers=admin, json={**payload, "approved_dirs": ["/srv/../etc"]}))
        assert denied_path.status_code == 400
        accepted = await hc.put(enrollment, headers=admin, json=payload)
        assert accepted.status_code == 200
        assert accepted.json()["machine"]["groups"] == ["ci"]
        assert (await hc.delete(enrollment, headers=auth)).status_code == 401
        assert (await hc.delete(enrollment, headers=admin)).json() == {"unenrolled": True}
        assert (await hc.get(f"{base}/api/fleet", headers=auth)).json() == {"machines": []}
        assert len((await hc.get(f"{base}/api/machines", headers=admin)).json()["machines"]) == 1


async def test_production_inventory_requires_operator_token(server):
    base, _, token = server
    agent = {"Authorization": "Bearer selftest-mcp"}
    operator = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as client:
        start = (await client.post(f"{base}/api/pair/start", headers=operator,
                                   json={"name": "fixture-production"})).json()
        paired = (await client.post(f"{base}/pair/{start['bootstrap_id']}/complete", json={
            "pairing_code": start["pairing_code"], "os": "linux"})).json()
        machine_id = paired["machine_id"]
        enrolled = await client.put(f"{base}/api/fleet/{machine_id}", headers=operator, json={
            "purpose": "Fixture", "domain": "production", "groups": ["production", "dev"],
            "approved_dirs": ["/srv/project"]})
        assert enrolled.status_code == 200
        assert (await client.get(f"{base}/api/fleet", headers=agent)).json() == {"machines": []}
        response = await client.get(f"{base}/api/fleet", headers=operator)
        assert response.status_code == 200
        assert [row["id"] for row in response.json()["machines"]] == [machine_id]


async def test_shared_pairing_bootstrap_cannot_replace_enrollment(server):
    from mcp import ClientSession
    from mcp.client.streamable_http import streamable_http_client

    base, _, token = server
    operator = {"Authorization": f"Bearer {token}"}
    async with httpx.AsyncClient() as client:
        start = (await client.post(f"{base}/api/pair/start", headers=operator, json={"name": "rack"})).json()
        paired = (await client.post(f"{base}/pair/{start['bootstrap_id']}/complete", json={
            "pairing_code": start["pairing_code"], "os": "linux"})).json()
        machine_id = paired["machine_id"]
        enrollment = await client.put(f"{base}/api/fleet/{machine_id}", headers=operator, json={
            "purpose": "fixture", "domain": "production", "groups": ["production"]})
        assert enrollment.status_code == 200

        async with httpx.AsyncClient(headers={"Authorization": "Bearer selftest-mcp"}) as mcp_http:
            async with streamable_http_client(f"{base}/mcp", http_client=mcp_http) as (reader, writer, _):
                async with ClientSession(reader, writer) as session:
                    await session.initialize()
                    response = await session.call_tool("outpost_pair_start", {"name": "different-name"})
                    bootstrap = response.structuredContent
                    assert bootstrap
        denied = await client.post(f"{base}/pair/{bootstrap['bootstrap_id']}/complete", json={
            "pairing_code": bootstrap["pairing_code"], "name": "rack", "os": "linux"})
        assert denied.status_code == 409

        replacement = (await client.post(f"{base}/api/pair/start", headers=operator, json={"name": "rack"})).json()
        renewed = await client.post(f"{base}/pair/{replacement['bootstrap_id']}/complete", json={
            "pairing_code": replacement["pairing_code"], "name": "rack", "os": "linux"})
        assert renewed.status_code == 200
        assert renewed.json()["machine_id"] == machine_id
        assert renewed.json()["token"] != paired["token"]
        rows = (await client.get(f"{base}/api/fleet", headers=operator)).json()["machines"]
        assert [(row["id"], row["groups"]) for row in rows] == [(machine_id, ["production"])]
