#!/usr/bin/env python3
"""E21.05 live smoke: the RPCs Android's PhoneSetupFlow uses over the DEVICE
channel, against a REAL jarvisd:

  1. recovery_pin.status / recovery_pin.set work from the paired phone;
     changing an existing PIN still needs the current one
  2. auth.pin is NOT reachable from the phone (the phone is the second factor)
  3. devices.lend.set phone categories (off|ask|on) -> devices.lend.get, and
     the phone can't change what another device lends
  4. the phone answers the first-run chat's "pair" stage

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/phone_setup_smoke.py
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main  # noqa: E402


def err(r):
    return (r.get("__error__") or {}).get("code") if isinstance(r, dict) else None


async def smoke(d):
    adm = await control(d)
    phone, pid, _, _ = await pair_device(d, adm, "setup-phone")
    other, oid, _, _ = await pair_device(d, adm, "setup-other")

    s = await phone.call("recovery_pin.status", {})
    ok(s.get("set") is False, "recovery_pin.status from the phone", s)
    r = await phone.call("recovery_pin.set", {"pin": "12"})
    ok(err(r) == "bad_request", "a short PIN is refused", r)
    r = await phone.call("recovery_pin.set", {"pin": "246810"})
    ok(r.get("ok") is True, "the phone sets the recovery PIN", r)
    s = await phone.call("recovery_pin.status", {})
    ok(s.get("set") is True, "now set", s)
    r = await phone.call("recovery_pin.set", {"pin": "135791"})
    ok(err(r) == "bad_request", "changing it needs the current PIN", r)
    r = await phone.call("recovery_pin.set", {"pin": "135791", "current_pin": "246810"})
    ok(r.get("ok") is True, "changed with the current PIN", r)

    r = await phone.call("auth.pin", {"pin": "135791"})
    ok(err(r) is not None and r.get("state") != "approved", "auth.pin is not reachable from the phone", r)

    patch = {"phone": {"notifications": "on", "location": "ask", "messages": "off"}}
    r = await phone.call("devices.lend.set", {"device_id": pid, "patch": patch})
    ok((r.get("lend") or {}).get("phone", {}).get("location") == "ask", "the phone saves what it lends", r)
    r = await phone.call("devices.lend.get", {"device_id": pid})
    ok((r.get("lend") or {}).get("phone") == patch["phone"], "devices.lend.get reads it back", r)
    r = await phone.call("devices.lend.set", {"device_id": pid, "patch": {"phone": {"camera": "maybe"}}})
    ok(err(r) == "bad_request", "only off|ask|on", r)
    r = await phone.call("devices.lend.set", {"device_id": oid, "patch": {"phone": {"camera": "on"}}})
    ok(err(r) == "forbidden", "a phone can't change another device's lends", r)

    for stage, ans in (("look", {"body": "cloud", "colour": "#ff9f1c"}),
                       ("names", {"bot_name": "Nova", "user_name": "Sam"}),
                       ("personality", {"vibe": "Calm"}),
                       ("life", {"areas": ["school"]}),
                       ("connect", {"grants": []}),
                       ("facts", {"keep": []})):
        await adm.call("onboarding.answer", {"stage": stage, "answer": ans})
    st = await phone.call("onboarding.get", {})
    ok(st.get("stage") == "pair", "the server chat waits at pair", st.get("stage"))
    r = await phone.call("onboarding.answer", {"stage": "pair", "answer": {"device": pid}})
    ok(r.get("stage") == "voice", "the phone's setup answers pair; the chat moves on", r.get("stage") or r)


if __name__ == "__main__":
    run_main(smoke, "cindro-psetup-", __doc__)
