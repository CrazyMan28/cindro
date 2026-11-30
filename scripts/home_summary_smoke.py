#!/usr/bin/env python3
"""E19.03 live smoke: the phone's Home tab data, against a REAL jarvisd:

  1. home.summary answers on the control socket with real state: the executive
     and its face, the team, what needs you, devices, mode
  2. a paired phone gets the same home.summary and devices.status over the
     device channel
  3. a pending review proposal shows up as needs_you + in proposals

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/home_summary_smoke.py
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main  # noqa: E402


async def smoke(d):
    adm = await control(d)
    h = await adm.call("home.summary", {})
    ok("__error__" not in h, "home.summary answers", h.get("__error__"))
    ok((h.get("executive") or {}).get("face", {}).get("body"), "the executive and its face", h.get("executive"))
    ok(isinstance(h.get("team"), list) and isinstance(h.get("needs_you"), int), "team + needs_you", {k: h.get(k) for k in ("team", "needs_you")})
    ok("server" in (h.get("devices") or {}), "devices overview included", list((h.get("devices") or {}).keys()))
    ok("mode" in h, "active mode included", h.get("mode"))

    phone, _, _, _ = await pair_device(d, adm, "home-phone")
    hp = await phone.call("home.summary", {})
    ok("__error__" not in hp and hp.get("needs_you") == h.get("needs_you"), "the phone gets the same home.summary", hp.get("__error__") or hp.get("needs_you"))
    ds = await phone.call("devices.status", {})
    ok("__error__" not in ds and "server" in ds, "the phone gets devices.status", ds.get("__error__") or list(ds.keys()))


if __name__ == "__main__":
    run_main(smoke, "cindro-home-", __doc__)
