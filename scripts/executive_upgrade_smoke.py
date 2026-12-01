#!/usr/bin/env python3
"""Exercise the permanent chat with data written by the released 0.12.141 and 0.12.147 daemons."""

import argparse
import asyncio
import json
from pathlib import Path
import shutil
import sqlite3
import uuid

from onboarding_smoke import FIXTURE, start, until
from smoke_lib import Daemon, FAKE_CODEX_ECHO, control, pair_device


def fixture():
    # v0.12.141 uses codex exec for normal chat and app-server for setup.
    return FAKE_CODEX_ECHO.rsplit("exit 0", 1)[0] + 'exec python3 "$HOME/bin/codex_app_server.py" "$@"\n'


async def history(rpc, sid):
    reply = await rpc.call("session.history", {"session_id": sid})
    assert "session" in reply, reply
    return reply


async def send(rpc, sid, text, **extra):
    result = await rpc.call("session.send", {"session_id": sid, "text": text, **extra})
    assert result.get("accepted"), result
    await until(lambda: history(rpc, sid), lambda r: r["session"]["state"] == "idle")
    return result


async def run(args, daemon):
    daemon.start()
    await daemon.wait_ready()
    admin = await control(daemon)
    sid = (await admin.call("bots.standing", {"id": "exec"}))["session_id"]
    await send(admin, sid, "My permanent conversation predates this upgrade.")
    permanent = await history(admin, sid)
    assert permanent["session"]["thread_id"], permanent
    setup = await start(admin, False)
    setup_id = setup["session_id"]
    assert setup_id != sid, (setup, permanent["session"])
    await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"))
    await send(admin, setup_id, "This is my earlier setup transcript.")
    await admin.call("onboarding.finish")
    setup_history = await history(admin, setup_id)
    await admin.close()
    daemon.stop()

    if args.regressed:
        daemon.binary = str(args.regressed)
        daemon.extra_env["LD_LIBRARY_PATH"] = str(args.regressed.parent.parent / "lib")
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        assert (await admin.call("bots.standing", {"id": "exec"}))["session_id"] == setup_id
        assert (await history(admin, setup_id))["session"]["standing_bot_id"] == "exec"
        old_phone, *_ = await pair_device(daemon, admin, "v147 Android", {"kind": "phone", "platform": "android"})
        original = "One submission before the fix."
        request_id = str(uuid.uuid4())
        await send(old_phone, setup_id, original, request_id=request_id)
        await send(old_phone, setup_id, original, request_id=request_id)
        setup_history = await history(admin, setup_id)
        user_rows = [row for row in setup_history["events"]
                     if row["ev"].get("role") == "user" and row["ev"].get("text") == original]
        assert len(user_rows) == 1, user_rows
        await old_phone.close()
        print("PASS v0.12.147 stores one user event for the echoed Android send")
        await admin.close()
        daemon.stop()

    daemon.binary = str(args.jarvisd)
    daemon.extra_env.pop("LD_LIBRARY_PATH", None)
    daemon.start()
    await daemon.wait_ready()
    admin = await control(daemon)
    state = await admin.call("onboarding.get")
    assert state["session_id"] == sid and state["legacy_session_id"] == setup_id, state
    assert (await admin.call("bots.standing", {"id": "exec"}))["session_id"] == sid
    assert (await history(admin, sid))["events"] == permanent["events"]
    assert (await history(admin, sid))["session"]["thread_id"] == permanent["session"]["thread_id"]
    assert (await history(admin, setup_id))["events"] == setup_history["events"]
    assert "__error__" in await admin.call("session.send", {"session_id": setup_id, "text": "Do not start a turn."})

    phone, *_ = await pair_device(daemon, admin, "Upgrade Android", {"kind": "phone", "platform": "android"})
    try:
        for step, phase in (("reset", "active"), ("suspend", "suspended"), ("reset", "active"),
                            ("finish", "completed")):
            state = await admin.call("onboarding." + step)
            assert state["phase"] == phase and state["session_id"] == sid, state
            diagnostics = await phone.call("session.diagnostics", {"session_id": sid})
            assert diagnostics["onboarding_instructions_active"] == (phase == "active"), diagnostics
            assert diagnostics["permanent_executive_session_id"] == sid, diagnostics
            assert (await phone.call("bots.standing", {"id": "exec"}))["session_id"] == sid

        message_id = str(uuid.uuid4())
        params = {"request_id": message_id, "client_message_id": message_id}
        reply = await send(phone, sid, "One Android submission.", **params)
        assert reply["message_id"] == message_id, reply
        reply = await send(phone, sid, "One Android submission.", **params)
        assert reply["idempotent_replay"], reply
        rows = [row for row in (await history(phone, sid))["events"] if row["ev"].get("message_id") == message_id]
        assert len(rows) == 1, rows
        assert rows[0]["ev"]["role"] == "user", rows
        with sqlite3.connect(Path(daemon.extra_env["JARVIS_DATA_DIR"], "jarvis.db")) as db:
            stored = db.execute("SELECT seq FROM events WHERE session_id=? AND message_id=?", (sid, message_id)).fetchall()
        assert stored == [(rows[0]["seq"],)], stored
        replay = await phone.call("session.history", {"session_id": sid, "since_seq": rows[0]["seq"] - 1})
        matches = [row for row in replay["events"] if row["ev"].get("message_id") == message_id]
        assert matches == rows, (matches, rows)
        if args.live_model:
            await run_live_model(admin, sid, args.live_model)
    finally:
        await phone.close()
        await admin.close()
    print("PASS released-state upgrade retained both transcripts, used one standing ID through all phases, and stored one Android message")


