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

from PIL import Image
from nacl.signing import SigningKey

from remote_client_smoke import client_connect
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device


async def read_frame(socket, target, *, legacy=False, timeout=15):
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
            return image.width, image.height
    raise RuntimeError("no decoded desktop frame")


async def binary_rpc(device):
    device._reader.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await device._reader
    socket = device.ws
    serial = 0

    async def call(method, args):
        nonlocal serial
        serial += 1
        await socket.send(json.dumps({"v": 1, "id": serial, "method": method, "params": args}))
        while True:
            response = await asyncio.wait_for(socket.recv(), 20)
            if isinstance(response, str):
                data = json.loads(response)
                if data.get("id") == serial:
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
        created = await admin.call("session.create", {"profile": "coworker", "target": "agent", "title": "Desktop relay lab"},
                                   timeout=60)
        assert "__error__" not in created, created
        session = created.get("id") or created["session_id"]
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
        ok(watch["fps"] == 4 and watch["width"] == 960, "Live capture is capped")
        width, height = await read_frame(client.ws, watch["watch_id"])
        ok(width == 960 and height > 0, "Remote client decoded real Sway live frame")
        width, height = await read_frame(phone.ws, session, legacy=True)
        ok(width == 960 and height > 0, "Phone decoded real Sway video with legacy framing")
        await mirror("mirror.stop", {"session_id": session})
        width, _ = await read_frame(client.ws, watch["watch_id"])
        ok(width == 960, "Stopping the phone stream leaves the desktop stream running")
        await call("desktop.unwatch", {"watch_id": watch["watch_id"]})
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
        "JARVIS_ROLE": "server", "JARVIS_ENGINE_DIR": str(engine),
        "UV_PROJECT_ENVIRONMENT": str(Path(args.engine_venv).resolve()), "UV_NO_SYNC": "1",
        "LD_LIBRARY_PATH": os.environ.get("LD_LIBRARY_PATH", ""),
        "QT_PLUGIN_PATH": os.environ.get("QT_PLUGIN_PATH", ""),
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
