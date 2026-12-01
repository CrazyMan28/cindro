#!/usr/bin/env python3
"""Render a model-requested pairing card and verify a phone can join the same setup."""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import sys

from onboarding_smoke import NATIVE_CARD_FIXTURE, start, turn, until
from smoke_lib import Daemon, control, finish, find_jarvisd, ok, pair_device


async def run(d, sidebar):
    admin = await control(d)
    state = await start(admin, False)
    sid = state["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"))
    await turn(admin, sid, "Please create a calendar specialist")
    await turn(admin, sid, "PAIR_CARD")
    pending = await admin.call("onboarding.get")
    ok(any(c["kind"] == "bot" for c in pending["cards"].values()), "the desktop receives the editable specialist card")
    ok(any(c["kind"] == "pair" for c in pending["cards"].values()), "the model requested a typed pairing card")
    pair = await admin.call("devices.pair_start")
    ok("<svg" in pair.get("qr_svg", "") and bool(pair.get("code")), "the native pairing API creates a real QR")
    phone, pid, _, _ = await pair_device(d, admin, "setup-galaxy", {"kind": "phone", "platform": "android"})
    state = await phone.call("onboarding.get")
    ok(bool(pid) and state.get("phase") == "active" and state.get("session_id") == sid,
       "pairing keeps the same executive conversation open")
    await admin.call("settings.set", {"patch": {"auth_lock_enabled": False}})
    with Path(d.cfg, "config.toml").open("a") as cfg:
        cfg.write(f"\n[ports]\ncontrol = {d.cport}\n")
    screen = Path(d.home, "screen.json")
    screen.write_text(json.dumps({"screens": [
        {"name": "QA", "x": 0, "y": 0, "width": 1440, "height": 900, "logicalDpi": 96}
    ]}))
    env = d.env()
    env.update({"QT_QPA_PLATFORM": f"offscreen:configfile={screen}", "QT_FORCE_STDERR_LOGGING": "1",
                "CINDRO_SHOT_DELAY_MS": "5500"})
    if sys.platform == "win32":
        env.update({"QT_QPA_PLATFORM": "windows", "QT_QUICK_BACKEND": "software"})
    shot = Path(d.home, "pair-card.png")
    process = await asyncio.create_subprocess_exec(str(sidebar), "--page", "onboarding", "--shot", str(shot),
        env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        output, _ = await asyncio.wait_for(process.communicate(), 45)
    finally:
        if process.returncode is None:
            process.terminate()
            await process.wait()
    ui_log = output.decode(errors="replace")
    issues = [line for line in ui_log.splitlines()
              if "OnboardingChat.qml:" in line or "ConnectionsCard.qml:" in line or "QQmlApplicationEngine failed" in line]
    ok(process.returncode == 0 and shot.is_file(), "the desktop renders the setup overlay", process.returncode)
    ok("uistate:onboarding-card:bot" in ui_log and "uistate:onboarding-card:pair" in ui_log,
       "the rendered setup page instantiates the specialist and pairing cards")
    if process.returncode != 0 or not shot.is_file() or "uistate:onboarding-card:bot" not in ui_log:
        print(ui_log)
    ok(not issues, "setup QML reports no runtime errors", issues[:10])


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--sidebar")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("pass --jarvisd PATH")
    sidebar = Path(args.sidebar) if args.sidebar else Path(binary).parent.parent / "desktop" / "cindro-sidebar"
    d = Daemon(binary, "cindro-pair-card-", fake_codex=NATIVE_CARD_FIXTURE)
    if sys.platform == "win32":
        fixture = Path(d.home, "bin", "codex_fixture.py")
        fixture.write_text(NATIVE_CARD_FIXTURE, encoding="utf-8")
        Path(d.home, "bin", "codex.cmd").write_text(f'@"{sys.executable}" "{fixture}" %*\n', encoding="utf-8")
        names = ("SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA")
        d.extra_env.update({name: os.environ[name] for name in names if name in os.environ})
        d.extra_env.update(PATH=os.pathsep.join((str(fixture.parent), os.environ["PATH"])),
                           USERPROFILE=d.home, JARVIS_CONFIG_DIR=d.cfg,
                           JARVIS_DATA_DIR=str(Path(d.home, "data")))
    try:
        d.start()
        await d.wait_ready()
        await run(d, sidebar)
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"pairing smoke raised {type(exc).__name__}: {exc}")
    return finish(d, args.keep)


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
