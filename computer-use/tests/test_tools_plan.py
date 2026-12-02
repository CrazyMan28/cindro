"""Plan Mode tools (present_plan/enter_plan_mode/exit_plan_mode), over a
mocked daemon_client (no real daemon / UI). present_plan asks through the
E44.03 daemon approval registry, so the fake daemon speaks approval.*."""

import json

import pytest

from computer_use_mcp import ask_bus, daemon_client, policy, tools_plan


class FakeMcp:
    """Captures @mcp.tool()-decorated funcs so we can call them directly."""

    def __init__(self):
        self.tools = {}

    def tool(self, *a, **k):
        def deco(fn):
            self.tools[fn.__name__] = fn
            return fn
        return deco


@pytest.fixture
def tools(monkeypatch):
    monkeypatch.setenv("JARVIS_AGENT_SESSION", "sess-1")
    m = FakeMcp()
    tools_plan.register(m)
    return m.tools


class FakeRegistry:
    """A daemon that speaks the E44.03 approval registry: approval.request
    returns an unguessable id; approval.status reports `decision` (set by the
    test, i.e. what a structured admin/device approval.respond would do)."""

    def __init__(self, decision="allow", note=""):
        self.decision = decision
        self.note = note
        self.calls = []
        self.requests = []

    def __call__(self, method, params=None, timeout=15.0):
        self.calls.append((method, params))
        if method == "approval.request":
            self.requests.append(params)
            return {"approval_id": "plan-" + "a" * 32}
        if method == "approval.status":
            out = {"state": self.decision}
            if self.note:
                out["note"] = self.note
            return out
        return {}


@pytest.fixture
def fast_poll(monkeypatch):
    monkeypatch.setattr(ask_bus, "_POLL_INTERVAL", 0.01)


def test_present_plan_approve_goes_through_daemon_registry(tools, monkeypatch, fast_poll):
    """E44.03: Approve & Build is a DAEMON registry approval. The engine never
    calls plan.approve (admin-only now) or settings.set — the daemon grants the
    session-scoped override itself when the user's structured allow arrives,
    so approving one session's plan never touches the global agent_mode
    (Codex review, PR #130/#132)."""
    fake = FakeRegistry("allow")
    monkeypatch.setattr(daemon_client, "call", fake)
    monkeypatch.setattr(ask_bus, "ask", lambda *a, **k: (_ for _ in ()).throw(
        AssertionError("present_plan must not use the file ask-bus")))
    busted = []
    monkeypatch.setattr(policy, "bust_plan_cache", lambda sid="": busted.append(sid))

    result = json.loads(tools["present_plan"]("Title", "body", todos=None))
    assert result == {"decision": "approve", "note": ""}
    req = fake.requests[0]
    assert req["kind"] == "plan" and req["session_id"] == "sess-1"
    assert req["options"] == ["Approve & Build", "Request Changes"]
    methods = [m for m, _ in fake.calls]
    assert "plan.approve" not in methods, "the engine must not approve its own plan"
    assert "settings.set" not in methods
    assert busted == ["sess-1"]


def test_present_plan_writes_todos_when_given(tools, monkeypatch, fast_poll):
    written = []
    monkeypatch.setattr(tools_plan, "write_todos", lambda items: written.append(items))
    monkeypatch.setattr(daemon_client, "call", FakeRegistry("deny"))
    monkeypatch.setattr(policy, "bust_plan_cache", lambda sid="": None)

    tools["present_plan"]("Title", "body", todos=["step 1", "step 2"])
    assert written == [["step 1", "step 2"]]


def test_present_plan_revise_returns_user_note(tools, monkeypatch, fast_poll):
    monkeypatch.setattr(daemon_client, "call", FakeRegistry("deny", note="make it shorter"))
    result = json.loads(tools["present_plan"]("Title", "body"))
    assert result == {"decision": "revise", "note": "make it shorter"}


def test_present_plan_free_text_affirmative_is_not_an_approval(tools, monkeypatch, fast_poll):
    """A revision note that starts like a yes ("yes but shorten the intro") or
    is a bare "yes" arrives as a DENY with a note — never an approval."""
    for note in ("yes", "ok", "yeah but shorten the intro"):
        monkeypatch.setattr(daemon_client, "call", FakeRegistry("deny", note=note))
        result = json.loads(tools["present_plan"]("Title", "body"))
        assert result == {"decision": "revise", "note": note}


