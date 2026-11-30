#!/usr/bin/env python3
"""E21.06 live smoke: a laptop / PC joins cindro-core the way the installer and
the app's connect setup do, against a REAL jarvisd and the REAL desktop app:

  1. the installer's answers to "what may bots use here?" (lend-defaults.ini,
     written by packaging/lend-defaults.sh or the Windows installer page)
  2. the desktop app (fresh HOME, no local daemon) pairs as a CLIENT with a
     devices.pair_start{role:"client"} code
  3. it saves those answers as its OWN lend settings on the server
     (devices.lend.get shows exactly them)

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python \\
        scripts/laptop_connect_smoke.py --jarvisd build/daemon/jarvisd [--sidebar build/desktop/cindro-sidebar]
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, run_main  # noqa: E402

ap = argparse.ArgumentParser(add_help=False)
ap.add_argument("--sidebar", default=None)
extra, rest = ap.parse_known_args()
sys.argv = [sys.argv[0]] + rest
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


async def smoke(d):
    ctl = await control(d)
    sidebar = extra.sidebar or os.path.join(os.path.dirname(d.binary), "..", "desktop", "cindro-sidebar")
    if not os.path.exists(sidebar):
        ok(False, "desktop app binary found", sidebar)
        return
    lap = tempfile.mkdtemp(prefix="laptop-home-")
    # 1. the installer asks (Linux script, answers piped in: files y, apps n, claude y, real screen n)
    env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}
    env.update({"HOME": lap, "XDG_CONFIG_HOME": os.path.join(lap, ".config"), "FORCE_ASK": "1"})
    p = subprocess.run([os.path.join(REPO, "packaging", "lend-defaults.sh")], input="y\nn\ny\nn\n",
                       env=env, capture_output=True, text=True, timeout=20)
    ini = os.path.join(lap, ".config", "Cindro", "lend-defaults.ini")
    ok(p.returncode == 0 and os.path.exists(ini), "the installer saved what bots may use here", p.stdout[-200:])

    await ctl.call("settings.set", {"patch": {"auth_lock_enabled": False, "setup_complete": True}})
    pc = await ctl.call("devices.pair_start", {"role": "client"})
    url = f"ws://127.0.0.1:{d.dport}/device/ws"
    env.pop("FORCE_ASK")
    env["QT_QPA_PLATFORM"] = "offscreen"
    p = subprocess.run([sidebar, "--pair-once", f"{url}={pc['code']}"], env=env, capture_output=True, text=True, timeout=90)
    lines = [l for l in (p.stdout + p.stderr).splitlines() if "pair-once:" in l]
    ok(any("pairing ok" in l for l in lines), "the app paired with the server as a client", lines or (p.stdout + p.stderr)[-600:])
    ok(p.returncode == 0 and any("lend ok" in l for l in lines), "the app saved this computer's lend settings", lines)

    ov = await ctl.call("devices.overview", {})
    me = [x for x in ov.get("devices", []) if x.get("role") == "client" or x.get("kind") in ("laptop", "pc")]
    ok(len(me) == 1, "the laptop is a paired device", [(x.get("id"), x.get("kind"), x.get("role")) for x in ov.get("devices", [])])
    if me:
        lend = (await ctl.call("devices.lend.get", {"device_id": me[0]["id"]})).get("lend", {})
        ok(lend.get("files") is True and lend.get("desktop") is False and lend.get("claude") is True and lend.get("real") == "never",
           "the server has exactly the installer's answers", lend)


if __name__ == "__main__":
    run_main(smoke, "cindro-lapconn-", __doc__)
