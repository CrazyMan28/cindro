#!/usr/bin/env python3
"""E16.18 live smoke: the shipped Claude Code hook (packaging/claude-code/
cindro_memory_hook.py) against a REAL jarvisd, with the restricted engine token:

  1. `capture` hands Cindro a finding for the repo's project
  2. a new Claude Code session (SessionStart hook JSON on stdin, cwd inside a
     git repo called "voidcraft") gets that project's context as additionalContext
  3. a personal fact tagged to the project never reaches the session
  4. `instructions --file CLAUDE.md` writes the generated block, a second run is
     a no-op, hand-written content around it is kept
  5. a project with nothing stored prints nothing (the session starts clean)

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/claude_hook_smoke.py
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import REPO, control, ok, run_main  # noqa: E402

HOOK = os.path.join(REPO, "packaging", "claude-code", "cindro_memory_hook.py")


def hook(d, args, stdin="", cwd=None):
    env = {"PATH": os.environ.get("PATH", ""), "HOME": d.home,
           "CINDRO_CONTROL_WS": f"ws://127.0.0.1:{d.cport}/control/ws",
           "JARVIS_CONTROL_TOKEN": d.engine_token()}
    return subprocess.run([sys.executable, HOOK, *args], input=stdin, capture_output=True, text=True,
                          env=env, cwd=cwd, timeout=30)


async def smoke(d):
    adm = await control(d)
    repo = os.path.join(tempfile.mkdtemp(prefix="hookrepo-"), "voidcraft")
    os.makedirs(os.path.join(repo, "src"))
    subprocess.run(["git", "init", "-q", repo], check=True)

    r = hook(d, ["capture", "Collision tunnels above 400 u/s; regression test fast_bullet.json", "--verified"], cwd=repo)
    ok(r.returncode == 0 and '"id"' in r.stdout, "capture through the hook", (r.stdout, r.stderr))
    await adm.call("memory.add", {"text": "User's home address is 12 Elm St", "kind": "person", "tags": ["project:voidcraft"]})

    r = hook(d, ["session-start"], stdin=json.dumps({"hook_event_name": "SessionStart", "cwd": os.path.join(repo, "src"),
                                                    "session_id": "cc-1", "source": "startup"}))
    out = json.loads(r.stdout or "{}")
    ctx = (out.get("hookSpecificOutput") or {}).get("additionalContext", "")
    ok(r.returncode == 0 and "tunnels above 400" in ctx and "[verified]" in ctx,
       "a new Claude Code session gets its project context", r.stdout[:300])
    ok("Elm St" not in ctx, "no personal facts in the session context", ctx)

    md = os.path.join(repo, "CLAUDE.md")
    with open(md, "w") as fh:
        fh.write("# Voidcraft\n\nHand-written rules stay.\n")
    hook(d, ["instructions", "--file", md], cwd=repo)
    first = open(md).read()
    hook(d, ["instructions", "--file", md], cwd=repo)
    second = open(md).read()
    ok("Hand-written rules stay." in first and "cindro:memory:begin" in first and "tunnels above 400" in first
       and "Elm St" not in first, "CLAUDE.md gets the generated block, private facts out", first)
    ok(first == second and second.count("cindro:memory:begin") == 1, "a second run is a no-op (block replaced in place)")

    empty = os.path.join(tempfile.mkdtemp(prefix="hookrepo-"), "nothing-here")
    os.makedirs(empty)
    r = hook(d, ["session-start"], stdin=json.dumps({"cwd": empty}))
    ok(r.returncode == 0 and r.stdout.strip() == "", "nothing stored -> no context, exit 0", r.stdout)
    r = subprocess.run([sys.executable, HOOK, "session-start"], input="{}", capture_output=True, text=True, timeout=30,
                       env={"PATH": os.environ.get("PATH", ""), "HOME": d.home, "CINDRO_CONTROL_WS": "ws://127.0.0.1:9/control/ws"})
    ok(r.returncode == 0 and r.stdout.strip() == "", "a down daemon never blocks the session")


if __name__ == "__main__":
    run_main(smoke, "cchook-", __doc__)
