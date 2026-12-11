#!/usr/bin/env python3
"""Check task-state context at the real daemon/provider protocol boundary (fixture provider)."""
import argparse
import asyncio
import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from onboarding_smoke import FIXTURE, start, turn, until
from smoke_lib import Daemon, control, find_jarvisd, finish, ok

PROVIDER = FIXTURE.replace('import json\n', 'import json\nimport os\n', 1).replace(
    '        text = data["input"][0]["text"]',
    '        text = data["input"][0]["text"]\n'
    '        Path(os.environ["HOME"], "captured-turn.txt").write_text(text)',
).replace('assert data.get("sandbox") == "read-only", data',
          'assert data.get("sandbox") in ("read-only", "workspace-write"), data')


async def run(binary):
    daemon = Daemon(binary, "companion-context-", fake_codex=PROVIDER)
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        setup = await start(admin, False)
        sid = setup["session_id"]
        await until(lambda: admin.call("onboarding.get"), lambda s: not s.get("busy"), timeout=90)
        done = await admin.call("onboarding.finish")
        ok(done.get("done") is True, "finish setup", done)
        own = await admin.call("task.create", {"title": "Private own title", "prompt": "Private own prompt",
            "owner_agent": "exec", "device_affinity": "laptop"})
        other = await admin.call("task.create", {"title": "Other bot title", "prompt": "Other bot prompt",
            "owner_agent": "bot-other", "device_affinity": "laptop"})
        own_id = own.get("id", "")
        other_id = other.get("id", "")
        ok(bool(own_id and other_id), "create isolated waiting tasks", (own, other))
        events = await turn(admin, sid, "How is my work going?", 90)
        ok(not any(row["ev"].get("kind") == "error" for row in events), "conversation turn succeeds", events)
        captured = Path(daemon.home, "captured-turn.txt").read_text()
        ok(own_id in captured and other_id not in captured, "provider receives only its bot's task state", captured[:1600])
        ok("Private own title" not in captured and "Private own prompt" not in captured,
           "task text is not copied into conversation context")
        ok("may change" in captured and "native__task_get" in captured,
           "snapshot tells the provider to verify current state")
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
