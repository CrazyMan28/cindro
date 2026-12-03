"""The worker tool forwards workspace IDs without accepting paths as authority."""
import json

from computer_use_mcp import daemon_client, tools_jarvis_ops


class FakeMcp:
    def __init__(self):
        self.tools = {}

    def tool(self, *args, **kwargs):
        def register(fn):
            self.tools[fn.__name__] = fn
            return fn
        return register


def test_agent_start_forwards_workspace_id(monkeypatch):
    calls = []
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "parent-session")
    monkeypatch.setattr(daemon_client, "call", lambda method, params, timeout: calls.append((method, params)) or {"session_id": "child"})
    mcp = FakeMcp()
    tools_jarvis_ops.register(mcp)
    result = json.loads(mcp.tools["agent_start"]("worker", "inspect", scope=["workspace"], workspace_root_id="root-1"))
    assert result["session_id"] == "child"
    method, params = calls[0]
    assert method == "agents.dispatch"
    assert params["parent_session_id"] == "parent-session"
    assert params["scope"] == ["workspace"]
    assert params["workspace_root_id"] == "root-1"
    assert "cwd" not in params
