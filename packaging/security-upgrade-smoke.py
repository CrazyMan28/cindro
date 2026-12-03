#!/usr/bin/env python3
"""Upgrade real published Core state in a disposable HOME, never a live Core.

The previous AppImage must be the pinned published v0.12.168 artifact. The new
application may be an extracted AppImage or a local build's jarvisd. This proves
real store migration/restart behavior; it does not claim live model inference,
physical device consent or a production systemd installation.
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from smoke_lib import Daemon, control

PREVIOUS_SHA256 = "7bd9ca7489f5415cce2051f9ef862524568ce4513790c47cd92353ee566ed7e5"


def require(reply):
    assert "__error__" not in reply, reply
    return reply


def fingerprint(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


async def exercise(previous, binary, libraries, work):
    daemon = Daemon(str(previous / "usr/bin/jarvisd"), "core-security-upgrade-",
                    extra_env={"LD_LIBRARY_PATH": str(previous / "usr/lib")}, home_parent=work)
    daemon.start()
    try:
        await daemon.wait_ready()
        admin = await control(daemon)
        require(await admin.call("policy.mode.set", {"mode": "Ask"}))
        bot = require(await admin.call("bots.hire", {"bot": {"name": "Published upgrade scout"}}))["bot"]
        bot_id = bot["id"]
        legacy_session = require(await admin.call("bots.standing", {"id": bot_id}))["session_id"]
        require(await admin.call("constitution.set", {"rule": {
            "id": "keep-backups", "kind": "hard", "text": "Never delete backups.",
            "match": {"tool": "backup.delete"}}}))
        require(await admin.call("judge.profile.set", {"profile": {"provider": "openai", "model": "gpt-4.1"}}))
        require(await admin.call("settings.set", {"patch": {"api_keys": {"openai": "fixture-reviewer-key-not-a-real-credential"}}}))
        config = Path(daemon.cfg)
        original_rule = next(row for row in (await admin.call("constitution.list"))["rules"] if row["id"] == "keep-backups")
        identity_files = [config / "admin/admin_token", config / "control_token", config / "identity.key", config / "secrets.json"]
        assert all(path.is_file() for path in identity_files), "Published Core did not persist every expected identity/credential file"
        before = {path: fingerprint(path) for path in identity_files}
        await admin.close()
        daemon.stop()
        daemon.binary = str(binary)
        daemon.extra_env = {"LD_LIBRARY_PATH": str(libraries)} if libraries else {}
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        modes = require(await admin.call("policy.mode.get"))
        assert modes["global_mode"] == "Ask", modes
        migrated = next(row for row in modes["bots"] if row["id"] == bot_id)
        assert migrated["stage_source"] == "legacy" and migrated["effective_mode"] == "Ask", migrated
        assert migrated["restriction_reason"], migrated
        rules = require(await admin.call("constitution.list"))["rules"]
        restored = next(row for row in rules if row["id"] == "keep-backups")
        assert restored["text"] == original_rule["text"] and restored["kind"] == "hard", restored
        profile = require(await admin.call("judge.profile.get"))["profile"]
        assert profile["provider"] == "openai" and profile["model"] == "gpt-4.1", profile
        assert all(fingerprint(path) == digest for path, digest in before.items()), "Upgrade replaced an authorization identity"
        assert require(await admin.call("settings.get"))["api_keys_set"]["openai"], "Reviewer credential no longer available"
        print("PASS published v0.12.168 state upgrades with global mode, bot restrictions, rules, reviewer and identities preserved", flush=True)
        # Explicitly adopt global configuration and inspect the migrated rule
        # through the authenticated diagnostic. Raw ENGINE transport cannot
        # supply its own session/actor/effect after this upgrade; actual model
        # execution is exercised separately by the signed gateway smokes.
        require(await admin.call("policy.mode.set", {"bot_id": bot_id, "mode": "inherit", "adopt_global": True}))
        require(await admin.call("policy.mode.set", {"mode": "Auto-review"}))
        session = require(await admin.call("bots.standing", {"id": bot_id}))["session_id"]
        assert session == legacy_session, "Upgrade replaced the bot's persistent conversation"
        engine = await control(daemon, daemon.engine_token())
        probe = {"session_id": session, "action": {
            "tool": "backup.delete", "target": "backup:upgrade-fixture", "args": {}}}
        refused = await engine.call("policy.decide", probe)
        assert refused.get("__error__", {}).get("code") == "forbidden", refused
        verdict = require(await admin.call("policy.decide", probe))
        assert verdict["decision"] == "deny" and "C-keep-backups" in verdict["rule_ids"], verdict
        future = require(await admin.call("bots.hire", {"bot": {"name": "After upgrade scout"}}))["bot"]
        future_mode = next(row for row in (await admin.call("policy.mode.get"))["bots"] if row["id"] == future["id"])
        assert future_mode["inherits_global"] and future_mode["effective_mode"] == "Auto", future_mode
        await engine.close()
        await admin.close()
        daemon.stop()
        daemon.start()
        await daemon.wait_ready()
        admin = await control(daemon)
        restarted = require(await admin.call("policy.mode.get"))
        assert restarted["global_mode"] == "Auto", restarted
        assert next(row for row in restarted["bots"] if row["id"] == bot_id)["inherits_global"], restarted
        await admin.close()
        print("PASS inheritance and migrated deny persist; authenticated policy diagnostic enforces the rule and raw ENGINE impersonation is refused", flush=True)
    finally:
        daemon.stop()
        daemon.log.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous-image", required=True, type=Path)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--app", type=Path, help="New extracted AppImage root")
    target.add_argument("--jarvisd", type=Path, help="New locally built binary")
    parser.add_argument("--keep", type=Path, help="Preserve disposable evidence under this directory")
    args = parser.parse_args()
    image = args.previous_image.resolve()
    assert fingerprint(image) == PREVIOUS_SHA256, "Published upgrade input differs from pinned v0.12.168 asset"
    if args.keep:
        work = args.keep.resolve()
        work.mkdir(parents=True, exist_ok=True)
    else:
        work = Path(tempfile.mkdtemp(prefix="cindro-packaged-upgrade-"))
    succeeded = False
    try:
        previous = work / "previous"
        previous.mkdir()
        image.chmod(image.stat().st_mode | 0o100)
        subprocess.run([str(image), "--appimage-extract"], cwd=previous, check=True, stdout=subprocess.DEVNULL)
        binary = args.jarvisd.resolve() if args.jarvisd else args.app.resolve() / "usr/bin/jarvisd"
        libraries = None if args.jarvisd else args.app.resolve() / "usr/lib"
        asyncio.run(exercise(previous / "squashfs-root", binary, libraries, work))
        succeeded = True
    finally:
        if not args.keep and succeeded:
            shutil.rmtree(work)
        elif not succeeded:
            print(f"Upgrade verification evidence preserved at {work}", file=sys.stderr)


if __name__ == "__main__":
    main()
