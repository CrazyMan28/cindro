#!/usr/bin/env python3
"""Verify workspace conflict review and non-destructive resolution on Core."""

import argparse
import asyncio
import os
from pathlib import Path

from onboarding_smoke import FIXTURE, history, start, until
from smoke_lib import Daemon, control, find_jarvisd, finish, ok


NOTICE_RESPONSE = "Workspace provider received the conflict notice."
PROVIDER = FIXTURE.replace('        if "PROPOSE" in actual:',
    f'        if "A file sync conflict in your workspace is ready for user review." in actual:\n'
    f'            response = {NOTICE_RESPONSE!r}\n'
    '        if "PROPOSE" in actual:')


async def verify(daemon):
    admin = await control(daemon)
    try:
        quiet = await admin.call("proactive.set", {"quiet_start": "", "quiet_end": ""})
        assert quiet.get("quiet_start") == quiet.get("quiet_end") == "", quiet
        standing = (await start(admin, False))["session_id"]
        await until(lambda: admin.call("onboarding.get"), lambda state: not state.get("busy"), 25)
        workspace = (await admin.call("workspace.list", {"bot": "exec"}))["roots"][0]
        root = Path(workspace["server_path"])
        params = {"root_id": workspace["id"]}
        (root / "docs").mkdir()
        original = root / "docs/notes.md"
        copy = root / "docs/notes.sync-conflict-20261201-151101-W3Q45YA.md"
        original.write_text("Core's edit", encoding="utf-8")
        copy.write_text("Laptop's edit", encoding="utf-8")
        (root / "notes (laptop).tar.gz").write_text("Native copy", encoding="utf-8")
        (root / "notes.tar.gz").write_text("Native original", encoding="utf-8")
        (root / ".env").write_text("hidden", encoding="utf-8")
        (root / "docs/secret.sync-conflict-20261201-151101-W3Q45YA.md").symlink_to(root / ".env")

        report = await admin.call("workspace.conflicts", params)
        assert "__error__" not in report, report
        rows = {row["copy"]: row for row in report["conflicts"]}
        relative = copy.relative_to(root).as_posix()
        ok(set(rows) == {relative, "notes (laptop).tar.gz"}, "Review discovers both sync transports and skips a forged symlink")
        ok(rows[relative]["path"] == "docs/notes.md" and rows["notes (laptop).tar.gz"]["path"] == "notes.tar.gz",
           "Both filename conventions recover the original relative path")
        await asyncio.sleep(2.2)  # Allow one inbox dispatch before leaving setup.
        inbox = await admin.call("inbox.list", {"agent": "exec"})
        ok(any(row["thread"] == f"workspace-conflicts:{workspace['id']}" and row["state"] == "queued"
               for row in inbox["messages"]), "The conflict notice waits for the user to leave setup")
        suspended = await admin.call("onboarding.suspend")
        assert "__error__" not in suspended, suspended
        async def recent():
            return {"events": await history(admin, standing)}
        transcript = (await until(recent, lambda result: any(
            row["ev"].get("role") == "assistant" and row["ev"].get("text") == NOTICE_RESPONSE
            for row in result["events"]), 25))["events"]
        ok(not any(row["ev"].get("role") == "user" and "workspace-conflicts:" in row["ev"].get("text", "")
                   for row in transcript), "The workspace notice reaches the provider without fabricating a user message")
        req = {**params, "copy": relative}
        pair = await admin.call("workspace.conflict.inspect", req)
        ok(pair["original"]["text"] == "Core's edit" and pair["copy"]["text"] == "Laptop's edit",
           "Compare returns both text versions")
        reviewed = {**req, "original_revision": pair["original"]["revision"], "copy_revision": pair["copy"]["revision"]}
        forged = await admin.call("workspace.conflict.inspect", {**params, "copy": "../notes (laptop).tar.gz"})
        ok(forged.get("__error__", {}).get("code") == "bad_path", "Conflict inspection rejects traversal")
        copy.write_text("Changed again after opening Compare", encoding="utf-8")
        resolution = {**reviewed, "choice": "save_merge", "path": "docs/notes merged.md", "text": "Merged draft"}
        stale = await admin.call("workspace.resolve_conflict", resolution)
        ok(stale.get("__error__", {}).get("code") == "conflict" and not (root / resolution["path"]).exists(),
           "A stale review cannot resolve changed input")

        pair = await admin.call("workspace.conflict.inspect", req)
        resolution["copy_revision"] = pair["copy"]["revision"]
        occupied = await admin.call("workspace.resolve_conflict", {**resolution, "path": "docs/notes.md"})
        ok(occupied.get("__error__", {}).get("code") == "conflict" and original.read_text() == "Core's edit",
           "A merged version cannot overwrite an existing file")
        resolved = await admin.call("workspace.resolve_conflict", resolution)
        ok(resolved.get("resolved") is True and (root / resolution["path"]).read_text() == "Merged draft" and
           original.read_text() == "Core's edit" and copy.read_text() == "Changed again after opening Compare",
           "Resolution publishes the merged draft and keeps both inputs")
        report = await admin.call("workspace.conflicts", params)
        ok(len(report["conflicts"]) == 1 and report["history"][0]["copy"] == relative,
           "The reviewed conflict is recorded in workspace history")
        retried = await admin.call("workspace.resolve_conflict", resolution)
        ok(retried.get("resolved") and len((await admin.call("workspace.conflicts", params))["history"]) == 1,
           "Identical review retries neither overwrite files nor duplicate history")

        large = "big.sync-conflict-20261201-151101-W3Q45YA.txt"
        with (root / large).open("wb") as handle:
            handle.truncate(64 * 1024 * 1024)
        large_pair = await admin.call("workspace.conflict.inspect", {**params, "copy": large})
        ok(large_pair["copy"]["size"] == 64 * 1024 * 1024 and "text" not in large_pair["copy"],
           "Large conflicts can be reviewed without loading contents")
        large_resolved = await admin.call("workspace.resolve_conflict", {**params, "copy": large, "choice": "keep_both",
            "original_revision": large_pair["original"]["revision"], "copy_revision": large_pair["copy"]["revision"]})
        ok(large_resolved.get("resolved") and (root / large).is_file(), "Keep both works on large conflicts")

        for index in range(97):
            name = f"entry-{index:03} (laptop).txt"
            (root / name).write_text("reviewed", encoding="utf-8")
            pair = await admin.call("workspace.conflict.inspect", {**params, "copy": name})
            done = await admin.call("workspace.resolve_conflict", {**params, "copy": name, "choice": "keep_both",
                "original_revision": pair["original"]["revision"], "copy_revision": pair["copy"]["revision"]})
            assert done.get("resolved"), done
        report = await admin.call("workspace.conflicts", params)
        ok(len(report["history"]) == 96 and len(report["conflicts"]) == 1,
           "Bounded history never reopens older reviewed files")

        for index in range(140):
            (root / f"ordinary-{index:03}.txt").write_text("ordinary", encoding="utf-8")
        expected = "zzz (laptop).txt"
        (root / expected).write_text("later conflict", encoding="utf-8")
        visible, next_page = [], ""
        while True:
            page = await admin.call("workspace.conflicts", {**params, "browse": True, "after": next_page})
            visible.extend(row["copy"] for row in page["conflicts"])
            next_page = page["next"]
            if not next_page:
                break
        ok(visible == ["notes (laptop).tar.gz", expected], "Folder paging reaches conflict copies beyond the first page")
        copy.write_text("New offline edit", encoding="utf-8")
        report = await admin.call("workspace.conflicts", params)
        ok(len(report["conflicts"]) == 3, "A new edit reopens the conflict")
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
    lab = Daemon(binary, "cfs-", fake_codex=PROVIDER, extra_env={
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
        ok(False, "conflict review smoke completed", error)
    raise SystemExit(finish(lab, args.keep))
