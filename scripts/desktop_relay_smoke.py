#!/usr/bin/env python3
"""Exercise real nested-desktop video over the paired device WebSocket."""

import argparse
import asyncio
import contextlib
import io
import json
import os
from pathlib import Path
import struct
import time

from PIL import Image, ImageStat
from nacl.signing import SigningKey

from remote_client_smoke import client_connect
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device


async def read_frame(socket, target, *, legacy=False, timeout=15, dominant_channel=None):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        raw = await asyncio.wait_for(socket.recv(), deadline - time.monotonic())
        if not isinstance(raw, bytes):
            continue
        size, = struct.unpack_from(">I", raw)
        header = json.loads(raw[4:4 + size])
        if not legacy and header.get("t") == "desktop.frame" and header.get("watch_id") == target:
            assert set(header) == {"t", "watch_id", "desk_id", "len"}
        elif legacy and header.get("t") == "mirror.frame" and header.get("session_id") == target:
            assert set(header) == {"t", "session_id", "ts", "len"}
        else:
            continue
        jpeg = raw[4 + size:]
        assert len(jpeg) == header["len"]
        with Image.open(io.BytesIO(jpeg)) as image:
            assert image.format == "JPEG"
            image.load()
            if dominant_channel is not None:
                mean = ImageStat.Stat(image.convert("RGB")).mean
                assert mean[dominant_channel] - max(value for channel, value in enumerate(mean)
                                                    if channel != dominant_channel) > 20, (
                    "Stream pixels do not belong to the expected bot's visible fixture", mean)
            return image.width, image.height
    raise RuntimeError("no decoded desktop frame")


async def binary_rpc(device):
    device._reader.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await device._reader
    socket = device.ws
    serial = 0

    async def call(method, args, *, error=None):
        nonlocal serial
        serial += 1
        await socket.send(json.dumps({"v": 1, "id": serial, "method": method, "params": args}))
        while True:
            response = await asyncio.wait_for(socket.recv(), 20)
            if isinstance(response, str):
                data = json.loads(response)
                if data.get("id") == serial:
                    if error is not None:
                        assert not data["ok"] and data["error"]["code"] == error, data
                        return data["error"]
                    assert data["ok"], data
                    return data["result"]

    return call


