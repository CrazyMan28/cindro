"""E44.03 — security asks go through the daemon approval registry, not files.

Before E44 every security gate (trust-policy ask, phone-permission ask,
command scanner, TUI log path, present_plan) wrote
~/.local/share/jarvis/questions/<qid>.json with a PREDICTABLE qid and polled
<qid>.answer, and free text like "yes"/"ok" counted as approval — so any
same-user process (a model shell) could approve its own request. These tests
pin the replacement: approval.request -> unguessable id -> structured
allow/deny via approval.status, failing closed.
"""

from __future__ import annotations

import json
import threading
import time

import pytest

from computer_use_mcp import ask_bus, daemon_client, policy


def write_rules(tmp_path, monkeypatch, rules, default="allow"):
    f = tmp_path / "trust_policies.json"
    f.write_text(json.dumps({"version": 1, "default": default, "rules": rules}))
    monkeypatch.setenv("JARVIS_TRUST_POLICIES_FILE", str(f))
    policy._cache.update(mtime=None, path=None, doc=None)


class Registry:
    """Fake jarvisd approval registry. `states` is the sequence approval.status
    walks through (the last one repeats)."""

    def __init__(self, states):
        self.states = list(states)
        self.requests = []
        self.cancelled = []

    def __call__(self, method, params=None, timeout=15.0):
        if method == "approval.request":
            self.requests.append(params)
            return {"approval_id": "ask-" + "c" * 32}
        if method == "approval.status":
            st = self.states.pop(0) if len(self.states) > 1 else self.states[0]
            return {"state": st}
        if method == "approval.cancel":
            self.cancelled.append(params)
            return {}
        return {"restricted": False, "source": ""}  # plan.status


@pytest.fixture(autouse=True)
def _fast(monkeypatch, tmp_path):
    monkeypatch.setattr(ask_bus, "_POLL_INTERVAL", 0.01)
    monkeypatch.setattr(policy, "_LOG_FILE", tmp_path / "policy_log.jsonl")
    monkeypatch.setattr(daemon_client, "current_session_id", lambda default="": "sess-e44")
    policy._PLAN_CACHE.clear()
    yield
    policy._PLAN_CACHE.clear()


def test_forged_answer_file_cannot_approve(tmp_path, monkeypatch):
    """The E44.03 done-when: while a trust-policy ask is pending, a forger
    writes .answer files ("Allow", "yes", "ok") for every question file and
    every predictable qid. The ask must still be DENIED (the daemon never
    approved it), and no question file is ever created for it."""
    qdir = tmp_path / "questions"
    qdir.mkdir()
    monkeypatch.setenv("JARVIS_QUESTIONS_DIR", str(qdir))
    write_rules(tmp_path, monkeypatch, [
        {"id": "ask-click", "tool": "mouse_click", "app": "*", "action": "ask"}])
    reg = Registry(["pending"] * 30 + ["expired"])
    monkeypatch.setattr(daemon_client, "call", reg)

    stop = threading.Event()
    seen_json = []

    def forger():
        while not stop.is_set():
            seen_json.extend(p.name for p in qdir.glob("*.json"))
            now = int(time.time() * 1000)
            for qid in [p.stem for p in qdir.glob("*.json")] + [
                    f"sess-e44-{now}", f"host-{now}", "sess-e44", "host",
                    "ask-" + "c" * 32]:
                for text in ("Allow", "yes", "ok"):
                    (qdir / f"{qid}.answer").write_text(json.dumps({"answer": text}))
            time.sleep(0.005)

    t = threading.Thread(target=forger)
    t.start()
    try:
        with pytest.raises(PermissionError) as e:
            policy.gate("mouse_click")
    finally:
        stop.set()
        t.join()
    assert "did not approve" in str(e.value)
    assert reg.requests and reg.requests[0]["kind"] == "tool"
    assert seen_json == [], "security asks must not use the question-file bus"


def test_only_structured_allow_approves():
    for state, approved in [("allow", True), ("deny", False), ("cancelled", False),
                            ("expired", False), ("unknown", False)]:
        reg = Registry([state])
        orig = daemon_client.call
        daemon_client.call = reg
        try:
            res = ask_bus.request_approval("q?", timeout=5)
        finally:
            daemon_client.call = orig
        assert res["approved"] is approved, (state, res)


def test_unreachable_daemon_fails_closed(monkeypatch):
    def boom(method, params=None, timeout=15.0):
        raise RuntimeError("jarvisd down")

    monkeypatch.setattr(daemon_client, "call", boom)
    res = ask_bus.request_approval("q?", timeout=5)
    assert res["approved"] is False and res["decision"] == "error"


def test_timeout_withdraws_the_ask(monkeypatch):
    reg = Registry(["pending"])
    monkeypatch.setattr(daemon_client, "call", reg)
    res = ask_bus.request_approval("q?", timeout=0.05)  # clamped to >= 5 s
    assert res == {"approved": False, "decision": "timeout", "note": "",
                   "approval_id": "ask-" + "c" * 32}
    assert reg.cancelled == [{"approval_id": "ask-" + "c" * 32}]


def test_no_security_gate_uses_the_file_bus(tmp_path, monkeypatch):
    """Every gate (trust policy, phone permission, command scanner, TUI log
    path) asks via request_approval; ask_bus.ask (the forgeable file bus) is
    never touched."""
    from computer_use_mcp import cmd_scan

    def no_files(*a, **k):
        raise AssertionError("a security gate used the forgeable file ask-bus")

    monkeypatch.setattr(ask_bus, "ask", no_files)
    kinds = []

    def fake_approval(q, opts=None, *, kind="tool", **k):
        kinds.append(kind)
        return {"approved": False, "decision": "deny"}

    monkeypatch.setattr(ask_bus, "request_approval", fake_approval)
    write_rules(tmp_path, monkeypatch, [
        {"id": "a", "tool": "mouse_click", "app": "*", "action": "ask"}])
    with pytest.raises(PermissionError):
        policy.gate("mouse_click")
    monkeypatch.setattr(policy, "_phone_decision", lambda tool, args: "ask")
    with pytest.raises(PermissionError):
        policy._phone_gate("device_sms", {})
    monkeypatch.setattr(cmd_scan, "scan", lambda cmd: cmd_scan.Result(
        risky=True, reason="x", cues=["x"], severity="high"))
    with pytest.raises(PermissionError):
        policy._scan_command("bg_start", {"command": "rm -rf ~"})
    with pytest.raises(PermissionError):
        policy._scan_tui_layout("tui_add_page", {"kind": "log",
                                                 "config": {"path": "/etc/shadow"}})
    assert kinds == ["tool", "phone", "cmd_scan", "tui_log"]


def test_ask_user_qa_still_uses_the_file_bus(tmp_path, monkeypatch):
    """ask_user is plain Q&A (no authority) and keeps the desktop's file bus."""
    qdir = tmp_path / "q"
    monkeypatch.setenv("JARVIS_QUESTIONS_DIR", str(qdir))

    def answer():
        deadline = time.time() + 5
        while time.time() < deadline:
            pending = list(qdir.glob("*.json")) if qdir.exists() else []
            if pending:
                (qdir / f"{pending[0].stem}.answer").write_text(json.dumps({"answer": "B"}))
                return
            time.sleep(0.02)

    t = threading.Thread(target=answer)
    t.start()
    res = ask_bus.ask("pick", ["A", "B"], timeout=5)
    t.join()
    assert res == {"answer": "B", "answered": True, "timed_out": False}
