# computer-use/tests/test_tools_memory_scope.py
"""remember/recall proxy the right memory.* verbs and add agent scope."""

import json
from unittest.mock import patch

from computer_use_mcp import tools_jarvis_ops


import pytest


@pytest.fixture(autouse=True)
def _no_agent_session(monkeypatch):
    monkeypatch.delenv("JARVIS_AGENT_SESSION", raising=False)


def test_remember_without_agent_omits_agent():
    with patch.object(tools_jarvis_ops.daemon_client, "call",
                      return_value={"id": "mem_1"}) as m:
        result = json.loads(tools_jarvis_ops.remember("dark mode", ["prefs"]))
    # E16: typed + the calling session (the daemon derives the bot from it)
    m.assert_called_once_with("memory.add", {"text": "dark mode", "tags": ["prefs"], "kind": "fact",
                                             "private": False, "evidence": [], "verified": False,
                                             "session_id": ""})
    assert result["id"] == "mem_1"


def test_remember_with_agent_adds_scope():
    with patch.object(tools_jarvis_ops.daemon_client, "call",
                      return_value={"id": "mem_2"}) as m:
        tools_jarvis_ops.remember("runner healthy", agent="ci-runner-104")
    m.assert_called_once_with("memory.add",
                              {"text": "runner healthy", "tags": [], "kind": "fact", "private": False,
                               "evidence": [], "verified": False, "session_id": "",
                               "agent": "ci-runner-104"})


def test_recall_without_agent_matches_legacy_shape():
    with patch.object(tools_jarvis_ops.daemon_client, "call",
                      return_value={"memories": []}) as m:
        tools_jarvis_ops.recall("dark mode")
    m.assert_called_once_with("memory.search", {"q": "dark mode", "limit": 20, "session_id": ""})


def test_recall_with_agent_filters_by_scope():
    with patch.object(tools_jarvis_ops.daemon_client, "call",
                      return_value={"memories": []}) as m:
        tools_jarvis_ops.recall(agent="ci-runner-104")
    m.assert_called_once_with("memory.search",
                              {"q": "", "limit": 20, "session_id": "", "agent": "ci-runner-104"})


def test_remember_error_returns_json_error_not_exception():
    with patch.object(tools_jarvis_ops.daemon_client, "call",
                      side_effect=RuntimeError("boom")):
        result = json.loads(tools_jarvis_ops.remember("x"))
    assert "error" in result
