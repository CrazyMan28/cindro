"""Pinned Codex deferred discovery stays scoped to the authoritative Core MCP."""
import importlib.util
from pathlib import Path
from unittest.mock import patch

import pytest

SPEC = importlib.util.spec_from_file_location(
    "native_tools_smoke", Path(__file__).parents[1] / "appimage-native-tools-smoke.py")
SMOKE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SMOKE)


@pytest.fixture
def model():
    # These are protocol-state unit tests; the release smoke separately runs
    # the real local HTTP endpoint and Codex CLI, so no socket is needed here.
    with patch.object(SMOKE, "ThreadingHTTPServer"):
        yield SMOKE.Model()


def request(*, tools=None, inputs=None):
    return {"instructions": "Cindro native tools fixture", "tools": tools or [], "input": inputs or []}


SEARCH = {"type": "tool_search", "execution": "client"}
CORE = "mcp__cindro_gateway__"


def discovered(call_id, name="computer_use__session_info", namespace=CORE):
    return {"type": "tool_search_output", "call_id": call_id,
            "status": "completed", "execution": "client",
            "tools": [{"type": "namespace", "name": namespace,
                       "tools": [{"type": "function", "name": name}]}]}


def test_real_deferred_protocol_searches_then_calls_actual_discovered_tool(model):
    model.expected = [("computer_use__session_info", {})]
    search = model.next_item(request(tools=[SEARCH]))
    assert search["type"] == "tool_search_call" and search["execution"] == "client"
    assert "session" in search["arguments"]["query"]
    assert len(model.expected) == 1  # discovery does not pretend the operation happened
    output = discovered(search["call_id"])
    call = model.next_item(request(tools=[SEARCH], inputs=[output]))
    assert call["type"] == "function_call" and call["namespace"] == CORE
    assert call["name"] == "computer_use__session_info" and not model.expected
    result = {"type": "function_call_output", "call_id": call["call_id"], "output": "actual fixture output"}
    assert model.next_item(request(tools=[SEARCH], inputs=[output, result]))["type"] == "message"
    assert model.results[call["call_id"]] == "actual fixture output"
    # A new turn must discover again; historical search output cannot falsely
    # claim a revoked/onboarding-only tool remains in the current catalog.
    assert model.next_item(request(tools=[SEARCH], inputs=[output]))["type"] == "tool_search_call"
    assert not model.catalog


def test_legacy_upfront_core_namespace_still_calls_without_search(model):
    model.expected = [("team__list_bots", {})]
    tool = {"type": "namespace", "name": CORE, "tools": [{"type": "function", "name": "team__list_bots"}]}
    assert model.next_item(request(tools=[tool]))["name"] == "team__list_bots"
    assert model.search_calls == 0


@pytest.mark.parametrize("foreign", [
    {"type": "function", "name": "exec_command"},
    {"type": "namespace", "name": "mcp__foreign__", "tools": []},
])
def test_discovery_never_allows_host_or_foreign_mcp_tools(model, foreign):
    search = model.next_item(request(tools=[SEARCH]))
    output = discovered(search["call_id"])
    output["tools"] = [foreign]
    with pytest.raises(AssertionError):
        model.next_item(request(tools=[SEARCH], inputs=[output]))


def test_host_execution_and_server_search_remain_rejected(model):
    for name in ("exec_command", "apply_patch", "view_image"):
        with pytest.raises(AssertionError):
            model.next_item(request(tools=[{"type": "function", "name": name}]))
    with pytest.raises(AssertionError):
        model.next_item(request(tools=[{"type": "tool_search", "execution": "server"}]))
