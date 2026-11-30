#!/usr/bin/env python3
"""E21.04 live smoke: the phone-pairing step of the first-run chat, against a
REAL jarvisd and the REAL desktop app:

  1. the first-run chat is at "pair"; the desktop shows the pairing QR
     (devices.pair_start — the QR carries the Tailscale address when there is one)
  2. a phone pairs with that server while the chat is open
  3. the desktop notices the phone (devices.changed -> devices.overview) and the
     chat moves on by itself (onboarding stage "voice")

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python \\
        scripts/onboarding_pair_smoke.py --jarvisd build/daemon/jarvisd [--sidebar build/desktop/cindro-sidebar]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main  # noqa: E402

ap = argparse.ArgumentParser(add_help=False)
ap.add_argument("--sidebar", default=None)
extra, rest = ap.parse_known_args()
sys.argv = [sys.argv[0]] + rest


async def smoke(d):
    adm = await control(d)
    for stage, ans in (("look", {"body": "cloud", "colour": "#ff9f1c"}), ("names", {"bot_name": "Nova", "user_name": "Sam"}),
                       ("personality", {"vibe": "Calm"}), ("life", {"areas": ["school"]}),
                       ("connect", {"grants": []}), ("facts", {"keep": []})):
        await adm.call("onboarding.answer", {"stage": stage, "answer": ans})
    st = await adm.call("onboarding.get", {})
    ok(st.get("stage") == "pair", "the first-run chat waits at pair", st.get("stage"))

    sidebar = extra.sidebar or os.path.join(os.path.dirname(d.binary), "..", "desktop", "cindro-sidebar")
    if not os.path.exists(sidebar):
        ok(False, "desktop app binary found", sidebar)
        return
    await adm.call("settings.set", {"patch": {"auth_lock_enabled": False, "setup_complete": True}})
    with open(os.path.join(d.cfg, "config.toml"), "a") as fh:
        fh.write(f"\n[ports]\ncontrol = {d.cport}\n")
    scr = os.path.join(d.home, "screen.json")
    with open(scr, "w") as fh:
        json.dump({"screens": [{"name": "s", "x": 0, "y": 0, "width": 1440, "height": 900, "logicalDpi": 96}]}, fh)
    env = {k: v for k, v in d.env().items() if "proxy" not in k.lower()}
    env.update({"QT_QPA_PLATFORM": f"offscreen:configfile={scr}", "QT_FORCE_STDERR_LOGGING": "1", "CINDRO_SHOT_DELAY_MS": "16000"})
    shot = os.path.join(d.home, "pair.png")
    proc = subprocess.Popen([sidebar, "--page", "onboarding", "--shot", shot], env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    await asyncio.sleep(6)  # the desktop connects, opens the chat at "pair" and shows the QR
    phone, pid, _, _ = await pair_device(d, adm, "sam-galaxy")
    ok(bool(pid), "a phone pairs while the chat shows the QR", pid)

    async def stage():
        return (await adm.call("onboarding.get", {})).get("stage")
    for _ in range(40):
        if await stage() == "voice":
            break
        await asyncio.sleep(0.25)
    s = await stage()
    ok(s == "voice", "the desktop noticed the phone and the chat moved on by itself", s)
    out, _ = await asyncio.to_thread(proc.communicate, None, 40)
    bad = [l for l in out.splitlines() if (".qml:" in l or "TypeError" in l or "ReferenceError" in l) and "shot saved" not in l]
    ok(proc.returncode == 0 and os.path.exists(shot), "the desktop ran and rendered", proc.returncode)
    ok(not bad, "no QML errors", bad[:5])


if __name__ == "__main__":
    run_main(smoke, "cindro-onbpair-", __doc__)
