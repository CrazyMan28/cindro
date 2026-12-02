#!/usr/bin/env python3
"""E18.01 live smoke: ui.prefs — interface prefs kept on the server and synced
to every device, against a REAL jarvisd:

  1. defaults (simple, full motion, boot on, no pins)
  2. the desktop sets Detailed -> the phone gets a ui.prefs.changed frame
  3. the phone pins bots + a per-screen override -> the desktop sees them
  4. bad values are refused; an agent can't change the interface
  5. prefs survive a restart

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/ui_prefs_smoke.py
"""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main, wait_for  # noqa: E402


def err(r):
    return (r.get("__error__") or {}).get("code") if isinstance(r, dict) else None


async def smoke(d):
    adm = await control(d)
    eng = await control(d, d.engine_token())
    phone, _, _, _ = await pair_device(d, adm, "prefs-phone")

    p = await adm.call("ui.prefs.get", {})
    ok(p.get("detail") == "simple" and p.get("motion") == "full" and p.get("boot") is True and p.get("track") is True and p.get("pins") == [],
       "defaults", p)

    r = await adm.call("ui.prefs.set", {"prefs": {"detail": "detailed"}})
    ok(r.get("detail") == "detailed" and r.get("rev", 0) >= 1, "desktop sets Detailed", r)

    async def phone_saw():
        return any(e.get("event") == "ui.prefs.changed" and (e.get("data") or {}).get("detail") == "detailed"
                   for e in phone.events)
    ok(await wait_for(phone_saw, 5), "the phone gets ui.prefs.changed")

    r = await phone.call("ui.prefs.set", {"prefs": {"pins": ["exec", "b_forge", "exec", ""], "screens": {"chat": "simple"}}})
    ok(r.get("pins") == ["exec", "b_forge"] and r.get("screens", {}).get("chat") == "simple",
       "the phone pins bots (deduped) + a per-screen override", r)
    g = await adm.call("ui.prefs.get", {})
    ok(g.get("pins") == ["exec", "b_forge"] and g.get("detail") == "detailed", "…and the desktop sees it", g)
    r = await adm.call("ui.prefs.set", {"prefs": {"screens": {"chat": None}}})
    ok("chat" not in r.get("screens", {}), "a null override returns the screen to the global level", r)

    for bad in ({"detail": "loud"}, {"motion": "fast"}, {"boot": "yes"}, {"track": 1}, {"screens": {"chat": "x"}}):
        r = await adm.call("ui.prefs.set", {"prefs": bad})
        ok(err(r) == "bad_request", f"refused: {bad}", r)
    r = await eng.call("ui.prefs.set", {"prefs": {"detail": "simple"}})
    ok(err(r) == "forbidden", "an agent can't change the interface", r)

    d.stop()
    d.start()
    await d.wait_ready()
    adm = await control(d)
    g = await adm.call("ui.prefs.get", {})
    ok(g.get("detail") == "detailed" and g.get("pins") == ["exec", "b_forge"], "prefs survive a restart", g)


if __name__ == "__main__":
    run_main(smoke, "uiprefs-", __doc__)
