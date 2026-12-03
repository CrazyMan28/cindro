#!/usr/bin/env python3
"""Real Core + signed desktop pairing + production sidebar FolderSync, on both OSes.

Reproduces the default cindro-pair phone role, then pairs the SAME key with an
administrator-issued desktop code. No role changes are accepted from hello.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile

from nacl.signing import SigningKey
from remote_client_smoke import client_connect
from smoke_lib import Daemon, control, finish, find_jarvisd, ok

REPO = Path(__file__).resolve().parents[1]


async def process(*command, env=None):
    child = await asyncio.create_subprocess_exec(*map(str, command), env=env,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        output, _ = await asyncio.wait_for(child.communicate(), 60)
    finally:
        if child.returncode is None:
            child.kill()
            await child.wait()
    text = output.decode(errors="replace")
    assert child.returncode == 0, (command, child.returncode, text[-6000:])
    return text


async def verify(d, sidebar, expected_version=None):
    admin = await control(d)
    engine = await control(d, d.engine_token())
    desktop = None
    try:
        if expected_version:
            status = await admin.call("status.get")
            assert status.get("version") == expected_version, status
            ok(True, "Packaged daemon reports the installer release version")
        # The exact command originally used on the deployed Core mints a PHONE.
        pair_cli = REPO / "packaging/cindro-core/cindro-pair.py"
        legacy = json.loads(await process(sys.executable, pair_cli, "--config-dir", d.cfg, "--wait", "60", "--json"))
        key = SigningKey.generate()
        wrong, identity = await client_connect(d.device_url(), key, legacy["phone"]["code"], platform="windows")
        wrong_id = identity["device_id"]
        manifest = await wrong.call("workspace.manifest", {"bot": "exec"})
        assert manifest.get("__error__", {}).get("code") == "unknown_method", manifest
        live = await wrong.call("desktop.watch", {"bot_id": "exec", "mode": "live", "width": 1600})
        assert live.get("__error__", {}).get("code") == "forbidden", live
        row = next(row for row in (await admin.call("devices.overview"))["devices"] if row["id"] == wrong_id)
        assert row["role"] == "phone", row
        await wrong.close()
        ok(True, "Default pairing command reproduces workspace.manifest unknown_method; hello cannot elevate phone role")
        ok(True, "The same phone role rejects expanded desktop watches, explaining cached thumbnails followed by a blank view")

        issued = json.loads(await process(sys.executable, pair_cli, "--config-dir", d.cfg, "--desktop", "--json"))
        assert issued["desktop"]["role"] == "client", issued
        desktop, identity = await client_connect(d.device_url(), key, issued["desktop"]["code"], platform="windows")
        assert identity["device_id"] == wrong_id, "Re-pairing must retain the device key"
        row = next(row for row in (await admin.call("devices.overview"))["devices"] if row["id"] == wrong_id)
        assert row["role"] == "client", row
        ok(True, "Explicit administrator-issued desktop code repairs the existing identity's RPC route")

        denied = await engine.call("workspace.manifest", {"bot": "exec"})
        assert denied.get("__error__", {}).get("code") == "forbidden", denied
        manifest = await desktop.call("workspace.manifest", {"bot": "exec", "exclusion_policy": 1})
        assert "files" in manifest and "root" in manifest, manifest
        root = Path(manifest["root"])
        (root / "server.txt").write_bytes(b"Core file\n")
        (root / ".env").write_bytes(b"excluded fixture\n")
        ok(True, "Real manifest handler is available to a desktop client; engine authority remains blocked")

        await admin.call("settings.set", {"patch": {"auth_lock_enabled": False, "setup_complete": True}})
        with tempfile.TemporaryDirectory(prefix="cindro-workspace-client-") as local_home:
            local_home = Path(local_home)
            config = local_home / "config"
            config.mkdir()
            (config / "client_identity.key").write_text(base64.b64encode(bytes(key)).decode())
            (config / "remote_server.json").write_text(json.dumps({"url": d.device_url(),
                "device_id": identity["device_id"], "fp": identity["fp"], "server_pk": identity["server_pk"],
                "server_name": "Runtime Core fixture"}))
            local = local_home / "workspace"
            local.mkdir()
            (local / "laptop.txt").write_bytes(b"Windows or Linux client file\n")
            env = dict(os.environ, HOME=str(local_home), USERPROFILE=str(local_home),
                JARVIS_CONFIG_DIR=str(config), JARVIS_DATA_DIR=str(local_home / "data"),
                XDG_DATA_HOME=str(local_home / "data"), XDG_CONFIG_HOME=str(local_home / "settings"),
                APPDATA=str(local_home / "appdata"), LOCALAPPDATA=str(local_home / "localappdata"),
                QT_QPA_PLATFORM="offscreen", QT_QUICK_BACKEND="software", QT_FORCE_STDERR_LOGGING="1",
                PYTHONPATH="")

            async def sync():
                output = await process(sidebar, "--sync-once", f"exec={local}", env=env)
                assert "folder-sync: ok" in output, output[-6000:]

            await sync()
            assert (local_home / "data/sync/exec.json").is_file(), "Sync history escaped the explicit client profile"
            assert (local / "server.txt").read_bytes() == b"Core file\n"
            assert (root / "laptop.txt").read_bytes() == b"Windows or Linux client file\n"
            assert not (local / ".env").exists()
            ok(True, "Production sidebar syncs both directions over signed device WebSocket and excludes credentials")
            (root / "server.txt").write_bytes(b"Core edit\n")
            (local / "laptop.txt").write_bytes(b"Client edit\n")
            await sync()
            assert (local / "server.txt").read_bytes() == b"Core edit\n"
            assert (root / "laptop.txt").read_bytes() == b"Client edit\n"
            (root / "server.txt").write_bytes(b"Core conflict\n")
            (local / "server.txt").write_bytes(b"Client conflict\n")
            await sync()
            assert (local / "server.txt").read_bytes() == b"Core conflict\n"
            assert (root / "server (laptop).txt").read_bytes() == b"Client conflict\n"
            assert (local / "server (laptop).txt").read_bytes() == b"Client conflict\n"
            before = await desktop.call("workspace.manifest", {"bot": "exec", "exclusion_policy": 1})
            await sync()
            after = await desktop.call("workspace.manifest", {"bot": "exec", "exclusion_policy": 1})
            assert before == after
            ok(True, "Edits, repeated application launches, conflict preservation and no-op sync work end to end")
    finally:
        if desktop:
            await desktop.close()
        await engine.close()
        await admin.close()


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--sidebar", required=True)
    parser.add_argument("--expected-version")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("a built jarvisd is required")
    d = Daemon(binary, "cindro-workspace-runtime-")
    if sys.platform == "win32":
        names = ("SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA")
        d.extra_env.update({name: os.environ[name] for name in names if name in os.environ})
        d.extra_env.update(PATH=os.environ["PATH"], USERPROFILE=d.home,
            JARVIS_CONFIG_DIR=d.cfg, JARVIS_DATA_DIR=str(Path(d.home, "data")))
    try:
        d.start()
        await d.wait_ready()
        await verify(d, Path(args.sidebar).resolve(), args.expected_version)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"Workspace runtime failed: {type(exc).__name__}: {exc}")
    return finish(d, args.keep)


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
