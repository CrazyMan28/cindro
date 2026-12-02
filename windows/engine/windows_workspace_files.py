"""Read bounded, identity-checked snapshots from lent Windows folders."""
from __future__ import annotations

import asyncio
import base64
import hashlib
from io import BytesIO
import os
from pathlib import Path
import stat
import sys
import time

from office_device_tools import approved, roots, shared_roots

SNAPSHOT_LIMIT = 1024 * 1024
_PROTECTED_DIRECTORIES = {
    "appdata", "application data", "programdata", "windows", "user data",
    "cindro", "jarvis", "chrome-profile", "browser-profiles", "vault", "secrets", "credentials",
}
_PROTECTED_STEMS = {"auth", "cookies", "credentials", "local state", "login data", "secrets", "token", "tokens"}
_DOCUMENT_TYPES = {".txt", ".md", ".csv", ".tsv", ".pdf", ".png", ".jpg", ".jpeg", ".docx", ".xlsx", ".pptx"}
ENVIRONMENT = "windows_workspace"


class WindowsWorkspace:
    def __init__(self, policy, directories):
        self.policy = policy
        self.directories = directories

    def report(self):
        enabled, revision = self.policy()
        available = bool(enabled and self.directories())
        tools = []
        for name, description, fields in (
            ("workspace_folders", "List the overlapping Core and Windows document folders.", {}),
            ("workspace_file_metadata", "Inspect the size and digest of an exact lent Windows document.",
             {"path": {"type": "string"}}),
            ("workspace_file_read", "Read a lent UTF-8 text document or bounded image from this Windows device.",
             {"path": {"type": "string"}}),
        ):
            tools.append({"name": name, "description": description, "schemaVersion": 1,
                          "inputSchema": {"type": "object", "properties": fields,
                                          "required": list(fields), "additionalProperties": False},
                          "outputSchema": {"type": "object"},
                          "permissions": ["workspace.files"], "available": available,
                          "constraints": ["Read-only. Exact regular files in the intersection of the two grants."]})
        return {"id": ENVIRONMENT, "type": "native", "permission_revision": revision, "tools": tools}

    async def invoke(self, auth, progress):
        call = auth["args"]
        binding = (True, call["local_permission_revision"])

        def check():
            if self.policy() != binding or auth["operation_expires"] <= int(time.time() * 1000):
                raise PermissionError("The local Windows workspace grant is no longer current")

        check()
        if call["environment"] != ENVIRONMENT:
            raise PermissionError("Choose the Windows workspace environment")
        shared = shared_roots(self.directories(), roots(call.get("approved_directories")))
        if not shared:
            raise PermissionError("The device and Core do not share an approved folder")
        name, args = call["tool"], call["arguments"]
        if name == "workspace_folders" and not args:
            return {"folders": [str(item) for item in shared]}
        if name not in {"workspace_file_metadata", "workspace_file_read"} or args.keys() != {"path"}:
            raise ValueError("Choose an exact Windows document")
        path, data, digest = await asyncio.to_thread(document_snapshot, args["path"], shared)
        check()
        result = {"path": str(path), "bytes": len(data), "sha256": digest}
        if name == "workspace_file_metadata":
            return result
        if path.suffix.casefold() in {".txt", ".md", ".csv", ".tsv"}:
            if len(data) > 64 * 1024:
                raise ValueError("Read a UTF-8 document of at most 64 KiB")
            return result | {"text": data.decode("utf-8-sig", errors="strict")}
        if path.suffix.casefold() in {".png", ".jpg", ".jpeg"}:
            image = await asyncio.to_thread(_preview, data)
            check()
            return result | {"mcp_image": {"mimeType": "image/png", "data": image}}
        raise ValueError("Use the appropriate application to read this document format")


def _preview(data: bytes) -> str:
    from PIL import Image

    with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as image:
        if image.width * image.height > 12_000_000:
            raise ValueError("The image exceeds the decoded size limit")
        image.thumbnail((640, 640))
        out = BytesIO()
        image.convert("RGB").save(out, "PNG")
        while out.tell() > 850_000:
            image.thumbnail((image.width // 2, image.height // 2))
            out = BytesIO()
            image.convert("RGB").save(out, "PNG")
        return base64.b64encode(out.getvalue()).decode("ascii")


def document_snapshot(value: str, roots: tuple[Path, ...], limit: int = SNAPSHOT_LIMIT) -> tuple[Path, bytes, str]:
    path = approved(value, roots)
    if (any(part.startswith(".") or part.casefold().rstrip(" .") in _PROTECTED_DIRECTORIES
            for part in path.parts[1:]) or path.stem.casefold() in _PROTECTED_STEMS or
            path.suffix.casefold() not in _DOCUMENT_TYPES or path.name.rstrip(" .") != path.name):
        raise PermissionError("Only eligible workspace documents can be read")
    data = _read_windows(path, limit) if sys.platform == "win32" else _read_posix(path, limit)
    return path, data, hashlib.sha256(data).hexdigest()


def _read_windows(path: Path, limit: int) -> bytes:
    import win32con
    import win32file
    import winerror
    import pywintypes

    handle = win32file.CreateFile(
        str(path), win32con.GENERIC_READ, win32con.FILE_SHARE_READ, None, win32con.OPEN_EXISTING,
        0x00200000, None,  # FILE_FLAG_OPEN_REPARSE_POINT is absent from pywin32's win32con.
    )
    try:
        final_path = win32file.GetFinalPathNameByHandle(handle, 0)
        if final_path.startswith("\\\\?\\"):
            final_path = final_path[4:]
        info = win32file.GetFileInformationByHandle(handle)
        attributes, links = info[0], info[7]
        if (Path(final_path) != path or win32file.GetFileType(handle) != 1 or links != 1 or
                attributes & (0x400 | 0x10)):  # FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY
            raise PermissionError("The Windows file handle does not match the approved document")
        length = win32file.GetFileSize(handle)
        if length > limit:
            raise ValueError("The document exceeds the transfer size limit")
        if length == 0:
            return b""
        try:
            _, data = win32file.ReadFile(handle, length)
        except pywintypes.error as error:
            if error.winerror != winerror.ERROR_HANDLE_EOF:
                raise
            data = b""
        after = win32file.GetFileInformationByHandle(handle)
        if len(data) != length or after[3:] != info[3:]:
            raise PermissionError("The document changed during the read")
        return data
    finally:
        handle.Close()


def _read_posix(path: Path, limit: int) -> bytes:
    # Also used by the Linux real-Chrome test for the Windows provider contract.
    fd = os.open("/", os.O_RDONLY | os.O_DIRECTORY)
    try:
        for component in path.parts[1:-1]:
            child = os.open(component, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        file_fd = os.open(path.name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=fd)
        with os.fdopen(file_fd, "rb") as stream:
            before = os.fstat(stream.fileno())
            if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size > limit:
                raise PermissionError("The file is outside the document transfer bounds")
            data = stream.read(limit + 1)
            after = os.fstat(stream.fileno())
            if len(data) != before.st_size or len(data) > limit or before.st_mtime_ns != after.st_mtime_ns:
                raise PermissionError("The document changed during the read")
            return data
    finally:
        os.close(fd)
