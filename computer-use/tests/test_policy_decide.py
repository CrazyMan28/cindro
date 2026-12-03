"""E08.03: policy.py asks the daemon's PolicyEngine; fails closed when it is down."""

import pytest

from computer_use_mcp import daemon_client, policy


@pytest.fixture(autouse=True)
def _rules(tmp_path, monkeypatch):
    f = tmp_path / "trust_policies.json"
    f.write_text('{"version":1,"default":"allow","rules":[]}')
    monkeypatch.setenv("JARVIS_TRUST_POLICIES_FILE", str(f))
    policy._cache.update(mtime=None, path=None, doc=None)
    monkeypatch.setattr(policy, "_log", lambda *a, **k: None)


def _daemon(monkeypatch, reply=None, exc=None):
    seen = []

    def call(method, params=None, timeout=15.0):
        seen.append((method, params))
        if exc:
            raise exc
        return reply

    monkeypatch.setattr(daemon_client, "call", call)
    return seen


def test_daemon_down_denies_writes(monkeypatch):
    _daemon(monkeypatch, exc=RuntimeError("connection refused"))
    for tool in ("bash", "browser_click", "type_text", "write_file", "bg_start"):
        with pytest.raises(PermissionError, match="fails closed"):
            policy._decide_gate(tool, {})


def test_daemon_down_reads_still_run(monkeypatch):
    _daemon(monkeypatch, exc=RuntimeError("connection refused"))
    for tool in ("screenshot", "read_file", "list_windows", "bg_status", "todo_read"):
        assert policy._decide_gate(tool, {}) is False  # legacy gate decides


def test_deny_raises_and_allow_passes(monkeypatch):
    seen = _daemon(monkeypatch, {"decision": "deny", "layer": "hard_deny", "rule_ids": ["r1"],
                                 "reason": "nope"})
    with pytest.raises(PermissionError, match="r1"):
        policy._decide_gate("browser_click", {"x": 1})
    assert seen[0][0] == "policy.decide"
    assert seen[0][1]["action"]["tool"] == "browser.click"
    _daemon(monkeypatch, {"decision": "allow", "layer": "allow"})
    assert policy._decide_gate("browser_click", {}) is True


def test_ask_routes_to_approval(monkeypatch):
    _daemon(monkeypatch, {"decision": "ask", "layer": "mandatory_ask", "rule_ids": ["builtin.restart"]})
    monkeypatch.setattr(policy, "_approve", lambda q, k, a=None: {"approved": False, "decision": "deny"})
    with pytest.raises(PermissionError, match="denied"):
        policy._decide_gate("outpost_service_restart", {})
    monkeypatch.setattr(policy, "_approve", lambda q, k, a=None: {"approved": True})
    assert policy._decide_gate("outpost_service_restart", {}) is True


def test_judge_offline_ask_is_a_real_ask(monkeypatch):
    _daemon(monkeypatch, {"decision": "ask", "layer": "fail_closed", "by": "default"})
    monkeypatch.setattr(policy, "_approve", lambda q, k, a=None: {"approved": False, "decision": "timeout"})
    with pytest.raises(PermissionError):
        policy._decide_gate("type_text", {})


def test_malformed_reply_denies_writes(monkeypatch):
    _daemon(monkeypatch, {"restricted": False})
    with pytest.raises(PermissionError):
        policy._decide_gate("type_text", {})
    assert policy._decide_gate("screenshot", {}) is False


def test_nested_desktop_actions_are_tagged(monkeypatch):
    seen = _daemon(monkeypatch, {"decision": "allow", "layer": "routine"})
    monkeypatch.setenv("JARVIS_AGENT_SWAYSOCK", "/tmp/sway.sock")
    policy._decide_gate("mouse_click", {"x": 1})
    assert seen[0][1]["action"]["target"] == "desktop:agent"


def test_old_daemon_falls_back(monkeypatch):
    _daemon(monkeypatch, exc=RuntimeError("unknown method policy.decide"))
    assert policy._decide_gate("bash", {}) is False


def test_tool_output_is_redacted():
    out = policy.redact_text("ok api_key=sk-abcdefghijklmnopqrstuv token: ghp_abcdefghijklmnopqrstuvwxyz12 "
                             "password=hunter2hunter2 plain text stays")
    assert "sk-abcdef" not in out and "ghp_abc" not in out and "hunter2" not in out
    assert "plain text stays" in out

    class B:
        type = "text"
        text = "AKIAABCDEFGHIJKLMNOP leaked"
    blocks = [B()]
    policy._redact_result((blocks, {}))
    assert "AKIA" not in blocks[0].text


def test_profile_policy_path_matches_core(tmp_path, monkeypatch):
    monkeypatch.delenv("JARVIS_TRUST_POLICIES_FILE")
    monkeypatch.setenv("JARVIS_CONFIG_DIR", str(tmp_path))
    assert policy.policies_file() == tmp_path / "trust_policies.json"


def test_run_everything_skips_discretionary_scans_only(monkeypatch):
    _daemon(monkeypatch, {"decision": "allow", "effective_mode": "Run Everything"})
    calls = []
    monkeypatch.setattr(policy.desktop_authorization, "enabled", lambda: False)
    monkeypatch.setattr(policy, "_plan_mode_gate", lambda *a: calls.append("plan"))
    monkeypatch.setattr(policy, "_phone_gate", lambda *a: calls.append("phone"))
    monkeypatch.setattr(policy, "_scan_command", lambda *a: calls.append("command"))
    monkeypatch.setattr(policy, "_scan_tui_layout", lambda *a: calls.append("layout"))
    policy.authorize_tool_call("bg_start", {"command": "echo test"})
    assert calls == ["plan", "phone"]
    assert policy._decision_context.get() is None


def test_run_everything_metadata_never_leaks_into_next_action(monkeypatch):
    replies = iter([{"decision": "allow", "effective_mode": "Run Everything"},
                    {"decision": "allow", "effective_mode": "Auto"}])
    monkeypatch.setattr(daemon_client, "call", lambda *a, **kw: next(replies))
    monkeypatch.setattr(policy.desktop_authorization, "enabled", lambda: False)
    monkeypatch.setattr(policy, "_plan_mode_gate", lambda *a: None)
    monkeypatch.setattr(policy, "_phone_gate", lambda *a: None)
    scans = []
    monkeypatch.setattr(policy, "_scan_command", lambda *a: scans.append(a[0]))
    monkeypatch.setattr(policy, "_scan_tui_layout", lambda *a: None)
    policy.authorize_tool_call("bg_start", {"command": "first"})
    policy.authorize_tool_call("bg_start", {"command": "second"})
    assert scans == ["bg_start"]


def test_run_everything_still_enforces_explicit_phone_ask(monkeypatch):
    _daemon(monkeypatch, {"decision": "allow", "effective_mode": "Run Everything"})
    monkeypatch.setattr(policy.desktop_authorization, "enabled", lambda: False)
    monkeypatch.setattr(policy, "_plan_mode_gate", lambda *a: None)
    def restricted(*args):
        raise PermissionError("explicit phone restriction")
    monkeypatch.setattr(policy, "_phone_gate", restricted)
    with pytest.raises(PermissionError, match="explicit phone restriction"):
        policy.authorize_tool_call("phone_send_sms", {})
    assert policy._decision_context.get() is None
