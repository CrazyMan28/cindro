import json

import httpx
import pytest
from starlette.requests import Request
from mcp.server.fastmcp import FastMCP

from proxmox_mcp import auth, proxmox_ops, tools_proxmox


def test_inventory_lists_only_resources_visible_to_read_token(monkeypatch, tmp_path):
    token_file = tmp_path / "inventory-token.json"
    token_file.write_text(json.dumps({"token_id": "cindro@pve!inventory.read", "secret": "test-secret"}))
    token_file.chmod(0o600)
    requests = []

    def respond(request):
        requests.append(request)
        return httpx.Response(200, json={"data": [
            {"id": "qemu/104", "type": "qemu", "vmid": 104, "node": "pve", "name": "runner",
             "status": "running", "cpu": 0.125, "maxcpu": 4, "mem": 512 << 20, "maxmem": 2048 << 20},
            {"id": "lxc/106", "type": "lxc", "vmid": 106, "node": "pve", "status": "stopped",
             "maxcpu": 2, "maxmem": 1024 << 20},
        ]})

    monkeypatch.setenv("PROXMOX_INVENTORY_URL", "https://hypervisor.example:8006/api2/json")
    monkeypatch.setenv("PROXMOX_INVENTORY_TOKEN_FILE", str(token_file))
    monkeypatch.setattr(proxmox_ops, "run", lambda *_: pytest.fail("read inventory invoked the root CLI"))
    with proxmox_ops.Inventory.from_environment(transport=httpx.MockTransport(respond)) as inventory:
        guests = inventory.guests()

    assert [(g["vmid"], g["node"], g["type"], g["status"]) for g in guests] == [
        (104, "pve", "qemu", "running"), (106, "pve", "lxc", "stopped")]
    assert guests[0]["cpu_pct"] == 12.5
    assert guests[0]["mem_pct"] == 25.0
    assert guests[0]["memory_mb"] == 2048
    assert len(requests) == 1
    assert requests[0].method == "GET"
    assert str(requests[0].url) == "https://hypervisor.example:8006/api2/json/cluster/resources?type=vm"
    assert requests[0].headers["Authorization"] == "PVEAPIToken=cindro@pve!inventory.read=test-secret"


def test_inventory_rejects_invalid_endpoint_and_does_not_follow_redirects():
    for endpoint in ("http://pve:8006/api2/json", "https://user@pve:8006/api2/json", "https://pve/?token=x"):
        with pytest.raises(proxmox_ops.InventoryError, match="HTTPS"):
            proxmox_ops.Inventory(endpoint, "cindro@pve!inventory", "test-secret")

    seen = []

    def redirect(request):
        seen.append(request.url.host)
        return httpx.Response(302, headers={"Location": "https://other.example/api2/json/cluster/resources"})

    with proxmox_ops.Inventory("https://pve:8006/api2/json", "cindro@pve!inventory", "test-secret",
                               transport=httpx.MockTransport(redirect)) as inventory:
        with pytest.raises(proxmox_ops.InventoryError, match="HTTP 302"):
            inventory.guests()
    assert seen == ["pve"]


async def test_inventory_tool_fails_closed_without_token(monkeypatch, tmp_path):
    monkeypatch.setenv("PROXMOX_INVENTORY_TOKEN_FILE", str(tmp_path / "missing.json"))
    monkeypatch.setattr(proxmox_ops, "run", lambda *_: pytest.fail("inventory invoked the root CLI"))
    mcp = FastMCP("inventory")
    assert tools_proxmox.register_inventory(mcp) == ["proxmox_inventory"]
    desc, result = await mcp.call_tool("proxmox_inventory", {})
    assert result["ok"] is False
    assert "token" in result["error"].lower()
    assert [t.name for t in await mcp.list_tools()] == ["proxmox_inventory"]


def test_inventory_auth_rejects_query_bearer(monkeypatch):
    monkeypatch.setenv("PROXMOX_MCP_TOKEN", "test-bearer")
    query_only = Request({"type": "http", "query_string": b"token=test-bearer", "headers": []})
    assert not auth.request_ok(query_only, allow_query=False)
    assert auth.request_ok(query_only)  # legacy workload clients
    with_header = Request({"type": "http", "headers": [(b"authorization", b"Bearer test-bearer")]})
    assert auth.request_ok(with_header, allow_query=False)
