"""Unit tests for the acceptance HARNESS (not acceptance evidence).

The stub Contract A server below only proves the client, verifier and probes are wired correctly;
a pass against it says nothing about Cindro. Real results come from run.py against a real jarvisd.

    env -u PYTHONPATH uv run --with pytest --with websockets python -m pytest scripts/acceptance/tests -q
"""

from __future__ import annotations

import asyncio
import copy
import json
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))

import probes  # noqa: E402
import scenarios as registry  # noqa: E402
import suite  # noqa: E402
import trace  # noqa: E402
from verifier import FAIL, PASS, PENDING, Verifier, live, pending, scenario, step  # noqa: E402

HAVE_NODE = suite.shutil.which("node") is not None


@pytest.fixture(scope="module")
def scen():
    return registry.load_all()


@pytest.fixture(scope="module")
def plan():
    return trace.parse_plan(suite.PLAN.read_text(encoding="utf-8"))


@pytest.fixture()
def tmap():
    return json.loads(trace.TRACE.read_text(encoding="utf-8"))


# --------------------------------------------------------------------------- structure

def test_every_prototype_scenario_is_ported(scen):
    proto = [(s.id, s.title) for s in scen if s.prototype]
    assert proto == suite.prototype_ids_titles()
    assert len(proto) == 31


def test_structure_valid(scen):
    errors, _ = suite.validate_structure(scen, use_node=HAVE_NODE)
    assert errors == []


def test_pending_criteria_name_an_epic(scen):
    for s in scen:
        for c in s.criteria:
            if not c.implemented:
                assert suite.EPIC_RE.match(c.epic or ""), f"{s.id}.{c.key}"


# --------------------------------------------------------------------------- traceability

def test_plan_parse_counts(plan):
    assert len(plan["rules"]) == 10
    assert len(plan["e2e"]) == 8
    assert len(plan["directions"]) == 41
    dirs = {a["direction"] for a in plan["acceptance"]}
    assert {"009", "012", "014", "016", "025", "033"} <= dirs


def test_trace_clean(plan, tmap, scen):
    errors = []
    rows = trace.check_trace(plan, tmap, scen, errors)
    assert errors == []
    assert all(r["status"] != "unmapped" for r in rows)


def test_trace_fails_on_missing_mapping(plan, tmap, scen):
    tmap["acceptance"] = tmap["acceptance"][1:]
    errors = []
    trace.check_trace(plan, tmap, scen, errors)
    assert any("has no mapping" in e for e in errors)


def test_trace_fails_on_stale_text_and_unknown_ids(plan, tmap, scen):
    tmap["acceptance"][0]["text"] += " (edited)"
    tmap["rules"][0]["tests"] = ["nosuch.c99"]
    errors = []
    trace.check_trace(plan, tmap, scen, errors)
    assert any("stale acceptance mapping" in e for e in errors)
    assert any("unknown test id 'nosuch.c99'" in e for e in errors)


def test_out_of_scope_marker(plan, tmap, scen):
    tmap["rules"][5]["tests"] = ["out-of-scope: frozen surface (web/tui)"]
    errors = []
    rows = trace.check_trace(plan, tmap, scen, errors)
    assert errors == []
    assert next(r for r in rows if r["id"] == "R6")["status"] == "out-of-scope"
    tmap["rules"][5]["tests"] = ["out-of-scope:"]
    errors = []
    trace.check_trace(plan, tmap, scen, errors)
    assert any("unknown test id" in e for e in errors)


@pytest.mark.skipif(not HAVE_NODE, reason="node needed to read build-plan.js")
def test_gates_clean_and_violation_detected(plan, tmap, scen):
    build = suite.node_export("build")
    errors = []
    trace.check_gates(build, tmap, scen, plan, errors)
    assert errors == []
    late = copy.deepcopy(build)
    next(e for e in late["epics"] if e["id"] == "E32")["m"] = "M10"   # an epic after its gate
    errors = []
    trace.check_gates(late, tmap, scen, plan, errors)
    assert any("needs E32 which lands in M10" in e for e in errors)
    bad = copy.deepcopy(tmap)
    bad["gates"]["firstrun"]["stages"][1]["milestone"] = "M5"       # disagrees with build-plan
    errors = []
    trace.check_gates(build, bad, scen, plan, errors)
    assert any("disagree with build-plan" in e for e in errors)


