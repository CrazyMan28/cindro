#!/usr/bin/env python3
"""Verify the workspace deletion gate and retained copies on a disposable Core."""

import argparse
import asyncio
import hashlib
import os
from pathlib import Path

from smoke_lib import Daemon, RECOVERY_PIN, control, find_jarvisd, finish, ok


async def verify(daemon):
    admin = await control(daemon)
    try:
        await admin.call("recovery_pin.set", {"pin": RECOVERY_PIN})
        workspace = (await admin.call("workspace.list", {"bot": "exec"}))["roots"][0]
        root = Path(workspace["server_path"])
        params = {"root_id": workspace["id"]}
        files = {f"file-{index:02}.txt": f"version {index}".encode() for index in range(12)}
        for name, data in files.items():
            (root / name).write_bytes(data)
        entries = [{"path": name, "base_sha": hashlib.sha256(data).hexdigest()} for name, data in files.items()]
        request = await admin.call("workspace.remove_many", {**params, "files": entries})
        assert request.get("needs_approval"), request
        approval = {"approval_id": request["approval_id"], "decision": "allow"}
        rejected = await admin.call("approval.respond", approval)
        ok("__error__" in rejected and all((root / name).is_file() for name in files),
           "Bulk delete needs the recovery factor or an approved device")
        duplicate = await admin.call("workspace.remove_many", {**params, "files": entries})
        ok(duplicate.get("approval_id") == request["approval_id"], "A repeated sync asks only once for the exact batch")

        (root / "file-11.txt").write_bytes(b"changed since the approval card")
        stale = await admin.call("approval.respond", {**approval, "recovery_pin": RECOVERY_PIN})
        ok("__error__" in stale and all((root / name).exists() for name in files),
           "Changes since approval was requested block the whole batch before deletion")
        (root / "file-11.txt").write_bytes(files["file-11.txt"])
        request = await admin.call("workspace.remove_many", {**params, "files": entries})
        applied = await admin.call("approval.respond", {"approval_id": request["approval_id"], "decision": "allow",
                                                       "recovery_pin": RECOVERY_PIN})
        ok("__error__" not in applied and all(not (root / name).exists() for name in files),
           "A confirmed batch deletes only the named versions")
        history = await admin.call("workspace.retention.list", params)
        ok({(entry["path"], entry["sha256"]) for entry in history["entries"]} ==
           {(entry["path"], entry["base_sha"]) for entry in entries},
           "Every approved version is recorded in separate workspace retention")
        renamed = root / "start.sh"
        renamed.write_bytes(b"#!/bin/sh\nexit 0\n")
        renamed.chmod(0o751)
        digest = hashlib.sha256(renamed.read_bytes()).hexdigest()
        tracked = await admin.call("workspace.rename", {**params, "path": "start.sh", "to": "launch.sh", "base_sha": digest})
        target = root / "launch.sh"
        ok(tracked.get("retained") is True and not renamed.exists() and
           target.stat().st_mode & 0o777 == 0o751 and hashlib.sha256(target.read_bytes()).hexdigest() == digest,
           "Renaming retains the original bytes and preserves executable permissions")
        mapping = str(Path(daemon.home) / "laptop")
        mapped = await admin.call("workspace.folder.set", {"bot": "exec", "path": mapping, "host": "laptop", "os": "linux"})
        assert "__error__" not in mapped, mapped
        local = {**params, "files": entries, "local": True, "mapping_path": mapping}
        held = await admin.call("workspace.remove_many", local)
        assert held.get("needs_approval"), held
        permit = await admin.call("approval.respond", {"approval_id": held["approval_id"], "decision": "allow",
                                                       "recovery_pin": RECOVERY_PIN})
        delivered = await admin.call("workspace.remove_many", {**local, "approval_id": held["approval_id"]})
        ok("__error__" not in permit and delivered.get("approved") is True, "Mapped laptop trash requires its own approval")
    finally:
        await admin.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("a built jarvisd is required")
    lab = Daemon(binary, "cretain-", extra_env={
        "JARVIS_ROLE": "server", "LD_LIBRARY_PATH": os.environ.get("LD_LIBRARY_PATH", ""),
        "QT_PLUGIN_PATH": os.environ.get("QT_PLUGIN_PATH", ""),
    })

    async def main():
        await lab.wait_ready()
        await verify(lab)

    lab.start()
    try:
        asyncio.run(main())
    except Exception as error:
        ok(False, "workspace retention smoke completed", error)
    raise SystemExit(finish(lab, args.keep))
