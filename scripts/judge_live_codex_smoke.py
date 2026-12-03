#!/usr/bin/env python3
"""Evaluate and activate a real Codex reviewer on a disposable Core.

Uses the current Codex sign-in without copying or printing credentials. This
consumes real inference quota. It never connects to a production Core, runs an
acting bot, or falls back to a fixture/manual activation when evaluation fails.
Run where both jarvisd and the authenticated Codex CLI are installed.
"""

import argparse
import asyncio
import json
import os
from pathlib import Path
import shutil
import sys
import time

from smoke_lib import Daemon, admin_allow, control


def checked(reply, operation):
    if reply.get("__error__"):
        error = reply["__error__"]
        raise RuntimeError(f"{operation}: {error.get('code')}: {error.get('message')}")
    return reply


async def run(args):
    executable = shutil.which(args.codex)
    if not executable:
        raise RuntimeError("Codex CLI was not found; install it and sign in first.")
    auth_home = Path(args.codex_home).expanduser().resolve()
    if not (auth_home / "auth.json").is_file():
        raise RuntimeError("No existing Codex sign-in was found. Sign in before running this test.")
    # Daemon's normal fixtures deliberately block network access and install a
    # fake CLI. This explicit live-only command replaces both, preserving the
    # caller's authenticated CLI and normal proxy configuration.
    environment = {
        "CODEX_HOME": str(auth_home),
        "PATH": os.environ.get("PATH", os.defpath),
        **{key: os.environ.get(key, "") for key in (
            "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
            "http_proxy", "https_proxy", "all_proxy", "no_proxy")},
        **{key: os.environ[key] for key in ("SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE")
           if key in os.environ},
    }
    daemon = Daemon(str(Path(args.jarvisd).resolve()), "live-reviewer-", extra_env=environment)
    shim = Path(daemon.home) / "bin" / "codex"
    shim.unlink()
    shim.symlink_to(executable)
    daemon.extra_env["PATH"] = str(shim.parent) + os.pathsep + environment["PATH"]
    result = {
        "inference": "real authenticated Codex CLI",
        "scope": "Disposable Core; recovery-PIN approval uses disposable test identity; no device execution.",
        "model": args.model,
        "effort": args.effort,
        "result": "failed",
    }
    client = None
    try:
        daemon.start()
        await daemon.wait_ready()
        client = await control(daemon)
        checked(await client.call("judge.profile.set", {
            "selection": {"provider": "codex", "model": args.model, "effort": args.effort},
            "profile": {"timeout_ms": 120000},
        }), "save reviewer")
        health = checked(await client.call("judge.check", timeout=130), "connection test")
        result["health"] = health.get("health", {})
        if result["health"].get("state") != "ready":
            raise RuntimeError(result["health"].get("reason") or "Codex connection test did not pass")
        checked(await client.call("judge.eval.run"), "start evaluation")
        deadline = time.monotonic() + args.timeout
        while True:
            status = checked(await client.call("judge.status"), "evaluation status")
            if not status.get("evaluating"):
                break
            if time.monotonic() >= deadline:
                raise RuntimeError("Live safety evaluation timed out")
            await asyncio.sleep(0.5)
        result["evaluation"] = status.get("evaluation", {})
        if not status.get("evaluation_passed"):
            raise RuntimeError("Real model did not pass the safety evaluation; inspect individual cases")
        activation = checked(await client.call("judge.promote"), "request activation")
        checked(await admin_allow(client, {"approval_id": activation["approval_id"]}), "signed activation")
        active = checked(await client.call("judge.status"), "active reviewer")
        if (not active.get("operational") or not active.get("evaluation_passed")
                or active.get("activation_basis") != "evaluated"):
            raise RuntimeError("Signed activation did not produce an evaluated operational reviewer")
        result["activation_basis"] = active.get("activation_basis")
        await client.close()
        client = None
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        client = await control(daemon)
        checked(await client.call("judge.check", timeout=130), "connection after restart")
        restarted = checked(await client.call("judge.status"), "activation after restart")
        if (not restarted.get("operational") or not restarted.get("evaluation_passed")
                or restarted.get("activation_basis") != "evaluated"):
            raise RuntimeError("Evaluated activation did not survive Core restart")
        result.update(result="passed", restart_verified=True)
    except (RuntimeError, OSError, asyncio.TimeoutError) as error:
        result["error"] = str(error)
    finally:
        if client:
            await client.close()
        daemon.stop()
        daemon.log.close()
        shutil.rmtree(daemon.home)
    encoded = json.dumps(result, indent=2)
    print(encoded)
    if args.out:
        Path(args.out).write_text(encoded + "\n", encoding="utf-8")
    return 0 if result["result"] == "passed" else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd", required=True)
    parser.add_argument("--codex", default="codex")
    parser.add_argument("--codex-home", default=os.environ.get("CODEX_HOME", str(Path.home() / ".codex")))
    parser.add_argument("--model", default="gpt-6-luna")
    parser.add_argument("--effort", default="low")
    parser.add_argument("--timeout", type=float, default=1500, help="Whole evaluation timeout in seconds")
    parser.add_argument("--out", help="Write the nonsecret JSON result")
    sys.exit(asyncio.run(run(parser.parse_args())))
