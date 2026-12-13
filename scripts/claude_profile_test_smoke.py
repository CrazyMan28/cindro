#!/usr/bin/env python3
"""Live smoke: the Models page "test this provider" check for Claude Code.

Against a REAL jarvisd, `profile.test {provider: "claude"}` runs one tool-free
`claude -p` turn. Its prompt is a trailing positional, so no flag before it may be
variadic. It used to pass `--tools ""`: with no model set, nothing ended that
variadic list, the CLI read the prompt as a second --tools value, and the test
always failed with "... was read as a value of --tools, not as a prompt".

The fake `claude` below follows the real CLI's rule for that flag (a bare --tools
takes every following non-flag token) and logs its argv. With
REAL_CLAUDE=/path/to/claude and REAL_CLAUDE_BASE_URL=http://127.0.0.1:PORT (a fake
Anthropic API), the smoke runs the real Claude Code CLI instead.

    env -u PYTHONPATH uv run --with 'websockets,pynacl,cryptography' python scripts/claude_profile_test_smoke.py
"""

from __future__ import annotations

import asyncio
import json
import os
import shlex
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, run_main, wait_for  # noqa: E402

PROMPT = "Reply with exactly: OK"

FAKE_CLAUDE = r'''#!/usr/bin/env python3
import json, os, sys
argv = sys.argv[1:]
log = os.path.join(os.environ["HOME"], "claude_argv.jsonl")
with open(log, "a") as fh:
    fh.write(json.dumps(argv) + "\n")
ONE = {"--output-format", "--mcp-config", "--model", "--input-format", "--permission-mode"}
tools, positional, i = [], [], 0
while i < len(argv):
    a = argv[i]
    if a == "--tools":
        i += 1
        while i < len(argv) and not argv[i].startswith("-"):
            tools.append(argv[i]); i += 1
        continue
    if a in ONE:
        i += 2; continue
    if a.startswith("-"):
        i += 1; continue
    positional.append(a); i += 1
if not positional and len(tools) > 1:
    sys.stderr.write('"%s" was read as a value of --tools, not as a prompt '
                     '· put a prompt before --tools or after --\n' % tools[-1])
    sys.stderr.write("Claude Code stopped before granting tools\n")
    sys.exit(1)
if not positional:
    sys.stderr.write("no prompt\n"); sys.exit(1)
print("OK")
'''


def claude_program() -> str:
    real, base = os.environ.get("REAL_CLAUDE", ""), os.environ.get("REAL_CLAUDE_BASE_URL", "")
    if not (real and base):
        return FAKE_CLAUDE
    # The real CLI against a fake Anthropic API; still log argv first.
    return ("#!/bin/sh\n"
            'printf "%s\\n" "$(python3 -c \'import json,sys; print(json.dumps(sys.argv[1:]))\' "$@")" '
            '>> "$HOME/claude_argv.jsonl"\n'
            f"export ANTHROPIC_API_KEY=sk-ant-smoke ANTHROPIC_BASE_URL={shlex.quote(base)}\n"
            "unset HTTPS_PROXY HTTP_PROXY https_proxy http_proxy\n"
            f"exec {shlex.quote(real)} \"$@\"\n")


async def smoke(d):
    path = os.path.join(d.home, "bin", "claude")
    with open(path, "w") as fh:
        fh.write(claude_program())
    os.chmod(path, 0o755)
    log = os.path.join(d.home, "claude_argv.jsonl")
    adm = await control(d)
    print("claude:", "REAL " + os.environ["REAL_CLAUDE"] if os.environ.get("REAL_CLAUDE_BASE_URL") else "fake (real CLI's --tools rule)")

    for model in ("", "sonnet"):
        label = f"model {model!r}" if model else "no model set"
        before = len(adm.events)
        r = await adm.call("profile.test", {"provider": "claude", "model": model})
        ok(r.get("state") == "testing", f"{label}: profile.test starts", r)

        def result():
            for e in adm.events[before:]:
                if e.get("event") == "profile.test.result" and e.get("data", {}).get("provider") == "claude":
                    return e["data"]
            return None

        res = await wait_for(result, 90)
        ok(bool(res) and res.get("ok") is True, f"{label}: the Claude test passes", res)
        argv = json.loads(open(log).read().splitlines()[-1]) if os.path.exists(log) else []
        ok(bool(argv) and argv[-1] == PROMPT, f"{label}: the prompt is the last argument", argv)
        ok("--tools=" in argv and "--tools" not in argv and "" not in argv,
           f"{label}: tools are off in the one-token --tools= form", argv)
        if model:
            i = argv.index("--model") if "--model" in argv else -1
            ok(i >= 0 and argv[i + 1] == model, f"{label}: the chosen model is passed", argv)
        else:
            ok("--model" not in argv, f"{label}: no --model flag", argv)
    await adm.close()


if __name__ == "__main__":
    run_main(smoke, "claude-profile-test-", __doc__)
