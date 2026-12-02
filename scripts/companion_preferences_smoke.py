#!/usr/bin/env python3
"""Live daemon checks for per-bot communication preferences."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, pair_device, run_main  # noqa: E402


async def smoke(d):
    admin = await control(d)
    engine = await control(d, d.engine_token())
    hired = await admin.call("bots.hire", {"bot": {"name": "Scout"}})
    bot_id = hired.get("bot", {}).get("id", "")
    ok(bool(bot_id), "create a specialist", hired)
    if not bot_id:
        return
    phone, _, _, _ = await pair_device(d, admin, "preferences-phone")
    defaults = await admin.call("bots.preferences.get", {"id": bot_id})
    ok(defaults.get("preferences", {}).get("proactivity") == "proactive", "proactive default", defaults)
    saved = await admin.call("bots.preferences.set", {"id": bot_id, "preferences": {"progress": "minimal"}})
    ok(saved.get("preferences", {}).get("progress") == "minimal", "save preference", saved)
    read = await phone.call("bots.preferences.get", {"id": bot_id})
    ok(read.get("preferences", {}).get("progress") == "minimal", "phone reads same preference", read)
    invalid = await admin.call("bots.preferences.set", {"id": bot_id, "preferences": {"progress": "invalid"}})
    ok("__error__" in invalid, "invalid preference rejected", invalid)
    denied = await engine.call("bots.preferences.set", {"id": bot_id, "preferences": {"progress": "frequent"}})
    ok("__error__" in denied, "engine cannot change preferences", denied)
    await phone.close()
    d.stop()
    d.start()
    await asyncio.sleep(1.5)
    admin = await control(d)
    restored = await admin.call("bots.preferences.get", {"id": bot_id})
    ok(restored.get("preferences", {}).get("progress") == "minimal", "preferences survive restart", restored)


if __name__ == "__main__":
    run_main(smoke, "companion-prefs-", __doc__)
