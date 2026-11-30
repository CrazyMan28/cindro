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


def test_write_paths_relative_to_the_workspace(tmp_path):
    ws = tmp_path / "ws"
    ws.mkdir()
    a = h.action_for("Write", {"file_path": str(ws / "src" / "a.py")}, str(ws))
    assert a["path"] == "src/a.py" and a["root"] == str(ws.resolve())
    out = h.action_for("Write", {"file_path": "/etc/passwd"}, str(ws))
    assert out["path"] == "/etc/passwd" and "root" not in out  # engine: H-2 path escape
    esc = h.action_for("Edit", {"file_path": str(ws / ".." / "other")}, str(ws))
    assert "root" not in esc
    (ws / "link").symlink_to("/etc")
    sym = h.action_for("Write", {"file_path": str(ws / "link" / "passwd")}, str(ws))
    assert "root" not in sym  # a symlink out of the workspace is not inside it


def test_snapshot_before_an_allowed_write(tmp_path):
    f = tmp_path / "a.txt"
    f.write_text("old")
    calls = []

    def call(m, p):
        calls.append((m, p))
        return {"decision": "allow"} if m == "policy.decide" else {"snapshot_id": "S-1"}

    code, _ = h.decide({"tool_name": "Write", "tool_input": {"file_path": str(f)}, "cwd": str(tmp_path)},
                       call, lambda q, a=None: {"approved": True})
    assert code == 0
    assert calls[1][0] == "snapshot.take" and calls[1][1]["path"] == str(f.resolve())
