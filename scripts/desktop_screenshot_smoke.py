#!/usr/bin/env python3
"""Exercise real private desktop screenshots, chat attachments, and restart replay.

Requires Sway, grim, pgrep, ss, and a packaged engine or a provisioned computer-use checkout.
Pass --model to ask a running local Ollama model to choose the sharing tool.

env -u PYTHONPATH uv run --with 'websockets,pynacl,pillow' python scripts/desktop_screenshot_smoke.py
"""

import argparse
import asyncio
import base64
import io
import json
import os
from pathlib import Path
import shutil

from PIL import Image

from chat_widgets_smoke import mcp
from onboarding_smoke import FIXTURE
from smoke_lib import Daemon, FAKE_CODEX_LEGACY_ECHO, control, find_jarvisd, finish, ok, pair_device, wait_for


SHARE = "computer_use__share_desktop_screenshot"
OBSERVE = "computer_use__inspect_desktop"
LEGACY_OBSERVE = "computer_use__desktop_screenshot"


async def tool(auth, name, args):
    status, reply = await mcp(auth, "tools/call", {"name": name, "arguments": args})
    assert status == 200 and not reply["result"].get("isError"), reply
    return reply["result"]["content"]


def attachments(rpc, sid):
    return [entry for entry in rpc.session_events(sid) if entry["ev"].get("kind") == "attachment"]


def decode(encoded):
    png = base64.b64decode(encoded, validate=True)
    with Image.open(io.BytesIO(png)) as image:
        assert image.format == "PNG" and image.width > 0 and image.height > 0
        image.load()
    return png


