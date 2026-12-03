"""Exercise Settings -> This computer in the real packaged Windows application.

Uses a disposable Core, normal client pairing and its own app-data directory.
UIA invokes the actual QML controls; no provider configuration is prewritten.
The model executor remains the existing protocol fixture, not a signed-in AI.
"""
import asyncio
import base64
import json
import os
from pathlib import Path
import subprocess
import time

from smoke_lib import control, pair_device, ok
from onboarding_smoke import until
from native_capabilities_smoke import call_raw, catalog


async def exercise_sharing_ui(daemon, sidebar, session_id, capture=None, installer=None, previous_sidebar=None):
    import uiautomation as ui
    import win32gui
    from PIL import ImageGrab

    admin = await control(daemon)
    assert "__error__" not in await admin.call("settings.set", {"patch": {"auth_lock_enabled": False}})
    paired, client_id, _, client_key = await pair_device(daemon, admin, "Windows sharing UI fixture",
        {"platform": "windows", "kind": "laptop"}, role="client")
    await paired.close()
    root = Path(daemon.home, "windows-sharing-ui")
    client_config = root / "config"
    client_config.mkdir(parents=True)
    core_pk = base64.b64decode(Path(daemon.cfg, "identity.key").read_bytes())[:32]
    import hashlib
    (client_config / "client_identity.key").write_bytes(base64.b64encode(bytes(client_key)))
    (client_config / "remote_server.json").write_text(json.dumps({"url": daemon.device_url(), "device_id": client_id,
        "fp": hashlib.sha256(core_pk).hexdigest()[:16], "server_name": "Core UI fixture",
        "server_pk": base64.b64encode(core_pk).decode()}), encoding="utf-8")
    env = dict(daemon.env(), QT_QPA_PLATFORM="windows", QT_QUICK_BACKEND="software", QT_ACCESSIBILITY="1",
               QT_FORCE_STDERR_LOGGING="1", CINDRO_TRACE_RPC="1", JARVIS_CONFIG_DIR=str(client_config),
               JARVIS_DATA_DIR=str(root / "data"), LOCALAPPDATA=str(root / "local"), APPDATA=str(root / "roaming"))
    log_path = root / "sharing-ui.log"
    process = None
    log = log_path.open("ab")

    def launch(program=None, settings=True):
        program = program or sidebar
        arguments = ["--page", "settings", "--settings", "computer"] if settings else []
        process = subprocess.Popen([str(program), *arguments],
            cwd=program.parent, env=env, stdout=log, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise AssertionError(f"Windows sharing app exited: {process.returncode}")
            window = ui.WindowControl(searchDepth=1, Name="Cindro", ProcessId=process.pid)
            if window.Exists(0, 0):
                win32gui.SetWindowPos(window.NativeWindowHandle, 0, 30, 30, 1000, 900, 0x0004)
                return process, window
            time.sleep(0.1)
        raise AssertionError("The packaged Windows app did not open")

    def checkbox(window, name):
        control = window.CheckBoxControl(searchDepth=40, Name=name)
        assert control.Exists(20, 0.2), f"Missing sharing checkbox: {name}"
        return control

    def press(window, name):
        button = window.ButtonControl(searchDepth=40, Name=name)
        assert button.Exists(15, 0.2), f"Missing sharing button: {name}"
        deadline = time.monotonic() + 20
        while not button.IsEnabled and time.monotonic() < deadline:
            time.sleep(0.1)
        assert button.IsEnabled, f"Sharing button remained disabled: {name}"
        button.GetInvokePattern().Invoke()

    async def provider():
        devices = (await admin.call("mcp.studio.devices"))["devices"]
        return next((row for row in devices if row["protocol_version"] == 1 and row["name"] == "Windows sharing UI fixture"), {})

    async def client():
        devices = (await admin.call("devices.overview"))["devices"]
        return next(row for row in devices if row["id"] == client_id)

    async def install_into(target):
        assert installer, "The upgrade regression requires the new installer"
        retired = []
        for subtree in ("engine", "isolation", "paired-chrome"):
            marker = target / subtree / "retired-release-helper.fixture"
            marker.parent.mkdir(parents=True, exist_ok=True)
            marker.write_text("obsolete release support must not survive an upgrade")
            retired.append(marker)
        result = await asyncio.to_thread(subprocess.run, [str(installer.resolve()), "/VERYSILENT", "/SUPPRESSMSGBOXES",
            "/NORESTART", "/SP-", "/CURRENTUSER", "/CLOSEAPPLICATIONS", "/TASKS=clientmode", "/DIR=" + str(target)],
            cwd=target, env=env, timeout=180, creationflags=subprocess.CREATE_NO_WINDOW)
        assert result.returncode == 0, f"Paired Windows installation upgrade failed: {result.returncode}"
        assert not any(marker.exists() for marker in retired), "Upgrade left retired runtime helpers behind"

    try:
        if previous_sidebar:
            await until(client, lambda row: row.get("online") is False, timeout=15)
            paired_files = {name: (client_config / name).read_bytes() for name in ("client_identity.key", "remote_server.json")}
            process, window = launch(previous_sidebar, settings=False)
            await until(client, lambda row: row.get("online") is True, timeout=30)
            process.terminate()
            process.wait(10)
            await install_into(previous_sidebar.parent)
            assert all((client_config / name).read_bytes() == data for name, data in paired_files.items())
            sidebar = previous_sidebar  # this directory now contains the upgraded app/engine
            ok(True, "the published application authenticates with its normal pairing and upgrades in place with the same chat key and server pin")
        process, window = launch()
        bot_name = next(bot["name"] for bot in (await admin.call("mcp.studio.devices"))["bots"] if bot["id"] == "exec")
        checkbox(window, bot_name)  # Core/local status loaded before editing
        checkbox(window, "Share with the bots I select below").GetTogglePattern().Toggle()
        checkbox(window, "Installed applications and Office availability").GetTogglePattern().Toggle()
        checkbox(window, bot_name).GetTogglePattern().Toggle()
        press(window, "Save sharing")
        live = await until(provider, lambda row: row.get("ready_tools", 0) > 0 and row.get("grants", {}).get("exec") in ("a", "y"), timeout=60)
        device_id = live["device_id"]
        config = root / "local" / "Cindro" / "device-provider" / "provider.json"
        assert config.is_file()
        identity = json.loads(config.read_text())["identity"]
        assert json.loads(config.read_text())["bots"] == ["exec"]
        auth = await admin.call("mcp.gateway.token", {"session_id": session_id})
        target = {"device_id": device_id, "environment": "windows_inventory"}
        selected = await call_raw(auth, "remote__select_target", target)
        assert isinstance(selected, dict) and selected.get("state") == "ready", selected
        assert "remote__app_list" in await catalog(auth)
        ok(True, "real Windows Settings controls enroll, pin, grant and start sharing in a previously existing conversation without another code")
        if capture:
            capture.parent.mkdir(parents=True, exist_ok=True)
            ImageGrab.grab(bbox=win32gui.GetWindowRect(window.NativeWindowHandle)).save(capture)
        process.terminate()
        process.wait(10)
        if installer:
            await install_into(sidebar.parent)
            assert json.loads(config.read_text())["identity"] == identity
            assert (client_config / "remote_server.json").is_file()
            ok(True, "running the real installer over an already paired app preserves its chat pairing and sharing identity")
        process, window = launch()
        checkbox(window, bot_name)  # wait for the actual saved settings and Core bot list
        assert json.loads(config.read_text())["identity"] == identity
        assert (await provider())["device_id"] == device_id
        assert "remote__app_list" in await catalog(auth)
        checkbox(window, bot_name).GetTogglePattern().Toggle()
        press(window, "Save sharing")
        await until(provider, lambda row: row.get("grants", {}).get("exec") == "n", timeout=30)
        assert "remote__app_list" not in await catalog(auth)
        press(window, "Stop sharing")
        await until(provider, lambda row: row.get("lend", {}).get("paused") is True, timeout=30)
        assert json.loads(config.read_text())["paused"] is True
        press(window, "Reset sharing")
        await until(provider, lambda row: not row, timeout=30)
        deadline = time.monotonic() + 10
        while config.exists() and time.monotonic() < deadline:
            await asyncio.sleep(0.1)
        assert not config.exists()
        ok(True, "restarted Windows app preserves pairing and provider identity; its controls revoke a bot, stop lending and clean up enrollment")
    except Exception:
        log.flush()
        print(log_path.read_text(encoding="utf-8", errors="replace")[-12000:])
        if capture:
            capture.parent.mkdir(parents=True, exist_ok=True)
            capture.with_suffix(".log").write_bytes(log_path.read_bytes())
            if process and process.poll() is None:
                try:
                    ImageGrab.grab(bbox=win32gui.GetWindowRect(window.NativeWindowHandle)).save(capture)
                except Exception:
                    pass
        raise
    finally:
        if process and process.poll() is None:
            process.terminate()
            process.wait(10)
        log.close()
        await admin.close()