async def run_live_model(admin, sid, model):
    settings = await admin.call("settings.set", {"patch": {"let_jarvis_use_computer": True}})
    assert "__error__" not in settings, settings
    switched = await admin.call("session.switch_brain", {"session_id": sid, "brain": "api", "model": model})
    assert switched.get("ok"), switched
    before = (await history(admin, sid))["events"][-1]["seq"]
    sent = await admin.call("session.send", {"session_id": sid, "text":
        "Call computer_use__desktop_screenshot now to take an actual screenshot of your own private desktop. "
        "Use max_width 240. /no_think"}, timeout=110)
    assert sent.get("accepted"), sent
    diagnostics = await admin.call("session.diagnostics", {"session_id": sid})
    assert diagnostics["desktop_state"] == "running", diagnostics

    async def screenshot():
        return await admin.call("session.history", {"session_id": sid, "since_seq": before})

    def successful(r):
        for row in r.get("events", []):
            event = row["ev"]
            if event.get("kind") != "tool_result" or not event.get("ok"):
                continue
            if event.get("name") != "computer_use__desktop_screenshot":
                continue
            try:
                size = json.loads(event["output"])["image_size"]
                if 0 < size["w"] <= 240 and size["h"] > 0:
                    return True
            except (KeyError, ValueError, TypeError):
                pass
        return False

    await until(screenshot, successful, timeout=600)
    diagnostics = await admin.call("session.diagnostics", {"session_id": sid})
    assert diagnostics["provider"] == "api:ollama" and diagnostics["mcp"] == "tools_listed", diagnostics
    print("PASS a live local model received the native catalog and took a screenshot through the upgraded executive conversation")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--legacy", type=Path, required=True, help="v0.12.141 AppImage's usr/bin/jarvisd")
    parser.add_argument("--regressed", type=Path, help="v0.12.147 AppImage's usr/bin/jarvisd")
    parser.add_argument("--jarvisd", type=Path, required=True, help="rebuilt jarvisd")
    parser.add_argument("--live-model", help="optional running local Ollama model with native tool calling")
    args = parser.parse_args()
    d = Daemon(str(args.legacy), "cindro-upgrade-", fake_codex=fixture())
    Path(d.home, "bin", "codex_app_server.py").write_text(FIXTURE.replace(
        '        assert any("mcp_servers.cindro_gateway.url" in arg for arg in sys.argv)\n', ""
    ))
    runtime = Path(d.home, "run")
    runtime.mkdir(mode=0o700)
    d.extra_env.update(JARVIS_CONFIG_DIR=d.cfg, JARVIS_DATA_DIR=str(Path(d.home, "data")),
                       XDG_RUNTIME_DIR=str(runtime), QT_FORCE_STDERR_LOGGING="1", LD_LIBRARY_PATH=str(args.legacy.parent.parent / "lib"), JARVIS_ROLE="server")
    try:
        asyncio.run(run(args, d))
    except Exception:
        print(Path(d.home, "jarvisd.log").read_text(errors="replace"))
        raise
    finally:
        d.stop()
        d.log.close()
        shutil.rmtree(d.home)
