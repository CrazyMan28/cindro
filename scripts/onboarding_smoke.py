#!/usr/bin/env python3
"""Exercise executive setup against a disposable jarvisd.

By default a protocol fixture speaks Codex JSON-RPC. Pass --real-codex to
run the same daemon with the installed, signed-in Codex binary.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import shutil
import sys
import time

from smoke_lib import Daemon, approval_phone, control, finish, find_jarvisd, ok, pair_device

FIXTURE = r'''#!/usr/bin/env python3
import json
import sys
from pathlib import Path

def emit(**message):
    print(json.dumps(dict(jsonrpc="2.0", **message)), flush=True)

model = ""
thread = "fixture-thread"
for line in sys.stdin:
    request = json.loads(line)
    method = request["method"]
    data = request.get("params", {})
    rid = request.get("id")
    if rid is None:
        continue
    result = {}
    if method == "initialize":
        result = {"userAgent": "setup-fixture"}
    elif method == "account/read":
        result = {"account": {"type": "chatgpt", "email": "private-fixture@example.invalid"}}
    elif method == "model/list":
        result = {"data": [
            {"model": name, "displayName": name, "supportedReasoningEfforts": [{"reasoningEffort": effort}]}
            for name, effort in [("fixture-a", "low"), ("fixture-b", "medium")]
        ]}
    elif method in ("thread/start", "thread/resume"):
        model = data.get("model", "")
        assert data.get("sandbox") == "read-only", data
        assert data.get("approvalPolicy") == "never", data
        assert any("mcp_servers.cindro_gateway.url" in arg for arg in sys.argv)
        if data.get("baseInstructions"):
            assert "Cindro" in data["baseInstructions"]
        result = {"thread": {"id": thread}}
    elif method == "turn/start":
        text = data["input"][0]["text"]
        assert "private-fixture@example.invalid" not in text
        result = {"turn": {"id": "turn"}}
        if model == "fixture-a" and "FORCE_FAIL" in text.split("\n---\n")[-1]:
            emit(id=rid, error={"message": "fixture quota exceeded"})
            continue
        state = Path("fixture-context")
        last = state.read_text() if state.exists() else ""
        actual = text.split("\n---\n")[-1]
        if "flake trumpet" in actual:
            state.write_text("flake trumpet")
        response = f"Fixture {model} model response for {actual[:100]}. Prior detail: {last}."
        if "PROPOSE" in actual:
            cards = [
                {"kind":"identity","name":"Juniper","personality":"Conversational and curious"},
                {"kind":"memory","text":"Practises the flake trumpet on Sundays","reason":"The user said this in chat"},
                {"kind":"bot","name":"Sound Coach","personality":"Patient","body":"cloud","colour":"#8ab4f8",
                 "provider":"chatgpt","model":"fixture-a","effort":"low","reason":"Plan practice around Sunday meetings",
                 "responsibilities":"Help the user organise music practice"},
                {"kind":"briefing","time":"08:00","days":"weekdays","tz":"America/Chicago"},
                {"kind":"connector.grant","scope":"calendar.read","bot":"exec"},
            ]
            response += "\n" + "\n".join("CINDRO_CARD " + json.dumps(card) for card in cards)
        if "CHANGE_BOT_MODEL" in actual:
            bot_id = actual.split("CHANGE_BOT_MODEL ", 1)[1]
            response += "\nCINDRO_CARD " + json.dumps({"kind":"bot_update", "bot_id":bot_id,
                "provider":"chatgpt", "model":"fixture-a", "effort":"low"})
        if "REVISE" in actual:
            memory_id = actual.split("REVISE ", 1)[1]
            response += "\nCINDRO_CARD " + json.dumps({"kind":"memory_edit", "memory_id":memory_id,
                "text":"Practises flake trumpet on Saturdays", "reason":"User correction"})
            response += '\nCINDRO_CARD {"kind":"connector_access","bot_id":"exec","scope":"github.read","decision":"grant"}'
        if "VOICE_CARD" in actual:
            response += '\nCINDRO_CARD {"kind":"voice"}'
        if "PAIR_CARD" in actual:
            response += '\nCINDRO_CARD {"kind":"pair"}'
        emit(id=rid, result=result)
        emit(method="item/agentMessage/delta", params={"delta": response[:40]})
        emit(method="item/agentMessage/delta", params={"delta": response[40:]})
        emit(method="item/completed", params={"item": {"type": "agentMessage", "text": response}})
        emit(method="turn/completed", params={"turn": {"status": "completed"}})
        continue
    emit(id=rid, result=result)
'''


# Exercise the session-scoped native MCP tool in the provider subprocess.
NATIVE = r'''
        if any(trigger in actual for trigger in (
                "Please create a calendar specialist", "Show the connector settings", "PAIR_CARD")):
            import os
            import urllib.request
            option = next(arg for arg in sys.argv if arg.startswith("mcp_servers.cindro_gateway.url="))
            url = option.split("=", 1)[1].strip('"')
            token = os.environ["CINDRO_GATEWAY_TOKEN"]

            def mcp(method, params):
                request = urllib.request.Request(url, data=json.dumps(
                    {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                    headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
                with urllib.request.urlopen(request, timeout=20) as reply:
                    return json.load(reply)["result"]

            mcp("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                               "clientInfo": {"name": "android-ui-smoke", "version": "1"}})
            catalog = mcp("tools/list", {})
            tool = "team__configure_connectors"
            args = {}
            if "Please create a calendar specialist" in actual:
                tool = "team__propose_specialist"
                args = {"name": "Calendar Helper", "personality": "Thorough and attentive",
                        "responsibilities": "Organize meetings and check for scheduling conflicts"}
            elif "PAIR_CARD" in actual:
                tool = "team__setup_card"
                args = {"card": {"kind": "pair"}}
            assert any(entry["name"] == tool for entry in catalog["tools"])
            result_card = mcp("tools/call", {"name": tool, "arguments": args})
            assert not result_card.get("isError"), result_card
            response = "Review the card when you're ready."
'''

NATIVE_CARD_FIXTURE = FIXTURE.replace(
    "        emit(id=rid, result=result)", NATIVE + "        emit(id=rid, result=result)",
).replace('assert data.get("sandbox") == "read-only", data',
          'assert data.get("sandbox") in ("read-only", "workspace-write"), data')


def rejected(reply: dict, code: str | None = None):
    return "__error__" in reply and (code is None or reply["__error__"].get("code") == code)


async def until(call, predicate, timeout=25):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = await call()
        if predicate(result):
            return result
        await asyncio.sleep(0.15)
    shape = list(result.keys()) if isinstance(result, dict) else type(result).__name__
    raise AssertionError(f"Timed out waiting for setup state ({shape})")


async def availability(admin):
    return await until(lambda: admin.call("onboarding.get"), lambda s: any(p["available"] for p in s["providers"]))


async def history(rpc, sid):
    return (await rpc.call("session.history", {"session_id": sid}))["events"]


async def turn(rpc, sid, text, timeout=40, *, new_task=False):
    before = len(await history(rpc, sid))
    result = await rpc.call("session.send", {"session_id": sid, "text": text, "replace_task_scope": new_task, "request_id": f"setup-{sid}-{before}-{text[:30]}"})
    if rejected(result):
        raise AssertionError(result)
    async def recent():
        return {"events": (await history(rpc, sid))[before:]}
    return (await until(recent, lambda r: any(e["ev"]["kind"] in ("final", "error") for e in r["events"]),
                        timeout=timeout))["events"]


async def start(admin, real):
    state = await availability(admin)
    p = next(p for p in state["providers"] if p["available"] and p["id"] in ("chatgpt", "codex"))
    model = p["models"][0]
    effort = "low" if "low" in model["efforts"] else ""
    if real:
        print(f"Using Codex model {model['id']} with effort {effort or 'default'}")
    r = await admin.call("onboarding.start", {"body": "flower", "colour": "#a185ff",
        "provider": p["id"], "model": model["id"], "effort": effort, "request_id": "start"})
    assert not rejected(r), r
    return r


async def run(daemon, real=False):
    admin = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    initial = await admin.call("onboarding.get")
    ok(initial.get("phase") == "appearance", "appearance and provider selection precede the conversation", initial.get("phase"))
    ok(not rejected(await admin.call("skills.get", {"name": "executive-onboarding"})), "the built-in skill is installed")
    ok(rejected(await engine.call("onboarding.get"), "forbidden"), "engine tokens cannot read onboarding")
    ok(rejected(await engine.call("onboarding.reset"), "forbidden"), "engine tokens cannot change setup status")
    speech = await admin.call("voice.config")
    ok(speech.get("mistral_configured") is False and "api_key" not in speech, "speech status exposes only configuration metadata")
    ok(rejected(await engine.call("voice.config", {"action": "mistral", "api_key": "test-key"}), "forbidden"),
       "an engine token cannot configure speech credentials")
    ok(rejected(await admin.call("voice.config", {"action": "mistral", "api_key": "bad\nkey"}), "bad_request"),
       "malformed speech credentials are refused before network requests")
    ok(rejected(await admin.call("onboarding.finish"), "not_started"), "cannot finish before choosing an executive")
    ok(rejected(await admin.call("onboarding.answer", {"stage": "look"}), "upgrade_required"), "old scripted actions cannot write")
    ok(rejected(await admin.call("onboarding.start", {"provider": "chatgpt", "model": "fake-missing"}), "provider_unavailable"),
       "unavailable models cannot start setup")

    state = await start(admin, real)
    sid = state["session_id"]
    ok(state["executive"]["face"]["colour"].lower() == "#a185ff", "appearance is applied on cindro-core")
    await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"), timeout=90)
    first = await history(admin, sid)
    assistant = [row["ev"]["text"] for row in first if row["ev"].get("role") == "assistant"]
    ok(bool(assistant), "a genuine brain invocation wakes the executive")
    if not assistant:
        print("Brain errors:", [row["ev"].get("message") for row in first if row["ev"]["kind"] == "error"])
        return

    ok(rejected(await engine.call("session.send", {"session_id": sid, "text": "forged"})), "engine cannot drive onboarding session")
    ok(rejected(await engine.call("session.history", {"session_id": sid}), "forbidden"), "engine cannot read private setup history")
    subscribe = await engine.call("session.subscribe", {"session_ids": [sid], "since_seq": {sid: -1}})
    ok(sid not in subscribe.get("subscribed", []), "engine cannot replay private setup events")
    secret = "ghp_" + "d" * 36
    blocked = await admin.call("session.send", {"session_id": sid, "text": secret})
    ok(rejected(blocked) and secret not in json.dumps(await history(admin, sid)), "credential-shaped user text is refused before persistence")
    await admin.call("session.subscribe", {"session_ids": [sid]})
    phone, device, _, key = await pair_device(daemon, admin, "setup-phone", {"kind": "phone", "platform": "android"})
    await phone.call("session.subscribe", {"session_ids": [sid]})
    sent = await turn(phone, sid, "Remember for this conversation that I practise the flake trumpet on Sundays.", 90)
    ok(any(row["ev"].get("role") == "user" for row in sent), "paired phone free text reaches the same session")
    ok(bool(await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"), 90)), "turn finishes before the next message")
    followup = await turn(admin, sid, "Different subject: what is 2+2? Include the exact two-word instrument I mentioned.", 90)
    output = " ".join(row["ev"].get("text", "") for row in followup if row["ev"].get("role") == "assistant")
    ok("flake trumpet" in output.lower(), "provider uses earlier context after a topic change", output)
    ok(not any(e.get("data", {}).get("ev", {}).get("kind") == "message_delta" for e in admin.events),
       "setup does not stream unreviewed proposal text")
    ok(not any(row["ev"]["kind"] == "message_delta" for row in await history(admin, sid)), "only final text is stored")
    if not real:
        await turn(admin, sid, "PROPOSE relevant cards.")
        state = await admin.call("onboarding.get")
        cards = {c["kind"]: c for c in state.get("cards", {}).values()}
        ok(set(cards) == {"identity", "memory", "bot", "briefing"}, "model creates only allowlisted pending cards", list(cards))
        if set(cards) != {"identity", "memory", "bot", "briefing"}:
            return
        ok(state["executive"]["name"] != "Juniper", "model proposals have no side effects")
        result = await admin.call("onboarding.card", {"card_id": cards["identity"]["id"], "action": "apply",
            "changes": {"name": "Juniper Edited", "workspace_root": "/forged"}})
        ok(result.get("executive", {}).get("name") == "Juniper Edited", "user can edit and apply a typed identity card")
        c = {"card_id": cards["memory"]["id"], "action": "apply", "changes": {"text": "Practises flake trumpet on Sundays"}}
        reviewed = await admin.call("onboarding.card", c)
        repeated = await phone.call("onboarding.card", c)
        memories = await admin.call("memory.search", {"query": "flake trumpet"})
        ok(not rejected(reviewed) and repeated.get("rev") == reviewed.get("rev"), "memory confirmation is idempotent across devices")
        ok("Practises flake trumpet on Sundays" in json.dumps(memories), "the edited fact is in shared memory")
        approve_phone = await approval_phone(daemon, admin)
        bad_redirect = await admin.call("connector.google.oauth.begin", {"redirect_uri": "http://127.0.0.1:443@example.invalid/cb",
            "client_id": "fixture"})
        ok(rejected(bad_redirect, "bad_request"), "Google OAuth refuses a non-loopback redirect")
        consent = await admin.call("connector.google.oauth.begin", {"redirect_uri": "http://127.0.0.1:50392/cb",
            "client_id": "fixture", "services": ["calendar"]})
        ok("calendar" in consent.get("auth_url", "") and "gmail" not in consent.get("auth_url", ""),
           "Google consent carries only explicit service scopes")
        wrong_device = await phone.call("connector.google.oauth.finish", {"state": consent.get("state"), "code": "fixture"})
        ok(rejected(wrong_device, "bad_request"), "a different paired device cannot finish that OAuth flow")
        for kind, changes in (("bot", {"model": "fixture-b", "effort": "medium"}), ("briefing", {})):
            pending = await admin.call("onboarding.card", {"card_id": cards[kind]["id"], "action": "apply", "changes": changes})
            aid = pending.get("approval_id")
            ok(bool(aid), f"{kind} needs structured approval", pending.get("__error__"))
            if not aid:
                return
            denied = await admin.call("approval.respond", {"approval_id": aid, "decision": "allow"})
            ok(rejected(denied), f"{kind} rejects an allow without proof")
            approved = await approve_phone.approve(aid, session_id=sid)
            ok(not rejected(approved), f"paired approval applies {kind}", approved)
        team = await admin.call("bots.list")
        specialists = [bot for bot in team.get("bots", []) if bot.get("name") == "Sound Coach"]
        ok(len(specialists) == 1, "hire creates exactly one specialist")
        if specialists:
            bid = specialists[0]["id"]
            role_key = "agent:" + bid
            profile = await admin.call("profile.get", {"role_key": role_key})
            ok(profile.get("model") == "fixture-b" and profile.get("effort") == "medium", "the hire uses the edited model and effort")
            standing = await admin.call("bots.standing", {"id": bid})
            ok(bool(standing.get("session_id")), "the specialist can open its standing conversation", standing.get("__error__"))
            if standing.get("session_id"):
                await turn(admin, sid, "CHANGE_BOT_MODEL " + bid)
                change = await admin.call("onboarding.get")
                card = next(c for c in change["cards"].values() if c["kind"] == "bot_update")
                hold = await admin.call("onboarding.card", {"card_id": card["id"], "action": "apply"})
                confirmed = await approve_phone.approve(hold["approval_id"], session_id=sid)
                ok(not rejected(confirmed), "the user can approve a model switch for an existing bot", confirmed)
                live = (await admin.call("session.history", {"session_id": standing["session_id"]})).get("session", {})
                ok(live.get("model") == "fixture-a", "the specialist keeps its standing conversation on the new model")
        sched = await admin.call("schedule.list")
        ok("0 8 * * 1-5" in json.dumps(sched), "weekday briefing uses the native schedule")
        memory_id = reviewed.get("cards", {}).get(cards["memory"]["id"], {}).get("result", {}).get("id")
        ok(bool(memory_id), "the reviewed memory has a durable ID")
        if memory_id:
            await turn(admin, sid, "REVISE " + memory_id)
            state = await admin.call("onboarding.get")
            cards = {c["kind"]: c for c in state.get("cards", {}).values()}
            edited = await admin.call("onboarding.card", {"card_id": cards["memory_edit"]["id"], "action": "apply"})
            ok(not rejected(edited) and "Practises flake trumpet on Saturdays" in json.dumps(
                await admin.call("memory.search", {"query": "flake trumpet"})), "a reviewed correction updates the same memory")
            grant = await admin.call("onboarding.card", {"card_id": cards["connector_access"]["id"], "action": "apply"})
            aid = grant.get("approval_id")
            ok(bool(aid), "a connector grant requires a distinct proof")
            if aid:
                result = await approve_phone.approve(aid, session_id=sid)
                ok(rejected(result), "approval cannot grant access to an unconnected account")
            ok("github.read" not in json.dumps((await admin.call("connector.list")).get("grants", {})),
               "no connector permissions changed")
        await turn(admin, sid, "VOICE_CARD")
        voice_state = await admin.call("onboarding.get")
        voice_card = next(c for c in voice_state["cards"].values() if c["kind"] == "voice")
        voice_args = {"card_id": voice_card["id"], "action": "apply"}
        ok(rejected(await admin.call("onboarding.card", {**voice_args, "voice": "unknown-test-voice"}), "bad_request"),
           "an unavailable voice cannot be saved through onboarding")
        ok(not rejected(await admin.call("onboarding.card", {**voice_args, "voice": "en_paul_neutral"})) and
           (await admin.call("bots.get", {"id": "exec"})).get("voice_id") == "en_paul_neutral",
           "the voice card updates the executive's own voice")
        await turn(admin, sid, "FORCE_FAIL")
        state = await admin.call("onboarding.get")
        ok(state.get("session_state") == "error" and not state.get("done"), "provider failure stays visible and leaves onboarding active")
        replaced = await admin.call("onboarding.select_model", {"provider": "chatgpt", "model": "fixture-b", "effort": "medium"})
        ok(replaced.get("session_id") == sid and replaced.get("selection", {}).get("model") == "fixture-b",
           "a model switch retains the session and selects the requested model")
        retry = await admin.call("onboarding.retry")
        ok(not rejected(retry), "the failed turn can be retried on the selected provider", retry.get("__error__"))
        await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"))

    before = await history(admin, sid)
    ok((await phone.call("onboarding.suspend")).get("phase") == "suspended", "the user can pause from a different device")
    await admin.ws.close()
    await phone.ws.close()
    await engine.ws.close()
    daemon.stop()
    daemon.start()
    await daemon.wait_ready()
    resumed, _, _, _ = await pair_device(daemon, await control(daemon), "setup-phone",
                                          {"kind": "phone", "platform": "android"}, sk=key)
    state = await resumed.call("onboarding.get")
    ok(state.get("phase") == "suspended" and state.get("session_id") == sid, "restart retains phase and session")
    ok(await history(resumed, sid) == before, "a reconnecting device reads the same persisted history")
    ok((await resumed.call("onboarding.reset")).get("session_id") == sid, "resume does not create a new conversation")
    if not real:
        continued = await turn(resumed, sid, "Tell me the instrument we talked about before the server restart.")
        ok(any("flake trumpet" in row["ev"].get("text", "").lower() for row in continued
               if row["ev"].get("role") == "assistant"), "the reconnected provider can continue the conversation")
    done = await resumed.call("onboarding.finish")
    ok(done.get("done") and done.get("session_id") == sid, "completion is an explicit user action")
    reopened = await resumed.call("onboarding.reset")
    ok(reopened.get("phase") == "active" and reopened.get("session_id") == sid, "setup can reopen without losing the executive")


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--real-codex", action="store_true")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("pass --jarvisd PATH")
    env = {"JARVIS_ROLE": "server"}
    if args.real_codex:
        codex = shutil.which("codex")
        if not codex:
            parser.error("codex must be on PATH and signed in")
        env["CODEX_HOME"] = os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))
        env.update({key: value for key, value in os.environ.items() if "proxy" in key.lower()})
    d = Daemon(binary, "cindro-setup-", fake_codex=FIXTURE, extra_env=env)
    if args.real_codex:
        path = Path(d.home, "bin", "codex")
        path.unlink()
        path.symlink_to(codex)
    try:
        d.start()
        await d.wait_ready()
        await run(d, args.real_codex)
    except Exception as e:
        import traceback
        traceback.print_exc()
        ok(False, f"setup smoke raised {type(e).__name__}: {e}")
    return finish(d, args.keep)


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