async def run(lab, model):
    admin = await control(lab)
    phone, _, _, phone_key = await pair_device(lab, admin, "Screenshot smoke phone", {"kind": "phone"})
    try:
        sid = (await admin.call("bots.standing", {"id": "exec"}))["session_id"]
        params = {"session_id": sid}
        await admin.call("onboarding.finish")
        if model:
            switched = await admin.call("session.switch_brain", {**params, "brain": "api", "model": model})
            assert switched.get("ok"), switched
        for rpc in (admin, phone):
            await rpc.call("session.subscribe", {"session_ids": [sid]})

        # Starting a real executive turn provisions its actual private compositor and engine.
        prompt = ("Can you show me a screenshot of your desktop right here in this chat?"
                  if model else "Reply with Ready.")
        sent = await admin.call("session.send", {**params, "text": prompt}, timeout=90)
        assert sent.get("accepted"), sent
        finished = await wait_for(lambda: any(e["ev"]["kind"] == "final" for e in admin.session_events(sid)),
                                  600 if model else 30)
        assert finished, "The executive turn did not finish"
        async def desktop_ready():
            state = await admin.call("agent_desktop.info", params)
            return state if state.get("up") else None
        assert await wait_for(desktop_ready, 75), "The private desktop did not become usable"
        if model:
            added = attachments(admin, sid)
            calls = [entry["ev"].get("name") for entry in admin.session_events(sid)
                     if entry["ev"]["kind"] == "tool_result"]
            assert len(added) == 1 and SHARE in calls, f"Model produced calls {calls} and {len(added)} attachments"
            ok(True, f"{model} published a real screenshot in response to the natural-language request")

        auth = await admin.call("mcp.gateway.token", params)
        status, result = await mcp(auth, "tools/list")
        catalog = {tool["name"]: tool for tool in result["result"]["tools"]}
        assert status == 200 and SHARE in catalog and OBSERVE in catalog and LEGACY_OBSERVE not in catalog
        assert "never adds a chat attachment" in catalog[OBSERVE]["description"]
        previous = len(attachments(admin, sid))
        observed = await tool(auth, OBSERVE, {"max_width": 320})
        decode(next(item["data"] for item in observed if item.get("type") == "image"))
        observation = json.loads(next(item["text"] for item in observed if item.get("type") == "text"))
        assert observation["published"] is False and "no screenshot was attached" in observation["attachment_guidance"]
        assert 0 < observation["image_size"]["w"] <= 320
        legacy = await tool(auth, LEGACY_OBSERVE, {"max_width": 320})
        decode(next(item["data"] for item in legacy if item.get("type") == "image"))
        history = await admin.call("session.history", {**params, "compact": True})
        assert sum(row["ev"].get("kind") == "attachment" for row in history["events"]) == previous
        ok(True, "Inspection returns real desktop pixels to the caller without attaching them")

        result = await tool(auth, SHARE, {"caption": "Private desktop capture"})
        receipt = json.loads(result[0]["text"])
        assert receipt["published"] and receipt["file_id"]
        file_id = receipt["file_id"]
        assert await wait_for(lambda: len(attachments(phone, sid)) == previous + 1, 10)
        event = attachments(admin, sid)[-1]
        assert event == attachments(phone, sid)[-1] and event["ev"]["file_id"] == file_id, event
        assert event["ev"]["caption"] == "Private desktop capture" and "b64" not in event["ev"]
        fetch = {**params, "file_id": file_id}
        first = decode((await admin.call("attachment.get", fetch))["b64"])
        assert len(first) == event["ev"]["size"]
        assert decode((await phone.call("attachment.get", fetch))["b64"]) == first
        ok(True, "Desktop and paired phone receive the same sequenced attachment and decode its PNG")
    finally:
        await phone.close()
        await admin.close()

    lab.stop()
    lab.start()
    await lab.wait_ready()
    admin = await control(lab)
    phone, _, _, _ = await pair_device(lab, admin, "Screenshot smoke phone", {"kind": "phone"}, sk=phone_key)
    try:
        history = await phone.call("session.history", {**params, "compact": True})
        saved = [row for row in history["events"] if row["ev"].get("file_id") == file_id]
        assert len(saved) == 1 and saved[0]["seq"] == event["seq"], saved
        assert decode((await phone.call("attachment.get", fetch))["b64"]) == first
        other = (await admin.call("session.create", {"title": "Different chat", "profile": "coder"}))["session_id"]
        failed = await phone.call("attachment.get", {"session_id": other, "file_id": file_id})
        assert failed.get("__error__", {}).get("code") == "no_attachment", failed
        ok(True, "Paired phone replays one identical attachment after Core restart and cannot fetch it in another chat")
    finally:
        await phone.close()
        await admin.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--model", help="Live tool-capable model in the local Ollama catalog")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("pass the executable jarvisd path")
    missing = [name for name in ("sway", "swaymsg", "grim", "pgrep", "ss") if not shutil.which(name)]
    if missing:
        parser.error("the private desktop requires these programs: " + ", ".join(missing))
    binary = str(Path(binary).resolve())
    pass_through = ("LD_LIBRARY_PATH", "QT_PLUGIN_PATH", "JARVIS_ENGINE_DIR", "UV_PROJECT_ENVIRONMENT", "UV_NO_SYNC", "CINDRO_DESKTOP_RUNTIME_ASSETS")
    environment = {key: os.environ[key] for key in pass_through if key in os.environ}
    codex = FAKE_CODEX_LEGACY_ECHO.rsplit("exit 0", 1)[0] + 'exec python3 "$HOME/bin/codex_app_server.py" "$@"\n'
    lab = Daemon(binary, "cindro-screenshot-", fake_codex=codex,
                 extra_env={**environment, "JARVIS_ROLE": "server"})
    Path(lab.home, "bin", "codex_app_server.py").write_text(FIXTURE)
    runtime = Path(lab.home, "run")
    runtime.mkdir(mode=0o700)
    lab.extra_env.update(XDG_RUNTIME_DIR=str(runtime), PATH=f"{lab.home}/bin:{os.environ['PATH']}")

    async def main():
        lab.start()
        await lab.wait_ready()
        enabled = await control(lab)
        try:
            settings = await enabled.call("settings.set", {"patch": {"let_jarvis_use_computer": True}})
            assert "__error__" not in settings, settings
        finally:
            await enabled.close()
        await run(lab, args.model)

    try:
        asyncio.run(main())
    except Exception as error:
        ok(False, f"Screenshot smoke raised {type(error).__name__}: {error}")
    raise SystemExit(finish(lab, args.keep))
