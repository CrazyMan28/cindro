#!/usr/bin/env python3
"""Verify offline workspace build and test actions against a disposable Linux Core.

Use an executable standalone jarvisd and the usual smoke dependencies.

    uv run --with websockets,pynacl python scripts/workspace_recipe_smoke.py --jarvisd build/daemon/jarvisd

A Codex protocol fixture and an enrolled test key keep this smoke offline.
The Linux host needs Make, a C compiler, prlimit and working bubblewrap namespaces.
"""
from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
import os
import shutil
import subprocess
import sys
import time
import traceback

from native_capabilities_smoke import PROVIDER, action_outcome, call, catalog
from onboarding_smoke import start, turn, until
from smoke_lib import Daemon, approval_phone, control, find_jarvisd, finish, ok


FIXTURE_FD = 196
DIAGNOSTIC = "workspace-recipe-test-diagnostic"


class RecipeDaemon(Daemon):
    def start(self):
        import fcntl

        marker = Path(self.home) / "inherited-fd-fixture"
        marker.write_text("Disposable descriptor isolation fixture.\n", encoding="utf-8")
        with marker.open("rb") as handle:
            fd = fcntl.fcntl(handle.fileno(), fcntl.F_DUPFD_CLOEXEC, FIXTURE_FD)
            try:
                if fd != FIXTURE_FD:
                    raise RuntimeError(f"Test file descriptor {FIXTURE_FD} is in use")
                self.proc = subprocess.Popen(
                    [self.binary], env=self.env(), stdout=self.log, stderr=subprocess.STDOUT,
                    start_new_session=True, pass_fds=(fd,),
                )
            finally:
                os.close(fd)


def namespace_skip_reason():
    if sys.platform != "linux":
        return "Offline workspace recipes require Linux Core."
    bubblewrap = shutil.which("bwrap", path="/usr/local/bin:/usr/bin:/bin")
    if not bubblewrap or not all(os.access(Path("/usr/bin") / program, os.X_OK)
                                for program in ("make", "cc", "prlimit")):
        return "Install bubblewrap, Make, a C compiler, and prlimit on Linux Core."
    try:
        probe = subprocess.run(
            [bubblewrap, "--unshare-all", "--unshare-user", "--disable-userns",
             "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--", "/usr/bin/true"],
            capture_output=True, text=True, timeout=5,
        )
    except subprocess.TimeoutExpired:
        return "The bubblewrap namespace probe timed out."
    if probe.returncode:
        return f"Bubblewrap namespaces are unavailable. {probe.stderr.strip()}"
    return ""


def checked(reply):
    assert "__error__" not in reply, reply
    return reply


