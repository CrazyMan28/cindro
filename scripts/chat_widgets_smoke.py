#!/usr/bin/env python3
"""Test server-first widgets over the real Cindro MCP and WebSocket protocols.

env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/chat_widgets_smoke.py
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import os
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener

import websockets
from nacl.signing import VerifyKey

from onboarding_smoke import NATIVE_CARD_FIXTURE, start
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for


async def mcp(auth, method, params=None):
    request = Request(auth["url"], method="POST",
                      headers={"Authorization": "Bearer " + auth["token"], "Content-Type": "application/json"},
                      data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}).encode())

    def call():
        try:
            with build_opener(ProxyHandler({})).open(request, timeout=30) as response:
                return response.status, json.load(response)
        except HTTPError as error:
            return error.code, json.load(error)

    return await asyncio.to_thread(call)


async def publish(auth, spec, name="snapshot"):
    status, result = await mcp(auth, "tools/call", {"name": "render_widget",
                                                   "arguments": {"id": name, "title": "Core at a glance", "spec": spec}})
    assert status == 200, result
    data = result["result"]
    text = data["content"][0]["text"]
    return {"error": text} if data.get("isError") else json.loads(text)


def events(rpc, sid, kind):
    return [entry for entry in rpc.session_events(sid) if entry.get("ev", {}).get("kind") == kind]


def cards(history):
    return [entry for entry in history["events"] if entry["ev"].get("card_type") == "widget"]


def nodes(spec):
    yield spec
    for field in ("children", "pages"):
        for child in spec.get(field, []):
            yield from nodes(child)


def has_read(value, key):
    if not isinstance(value, dict):
        return False
    return value.get("get") == key or any(has_read(arg, key) for arg in value.get("args", []))


async def check_launcher_preview_authority(daemon, desktop):
    legacy, device_id, paired, signing_key = await pair_device(
        daemon, desktop, "Android launcher preview test", {"kind": "phone"},
    )
    await legacy.close()
    pinned = paired["fp"]
    switch = {"scope": "device", "id": device_id}

    async def reconnect(expect_grant, stop_method=None, close_reason=None):
        nonce = os.urandom(32)
        async with websockets.connect(daemon.device_url()) as socket:
            await socket.send(json.dumps({
                "hello": True, "device_pubkey": base64.b64encode(bytes(signing_key.verify_key)).decode(),
                "client_nonce": base64.b64encode(nonce).decode(), "kind": "phone",
            }))
            proof = json.loads(await asyncio.wait_for(socket.recv(), 10))
            challenge = base64.b64decode(proof["challenge"], validate=True)
            public_key = base64.b64decode(proof["server_pk"], validate=True)
            assert hashlib.sha256(public_key).hexdigest()[:16] == pinned
            assert "launcher_preview_sig" not in proof
            reply = signing_key.sign(challenge).signature
            await socket.send(json.dumps({"sig": base64.b64encode(reply).decode()}))
            ack = json.loads(await asyncio.wait_for(socket.recv(), 10))
            assert ack.get("authed") is True and ack["device_id"] == device_id and ack["fp"] == pinned, ack
            assert ("launcher_preview_sig" in ack) == expect_grant
            if expect_grant:
                signature = base64.b64decode(ack["launcher_preview_sig"], validate=True)
                message = b"cindro-launcher-preview-v1" + nonce + challenge + device_id.encode("ascii")
                VerifyKey(public_key).verify(message, signature)
            if stop_method and close_reason:
                params = switch if stop_method == "killswitch.set" else {"id": device_id}
                result = await desktop.call(stop_method, params)
                assert result.get("ok") is True, result
                await asyncio.wait_for(socket.wait_closed(), 10)
                assert socket.close_code == 1008 and socket.close_reason == close_reason

    await reconnect(True, "killswitch.set", "device stopped by a kill switch")
    await reconnect(False)
    ok(True, "a paired phone verifies its scoped launcher grant, and the device kill switch withholds it")
    result = await desktop.call("killswitch.clear", switch)
    assert result.get("ok") is True, result
    await reconnect(True, "devices.revoke", "device revoked")
    ok(True, "re-enabling allows a fresh launcher grant, and revoking the device closes its connection")


async def run(daemon):
    desktop = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    phone = None
    try:
        await check_launcher_preview_authority(daemon, desktop)
        standing = await desktop.call("bots.standing", {"id": "exec"})
        assert "session_id" in standing, standing
        sid = standing["session_id"]
        ordinary = await desktop.call("session.create", {"title": "Other conversation", "profile": "coder"})
        other = ordinary["session_id"]
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        other_auth = await desktop.call("mcp.gateway.token", {"session_id": other})
        desktop_scope = {"session_ids": [sid]}
        await desktop.call("session.subscribe", desktop_scope)
        phone, _, _, phone_key = await pair_device(daemon, desktop, "Widget smoke phone", {"role": "phone"})
        await phone.call("session.subscribe", desktop_scope)
        status, result = await mcp(auth, "tools/list")
        names = [tool["name"] for tool in result["result"]["tools"]]
        ok(status == 200 and "render_widget" in names, "standing bot gets the render tool without a desktop")
        ok(not any("widget_live" in name for name in names), "shell-backed live widgets are unavailable")
        foreign = {**auth, "url": other_auth["url"]}
        ok((await mcp(foreign, "tools/list"))[0] == 401, "foreign conversation cannot reuse a gateway bearer")

        malformed = await publish(auth, {"type": "button", "text": "Approve", "action": {"approval_id": "forged"}})
        ok("error" in malformed and not events(desktop, sid, "chat_card"), "forged approval does not become a chat card")
        denied = await publish(auth, {"type": "progress", "state": {"data": None},
                                      "bindings": {"data": "cloud.secrets"}, "value": {"get": "data"}})
        ok("error" in denied and not events(desktop, sid, "chat_card"), "unapproved live data does not get published")
        template = await publish(auth, {"type": "column", "state": {"uptime": None},
            "bindings": {"uptime": "core.uptime_hours"}, "children": [
                {"type": "text", "text": "Uptime: {{round(uptime, 1)}} hours"}]})
        ok("spec.children[0].text uses template text" in template.get("error", "")
           and "Widget was not published" in template["error"] and not events(desktop, sid, "chat_card"),
           "raw uptime template fails with a repair location and creates no card")
        ok("error" in await publish(other_auth, {"type": "text", "text": "Foreign"}), "ordinary conversation cannot create standing cards")
        screenshot_status, screenshot = await mcp(auth, "tools/call", {"name": "computer_use__share_desktop_screenshot"})
        ok(screenshot_status == 200 and screenshot["result"].get("isError") and not events(desktop, sid, "attachment"),
           "unavailable private desktop cannot report that an attachment was published")
        attachment = {"session_id": sid, "file_id": "shot_" + "0" * 32}
        ok((await engine.call("attachment.get", attachment)).get("__error__", {}).get("code") == "forbidden",
           "engine tokens cannot fetch private chat attachments")
        ok((await phone.call("attachment.get", attachment)).get("__error__", {}).get("code") == "no_attachment",
           "paired phone reaches the private attachment resolver")

        quiz = {"type": "pager", "pages": [{"type": "column", "children": [
            {"type": "heading", "text": "Which service encrypts traffic?"},
            {"type": "button", "text": "HTTPS", "action": {"correct": True, "next": True}},
            {"type": "button", "text": "HTTP", "action": {"correct": False}}]},
            {"type": "text", "text": "Correct. HTTPS adds TLS."}]}
        first = await publish(auth, quiz)
        ok(first.get("published") and first["id"] == "snapshot", "MCP confirms publication only after durable insert", first)
        ok(bool(await wait_for(lambda: events(desktop, sid, "chat_card") and events(phone, sid, "chat_card"), 3)),
           "desktop and paired phone receive the same session card")
        repeated = await publish(auth, quiz)
        ok(repeated == first and len(events(desktop, sid, "chat_card")) == 1,
           "retrying an acknowledged widget does not create another chat event")
        await asyncio.sleep(.55)

        live = {"type": "column", "state": {"memory": None, "trend": None},
                "bindings": {"memory": "core.memory_percent", "trend": "core.memory_samples"}, "children": [
                    {"type": "gauge", "label": "Memory", "min": 0, "max": 100, "unit": "%", "value": {"get": "memory"}},
                    {"type": "chart", "kind": "line", "series": [{"label": "Memory", "values": {"get": "trend"}}]}]}
        updated = await publish(auth, live)
        ok(updated.get("card_id") == first["card_id"], "updating by model id retains the card identity")
        transcript = cards(await desktop.call("session.history", {"session_id": sid, "compact": True}))
        ok(len(transcript) == 1 and transcript[0]["ev"]["spec"] == live,
           "compact replay places only the updated card in the conversation", transcript)
        ok(not cards(await desktop.call("session.history", {"session_id": other, "compact": True})),
           "other conversation cannot read the card")

        await desktop.call("widget.viewing", {"scope": sid, "kind": "chat", "active": True})
        state = await wait_for(lambda: events(desktop, sid, "widget_state"), 8, .2)
        ok(bool(state) and "seq" not in state[-1] and
           isinstance(state[-1]["ev"]["values"].get("memory"), (int, float)) and
           state[-1]["ev"]["values"].get("trend") == [state[-1]["ev"]["values"]["memory"]],
           "an active viewer receives measured RAM and chart history as a transient patch", state)
        await desktop.call("widget.viewing", {"scope": sid, "kind": "chat", "active": False})
        before = len(events(desktop, sid, "widget_state"))
        await asyncio.sleep(5.5)
        ok(len(events(desktop, sid, "widget_state")) == before, "leaving the conversation stops live sampling")

        appearance = {"theme": "light", "accent": "#315da8", "density": "compact",
                      "chat_scale": 115, "animation_intensity": 70, "motion": "reduced", "ambient": True}
        saved = await desktop.call("ui.prefs.set", {"prefs": appearance})
        ok(all(saved.get(key) == value for key, value in appearance.items()),
           "appearance preferences save through the desktop protocol")
        invalid = await desktop.call("ui.prefs.set", {"prefs": {"chat_scale": 999, "theme": "dark"}})
        unchanged = await desktop.call("ui.prefs.get")
        ok(invalid.get("__error__") and unchanged.get("theme") == "light",
           "invalid appearance settings leave the previous preference intact")

        async def team_card(name, arguments):
            status, response = await mcp(auth, "tools/call", {"name": name, "arguments": arguments})
            result = response.get("result", {})
            assert status == 200 and not result.get("isError"), result
            return json.loads(result["content"][0]["text"])

        candidate = {"name": "Calendar Helper", "responsibilities": "Help schedule school events.",
                     "personality": "Warm & encouraging"}
        proposal = await team_card("team__propose_specialist", candidate)
        proposal_id = proposal["card_id"]
        revised = await team_card("team__propose_specialist", {
            **candidate, "replace_card_id": proposal_id, "body": "cloud"})
        proposal_state = (await desktop.call("onboarding.get"))["cards"][proposal_id]
        denied_revision = await desktop.call("onboarding.card", {
            "card_id": proposal_id, "card_revision": 1, "action": "apply"})
        ok(revised.get("card_id") == proposal_id and proposal_state.get("revision") == 2
           and proposal_state.get("body") == "cloud"
           and denied_revision.get("__error__", {}).get("code") == "stale_proposal",
           "the standing executive revises one proposal and an old visible version cannot be applied")
        specialist_messages = [entry for entry in events(desktop, sid, "chat_card")
                               if entry["ev"].get("card_type") == "specialist_review"]
        ok(len(specialist_messages) == 1 and specialist_messages[0]["ev"]["card_id"] == proposal_id,
           "ordinary executive chat contains one trusted specialist review entry")

        await desktop.close()
        await engine.close()
        await phone.close()
        phone = None
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        desktop = await control(daemon)
        phone, _, _, _ = await pair_device(daemon, desktop, "Widget smoke phone", {"role": "phone"}, sk=phone_key)
        replay = cards(await phone.call("session.history", {"session_id": sid, "compact": True}))
        ok(len(replay) == 1 and replay[0]["ev"]["card_id"] == first["card_id"] and replay[0]["ev"]["spec"] == live,
           "paired device restores the same widget after daemon restart")
        persisted = await phone.call("ui.prefs.get")
        ok(all(persisted.get(key) == value for key, value in appearance.items()),
           "appearance choices survive server restart and are visible on the paired phone")

        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        alternate = await publish(auth, {"type": "text", "text": "Second widget"}, "second")
        earlier = cards(await phone.call("session.history", {"session_id": sid, "latest_widget": True}))
        revised_spec = {"type": "text", "text": "First widget revised for voice"}
        revised = await publish(auth, revised_spec)
        latest = cards(await phone.call("session.history", {"session_id": sid, "latest_widget": True}))
        ok(len(earlier) == 1 and earlier[0]["ev"]["card_id"] == alternate.get("card_id") and
           revised.get("card_id") == first["card_id"] and len(latest) == 1 and
           latest[0]["ev"]["card_id"] == first["card_id"] and latest[0]["ev"]["spec"] == revised_spec and
           latest[0]["seq"] > earlier[0]["seq"],
           "voice replay returns the most recently revised widget with its actual sequence")
        # Computer setup card (last: it is a chat card, and the checks above count them).
        await desktop.call("session.subscribe", {"session_ids": [sid]})
        other_auth = await desktop.call("mcp.gateway.token", {"session_id": other})
        names = [tool["name"] for tool in (await mcp(auth, "tools/list"))[1]["result"]["tools"]]
        ok("setup__computer_card" in names, "standing bot can show the computer setup card")
        status, bad = await mcp(auth, "tools/call", {"name": "setup__computer_card", "arguments": {"focus": "registry"}})
        ok(status == 200 and bad["result"].get("isError") and not [e for e in events(desktop, sid, "chat_card") if e["ev"].get("card_type") == "computer_setup"],
           "an unknown setup focus is refused and shows nothing")
        status, shown = await mcp(auth, "tools/call", {"name": "setup__computer_card",
                                                       "arguments": {"focus": "chrome", "purpose": "Connect Chrome so I can browse for you."}})
        cards_now = await wait_for(lambda: [e for e in events(desktop, sid, "chat_card") if e["ev"].get("card_type") == "computer_setup"], 3)
        ok(status == 200 and not shown["result"].get("isError") and cards_now
           and cards_now[0]["ev"]["card"] == {"focus": "chrome", "purpose": "Connect Chrome so I can browse for you."},
           "the computer setup card is published in the chat", shown)
        status, foreign_card = await mcp(other_auth, "tools/call", {"name": "setup__computer_card", "arguments": {"focus": "chrome"}})
        ok(foreign_card["result"].get("isError"), "an ordinary conversation cannot show setup cards", foreign_card)
    finally:
        await desktop.close()
        await engine.close()
        if phone:
            await phone.close()


async def try_real_model(daemon, model):
    desktop = await control(daemon)
    try:
        sid = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        picked = await desktop.call("session.switch_brain", {"session_id": sid, "brain": "api", "model": model})
        assert picked.get("ok"), picked
        await desktop.call("session.subscribe", {"session_ids": [sid]})
        goals = {
            "uptime": "Make a live widget showing how long Cindro Core has been running, in days, hours and minutes.",
            "memory": "Show me the current Cindro Core memory usage in an updating gauge. Use the available tool to put the visualization in this conversation.",
            "quiz": "Help me study networking by giving me one interactive multiple-choice question with immediate feedback. Put the interactive quiz in this conversation.",
            "checklist": "Make an editable two-item packing checklist I can check off right here without sending you a message for each item.",
        }
        for expected, goal in goals.items():
            before = len(events(desktop, sid, "chat_card"))
            final_before = len(events(desktop, sid, "final"))
            sent = await desktop.call("session.send", {"session_id": sid, "text": goal})
            assert not sent.get("__error__"), sent
            completed = await wait_for(lambda: len(events(desktop, sid, "final")) > final_before, 240, .3)
            added = [item for item in events(desktop, sid, "chat_card")[before:]
                     if item["ev"].get("card_type") == "widget"]
            ok(bool(added) and completed, f"real {model} generated a valid widget through MCP for: {goal}",
               [item["ev"]["spec"].get("type") for item in added] if completed else "model turn timed out")
            if not completed:
                await desktop.call("session.cancel", {"session_id": sid})
                break
            if expected == "uptime" and added:
                card = added[-1]["ev"]
                spec = card["spec"]
                keys = [key for key, source in spec.get("bindings", {}).items() if source == "core.uptime_hours"]
                formatted = any(isinstance(node.get("text"), dict) and node["text"].get("op") == "format_duration"
                                and any(has_read(node["text"], key) for key in keys) for node in nodes(spec))
                ok(formatted, "real uptime widget uses the live duration expression", spec)
                await desktop.call("widget.viewing", {"scope": sid, "kind": "chat", "active": True})
                patch = await wait_for(lambda: [item["ev"]["values"] for item in events(desktop, sid, "widget_state")
                                                 if item["ev"]["card_id"] == card["card_id"]], 8, .2)
                ok(bool(patch) and any(type(patch[-1].get(key)) in (int, float) for key in keys),
                    "real model card receives the server's measured uptime", patch)
                replay = cards(await desktop.call("session.history", {"session_id": sid, "compact": True}))
                ok(any(item["ev"]["card_id"] == card["card_id"] and item["ev"]["spec"] == spec for item in replay),
                   "real model uptime widget replays with the same binding")
                await desktop.call("widget.viewing", {"scope": sid, "kind": "chat", "active": False})
    finally:
        await desktop.close()


async def prove_setup_widget(daemon):
    desktop = await control(daemon)
    try:
        setup = await start(desktop, False)
        sid = setup["session_id"]
        assert setup["phase"] == "active", setup
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        created = await publish(auth, {"type": "text", "text": "Welcome to Cindro"}, "welcome")
        ok(created.get("published"), "the executive can publish a widget during active setup")

        async def ready():
            return not (await desktop.call("onboarding.get")).get("busy")

        assert await wait_for(ready, 20), "setup provider did not finish the welcome turn"
        done = await desktop.call("onboarding.finish")
        after = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        history = cards(await desktop.call("session.history", {"session_id": after, "compact": True}))
        ok(done.get("phase") == "completed" and sid == after and
           any(row["ev"]["card_id"] == created.get("card_id") for row in history),
           "the setup widget survives into the same permanent executive conversation")
    finally:
        await desktop.close()


async def try_real_tool_calls(daemon, model):
    """Check the exact schema and MCP validation with a small local model.

    This targeted path presents one real tool to keep CPU-hosted models usable.
    The --model path also exercises the complete production conversation loop.
    """
    desktop = await control(daemon)
    try:
        sid = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        _, catalog = await mcp(auth, "tools/list")
        widget = next(tool for tool in catalog["result"]["tools"] if tool["name"] == "render_widget")
        function = {"type": "function", "function": {"name": widget["name"], "description": widget["description"],
                                                       "parameters": widget["inputSchema"]}}
        prompts = [
            ("gauge", "How much RAM is Cindro Core using? I'd like a live memory gauge I can glance at."),
            ("quiz", "Give me an interactive true or false quiz about the Moon's orbit. Write an original question and show feedback after the answer."),
        ]

        for expected, prompt in prompts:
            messages = [{"role": "system", "content": "You are Cindro. Use the supplied tool for useful interactive replies. "
                         "Quizzes have buttons with true or false action.correct. For live RAM, use the existing gauge "
                         "component and bind a null state key to core.memory_percent. Never use invented readings."},
                        {"role": "user", "content": prompt}]
            payload = {"model": model, "stream": False, "max_tokens": 160 if expected == "gauge" else 220,
                       "tools": [function], "messages": messages,
                       "chat_template_kwargs": {"enable_thinking": False}}
            request = Request("http://127.0.0.1:11434/v1/chat/completions", method="POST",
                              headers={"Content-Type": "application/json"}, data=json.dumps(payload).encode())

            def infer():
                with build_opener(ProxyHandler({})).open(request, timeout=240) as response:
                    return json.load(response)["choices"][0]["message"]

            message = await asyncio.to_thread(infer)
            accepted = []
            errors = []
            for tool in message.get("tool_calls", []):
                call = tool["function"]
                if call["name"] != widget["name"]:
                    errors.append("model did not choose the advertised widget tool")
                    continue
                try:
                    arguments = json.loads(call["arguments"]) if isinstance(call["arguments"], str) else call["arguments"]
                except ValueError:
                    errors.append("model returned incomplete JSON arguments")
                    continue
                status, result = await mcp(auth, "tools/call", {"name": call["name"], "arguments": arguments})
                if status == 200 and not result["result"].get("isError"):
                    spec = arguments["spec"]
                    if expected == "quiz":
                        answers = [node.get("action", {}).get("correct") for node in nodes(spec) if node["type"] == "button"]
                        if True in answers and False in answers and "moon" in json.dumps(spec).lower():
                            accepted.append(spec["type"])
                    elif "core.memory_percent" in spec.get("bindings", {}).values() and any(
                        node["type"] == "gauge" for node in nodes(spec)
                    ):
                        accepted.append(spec["type"])
                else:
                    errors.append(result.get("result", {}).get("content", []))
            ok(bool(accepted), f"real {model} generated an accepted MCP widget for: {prompt}", accepted or errors)
    finally:
        await desktop.close()


async def prove_publication_policy(daemon):
    # Restart so no active turn can cause a separate cancellation-based deny.
    daemon.stop()
    daemon.start()
    await daemon.wait_ready()
    desktop = await control(daemon)
    try:
        sid = (await desktop.call("bots.standing", {"id": "exec"}))["session_id"]
        auth = await desktop.call("mcp.gateway.token", {"session_id": sid})
        stopped = await desktop.call("killswitch.set", {"scope": "agent", "id": "cindro", "reason": "Widget smoke"})
        assert stopped.get("ok"), stopped
        denied = await publish(auth, {"type": "text", "text": "Stopped bot must stay stopped"}, "blocked")
        ok("current permissions block" in denied.get("error", ""), "standing bot policy kill switch blocks widget publication")
    finally:
        await desktop.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    parser.add_argument("--model", help="Optional real model in the loopback Ollama catalog, e.g. qwen3:1.7b")
    parser.add_argument("--model-tool-probe", help="Try native widget generation with this local model and only the widget tool in context")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("no built jarvisd found; pass --jarvisd")

    async def main():
        daemon = Daemon(binary, "cindro-chat-widgets-", fake_codex=NATIVE_CARD_FIXTURE)
        daemon.start()
        try:
            await daemon.wait_ready()
            await run(daemon)
            await prove_setup_widget(daemon)
            if args.model:
                await try_real_model(daemon, args.model)
            if args.model_tool_probe:
                await try_real_tool_calls(daemon, args.model_tool_probe)
            await prove_publication_policy(daemon)
        except Exception as error:
            ok(False, f"smoke raised {type(error).__name__}: {error}")
        return finish(daemon, args.keep)

    raise SystemExit(asyncio.run(main()))
