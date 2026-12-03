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
from onboarding_smoke import turn
from native_capabilities_smoke import request as gateway_request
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
    second_client = None
    try:
        # The shared daemon fixture starts with computer use disabled. Enable
        # the disposable lab through the same administrator setting as the UI.
        enabled = await admin.call("settings.set", {"patch": {"let_jarvis_use_computer": True}})
        assert "__error__" not in enabled, enabled
        # Open the executive's real permanent conversation, then request the
        # desktop through the same explicit viewing path used by the UI.
        created = await admin.call("bots.standing", {"id": "exec"}, timeout=60)
        assert "__error__" not in created, created
        session = created.get("id") or created["session_id"]
        await turn(admin, session, "Show me the desktop of my Core computer.")
        await admin.call("agent_desktop.info", {"session_id": session, "viewing": True})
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

        # Permanent bots have one canonical conversation. Two authenticated
        # desktop clients can view that same resource without sharing watch
        # ownership or granting another conversation model authority.
        second_pair = await admin.call("devices.pair_start", {"role": "client"})
        second_client, _ = await client_connect(daemon.device_url(), SigningKey.generate(), second_pair["code"],
                                                 machine_id="relay-second-client")
        second_call = await binary_rpc(second_client)
        first_watch = await call("desktop.watch", {"session_id": session, "mode": "live"})
        second_watch = await second_call("desktop.watch", {"session_id": session, "mode": "live"})
        try:
            assert first_watch["desk_id"] == second_watch["desk_id"] == remote["desk_id"]
            for _ in range(2):
                for socket, watched in ((client.ws, first_watch), (second_client.ws, second_watch)):
                    width, height = await read_frame(socket, watched["watch_id"], timeout=6)
                    assert width == 960 and height > 0
            foreign_release = await second_call("desktop.unwatch", {"watch_id": first_watch["watch_id"]})
            assert foreign_release["removed"] is False
            await call("desktop.unwatch", {"watch_id": first_watch["watch_id"]})
            width, height = await read_frame(second_client.ws, second_watch["watch_id"], timeout=6)
            assert width == 960 and height > 0
            ok(True, "Two authenticated desktop clients share the bot's compositor with independent watch ownership and release")
        finally:
            await call("desktop.unwatch", {"watch_id": first_watch["watch_id"]})
            await second_call("desktop.unwatch", {"watch_id": second_watch["watch_id"]})
        await second_client.close()
        second_client = None

        # Core keeps two desktops awake. Creating two other bot desktops
        # suspends the shared desktop without waiting for its idle timer.
        active_sessions = []
        for name in ("Relay capacity first", "Relay capacity second"):
            bot = (await admin.call("bots.hire", {"bot": {"name": name},
                                                 "agent_def": {"description": "Capacity test", "profile": "coworker"}}))["bot"]
            assert bot["slug"], "The specialist must have a named desktop owner"
            created = await admin.call("bots.standing", {"id": bot["id"]}, timeout=60)
            active_sessions.append(created["session_id"])
            await turn(admin, created["session_id"], "Show me the desktop of this Core computer.")
            await admin.call("agent_desktop.info", {"session_id": created["session_id"], "viewing": True})
            deadline = time.monotonic() + 75
            while time.monotonic() < deadline:
                active = await admin.call("agent_desktop.info", {"session_id": created["session_id"]})
                if active.get("up"):
                    break
                await asyncio.sleep(.1)
            assert active.get("up"), active
        first_scope, second_scope = await asyncio.gather(*(
            admin.call("mcp.gateway.token", {"session_id": sid}) for sid in active_sessions))
        assert first_scope["url"] != second_scope["url"] and first_scope["token"] != second_scope["token"]
        valid, _ = await asyncio.to_thread(gateway_request, first_scope, "tools/list", {})
        foreign, _ = await asyncio.to_thread(gateway_request,
            {"url": first_scope["url"], "token": second_scope["token"]}, "tools/list", {})
        ok(valid == 200 and foreign == 401, "Distinct standing bot desktops keep separate gateway audiences and reject cross-bot tokens")
        sleeping = await admin.call("agent_desktop.info", {"session_id": session})
        assert not sleeping.get("up"), "Expected the oldest desktop to be asleep"
        for active_session in active_sessions:
            active = await call("agent_desktop.info", {"session_id": active_session})
            assert active["up"] and active["desk_id"] != remote["desk_id"], active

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
        if second_client is not None:
            await second_client.close()
        await client.close()
        await phone.close()
        await admin.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--engine-venv", required=True)
    parser.add_argument("--engine-dir", help="Prepared source runtime tree; defaults to the repository computer-use directory")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("a built jarvisd is required")
    engine = Path(args.engine_dir).resolve() if args.engine_dir else Path(__file__).resolve().parents[1] / "computer-use"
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