def test_present_plan_timeout(tools, monkeypatch, fast_poll):
    monkeypatch.setattr(daemon_client, "call", FakeRegistry("expired"))
    result = json.loads(tools["present_plan"]("Title", "body"))
    assert result == {"decision": "timeout", "note": ""}


def test_present_plan_question_includes_title_and_markdown(tools, monkeypatch, fast_poll):
    fake = FakeRegistry("deny")
    monkeypatch.setattr(daemon_client, "call", fake)
    tools["present_plan"]("My Plan", "- step one\n- step two")
    req = fake.requests[0]
    assert "My Plan" in req["question"]
    assert "step one" in req["question"]
    assert req["options"] == ["Approve & Build", "Request Changes"]
    # The UI detects a plan card via this explicit tag (PR #132).
    assert req["kind"] == "plan"


def test_enter_plan_mode_calls_plan_enter_and_busts_cache(tools, monkeypatch):
    calls = []
    monkeypatch.setattr(daemon_client, "call",
                         lambda method, params=None, timeout=15.0: calls.append((method, params)))
    busted = []
    monkeypatch.setattr(policy, "bust_plan_cache", lambda sid="": busted.append(sid))

    result = json.loads(tools["enter_plan_mode"]("investigating a risky refactor"))
    assert calls == [("plan.enter", {"session_id": "sess-1"})]
    assert busted == ["sess-1"]
    assert result == {"ok": True, "reason": "investigating a risky refactor"}


def test_exit_plan_mode_calls_plan_exit_and_busts_cache(tools, monkeypatch):
    calls = []
    monkeypatch.setattr(daemon_client, "call",
                         lambda method, params=None, timeout=15.0: calls.append((method, params)))
    busted = []
    monkeypatch.setattr(policy, "bust_plan_cache", lambda sid="": busted.append(sid))
    seen_sid = []
    monkeypatch.setattr(policy, "_plan_status", lambda sid=None: (seen_sid.append(sid), (False, ""))[1])

    result = json.loads(tools["exit_plan_mode"]("done researching"))
    assert calls == [("plan.exit", {"session_id": "sess-1"})]
    assert busted == ["sess-1"]
    assert seen_sid == ["sess-1"], "must pass its already-resolved sid, not re-derive one"
    assert result == {"ok": True, "summary": "done researching",
                       "still_restricted": False, "restriction_source": ""}


def test_exit_plan_mode_reports_still_restricted_under_settings_plan(tools, monkeypatch):
    """The bug this guards: exit_plan_mode used to unconditionally return
    {"ok": true} even when the session was under Settings-driven PLAN mode,
    which it has NO power to lift -- the model would then wrongly tell the
    user it had exited plan mode and could write/execute freely, when the
    very next write attempt would still be denied by the gate. It must now
    report ok=False (not a bare unconditional true) plus
    still_restricted=True/restriction_source="settings" so the model can't
    misread a top-level "ok" as success and knows to call present_plan
    instead of declaring victory."""
    monkeypatch.setattr(daemon_client, "call", lambda method, params=None, timeout=15.0: {})
    monkeypatch.setattr(policy, "bust_plan_cache", lambda sid="": None)
    monkeypatch.setattr(policy, "_plan_status", lambda sid=None: (True, "settings"))

    result = json.loads(tools["exit_plan_mode"]("done researching"))
    assert result["ok"] is False
    assert result["still_restricted"] is True
    assert result["restriction_source"] == "settings"


def test_present_plan_never_raises_on_daemon_error(tools, monkeypatch):
    def boom(method, params=None, timeout=15.0):
        raise RuntimeError("daemon unreachable")

    monkeypatch.setattr(daemon_client, "call", boom)
    result = json.loads(tools["present_plan"]("Title", "body"))
    # Fails CLOSED (no approval) and never raises into the tool path.
    assert result["decision"] == "timeout"
    assert "approval unavailable" in result["note"]
