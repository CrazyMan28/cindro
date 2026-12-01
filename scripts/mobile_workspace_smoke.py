#!/usr/bin/env python3
"""Verify mobile workspace browsing, upload and download against a disposable daemon."""

import argparse
import asyncio
import base64
import hashlib
import os
from pathlib import Path

from smoke_lib import Daemon, RECOVERY_PIN, control, find_jarvisd, finish, ok, pair_device


async def verify(daemon):
    admin = await control(daemon)
    await admin.call("recovery_pin.set", {"pin": RECOVERY_PIN})
    existing = await admin.call("workspace.list", {"bot": "exec"})
    writable = existing["roots"][0]
    proposal = await admin.call("workspace.request_root", {"bot": "exec", "name": "Read-only notes", "access": "read"})
    approved = await admin.call("approval.respond", {"approval_id": proposal["approval_id"], "decision": "allow",
                                                       "recovery_pin": RECOVERY_PIN})
    assert "__error__" not in approved, approved
    roots = (await admin.call("workspace.list", {"bot": "exec"}))["roots"]
    readonly = next(root for root in roots if root["name"] == "Read-only notes")
    bot = (await admin.call("bots.hire", {"bot": {"name": "Disposable files"}}))["bot"]["id"]
    archived_root = (await admin.call("workspace.list", {"bot": bot}))["roots"][0]
    (Path(archived_root["server_path"]) / "old.txt").write_text("available while approved")
    path = Path(writable["server_path"])
    (path / "docs").mkdir()
    (path / ".env").write_text("local-only example")
    outside = Path(daemon.home) / "outside"
    outside.mkdir()
    (outside / "outside.txt").write_text("never visible")
    (path / "external").symlink_to(outside, target_is_directory=True)
    for index in range(140):
        (path / f"entry-{index:04}.txt").write_text("ordinary")
    (Path(readonly["server_path"]) / "readme.txt").write_text("readable")
    unpaired = await admin.call("workspace.mobile.roots")
    ok("__error__" in unpaired, "Mobile RPCs require a paired device")

    phone, _, _, _ = await pair_device(daemon, admin, "Test phone",
                                       {"role": "phone", "kind": "phone", "platform": "android"})
    try:
        rows = (await phone.call("workspace.mobile.roots"))["roots"]
        access = {row["id"]: row["can_upload"] for row in rows}
        ok(access.get(writable["id"]) is True and access.get(readonly["id"]) is False,
           "Phone sees authorized workspace roots and access")
        ok(all("server_path" not in row and "device_paths" not in row for row in rows),
           "Phone roots omit physical paths")
        p = {"root_id": writable["id"]}
        first = await phone.call("workspace.mobile.entries", p)
        second = await phone.call("workspace.mobile.entries", {**p, "after": first["next"]})
        all_names = [item["name"] for item in first["entries"] + second["entries"]]
        ok(len(first["entries"]) == 128 and not second["next"] and len(set(all_names)) == 141,
           "Phone can page a directory beyond one response")
        ok(".env" not in all_names and "external" not in all_names, "Secrets and links are hidden")
        bad = await phone.call("workspace.mobile.entries", {**p, "directory": "external"})
        ok(bad.get("__error__", {}).get("code") == "bad_path", "Linked folders cannot be browsed")
        for rel in ("../outside/outside.txt", "external/outside.txt", ".env"):
            blocked = await phone.call("workspace.mobile.read", {**p, "path": rel})
            ok(blocked.get("__error__", {}).get("code") == "bad_path", f"Phone cannot read {rel!r}")

        data = b"verify exact Android transfer bytes\0\x01"
        upload = {**p, "directory": "docs", "name": "mobile.txt", "data_b64": base64.b64encode(data).decode()}
        written = await phone.call("workspace.mobile.upload", upload)
        result = await phone.call("workspace.mobile.read", {**p, "path": "docs/mobile.txt"})
        ok(written.get("sha256") == hashlib.sha256(data).hexdigest() and
           base64.b64decode(result["data_b64"]) == data and result["sha256"] == written["sha256"],
           "Phone upload and download preserve exact bytes and hash")
        conflict = await phone.call("workspace.mobile.upload", {**upload, "data_b64": "YQ=="})
        ok(conflict.get("__error__", {}).get("code") == "conflict" and
           (path / "docs/mobile.txt").read_bytes() == data, "Uploads preserve an existing file")
        denied = await phone.call("workspace.mobile.upload", {**upload, "root_id": readonly["id"], "directory": ""})
        ok(denied.get("__error__", {}).get("code") == "forbidden", "Read-only workspace refuses phone upload")
        missing = await phone.call("workspace.mobile.entries", {"root_id": "unapproved-root"})
        ok(missing.get("__error__", {}).get("code") == "no_workspace", "Unregistered roots cannot be browsed")
        requested = {"root_id": archived_root["id"], "path": "old.txt", "request_id": "workspace-regression-0001"}
        active = await phone.call("workspace.mobile.read", requested)
        ok("data_b64" in active, "A currently authorized workspace can be read")
        await admin.call("bots.archive", {"id": bot})
        denied = await phone.call("workspace.mobile.read", requested)
        ok(denied.get("__error__", {}).get("code") == "no_workspace" and "data_b64" not in denied,
           "Retries recheck workspace access after archival")
    finally:
        await phone.close()
        await admin.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jarvisd")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()
    binary = find_jarvisd(args.jarvisd)
    if not binary:
        parser.error("a built jarvisd is required")
    lab = Daemon(binary, "cindro-mobile-files-", extra_env={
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
        ok(False, "mobile workspace smoke completed", error)
    raise SystemExit(finish(lab, args.keep))
