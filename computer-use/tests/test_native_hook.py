"""E08.04: the native-tool PreToolUse hook denies before execution."""

from computer_use_mcp import native_hook as h


def _call(reply=None, exc=None):
    def call(m, p):
        call.seen = (m, p)
        if exc:
            raise exc
        return reply
    return call


def test_bash_denied_before_execution():
    c = _call({"decision": "deny", "layer": "hard_deny", "rule_ids": ["no-rm"]})
    code, msg = h.decide({"tool_name": "Bash", "tool_input": {"command": "rm -rf /"}}, c,
                         lambda q, a=None: {"approved": True})
    assert code == 2 and "no-rm" in msg
    assert c.seen[1]["action"] == {"tool": "shell.exec", "args": {"command": "rm -rf /"}}


def test_daemon_down_blocks():
    code, _ = h.decide({"tool_name": "Write", "tool_input": {"file_path": "a"}},
                       _call(exc=RuntimeError("down")), lambda q, a=None: {"approved": True})
    assert code == 2


def test_ask_needs_explicit_approval():
    c = _call({"decision": "ask", "layer": "fail_closed"})
    assert h.decide({"tool_name": "Bash", "tool_input": {"command": "ls"}}, c,
                    lambda q, a=None: {"approved": False, "decision": "timeout"})[0] == 2
    assert h.decide({"tool_name": "Bash", "tool_input": {"command": "ls"}}, c,
                    lambda q, a=None: {"approved": True})[0] == 0


def test_reads_and_unknown_replies():
    assert h.decide({"tool_name": "Read", "tool_input": {}}, _call(exc=RuntimeError()),
                    lambda q, a=None: {})[0] == 0
    assert h.decide({"tool_name": "Edit", "tool_input": {"file_path": "x"}},
                    _call({"restricted": False}), lambda q, a=None: {"approved": True})[0] == 2
    assert h.decide({"tool_name": "Edit", "tool_input": {"file_path": "x"}},
                    _call({"decision": "allow"}), lambda q, a=None: {})[0] == 0
