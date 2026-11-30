#!/usr/bin/env python3
"""E18.15 live smoke: a page that exists ONLY in the server's ui.manifest shows
up in the desktop app and renders its rows, against a REAL jarvisd:

  1. ui.manifest.get declares a "table" page the desktop has no bespoke page
     for (the task queue) and its list verb answers
  2. a row is added through the manifest's own input-action verb
  3. the real desktop app (offscreen) connects to that jarvisd, opens
     Settings › From the server › Queue, renders without QML errors and the
     screenshot is written

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python \
        scripts/manifest_page_smoke.py --jarvisd build/daemon/jarvisd \
        [--sidebar build/desktop/cindro-sidebar] [--shot out.png]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, run_main  # noqa: E402

ap = argparse.ArgumentParser(add_help=False)
ap.add_argument("--sidebar", default=None)
ap.add_argument("--shot", default=None)
extra, rest = ap.parse_known_args()
sys.argv = [sys.argv[0]] + rest


async def smoke(d):
    adm = await control(d)
    man = await adm.call("ui.manifest.get", {})
    pages = {p.get("id"): p for p in man.get("pages", [])}
    q = pages.get("queue") or {}
    ok(q.get("kind") == "table" and q.get("data", {}).get("list", {}).get("verb"), "manifest declares the queue table page", q.get("data"))
    add = next((a for a in q.get("input_actions", []) if a.get("kind") == "verb"), {})
    # fill the action's own params template, exactly as a frontend would
    params = {k: ("Water the plants (manifest smoke)" if v == "$input" else v) for k, v in add.get("params", {}).items()}
    r = await adm.call(add.get("verb", "queue.add"), params)
    ok("__error__" not in r, "row added through the manifest's input verb", r)
    lst = q["data"]["list"]
    rows = (await adm.call(lst["verb"], lst.get("params", {}))).get(lst.get("result_key", "items"), [])
    ok(any("Water the plants" in json.dumps(x) for x in rows), "list verb returns the row", rows[:2])

    sidebar = extra.sidebar or os.path.join(os.path.dirname(d.binary), "..", "desktop", "cindro-sidebar")
    if not os.path.exists(sidebar):
        ok(False, "desktop app binary found", sidebar)
        return
    out = extra.shot or os.path.join(tempfile.mkdtemp(), "manifest.png")
    scr = os.path.join(d.home, "screen.json")
    with open(scr, "w") as fh:
        json.dump({"screens": [{"name": "shot", "x": 0, "y": 0, "width": 1920, "height": 1200, "logicalDpi": 96}]}, fh)
    # a configured install: no app lock, setup done (so no wizard/lock overlays)
    r = await adm.call("settings.set", {"patch": {"auth_lock_enabled": False, "setup_complete": True}})
    ok("__error__" not in r, "settings: no app lock, setup complete", r)
    # the desktop reads the control port from [ports] control (the daemon accepts both)
    with open(os.path.join(d.cfg, "config.toml"), "a") as fh:
        fh.write(f"\n[ports]\ncontrol = {d.cport}\n")
    env = {k: v for k, v in d.env().items() if "proxy" not in k.lower()}
    env["QT_QPA_PLATFORM"] = f"offscreen:configfile={scr}"
    env["QT_FORCE_STDERR_LOGGING"] = "1"
    env["CINDRO_SHOT_DELAY_MS"] = "8000"
    if os.environ.get("SMOKE_VERBOSE"):
        env["CINDRO_TRACE_RPC"] = "1"
    p = subprocess.run([sidebar, "--log-ui", "--page", "settings", "--settings", "m:queue", "--shot", out],
                       env=env, capture_output=True, text=True, timeout=60)
    log = p.stdout + p.stderr
    if os.environ.get("SMOKE_VERBOSE"):
        print("\n".join(l for l in log.splitlines() if "uistate" in l or "qml" in l or "rpc-trace" in l))
    state = [l for l in log.splitlines() if "uistate: manifest page queue" in l]
    bad = [l for l in log.splitlines() if ("qml:" in l or ".qml:" in l or "TypeError" in l or "ReferenceError" in l)
           and "shot saved" not in l and "uistate:" not in l]
    ok(any(" rows " in l and " rows 0" not in l and "error" not in l for l in state),
       "the desktop loaded the queue rows over the real control socket", state or log[-600:])
    ok(p.returncode == 0 and os.path.exists(out) and os.path.getsize(out) > 0, "desktop renders the manifest-only page", out)
    ok(not bad, "no QML errors", bad[:5])


if __name__ == "__main__":
    run_main(smoke, "cindro-manifest-", __doc__)