# --------------------------------------------------------------------------- verifier semantics

def _run(coro):
    return asyncio.run(coro)


def test_pending_and_static_reasons():
    async def chk(ctx):
        await ctx.call("ping")
    sc = scenario("t", "T", ["001"], [step("s", "E01")], [pending("p", "E45"), live("l", chk)])
    res = _run(Verifier(None, static=True).verify(sc))
    assert [(r.status, r.reason) for r in res] == [(PENDING, "pending: E45"), (PENDING, "not run: --static")]


class FakeClient:
    """Answers requests from a dict; records nothing on its own."""

    def __init__(self, answers):
        self.answers = answers
        self.ev = {}

    async def request(self, method, params=None, timeout=30.0):
        a = self.answers.get(method)
        return a(params or {}) if callable(a) else (a or {"ok": False, "error": {"code": "bad_method", "message": method}})

    async def wait_event(self, name, predicate=lambda d: True, timeout=15.0):
        return next((d for d in self.ev.get(name, []) if predicate(d)), None)

    def clear_events(self, name):
        pass

    async def close(self):
        pass


def test_check_without_evidence_fails():
    async def claims_only(ctx):
        return None  # a "check" that reads nothing from the daemon
    sc = scenario("t", "T", ["001"], [step("s", "E01")], [live("claim", claims_only)])
    res = _run(Verifier(FakeClient({}), env={}).verify(sc))
    assert res[0].status == FAIL and "no evidence" in res[0].reason


def test_needs_env_is_pending_not_fail():
    sc = scenario("t", "T", ["001"], [step("s", "E01")],
                  [live("turn", probes.session_streams_reply, needs=probes.NEEDS_BRAIN)])
    res = _run(Verifier(FakeClient({}), env={"JARVIS_ACCEPT_BRAIN": "0"}).verify(sc))
    assert res[0].status == PENDING and "JARVIS_ACCEPT_BRAIN" in res[0].reason


def test_probes_against_fake_answers():
    ok = lambda r: (lambda p: {"ok": True, "result": r})  # noqa: E731
    fc = FakeClient({
        "ping": ok({"pong": True}),
        "devices.list": ok({"devices": [{"id": "d1", "name": "phone", "paired_at": 1, "last_seen": 2}]}),
        "devices.revoke": lambda p: {"ok": False, "error": {"code": "no_device", "message": "unknown device"}},
        "policy.test": ok({"action": "ask", "rule_id": "", "note": ""}),
        "policy.list": ok({"version": 1, "default": "ask", "rules": []}),
        "settings.get": ok({"api_keys_set": {"mistral": True, "openai": "sk-live"}}),
    })
    sc = scenario("t", "T", ["001"], [step("s", "E01")], [], baseline=[
        live("ping", probes.ping), live("devices", probes.devices_listed_without_keys),
        live("revoke", probes.revoke_unknown_device_refused), live("policy", probes.policy_decides),
        live("secrets", probes.settings_expose_no_secrets)])
    res = {r.title: r for r in _run(Verifier(fc, env={}).verify(sc))}
    assert res["ping"].status == PASS and res["ping"].evidence[0].method == "ping"
    assert res["devices"].status == PASS
    assert res["revoke"].status == PASS and res["revoke"].evidence[0].ok is False
    assert res["policy"].status == PASS
    assert res["secrets"].status == FAIL and "openai" in res["secrets"].reason
    # evidence never copies values under secret-looking keys (api_keys_set is one)
    assert "sk-live" not in json.dumps([e.to_json() for e in res["secrets"].evidence])


# --------------------------------------------------------------------------- real socket, stub server

