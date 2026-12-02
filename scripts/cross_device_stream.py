#!/usr/bin/env python3
"""E05.04 live smoke: start a task on the phone, watch it on the laptop, same seq numbers.

Against a REAL jarvisd it starts itself (isolated HOME, scripted codex stand-in):

  1. phone (paired ed25519 device) creates a session and sends a turn
  2. laptop (a second client) subscribes with since_seq=-1: it gets the replayed history
     then the live stream; every event the phone saw arrives on the laptop with the SAME seq
  3. a second phone-side socket watches via the device-channel session.subscribe (additive)
  4. the laptop drops, the phone sends another turn, the laptop resumes with since_seq=<last>:
     it receives exactly the missed events — no gaps, no duplicates (checked against
     session.history since_seq on the server)
  5. session.subscribe mode=add / remove do not clobber the existing set (E05.01)

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/cross_device_stream.py
"""

from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main, wait_for  # noqa: E402


def seqs(evs):
    return [e["seq"] for e in evs if "seq" in e]


def finals(evs):
    return [e for e in evs if e.get("ev", {}).get("kind") == "final"]


async def smoke(d):
    ctl = await control(d)
    phone, phone_id, _, _ = await pair_device(d, ctl, "smoke-phone")
    ok(bool(phone_id), "phone paired + authed", phone_id)

    s = await phone.call("session.create", {"profile": "coder", "brain": "codex", "title": "xdev"})
    sid = s.get("session_id")
    ok(bool(sid), "phone: session.create", s)
    sent = await phone.call("session.send", {"session_id": sid, "text": "turn one"})
    ok(sent.get("accepted") is True, "phone: session.send accepted", sent)
    await wait_for(lambda: finals(phone.session_events(sid)), 20)
    pe = phone.session_events(sid)
    ok(bool(finals(pe)), "phone streamed turn one to its final", len(pe))
    ok(all("seq" in e and "ts" in e for e in pe), "every live frame on the phone carries seq + ts",
       [e.get("ev", {}).get("kind") for e in pe if "seq" not in e])
    ps = seqs(pe)
    ok(ps == sorted(ps) and len(set(ps)) == len(ps), "phone seqs strictly increasing", ps)

    # --- 2) laptop watches: replay from the start, then live --------------------------------
    laptop = await control(d)
    sub = await laptop.call("session.subscribe", {"session_ids": [sid], "since_seq": {sid: -1}})
    ok(sid in sub.get("subscribed", []) and sid in sub.get("replaying", {}),
       "laptop: session.subscribe with since_seq replays", sub)
    await wait_for(lambda: any(e.get("event") == "session.replayed" for e in laptop.events), 10)
    marker = [e for e in laptop.events if e.get("event") == "session.replayed"]
    ok(bool(marker), "laptop: session.replayed marker after the replay", marker[:1])
    hist = await ctl.call("session.history", {"session_id": sid, "since_seq": -1})
    hseq = [r["seq"] for r in hist.get("events", [])]
    ls = seqs(laptop.session_events(sid))
    ok(ls == hseq, "laptop replay == server history, in order", {"laptop": ls, "history": hseq})
    ok(set(ps) <= set(ls), "every event the phone saw live reached the laptop with the same seq",
       sorted(set(ps) - set(ls)))
    ok(marker and marker[0]["data"].get("last_seq") == hseq[-1], "replayed marker last_seq == newest seq")
    same = all(a["ev"] == b["ev"] for a in pe for b in laptop.session_events(sid) if a["seq"] == b["seq"])
    ok(same, "same seq => same event payload on both devices")

    # --- 3) a second phone socket watches over the device channel ----------------------------
    watcher, _, _, _ = await pair_device(d, ctl, "smoke-watcher")
    ws = await watcher.call("session.subscribe", {"session_ids": [sid], "since_seq": {sid: hseq[-1]}})
    ok(sid in ws.get("subscribed", []), "device channel: session.subscribe (watch a foreign session)", ws)

    # live turn two, both watchers online
    await phone.call("session.send", {"session_id": sid, "text": "turn two"})
    await wait_for(lambda: len(finals(laptop.session_events(sid))) >= 2
                   and len(finals(watcher.session_events(sid))) >= 1, 20)
    ok(len(finals(laptop.session_events(sid))) >= 2, "laptop saw turn two live")
    w2 = seqs(watcher.session_events(sid))
    l2 = [x for x in seqs(laptop.session_events(sid)) if x > hseq[-1]]
    ok(bool(w2) and set(w2) <= set(l2), "device watcher and laptop agree on turn-two seqs", {"w": w2, "l": l2})

    # --- 4) laptop drops, misses turn three, resumes -----------------------------------------
    last_seen = max(seqs(laptop.session_events(sid)))
    await laptop.close()
    before = len(finals(phone.session_events(sid)))
    await phone.call("session.send", {"session_id": sid, "text": "turn three (laptop offline)"})
    await wait_for(lambda: len(finals(phone.session_events(sid))) > before, 20)
    laptop2 = await control(d)
    await laptop2.call("session.subscribe", {"session_ids": [sid], "since_seq": {sid: last_seen}})
    await wait_for(lambda: any(e.get("event") == "session.replayed" for e in laptop2.events), 10)
    missed = seqs(laptop2.session_events(sid))
    want = [r["seq"] for r in (await ctl.call("session.history",
                                               {"session_id": sid, "since_seq": last_seen}))["events"]]
    ok(bool(missed) and missed == want, "reconnecting laptop receives exactly the missed events",
       {"got": missed, "want": want})
    ok(bool(missed) and min(missed) > last_seen and len(set(missed)) == len(missed),
       "no duplicate of anything already seen", {"last_seen": last_seen, "first": min(missed) if missed else None})

    # --- 5) additive subscribe ----------------------------------------------------------------
    s2 = (await ctl.call("session.create", {"profile": "coder", "brain": "codex", "title": "b"}))["session_id"]
    add = await laptop2.call("session.subscribe", {"session_ids": [s2], "mode": "add"})
    ok(set(add.get("subscribed", [])) == {sid, s2}, "mode=add keeps the existing subscription", add)
    rem = await laptop2.call("session.subscribe", {"session_ids": [sid], "mode": "remove"})
    ok(rem.get("subscribed") == [s2], "mode=remove drops only that id", rem)
    bad = await laptop2.call("session.subscribe", {"session_ids": [], "mode": "bogus"})
    ok(bad.get("__error__", {}).get("code") == "bad_request", "unknown mode refused", bad)


if __name__ == "__main__":
    run_main(smoke, "xdev-stream-", __doc__)
