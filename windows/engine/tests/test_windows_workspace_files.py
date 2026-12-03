import asyncio
import os
import time

import pytest

from windows_workspace_files import WindowsWorkspace, document_snapshot


def test_live_workspace_requires_intersecting_approval(tmp_path):
    folder = tmp_path / "approved"
    folder.mkdir()
    document = folder / "notes.txt"
    document.write_text("safe test document", encoding="utf-8")
    signed = {"operation_expires": int(time.time() * 1000) + 10000,
              "args": {"environment": "windows_workspace", "local_permission_revision": 8,
                       "approved_directories": [str(folder)], "tool": "workspace_file_read",
                       "arguments": {"path": str(document)}}}
    revision = 8
    provider = WindowsWorkspace(lambda: (True, revision), lambda: (tmp_path,))
    assert provider.report()["tools"][0]["available"]
    assert asyncio.run(provider.invoke(signed, None))["text"] == "safe test document"
    signed["args"]["arguments"]["path"] = str(tmp_path / "foreign.txt")
    (tmp_path / "foreign.txt").touch()
    with pytest.raises(PermissionError):
        asyncio.run(provider.invoke(signed, None))
    revision += 1
    with pytest.raises(PermissionError):
        asyncio.run(provider.invoke(signed, None))


def test_snapshot_rejects_hardlinks_and_protected_paths(tmp_path):
    inside = tmp_path / "inside"
    inside.mkdir()
    file = tmp_path / "elsewhere.txt"
    file.touch()
    link = inside / "link.txt"
    os.link(file, link)
    with pytest.raises(PermissionError):
        document_snapshot(str(link), (inside,))
    profile = inside / "User Data"
    profile.mkdir()
    credentials = profile / "normal.txt"
    credentials.touch()
    with pytest.raises(PermissionError):
        document_snapshot(str(credentials), (inside,))