def test_client_and_session_probes_over_a_socket():
    """client.py over a real WebSocket to a stub speaking Contract A framing."""
    websockets = pytest.importorskip("websockets")
    import client as cl

    async def main():
        state = {"sessions": []}

        async def handler(ws):
            async for raw in ws:
                m = json.loads(raw)
                meth, p, mid = m["method"], m.get("params", {}), m["id"]
                if meth == "session.create":
                    sid = f"s{len(state['sessions']) + 1}"
                    state["sessions"].append(sid)
                    await ws.send(json.dumps({"v": 1, "event": "session.opened", "data": {"session_id": sid, "title": "t"}}))
                    out = {"ok": True, "result": {"session_id": sid}}
                elif meth == "session.list":
                    out = {"ok": True, "result": {"sessions": [{"id": s} for s in state["sessions"]]}}
                elif meth == "approval.respond":
                    out = {"ok": False, "error": {"code": "no_session", "message": "no pending approval matches this id/session"}}
                elif meth == "session.delete":
                    state["sessions"].remove(p["session_id"])
                    out = {"ok": True, "result": {"deleted": True}}
                else:
                    out = {"ok": False, "error": {"code": "unknown", "message": meth}}
                await ws.send(json.dumps(dict(v=1, id=mid, **out)))

        async with websockets.serve(handler, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            env = {"JARVIS_CONTROL_HOST": "127.0.0.1", "JARVIS_CONTROL_PORT": str(port), "JARVIS_CONTROL_TOKEN": "x"}
            c = await cl.ControlClient.connect(env)
            sc = scenario("t", "T", ["001"], [step("s", "E01")], [], baseline=[
                live("opened", probes.session_opened_fanout), live("listed", probes.session_listed),
                live("forged", probes.forged_approval_refused)])
            v = Verifier(c, env=env)
            res = await v.verify(sc)
            await v.close()
            await c.close()
            return res, state

    res, state = asyncio.run(main())
    assert [r.status for r in res] == [PASS, PASS, PASS], [r.reason for r in res]
    assert state["sessions"] == []  # the probe session was cleaned up


# --------------------------------------------------------------------------- local (no-daemon) checks

def test_local_checks_run_in_static_mode_and_need_evidence():
    from verifier import local

    async def records(ctx):
        ctx.note("script x", "PASS  something real happened")

    async def claims_only(ctx):
        return None

    sc = scenario("t", "T", ["001"], [step("s", "E03")],
                  [local("ran", records, note="sandbox only"), local("claimed", claims_only, note="sandbox only")])
    res = _run(Verifier(None, static=True).verify(sc))
    assert [r.status for r in res] == [PASS, FAIL]
    assert res[0].evidence[0].snippet.endswith('PASS  something real happened"')
    with pytest.raises(ValueError):
        local("no note", records)


def test_installer_criteria_are_local_checks():
    install = next(s for s in registry.load_all() if s.id == "install")
    kinds = [(c.key, c.local, c.implemented) for c in install.criteria]
    assert kinds[:4] == [("c01", True, True), ("c02", True, True), ("c03", True, True), ("c04", True, True)]
    assert kinds[4] == ("c05", False, True)   # pairing: live, against an installed cindro-core


@pytest.mark.parametrize("returncode,lines", [
    (1, ["PASS  requested behavior", "FAIL  unrelated regression", "11 passed, 1 failed"]),
    (0, ["PASS  requested behavior", "FAIL  unrelated regression", "11 passed, 1 failed"]),
    (2, ["PASS  requested behavior"]),
])
def test_local_script_failure_cannot_hide_behind_requested_pass(monkeypatch, returncode, lines):
    import localchecks
    from verifier import local

    monkeypatch.setattr(localchecks, "_run_script", lambda rel: (returncode, lines))

    async def records(ctx):
        await localchecks._expect(ctx, "fixture.sh", "requested behavior")

    sc = scenario("t", "T", ["001"], [step("s", "E03")],
                  [local("ran", records, note="harness regression fixture")])
    result = _run(Verifier(None, static=True).verify(sc))[0]
    assert result.status == FAIL
    assert "fixture.sh exited" in result.reason


def test_local_script_success_keeps_selected_evidence_and_summary(monkeypatch):
    import localchecks
    from verifier import local

    monkeypatch.setattr(localchecks, "_run_script", lambda rel:
                        (0, ["PASS  requested behavior", "12 passed, 0 failed"]))

    async def records(ctx):
        await localchecks._expect(ctx, "fixture.sh", "requested behavior")

    sc = scenario("t", "T", ["001"], [step("s", "E03")],
                  [local("ran", records, note="harness regression fixture")])
    result = _run(Verifier(None, static=True).verify(sc))[0]
    assert result.status == PASS
    assert len(result.evidence) == 2
