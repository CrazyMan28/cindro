import base64
import json
import time
import uuid

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from mcp.server.fastmcp import FastMCP

from computer_use_mcp import desktop_authorization as authorization, desktop_control, policy


@pytest.fixture
def signer(monkeypatch):
    private = Ed25519PrivateKey.generate()
    public = private.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    monkeypatch.setenv("CINDRO_ISOLATED_DESKTOP", "1")
    monkeypatch.setenv("CINDRO_DESKTOP_VERIFY_KEY", base64.b64encode(public).decode())
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "bot-one-session")
    authorization._USED.clear()

    def sign(tool="fixture", arguments=None, **changes):
        grant = {"session_id": "bot-one-session", "tool": tool,
                 "arguments": arguments or {}, "nonce": uuid.uuid4().hex,
                 "expires_ms": int(time.time() * 1000) + 15000, **changes}
        raw = json.dumps(grant, separators=(",", ":")).encode()
        return base64.b64encode(raw).decode() + "." + base64.b64encode(private.sign(raw)).decode()

    return sign


def test_receipt_is_exact_session_bound_expiring_and_single_use(signer):
    signed = signer(arguments={"path": "/approved/file"})
    with pytest.raises(PermissionError):
        authorization.authorize("fixture", {"path": "/host/secret"}, signed)
    authorization.authorize("fixture", {"path": "/approved/file"}, signed)
    with pytest.raises(PermissionError):
        authorization.authorize("fixture", {"path": "/approved/file"}, signed)
    for changed in ({"session_id": "bot-two-session"}, {"expires_ms": 1},
                    {"expires_ms": int(time.time() * 1000) + 60000}):
        with pytest.raises(PermissionError):
            authorization.authorize("fixture", {}, signer(**changed))
    with pytest.raises(PermissionError):
        authorization.authorize("different_tool", {}, signer())
    with pytest.raises(PermissionError):
        authorization.authorize("fixture", {}, "tampered.signature")


@pytest.mark.anyio
async def test_real_mcp_transport_binds_signed_header_to_exact_tool(signer):
    mcp = FastMCP("isolated-desktop-fixture", stateless_http=True, json_response=True)
    seen = []

    @mcp.tool()
    def fixture(value: str) -> str:
        seen.append(value)
        return value

    policy.install(mcp)
    desktop_control.install_mcp_gate(mcp)
    app = mcp.streamable_http_app()
    async with mcp.session_manager.run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://127.0.0.1:8000",
                                     headers={"accept": "application/json,text/event-stream"}) as client:
            async def call(value, grant=None):
                response = await client.post("/mcp", json={"jsonrpc": "2.0", "id": 1,
                    "method": "tools/call", "params": {"name": "fixture", "arguments": {"value": value}}},
                    headers={"x-cindro-desktop-grant": grant} if grant else {})
                assert response.status_code == 200, response.text
                return response.json()["result"]

            assert (await call("unsigned")).get("isError") is True
            receipt = signer("fixture", {"value": "approved"})
            assert (await call("altered", receipt)).get("isError") is True
            result = await call("approved", receipt)
            assert not result.get("isError") and seen == ["approved"]
            assert (await call("approved", receipt)).get("isError") is True
            assert seen == ["approved"]