async def verify(daemon):
    admin = await control(daemon)
    pair = await admin.call("devices.pair_start", {"role": "client"})
    client, _ = await client_connect(daemon.device_url(), SigningKey.generate(), pair["code"])
    phone, _, ack, _ = await pair_device(daemon, admin, "Disposable phone",
                                         {"role": "phone", "kind": "phone"})
    call = await binary_rpc(client)
    try:
        # The shared daemon fixture starts with computer use disabled. Enable
        # the disposable lab through the same administrator setting as the UI.
        enabled = await admin.call("settings.set", {"patch": {"let_jarvis_use_computer": True}})
        assert "__error__" not in enabled, enabled
        created = await admin.call("session.create", {"profile": "coworker", "target": "agent", "title": "Desktop relay lab"},
                                   timeout=60)
        assert "__error__" not in created, created
        session = created.get("id") or created["session_id"]
        deadline = time.monotonic() + 75
        while time.monotonic() < deadline:
            ready = await admin.call("agent_desktop.info", {"session_id": session})
            if ready.get("up"):
                break
            await asyncio.sleep(.1)
        assert ready.get("up"), ready
        remote = await call("agent_desktop.info", {"session_id": session})
        ok("bearer" not in remote and "mcp_url" not in remote and "video_frame" not in remote,
           "Paired clients receive no engine endpoint or bearer")
        watch = await call("desktop.watch", {"desk_id": remote["desk_id"], "mode": "thumb", "width": 2000, "fps": 100})
        ok(watch["fps"] == 1 and watch["width"] == 320, "Thumbnail capture is capped")
        width, height = await read_frame(client.ws, watch["watch_id"])
        first = time.monotonic()
        ok(width <= 320 and height > 0, "Remote client decoded real Sway thumbnail")
        rejected = await phone.call("desktop.unwatch", {"watch_id": watch["watch_id"]})
        ok(rejected.get("removed") is False, "A watch belongs to the authenticated socket")
        removed = await call("desktop.unwatch", {"watch_id": watch["watch_id"]})
        ok(removed["removed"] is True, "Owner releases thumbnail")
        watch = await call("desktop.watch", {"session_id": session, "mode": "thumb"})
        await read_frame(client.ws, watch["watch_id"])
        ok(time.monotonic() - first >= 0.85, "Replacing the last watcher retains the capture cooldown")
        await call("desktop.unwatch", {"watch_id": watch["watch_id"]})

        rejected = await phone.call("desktop.watch", {"session_id": session, "mode": "live"})
        ok(rejected.get("__error__", {}).get("code") == "forbidden", "Phone live video uses the existing biometric route")
        ok(ack.get("capabilities", {}).get("mirror.start") == "biometric", "Phone mirror retains its biometric capability tier")
        mirror = await binary_rpc(phone)
        mobile = await mirror("mirror.start", {"session_id": session})
        ok(mobile["session_id"] == session and "watch_id" not in mobile, "Phone mirror response remains compatible")
        watch = await call("desktop.watch", {"session_id": session, "mode": "live", "width": 2000, "fps": 100})
        ok(watch["fps"] == 4 and watch["width"] == 1920, "Expanded capture negotiates the high-resolution cap")
        width, height = await read_frame(client.ws, watch["watch_id"])
        ok(width == min(1920, ready["width"]) and width > 960 and height > 0,
           "Remote client decodes native-resolution Sway frames instead of an enlarged thumbnail")
        width, height = await read_frame(phone.ws, session, legacy=True)
        ok(width == 960 and height > 0, "Phone decoded real Sway video with legacy framing")
        await mirror("mirror.stop", {"session_id": session})
        width, _ = await read_frame(client.ws, watch["watch_id"])
        ok(width == min(1920, ready["width"]), "Stopping the phone stream leaves the desktop stream running")
        await call("desktop.unwatch", {"watch_id": watch["watch_id"]})

        for _ in range(5):
            for mode, size in (("live", 1600), ("thumb", 320)):
                reopened = await call("desktop.watch", {"session_id": session, "mode": mode, "width": size})
                width, height = await read_frame(client.ws, reopened["watch_id"])
                assert width == min(size, ready["width"]) and height > 0
                await call("desktop.unwatch", {"watch_id": reopened["watch_id"]})
        ok(True, "Real Core and capture survive repeated expanded/thumbnail subscription lifecycles")

        second = await admin.call("session.create", {"profile": "coworker", "target": "agent",
                                                   "title": "Second conversation on the same desktop"}, timeout=60)
        second_session = second["session_id"]
        first_desk, second_desk = await asyncio.gather(*(
            admin.call("agent_desktop.info", {"session_id": sid}) for sid in (session, second_session)
        ))
        assert first_desk["desk_id"] == second_desk["desk_id"], "Expected one bot's conversations to share its compositor"
        first_scope = await admin.call("mcp.gateway.token", {"session_id": session})
        second_scope = await admin.call("mcp.gateway.token", {"session_id": second_session})
        assert first_scope["url"] != second_scope["url"] and first_scope["token"] != second_scope["token"], (
            "Conversations must have distinct scoped gateway identities")
        watches = [(await call("desktop.watch", {"session_id": sid, "mode": "live"}))["watch_id"]
                   for sid in (session, second_session)]
        try:
            for watch_id in watches * 2:
                width, height = await read_frame(client.ws, watch_id, timeout=6)
                assert width == 960 and height > 0
            ok(True, "Both conversation watches keep receiving frames from their shared compositor")
        finally:
            for watch_id in watches:
                await call("desktop.unwatch", {"watch_id": watch_id})

        # Core keeps two desktops awake. Creating two other bot desktops
        # suspends the shared desktop without waiting for its idle timer.
        active_sessions = []
        for name in ("Relay capacity first", "Relay capacity second"):
            bot = (await admin.call("bots.hire", {"bot": {"name": name},
                                                 "agent_def": {"description": "Capacity test", "profile": "coworker"}}))["bot"]
            assert bot["slug"], "The specialist must have a named desktop owner"
            created = await admin.call("session.create", {"profile": "coworker", "target": "agent",
                                                         "agent": bot["slug"], "title": name}, timeout=60)
            active_sessions.append(created["session_id"])
        sleeping = await admin.call("agent_desktop.info", {"session_id": session})
        assert not sleeping.get("up"), "Expected the oldest desktop to be asleep"
        for active_session in active_sessions:
            active = await call("agent_desktop.info", {"session_id": active_session})
            assert active["up"] and active["desk_id"] != first_desk["desk_id"], active

        watches = [(await call("desktop.watch", {"session_id": active_sessions[-1], "mode": "thumb"}))["watch_id"]
                   for _ in range(12)]
        try:
            rejected = await call("desktop.watch", {"session_id": session, "mode": "live"}, error="desktop_busy")
            assert "Too many desktops" in rejected["message"], rejected
            sleeping = await admin.call("agent_desktop.info", {"session_id": session})
            assert not sleeping.get("up"), "The rejected watch woke a desktop"
            for active_session in active_sessions:
                assert (await call("agent_desktop.info", {"session_id": active_session}))["up"]
            ok(True, "A rejected live watch neither wakes its desktop nor suspends another")
        finally:
            for watch_id in watches:
                await call("desktop.unwatch", {"watch_id": watch_id})

        resumed = await call("desktop.watch", {"session_id": session, "mode": "live"})
        assert resumed["up"]
        await call("desktop.unwatch", {"watch_id": resumed["watch_id"]})
    finally:
        await client.close()
        await phone.close()
        await admin.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--engine-venv", required=True)
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("a built jarvisd is required")
    engine = Path(__file__).resolve().parents[1] / "computer-use"
    lab = Daemon(binary, "cdesk-", extra_env={
        "CINDRO_DESKTOP_ALLOW_UNMANAGED_LAB": "1", "JARVIS_ROLE": "server", "JARVIS_ENGINE_DIR": str(engine),
        "UV_PROJECT_ENVIRONMENT": str(Path(args.engine_venv).resolve()), "UV_NO_SYNC": "1",
        "LD_LIBRARY_PATH": os.environ.get("LD_LIBRARY_PATH", ""),
        "QT_PLUGIN_PATH": os.environ.get("QT_PLUGIN_PATH", ""),
        "CINDRO_DESKTOP_RUNTIME_ASSETS": os.environ.get("CINDRO_DESKTOP_RUNTIME_ASSETS", ""),
    })
    runtime = Path(lab.home) / "run"
    runtime.mkdir(mode=0o700)
    lab.extra_env["XDG_RUNTIME_DIR"] = str(runtime)
    lab.extra_env["PATH"] = str(Path(lab.home) / "bin") + ":" + os.environ["PATH"]

    async def main():
        await lab.wait_ready()
        await verify(lab)

    lab.start()
    try:
        asyncio.run(main())
    except Exception as error:
        ok(False, "desktop relay smoke completed", error)
    raise SystemExit(finish(lab, args.keep))
