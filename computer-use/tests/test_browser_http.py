import base64

import httpx
import pytest
from fastapi import FastAPI

from computer_use_mcp import policy, server

REF = "n0123456789abcdef0123456789abcdef.2"


@pytest.fixture
def browser_app(monkeypatch):
    monkeypatch.setenv("JARVIS_AGENT_RUNTIME_DIR", "/fixture/agent-runtime")
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "fixture-session")
    app = FastAPI()
    app.middleware("http")(server.auth_middleware)
    server.install_agent_browser_routes(app)
    return app


@pytest.fixture
def bridge_fixture(monkeypatch):
    monkeypatch.setattr(server.auth, "request_ok", lambda request: request.headers.get("Authorization") == "Bearer fixture")
    monkeypatch.setattr(policy, "authorize_tool_call", lambda *_, **__: None, raising=False)
    operations = []

    async def command(command, params=None, **kwargs):
        operations.append((command, params))
        if command == "nav.status":
            return {"url": "https://example.com/", "title": "Example", "can_back": True, "can_forward": False}
        if command == "page.snapshot":
            return {"nodes": [{"ref": REF, "text": "Example"}]}
        if command == "page.screenshot":
            return {"dataUrl": "data:image/png;base64," + base64.b64encode(b"test frame").decode()}
        return {"id": 7, "url": "https://example.com/"}

    monkeypatch.setattr(server.bridge, "send_command", command)
    return operations


@pytest.mark.anyio
async def test_browser_routes_match_desktop_contract(bridge_fixture, browser_app):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=browser_app),
                                 base_url="http://test", headers={"Authorization": "Bearer fixture"}) as client:
        for action, params in [("status", {}), ("navigate", {"url": "example.com"}), ("back", {}),
                               ("forward", {}), ("reload", {}), ("click", {"ref": REF})]:
            response = await client.post(f"/browser/{action}", json=params)
            assert response.status_code == 200
            assert response.json() == {"url": "https://example.com/", "title": "Example",
                                       "can_back": True, "can_forward": False}
        assert (await client.post("/browser/snapshot", json={})).json()["nodes"][0]["ref"] == REF
        assert base64.b64decode((await client.post("/browser/screenshot", json={})).json()["image_b64"]) == b"test frame"
        assert (await client.post("/browser/navigate", json={"url": "file:///tmp/private"})).status_code == 400
    assert ("nav.goto", {"url": "https://example.com"}) in bridge_fixture
    assert ("nav.goto", {"url": "back"}) in bridge_fixture
    assert ("nav.goto", {"url": "forward"}) in bridge_fixture
    assert ("page.click", {"ref": REF, "native": True}) in bridge_fixture


@pytest.mark.anyio
async def test_browser_routes_reject_unauthenticated_and_policy_denied_calls(monkeypatch, bridge_fixture, browser_app):
    def deny(tool, arguments, *, require_decision, allow_prompt):
        assert require_decision and not allow_prompt
        assert tool == "browser_screenshot"
        raise PermissionError("capture blocked")

    monkeypatch.setattr(policy, "authorize_tool_call", deny)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=browser_app), base_url="http://test") as client:
        assert (await client.post("/browser/screenshot", json={})).status_code == 401
        assert (await client.post("/browser/screenshot", json={},
                                  headers={"Authorization": "Bearer fixture"})).status_code == 403
    assert bridge_fixture == []


@pytest.mark.anyio
async def test_browser_routes_do_not_mount_on_host_engine(monkeypatch, bridge_fixture):
    monkeypatch.delenv("JARVIS_AGENT_RUNTIME_DIR", raising=False)
    monkeypatch.delenv("JARVIS_AGENT_SESSION", raising=False)
    app = FastAPI()
    app.middleware("http")(server.auth_middleware)
    server.install_agent_browser_routes(app)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test",
                                 headers={"Authorization": "Bearer fixture"}) as client:
        assert (await client.post("/browser/status", json={})).status_code == 404
    assert bridge_fixture == []


@pytest.mark.anyio
async def test_extended_browser_routes_keep_results_and_exact_policy_arguments(monkeypatch, browser_app):
    monkeypatch.setattr(server.auth, "request_ok", lambda _: True)
    decisions, calls = [], []

    def authorize(tool, arguments, **kwargs):
        decisions.append((tool, arguments))

    async def command(method, arguments=None):
        calls.append((method, arguments))
        if method == "tabs.list":
            return [{"id": 12, "url": "https://fixture.test"}]
        if method == "downloads.list":
            return [{"id": 3, "state": "interrupted"}]
        return {"actual": method}

    monkeypatch.setattr(policy, "authorize_tool_call", authorize)
    monkeypatch.setattr(server.bridge, "send_command", command)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=browser_app), base_url="http://test") as client:
        assert (await client.post("/browser/tabs", json={})).json() == {"tabs": [{"id": 12, "url": "https://fixture.test"}]}
        assert (await client.post("/browser/type", json={"selector": "#name", "text": "example", "tab_id": 12})).json() == {"actual": "page.type"}
        assert (await client.post("/browser/select", json={"selector": "select", "value": "yes"})).status_code == 200
        assert (await client.post("/browser/downloads", json={"download_id": 3})).json()["downloads"][0]["state"] == "interrupted"
        assert (await client.post("/browser/scroll", json={"direction": "diagonal"})).status_code == 400
        assert (await client.post("/browser/tab_close", json={})).status_code == 400
    assert ("browser_type", {"tab_id": 12, "selector": "#name", "text": "example", "clear": True, "submit": False}) in decisions
    assert ("page.type", {"tabId": 12, "selector": "#name", "text": "example", "clear": True, "submit": False}) in calls


@pytest.mark.anyio
async def test_context_observation_requires_core_signature_in_isolated_desktop(monkeypatch, browser_app):
    monkeypatch.setattr(server.auth, "request_ok", lambda _: True)
    monkeypatch.setenv("CINDRO_ISOLATED_DESKTOP", "1")
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "fixture-session")
    calls = []

    async def command(method, arguments=None):
        calls.append(method)
        return {"id": 12, "url": "https://fixture.test/path", "title": "fixture", "status": "complete"}

    monkeypatch.setattr(server.bridge, "send_command", command)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=browser_app), base_url="http://test") as client:
        assert (await client.get("/browser/context")).status_code == 403
        assert (await client.post("/browser/eval", json={"js": "document.title"})).status_code == 403
    assert calls == []


@pytest.mark.anyio
async def test_context_request_authorizes_exact_target_arguments(monkeypatch, browser_app):
    import json
    monkeypatch.setattr(server.auth, "request_ok", lambda _: True)
    monkeypatch.setenv("CINDRO_ISOLATED_DESKTOP", "1")
    decisions = []
    monkeypatch.setattr(policy, "authorize_tool_call", lambda tool, args, **_: decisions.append((tool, args)))

    async def command(method, arguments=None, **kwargs):
        assert method == "page.context"
        assert arguments["tool"] == "browser_click"
        assert arguments["arguments"] == {"selector": "#submit"}
        return {"id": 12, "url": "https://fixture.test/", "target": {"tag": "button", "label": "Send", "form_method": "POST"},
                "target_fingerprint": "a" * 64}

    monkeypatch.setattr(server.bridge, "send_command", command)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=browser_app), base_url="http://test") as client:
        response = await client.get("/browser/context", params={"tool": "browser_click", "arguments": json.dumps({"selector": "#submit"})})
        assert response.status_code == 200
        assert response.json()["target"]["form_method"] == "POST"
    assert decisions == [("browser_context", {"tab_id": None, "tool": "browser_click", "arguments": {"selector": "#submit"}})]
