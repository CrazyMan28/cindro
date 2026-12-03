#!/usr/bin/env python3
"""A busy provider must distinguish an accepted queued turn from a started turn."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import Daemon, control, find_jarvisd, finish, ok, pair_device, wait_for


async def run(binary):
    daemon = Daemon(binary, "companion-queue-", extra_env={"FAKE_CODEX_DELAY": "5"})
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        opened = await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Queue status"})
        sid = opened.get("session_id", "")
        ok(bool(sid), "create test conversation", opened)
        first = await admin.call("session.send", {"session_id": sid, "text": "First task"})
        original_intent = await admin.call("intent.get", {"session_id": sid})
        session_db = Path(daemon.home, ".local/share/jarvis/jarvis.db")
        with sqlite3.connect(session_db) as db:
            db.execute("UPDATE sessions SET continuation_count=2 WHERE id=?", (sid,))
        second = await admin.call("session.send", {"session_id": sid, "text": "Follow-up"})
        queued_intent = await admin.call("intent.get", {"session_id": sid})
        ok(first.get("disposition") == "started", "first turn actually starts", first)
        ok(second.get("disposition") == "queued", "busy follow-up is explicitly queued", second)
        ok(bool(original_intent.get("intent_id")) and queued_intent.get("intent_id") == original_intent.get("intent_id"),
           "a queued follow-up does not change the running turn's authority", (original_intent, queued_intent))
        with sqlite3.connect(Path(daemon.home, ".local/share/jarvis/team.db")) as db:
            row = db.execute("SELECT value FROM held WHERE kind='pending_turn' AND key=?", (sid,)).fetchone()
        saved = json.loads(row[0]) if row else {}
        ok(bool(saved.get("queue_id")) and saved.get("text") == "Follow-up",
           "queued acknowledgement follows durable save with a unique identity", saved)
        third = await admin.call("session.send", {"session_id": sid, "text": "Another follow-up"})
        ok("__error__" in third, "a second queued user turn does not overwrite the first", third)
        refused_intent = await admin.call("intent.get", {"session_id": sid})
        ok(refused_intent.get("intent_id") == original_intent.get("intent_id"),
           "a refused follow-up cannot change the running turn's authority", refused_intent)
        with sqlite3.connect(session_db) as db:
            count = db.execute("SELECT continuation_count FROM sessions WHERE id=?", (sid,)).fetchone()[0]
        ok(count == 2, "queued and refused turns do not rearm the running turn's continuation budget", count)
        await admin.call("session.cancel", {"session_id": sid})
        await admin.call("session.send", {"session_id": sid, "text": "Another task"})
        again = await admin.call("session.send", {"session_id": sid, "text": "Follow-up"})
        with sqlite3.connect(Path(daemon.home, ".local/share/jarvis/team.db")) as db:
            next_row = db.execute("SELECT value FROM held WHERE kind='pending_turn' AND key=?", (sid,)).fetchone()
        next_saved = json.loads(next_row[0]) if next_row else {}
        ok(again.get("disposition") == "queued" and bool(next_saved.get("queue_id")) and
           next_saved.get("queue_id") != saved.get("queue_id"),
           "identical follow-ups receive distinct queue identities", (again, next_saved))
        other = await admin.call("session.create", {"profile": "coder", "brain": "codex", "title": "Phone status"})
        other_id = other.get("session_id", "")
        phone, _, _, _ = await pair_device(daemon, admin, "queue-phone")
        await admin.call("session.send", {"session_id": other_id, "text": "Another task"})
        phone_send = await phone.call("session.send", {"session_id": other_id, "text": "Phone follow-up"})
        ok(phone_send.get("disposition") == "queued", "phone also receives the queued disposition", phone_send)
        phone_only = await admin.call("session.create", {"profile":"coder", "brain":"codex", "title":"Phone starts"})
        phone_sid = phone_only["session_id"]
        before = await admin.call("intent.get", {"session_id": phone_sid})
        await phone.call("session.send", {"session_id":phone_sid, "text":"A message from the phone"})
        started = await admin.call("intent.get", {"session_id": phone_sid})
        ok(bool(started.get("intent_id")) and started.get("intent_id") != before.get("intent_id") and started.get("trigger") == "user",
           "a phone-started turn receives its own user intent", (before, started))
        delayed = await admin.call("session.create", {"profile":"coder", "brain":"codex", "title":"Delayed turn"})
        delayed_sid = delayed["session_id"]
        await admin.call("session.send", {"session_id":delayed_sid, "text":"Original work"})
        old = await admin.call("intent.get", {"session_id":delayed_sid})
        await admin.call("session.send", {"session_id":delayed_sid, "text":"Delayed follow-up"})
        async def advanced_intent():
            current = await admin.call("intent.get", {"session_id":delayed_sid})
            return current if current.get("intent_id") != old.get("intent_id") and current.get("objective") == "Delayed follow-up" else None
        advanced = await wait_for(advanced_intent, 15)
        ok(bool(advanced) and advanced.get("trigger") == "user",
           "the queued turn gets its verified user intent only when it starts", advanced)
        isolated = await admin.call("session.create", {"profile":"coder", "brain":"codex", "title":"Cancel one queued message"})
        isolated_sid = isolated["session_id"]
        await admin.call("session.send", {"session_id":isolated_sid, "text":"Original running turn"})
        await admin.call("session.send", {"session_id":isolated_sid, "text":"Discard this follow-up"})
        pending = await admin.call("session.pending.get", {"session_id":isolated_sid})
        phone_pending = await phone.call("session.pending.get", {"session_id":isolated_sid})
        stale = await phone.call("session.pending.cancel", {"session_id":isolated_sid, "token":"not-the-token"})
        removed = await phone.call("session.pending.cancel", {"session_id":isolated_sid, "token":pending.get("token", "")})
        empty = await admin.call("session.pending.get", {"session_id":isolated_sid})
        replacement = await admin.call("session.send", {"session_id":isolated_sid, "text":"Replacement follow-up"})
        stale_again = await phone.call("session.pending.cancel", {"session_id":isolated_sid, "token":pending.get("token", "")})
        current = await admin.call("session.pending.get", {"session_id":isolated_sid})
        cleared = await admin.call("session.pending.cancel", {"session_id":isolated_sid, "token":current.get("token", "")})
        await asyncio.sleep(0.1)
        phone_events = [event for event in phone.events if event.get("event") == "session.pending.changed" and event.get("data", {}).get("session_id") == isolated_sid]
        engine = await control(daemon, daemon.engine_token())
        forged = await engine.call("session.pending.cancel", {"session_id":isolated_sid, "token":current.get("token", "")})
        ok(pending.get("pending") is True and pending.get("token") == phone_pending.get("token") and
           "__error__" in stale and removed.get("removed") is True and empty.get("pending") is False and
           replacement.get("disposition") == "queued" and "__error__" in stale_again and cleared.get("removed") is True and
           bool(phone_events) and "__error__" in forged,
           "paired devices cancel only the matching queued message; stale tokens cannot remove a replacement",
           (pending, phone_pending, stale, removed, empty, replacement, stale_again, cleared, forged))
        await engine.close()
        async def original_finished():
            history = await admin.call("session.history", {"session_id":isolated_sid, "since_seq":-1})
            events = [e.get("ev", {}) for e in history.get("events", [])]
            return events if any(e.get("kind") == "final" and not e.get("cancelled") for e in events) else None
        events = await wait_for(original_finished, 15)
        ok(bool(events) and not any(e.get("text") in ("Discard this follow-up", "Replacement follow-up") for e in events),
           "canceling queued messages leaves the original turn running", events)
        uncertain = await admin.call("session.create", {"profile":"coder", "brain":"codex", "title":"Uncertain delivery"})
        uncertain_sid = uncertain["session_id"]
        await admin.call("session.send", {"session_id":uncertain_sid, "text":"Running work"})
        await admin.call("session.send", {"session_id":uncertain_sid, "text":"May have started"})
        with sqlite3.connect(Path(daemon.home, ".local/share/jarvis/team.db")) as db:
            saved = json.loads(db.execute("SELECT value FROM held WHERE kind='pending_turn' AND key=?", (uncertain_sid,)).fetchone()[0])
        # Model the crash window after the user message was durably recorded but
        # before the queued record was removed. Its provider outcome is unknown.
        message_id = saved.get("message_id") or "queue:" + saved["queue_id"]
        with sqlite3.connect(session_db) as db:
            seq = db.execute("SELECT COALESCE(MAX(seq),0)+1 FROM events WHERE session_id=?", (uncertain_sid,)).fetchone()[0]
            db.execute("INSERT INTO events(session_id,seq,json,ts,message_id) VALUES(?,?,?,?,?)",
                       (uncertain_sid, seq, json.dumps({"kind":"message", "role":"user", "text":"May have started"}), 0, message_id))
        state = await admin.call("session.pending.get", {"session_id":uncertain_sid})
        refused = await admin.call("session.pending.cancel", {"session_id":uncertain_sid, "token":state.get("token", "")})
        ok(state.get("state") == "unconfirmed" and refused.get("__error__", {}).get("code") == "delivery_unconfirmed",
           "a possibly delivered message cannot be discarded as safely undelivered", (state, refused))
        await admin.call("session.cancel", {"session_id":uncertain_sid})
    except Exception as exc:
        import traceback
        traceback.print_exc()
        ok(False, f"smoke raised {type(exc).__name__}: {exc}")
    return finish(daemon, False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        raise SystemExit("pass --jarvisd PATH")
    raise SystemExit(asyncio.run(run(binary)))
