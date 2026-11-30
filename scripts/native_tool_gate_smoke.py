#!/usr/bin/env python3
"""E08.04 live smoke: Claude's native tools are denied BEFORE execution.

Runs the real PreToolUse hook (computer_use_mcp.native_hook, exactly the command
the daemon writes into claude-settings.json) against a REAL jarvisd:

  1. a user deny rule on shell.exec              -> hook exits 2 (blocked)
  2. an allow rule scoped to `ls` (args/command)  -> hook exits 0 for `ls`
  3. `rm` still needs an ask; with no approver it times out -> exits 2
  4. jarvisd stopped                              -> hook exits 2 (fail closed)

    env -u PYTHONPATH uv run --with 'websockets,pynacl' python scripts/native_tool_gate_smoke.py
"""

from __future__ import annotations

import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_lib import control, ok, run_main  # noqa: E402

ENGINE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "computer-use")


def hook(d, tool, inp, timeout=60):
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    env.update(JARVIS_CONFIG_DIR=d.cfg, JARVIS_CONTROL_PORT=str(d.cport),
               JARVIS_AGENT_SESSION="native-smoke", JARVIS_POLICY_ASK_TIMEOUT="5")
    p = subprocess.run(["uv", "run", "-q", "python", "-m", "computer_use_mcp.native_hook"],
                       cwd=ENGINE, env=env, input=json.dumps({"tool_name": tool, "tool_input": inp}),
                       capture_output=True, text=True, timeout=timeout)
    return p.returncode, p.stderr.strip()


async def smoke(d):
    ctl = await control(d)
    r = await ctl.call("policy.rules.add", {"rule": {"id": "no-shell", "layer": "deny",
                                                      "match": {"tool": "shell.exec",
                                                                "args": {"/command": "curl*"}}}})
    ok("__error__" not in r, "user adds a deny rule for `curl*` on shell.exec", r)
    code, err = hook(d, "Bash", {"command": "curl http://evil"})
    ok(code == 2 and "no-shell" in err, "native Bash `curl` blocked before execution", (code, err))

    r = await ctl.call("policy.rules.add", {"rule": {"id": "ls-ok", "layer": "allow",
                                                      "match": {"tool": "shell.exec",
                                                                "args": {"/command": "ls*"}}}})
    ok("__error__" not in r, "user adds a narrow allow for `ls*`", r)
    code, err = hook(d, "Bash", {"command": "ls -la"})
    ok(code == 0, "native Bash `ls -la` allowed by the narrow rule", (code, err))
    code, err = hook(d, "Write", {"file_path": "notes.txt"}, timeout=200)
    ok(code == 2, "native Write without an approver is not run", (code, err))
    code, err = hook(d, "Read", {"file_path": "x"})
    ok(code == 0, "native Read (not gated) passes", (code, err))

    d.stop()
    code, err = hook(d, "Bash", {"command": "ls"})
    ok(code == 2 and "unreachable" in err, "daemon down: native Bash fails closed", (code, err))


if __name__ == "__main__":
    run_main(smoke, "native-gate-", __doc__)
