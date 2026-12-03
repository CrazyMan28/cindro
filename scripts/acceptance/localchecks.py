"""Local (no-daemon) checks: they run a real repo script and record its own output as evidence.

Used for criteria whose subject is a script rather than daemon state, e.g. the cindro-core
installer (E03). Each script runs at most once per process; every criterion that depends on it
looks for its own PASS line. A local check never claims more than the script proves: the notes
on the criteria say what is still owed (a real Fedora VM, the R710).
"""

from __future__ import annotations

import asyncio
import os
import subprocess
from pathlib import Path

from verifier import CheckFailed

REPO = Path(__file__).resolve().parents[2]
_cache: dict = {}

SANDBOX_NOTE = ("real installer, sandbox root + fake system commands (packaging/tests/fakes.sh); "
                "the run on the R710 is still owed (docs/CINDRO_CORE_INSTALL.md)")


def _run_script(rel: str, timeout: int = 600) -> tuple[int, list[str]]:
    if rel not in _cache:
        env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
        try:
            out = subprocess.run(["bash", str(REPO / rel)], capture_output=True, text=True, timeout=timeout,
                                 env=env, cwd=str(REPO))
            _cache[rel] = (out.returncode, (out.stdout + out.stderr).splitlines())
        except (OSError, subprocess.TimeoutExpired) as exc:
            _cache[rel] = (-1, [f"could not run {rel}: {exc}"])
    return _cache[rel]


async def _expect(ctx, rel: str, *prefixes: str) -> None:
    rc, lines = await asyncio.get_running_loop().run_in_executor(None, _run_script, rel)
    for prefix in prefixes:
        hit = next((ln for ln in lines if ln.startswith(("PASS  " + prefix, "FAIL  " + prefix))), None)
        if hit is None:
            raise CheckFailed(f"{rel} printed no result for {prefix!r} (exit {rc}); last lines: {lines[-3:]}")
        ctx.note(f"script {rel}", hit)
        if hit.startswith("FAIL"):
            raise CheckFailed(f"{rel}: {hit}")
    summary = next((ln for ln in reversed(lines) if " passed, " in ln), f"exit {rc}")
    ctx.note(f"script {rel} summary", summary)
    failure = next((ln for ln in lines if ln.startswith("FAIL")), None)
    if rc != 0 or failure:
        if failure:
            ctx.note(f"script {rel} failure", failure)
        raise CheckFailed(f"{rel} exited {rc}: {failure or summary}")


INSTALLER = "scripts/installer_idempotency.sh"
GUARD = "scripts/server_claude_guard_check.sh"


async def installer_asks_before_host_change(ctx) -> None:
    await _expect(ctx, INSTALLER, "host: detected the Proxmox host", "host: --non-interactive without --yes")


async def installer_failure_saves_progress(ctx) -> None:
    await _expect(ctx, INSTALLER, "run 1:")


async def installer_rerun_resumes(ctx) -> None:
    await _expect(ctx, INSTALLER, "run 2: resumed AT 'tailscale'")


async def installer_third_run_noop(ctx) -> None:
    await _expect(ctx, INSTALLER, "run 3: changed=0")


async def server_claude_guard(ctx) -> None:
    await _expect(ctx, GUARD, "2.1.112 (Claude Code) launches", "2.1.113 (first Bun build)",
                  "copied laptop .credentials.json", "Syncthing mirror of a laptop ~/.claude")
