#!/usr/bin/env python3
"""E19.09 live smoke: routed notifications reach the phone, carry the sending
bot's face and urgency, replay after a reconnect, and never repeat once acked —
against a REAL jarvisd:

  1. a paired phone gets notify.event live, with id, urgency and the bot face
  2. the phone goes away; a briefing-style notification is sent meanwhile
  3. on reconnect it is replayed ("replay": true) — it arrived although the
     phone (and any laptop) was offline when it was sent
  4. after notify.ack, the next reconnect replays nothing — no duplicate

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/notify_phone_smoke.py
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main, wait_for  # noqa: E402


def notes(rpc):
    return [e for e in rpc.events if e.get("event") == "notify.event"]


async def smoke(d):
    adm = await control(d)
    # a quiet-hours-free delivery policy so notify.send goes out at once
    await adm.call("proactive.set", {"quiet_hours": {"enabled": False}})
    phone, _, _, sk = await pair_device(d, adm, "notify-phone")

    r = await adm.call("notify.send", {"kind": "checkin", "urgency": "high", "title": "Live one", "body": "hello", "dedupe_key": "smoke-live"})
    ok("__error__" not in r and r.get("id"), "notify.send routed", r)
    got = await wait_for(lambda: [n for n in notes(phone) if n["data"].get("title") == "Live one"], 10)
    n = got[0]["data"] if got else {}
    ok(bool(got), "the phone got notify.event live", n)
    ok(n.get("urgency") == "high" and n.get("id"), "it carries id + urgency", n)
    ok((n.get("face") or {}).get("body"), "it carries the sending bot's face", n.get("face"))
    await phone.call("notify.ack", {"id": n.get("id")})
    await phone.close()

    # phone offline: a briefing goes out
    r2 = await adm.call("notify.send", {"kind": "briefing", "urgency": "normal", "title": "Morning briefing", "body": "3 things today", "dedupe_key": "smoke-brief"})
    ok("__error__" not in r2 and r2.get("id"), "a briefing sent while the phone is offline", r2)

    phone2, _, _, _ = await pair_device(d, adm, "notify-phone", sk=sk)
    rep = await wait_for(lambda: [e for e in notes(phone2) if e.get("replay") and e["data"].get("title") == "Morning briefing"], 10)
    ok(bool(rep), "replayed on reconnect (arrived although the phone was off)", [e["data"].get("title") for e in notes(phone2)])
    ok(not [e for e in notes(phone2) if e["data"].get("title") == "Live one"], "the acked one is not replayed", [e["data"].get("title") for e in notes(phone2)])
    if rep:
        await phone2.call("notify.ack", {"id": rep[0]["data"]["id"]})
    await phone2.close()

    phone3, _, _, _ = await pair_device(d, adm, "notify-phone", sk=sk)
    await wait_for(lambda: False, 2)
    ok(not [e for e in notes(phone3) if e["data"].get("title") in ("Morning briefing", "Live one")],
       "after ack, a reconnect replays nothing (no duplicate)", [e["data"].get("title") for e in notes(phone3)])


if __name__ == "__main__":
    run_main(smoke, "cindro-notify-", __doc__)