async def run(daemon):
    admin = await control(daemon)
    sid = (await start(admin, False))["session_id"]
    await until(lambda: admin.call("onboarding.get"), lambda state: not state["busy"], timeout=60)
    checked(await admin.call("onboarding.finish"))
    phone = await approval_phone(daemon, admin, "workspace-recipe-proof-fixture")
    auth = checked(await admin.call("mcp.gateway.token", {"session_id": sid}))
    roots = checked(await admin.call("workspace.list", {"bot": "exec"}))["roots"]
    root = next(root for root in roots if root["id"] == "primary-exec")
    workspace = Path(root["server_path"]).resolve()
    assert workspace.is_relative_to(Path(daemon.home)), workspace
    marker = Path(daemon.home) / "inherited-fd-fixture"
    assert Path(f"/proc/{daemon.proc.pid}/fd/{FIXTURE_FD}").readlink() == marker
    offered = await catalog(auth)
    assert {"native__workspace_build", "native__workspace_test"} <= offered, offered

    source = workspace / "main.c"
    source.write_text("int main(void) { return 0; }\n", encoding="utf-8")
    makefile = workspace / "Makefile"
    recipe = (
        "all: build\n"
        "build: main.c\n"
        "\t$(CC) -o $@ $<\n"
        "test: build\n"
        f"\ttest ! -e /proc/self/fd/{FIXTURE_FD}\n"
        "\ttest ! -e /workspace\n"
        "\ttest ! -w /source/main.c\n"
    )
    tests = f"\tprintf '{DIAGNOSTIC}\\n'\n\t./build\n"
    makefile.write_text(recipe + tests, encoding="utf-8")
    arguments = {"root_id": root["id"], "recipe": "make", "continuation": "silent"}

    async def outcome(action):
        assert isinstance(action, dict) and action.get("action_id"), action
        return await action_outcome(admin, action["action_id"])

    async def request_test():
        action = await call(auth, "workspace_test", arguments)
        assert isinstance(action, dict) and action["status"] == "awaiting_approval", action
        return action

    async def approve(action):
        return await phone.approve(action["approval_id"], session_id=sid)

    async def action_state(action):
        reply = checked(await admin.call("action.get", {"action_id": action["action_id"]}))
        return reply["action"]

    async def sandbox_children():
        children = await asyncio.to_thread(
            subprocess.run, ["ps", "--ppid", str(daemon.proc.pid), "-o", "pid=,comm="],
            capture_output=True, text=True, timeout=5,
        )
        assert children.returncode in (0, 1), children.stderr
        return {pid for pid, name in (line.split(None, 1) for line in children.stdout.splitlines())
                if name == "bwrap"}

    async def start_long_test(label):
        makefile.write_text(recipe + f"\tsleep 20\n\tprintf '{label}\\n'\n" + tests,
                            encoding="utf-8")
        action = await request_test()
        checked(await approve(action))
        await until(lambda: action_state(action), lambda row: row["status"] == "executing", timeout=5.0)
        assert await until(sandbox_children, bool, timeout=5.0)
        return action

    checked(await admin.call("policy.mode.set", {"mode": "Auto"}))
    await turn(admin, sid, "Build the project and run the tests in workspace primary-exec using Make.")
    automatic = await call(auth, "workspace_build", arguments)
    built = await outcome(automatic)
    assert not automatic["approval_required"] and built["status"] == "completed", built
    automatic = await call(auth, "workspace_test", arguments)
    tested = await outcome(automatic)
    assert not automatic["approval_required"] and tested["status"] == "completed", tested
    scoped = (await call(auth, "action_get", {"action_id": tested["action_id"]}))["action"]
    assert scoped["result"]["passed"] is True and DIAGNOSTIC in scoped["result"]["output"], scoped
    assert tested["result_summary"] == "The build and tests passed." and "result" not in tested, tested
    assert not (workspace / "build").exists()
    ok(True, "typed build and tests ran offline without approvals, inherited FDs or host outputs")

    invalid = await call(auth, "workspace_test", {**arguments, "recipe": "sh"})
    foreign = await call(auth, "workspace_test", {**arguments, "root_id": "another-workspace"})
    assert isinstance(invalid, str) and isinstance(foreign, str), (invalid, foreign)
    ok(True, "invalid recipe and unrelated workspace are rejected")

    checked(await admin.call("policy.mode.set", {"mode": "Ask"}))
    source.write_text("int main(void) { return 0; }\n/* signed fixture */\n", encoding="utf-8")
    signed = await request_test()
    checked(await approve(signed))
    signed_result = await outcome(signed)
    assert signed_result["status"] == "completed" and signed_result["result_summary"] == "The build and tests passed.", signed_result
    assert "__error__" in await approve(signed)
    ok(True, "signed recipe executes once and rejects replay")

    source.write_text("int main(void) { return 0; }\n/* stale fixture */\n", encoding="utf-8")
    stale = await request_test()
    source.write_text("int main(void) { return 1; }\n", encoding="utf-8")
    await approve(stale)
    stale_result = await outcome(stale)
    assert stale_result["status"] == "failed" and not stale_result.get("result_summary"), stale_result
    ok(True, "a changed source invalidates the signed snapshot before execution")

    bad_test = await request_test()
    checked(await approve(bad_test))
    failed = await outcome(bad_test)
    scoped = (await call(auth, "action_get", {"action_id": failed["action_id"]}))["action"]
    assert failed["status"] == "failed" and failed["result_summary"] == "The build or tests failed.", failed
    assert "result" not in failed and scoped["result"]["passed"] is False, (failed, scoped)
    assert DIAGNOSTIC in scoped["result"]["output"], scoped
    ok(True, "the public failure summary excludes detailed diagnostics still available to the scoped worker")

    forbidden_file = workspace / "protected.txt"
    forbidden_file.write_text("Read policy fixture.\n", encoding="utf-8")
    policy_id = "workspace-recipe-no-protected-file"
    checked(await admin.call("policy.rules.add", {"rule": {
        "id": policy_id, "layer": "deny",
        "match": {"tool": "workspace.*", "path_glob": str(forbidden_file)},
    }}))
    denied = await call(auth, "workspace_test", arguments)
    assert isinstance(denied, str) and json.loads(denied)["code"] == "snapshot_unavailable", denied
    checked(await admin.call("policy.rules.remove", {"id": policy_id}))
    ok(True, "per-file read restrictions prevent recipe snapshotting")

    source.write_text("int main(void) { return 0; }\n", encoding="utf-8")
    running = await start_long_test("revoked recipe reached completion")
    revocation = "workspace-recipe-revoke-running"
    started = time.monotonic()
    checked(await admin.call("policy.rules.add", {"rule": {
        "id": revocation, "layer": "deny", "match": {"tool": "workspace.test.run"},
    }}))
    stopped = await outcome(running)
    assert stopped["status"] in {"failed", "canceled"} and time.monotonic() - started < 8, stopped
    assert not stopped.get("result_summary"), stopped
    await until(sandbox_children, lambda children: not children, timeout=5.0)
    checked(await admin.call("policy.rules.remove", {"id": revocation}))
    ok(True, "changing policy revokes an executing recipe before its test can finish")

    running = await start_long_test("canceled recipe reached completion")
    started = time.monotonic()
    checked(await admin.call("action.cancel", {"action_id": running["action_id"]}))
    stopped = await outcome(running)
    assert stopped["status"] == "canceled" and time.monotonic() - started < 8, stopped
    assert not stopped.get("result_summary"), stopped
    await until(sandbox_children, lambda children: not children, timeout=5.0)
    ok(True, "canceling an executing recipe terminates its sandbox")

    await phone.rpc.close()
    await admin.close()


async def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--jarvisd", required=True, help="path to the standalone Linux Core binary")
    parser.add_argument("--keep", action="store_true", help="keep the isolated Core data and logs")
    args = parser.parse_args()
    skipped = namespace_skip_reason()
    if skipped:
        print(f"SKIP  {skipped}")
        return 0
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("jarvisd must be executable")
    daemon = RecipeDaemon(binary, "native-offline-recipe-", fake_codex=PROVIDER,
                          extra_env={"JARVIS_ROLE": "server"})
    try:
        daemon.start()
        await daemon.wait_ready()
        await run(daemon)
    except Exception:
        traceback.print_exc()
        ok(False, "workspace recipe smoke raised an error", daemon.log.name)
    finally:
        daemon.stop()
        daemon.log.close()
    return finish(daemon, args.keep)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
