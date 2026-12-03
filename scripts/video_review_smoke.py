#!/usr/bin/env python3
"""Validate bundled video setup and legacy review migration against jarvisd."""

import json
from pathlib import Path
import sqlite3

from smoke_lib import Daemon, control, ok, run_main


def legacy_payload():
    text = (Path(__file__).resolve().parents[1] / "daemon/skills/video/SKILL.md").read_text(encoding="utf-8")
    _, front, body = text.split("---\n", 2)
    description = next(line.removeprefix("description: ") for line in front.splitlines()
                       if line.startswith("description: "))
    return {"name": "video", "description": description, "body": body.lstrip("\n"),
            "group": "builtin", "tags": ["video"]}


async def smoke(daemon):
    # A disposable Core only. Exercise the old DB rows even without a copy of
    # the earlier executable that created them.
    if not isinstance(daemon, Daemon):
        raise ValueError("This migration smoke requires an isolated jarvisd started with --jarvisd")
    payload = legacy_payload()
    admin = await control(daemon)
    engine = await control(daemon, daemon.engine_token())
    skill = await admin.call("skills.get", {"name": "video"})
    commands = (await admin.call("command.list"))["commands"]
    ok(all(name in {row["name"] for row in commands} for name in ("watch-video", "setup-video-vision"))
       and "video_watch" in skill.get("body", ""), "Core installs the video skill and both slash commands")
    for _ in range(3):
        response = await engine.call("skills.create", payload)
        ok(response.get("__error__", {}).get("code") == "forbidden",
           "a legacy engine cannot queue a review through an unscoped RPC", response)
    proposals = (await admin.call("review.list"))["proposals"]
    ok(not proposals, "Home starts with no phantom review cards", proposals)

    await engine.close()
    await admin.close()
    daemon.stop()
    db = Path(daemon.home) / ".local/share/jarvis/proactive.db"
    db_payload = json.dumps(dict(payload, _method="skills.create"), ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    obsolete = set()
    with sqlite3.connect(db) as conn:
        # Seed genuine legacy proposal rows. New model proposals use the scoped
        # native action pipeline; this test specifically covers old-database
        # migration, including a user-authored proposal that must be retained.
        custom = dict(payload, body="A user-specific video checklist", group="self", _method="skills.create")
        custom_id = conn.execute("INSERT INTO proposals (kind, by, session, payload, state, created) "
                                 "VALUES ('skill', 'exec', NULL, ?, 'pending', 1)",
                                 (json.dumps(custom, ensure_ascii=False, separators=(",", ":"), sort_keys=True),)).lastrowid
        for _ in range(3):
            row = conn.execute("INSERT INTO proposals (kind, by, session, payload, state, created) "
                               "VALUES ('skill', 'exec', NULL, ?, 'pending', 1)", (db_payload,))
            obsolete.add(row.lastrowid)
            conn.execute("INSERT INTO notifications (kind, dedupe_key, state) VALUES ('review', ?, 'queued')",
                         (f"proposal:{row.lastrowid}",))
    daemon.start()
    await daemon.wait_ready()
    admin = await control(daemon)
    try:
        pending = (await admin.call("review.list"))["proposals"]
        retired = (await admin.call("review.list", {"state": "superseded"}))["proposals"]
        ok({row["id"] for row in pending} == {custom_id}, "the existing user-specific video proposal stays in Home")
        ok({row["id"] for row in retired} == obsolete, "existing bundled seed duplicates are retired with history retained")
        r = await admin.call("review.approve", {"id": min(obsolete)})
        ok(r.get("__error__", {}).get("code") == "not_found", "obsolete review links cannot trigger an action", r)
        with sqlite3.connect(db) as conn:
            states = conn.execute("SELECT state FROM notifications WHERE dedupe_key IN (?, ?, ?)",
                                  tuple(f"proposal:{i}" for i in obsolete)).fetchall()
        ok(states == [("acked",)] * len(obsolete), "obsolete notifications cannot be replayed")
    finally:
        await admin.close()


if __name__ == "__main__":
    run_main(smoke, "video-review-", __doc__)
