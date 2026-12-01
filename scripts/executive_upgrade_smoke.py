#!/usr/bin/env python3
"""Exercise the permanent chat with data written by the released 0.12.141 and 0.12.147 daemons."""

import argparse
import asyncio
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
    finally:
        await phone.close()
        await admin.close()
    print("PASS released-state upgrade retained both transcripts, used one standing ID through all phases, and stored one Android message")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--legacy", type=Path, required=True, help="v0.12.141 AppImage's usr/bin/jarvisd")
    parser.add_argument("--regressed", type=Path, help="v0.12.147 AppImage's usr/bin/jarvisd")
    parser.add_argument("--jarvisd", type=Path, required=True, help="rebuilt jarvisd")
    args = parser.parse_args()
    d = Daemon(str(args.legacy), "cindro-executive-upgrade-", fake_codex=fixture())
    Path(d.home, "bin", "codex_app_server.py").write_text(FIXTURE.replace(
        '        assert any("mcp_servers.cindro_gateway.url" in arg for arg in sys.argv)\n', ""
    ))
    d.extra_env.update(JARVIS_CONFIG_DIR=d.cfg, JARVIS_DATA_DIR=str(Path(d.home, "data")),
                       LD_LIBRARY_PATH=str(args.legacy.parent.parent / "lib"), JARVIS_ROLE="server")
    try:
        asyncio.run(run(args, d))
    except Exception:
        print(Path(d.home, "jarvisd.log").read_text(errors="replace"))
        raise
    finally:
        d.stop()
        d.log.close()
        shutil.rmtree(d.home)
