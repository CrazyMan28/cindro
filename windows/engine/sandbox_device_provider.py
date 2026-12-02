"""Host broker for a disposable, offline provider-owned Windows Sandbox."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import time
from uuid import UUID, uuid4
from xml.etree import ElementTree

from computer_use_mcp.device_provider import OperationUncertain

import sandbox_tools

ENVIRONMENT = "windows_sandbox"
BOOT_LIMIT = 86
CALL_LIMIT = 22
MAX_REPLY = 1_450_000
LEASE_SECONDS = 6

_CONTROL = (
    {"name": "sandbox_start", "description": "Start a disposable Windows Sandbox for this bot and task. Network and host redirection are disabled."},
    {"name": "sandbox_stop", "description": "Release this task's Windows Sandbox and stop its applications."},
)


def write_json(path: Path, value: dict) -> None:
    temporary = path.with_suffix(".new")
    temporary.write_text(json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")), encoding="ascii")
    temporary.replace(path)


def configuration(engine: Path, inbound: Path, outbound: Path, boot: str) -> str:
    root = ElementTree.Element("Configuration")
    for key in ("Networking", "ClipboardRedirection", "AudioInput", "VideoInput", "PrinterRedirection", "vGPU"):
        ElementTree.SubElement(root, key).text = "Disable"
    ElementTree.SubElement(root, "ProtectedClient").text = "Enable"
    ElementTree.SubElement(root, "MemoryInMB").text = "4096"
    mapped = ElementTree.SubElement(root, "MappedFolders")
    for host, guest, readonly in ((engine, r"C:\CindroEngine", True), (inbound, r"C:\CindroRequests", True),
                                   (outbound, r"C:\CindroResponses", False)):
        folder = ElementTree.SubElement(mapped, "MappedFolder")
        ElementTree.SubElement(folder, "HostFolder").text = str(host)
        ElementTree.SubElement(folder, "SandboxFolder").text = guest
        ElementTree.SubElement(folder, "ReadOnly").text = "true" if readonly else "false"
    logon = ElementTree.SubElement(root, "LogonCommand")
    ElementTree.SubElement(logon, "Command").text = rf"C:\CindroEngine\jarvis-engine.exe --sandbox-provider-guest {boot}"
    return ElementTree.tostring(root, encoding="unicode")


class ResponseSlot:
    """All reads use the host-created file handle. The guest picks no host path."""

    def __init__(self, directory: Path):
        import win32con
        import win32file
        self.path = directory / "response.json"
        # CREATE_NEW and no delete sharing pin the identity while mapped.
        self.handle = win32file.CreateFile(str(self.path), win32con.GENERIC_READ | win32con.GENERIC_WRITE,
            win32con.FILE_SHARE_READ | win32con.FILE_SHARE_WRITE, None, win32con.CREATE_NEW,
            win32con.FILE_ATTRIBUTE_NORMAL | 0x00200000, None)  # FILE_FLAG_OPEN_REPARSE_POINT

    def read(self) -> dict:
        import win32file
        info = win32file.GetFileInformationByHandle(self.handle)
        if info[0] & (0x10 | 0x40 | 0x400) or info[7] != 1 or win32file.GetFileType(self.handle) != 1:
            raise OperationUncertain("Invalid Windows Sandbox response slot")
        size = win32file.GetFileSize(self.handle)
        if size > MAX_REPLY:
            raise OperationUncertain("Windows Sandbox response exceeds its budget")
        if not size:
            return {}
        win32file.SetFilePointer(self.handle, 0, 0)
        _, data = win32file.ReadFile(self.handle, size)
        try:
            result = json.loads(data)
            return result if isinstance(result, dict) else {}
        except (UnicodeError, ValueError):
            return {}  # A guest write can be in progress; the nonce and ID still have to match.

    def close(self) -> None:
        self.handle.Close()


@dataclass
class Sandbox:
    id: str
    owner: tuple[str, str, str, str]
    revision: int
    boot: str
    inbound: Path
    outbound: Path
    slot: ResponseSlot
    detected: set[str] | None = None
    refresh: asyncio.Task | None = None
    window: asyncio.subprocess.Process | None = None


class WindowsSandboxProvider:
    def __init__(self, root: Path, engine: Path | None, policy, response_drive):
        self.root = root
        self.engine = engine
        self.policy = policy
        self.response_drive = response_drive
        self.wsb = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "wsb.exe"
        self.mcp = sandbox_tools.registry()
        self.box: Sandbox | None = None
        self.operation_id = ""
        self.lock = asyncio.Lock()
        self.stop_lock = asyncio.Lock()

    def _response_volume(self) -> Path | None:
        value = self.response_drive()
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z]:\\", value):
            return None
        drive = Path(value)
        if not drive.is_dir() or drive.anchor.casefold() == self.root.anchor.casefold():
            return None
        try:
            usage = shutil.disk_usage(drive)
        except OSError:
            return None
        # Only this dedicated, disposable filesystem is writable by the guest.
        # Capping what the host reads cannot bound writes made inside the guest.
        return drive if usage.total <= 512 * 1024 * 1024 and usage.free >= 8 * 1024 * 1024 else None

    def enabled(self) -> bool:
        enabled, _ = self.policy()
        return enabled and self.engine is not None and self.wsb.is_file() and self._response_volume() is not None

    async def report(self) -> dict:
        _, revision = self.policy()
        enabled = self.enabled()
        live = self.box is not None and self.box.detected is not None
        tools = [item | {"schemaVersion": 1, "inputSchema": {"type": "object", "additionalProperties": False},
                         "outputSchema": {"type": "object"}, "available": enabled,
                         "dependencies": ["Windows 11 24H2 or newer with Sandbox CLI", "Dedicated result volume at most 512 MiB"]}
                 for item in _CONTROL]
        tools += await sandbox_tools.catalog(self.mcp, available=enabled and live,
                                             detected=self.box.detected if live else None)
        return {"id": ENVIRONMENT, "type": "isolated", "permission_revision": revision, "tools": tools}

    async def _command(self, *args: str, timeout: float = 8) -> tuple[int, bytes]:
        proc = await asyncio.create_subprocess_exec(str(self.wsb), *args, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            output, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
        return proc.returncode, output

    @staticmethod
    def _owner(auth: dict) -> tuple[str, str, str, str]:
        return (auth["connection_generation"], auth["bot_id"], auth["session_id"], auth["task"])

    async def invoke(self, auth: dict, progress) -> dict:
        data = auth["args"]
        revision = data["local_permission_revision"]
        if (not self.enabled() or self.policy() != (True, revision) or data["environment"] != ENVIRONMENT or
                auth["operation_expires"] <= int(time.time() * 1000)):
            raise PermissionError("Windows Sandbox lending or authorization is unavailable")
        async with self.lock:
            self.operation_id = auth["operation_id"]
            try:
                owner = self._owner(auth)
                tool, args = data["tool"], data["arguments"]
                if tool in ("sandbox_start", "sandbox_stop") and args:
                    raise ValueError("Sandbox lifecycle tools take no arguments")
                if self.box and self.box.owner != owner:
                    if self.box.owner[:3] != owner[:3] or tool != "sandbox_start" or not await self._stop():
                        raise PermissionError("The Sandbox is exclusively leased to another bot or task")
                if tool == "sandbox_start":
                    if self.box and self.box.detected is not None:
                        return {"state": "ready", "environment": ENVIRONMENT}
                    await progress({"state": "starting"})
                    return await self._start(owner, revision)
                if tool == "sandbox_stop":
                    if not await self._stop():
                        raise OperationUncertain("The Sandbox could not confirm termination")
                    return {"state": "stopped"}
                box = self.box
                if not box or box.detected is None or tool not in box.detected:
                    raise ValueError("Start the assigned Windows Sandbox or check its current capabilities")
                expires = auth["operation_expires"]
                if self.policy() != (True, revision) or expires <= int(time.time() * 1000):
                    raise PermissionError("Windows Sandbox authorization is no longer valid")
                write_json(box.inbound / "request.json", {"boot": box.boot, "operation_id": self.operation_id,
                    "tool": tool, "arguments": args, "expires": expires})
                try:
                    result = await self._wait(box, self.operation_id, CALL_LIMIT)
                except Exception as exc:
                    await self._stop()
                    raise OperationUncertain("The guest did not confirm the outcome") from exc
                if result.get("ok") is not True:
                    raise OperationUncertain("The Windows backend could not verify the operation")
                if not isinstance(result.get("result"), dict):
                    raise OperationUncertain("The Windows backend returned invalid data")
                return result["result"]
            finally:
                self.operation_id = ""

    async def _start(self, owner: tuple[str, str, str, str], revision: int) -> dict:
        if self.box is not None:
            raise OperationUncertain("Previously owned Windows Sandbox is still present")
        self.root.mkdir(parents=True, exist_ok=True)
        box_id = str(uuid4())
        root = self.root / box_id
        volume = self._response_volume()
        if volume is None:
            raise PermissionError("The dedicated Sandbox result volume is unavailable")
        inbound, outbound = root / "requests", volume / ("cindro-" + box_id)
        inbound.mkdir(parents=True)
        outbound.mkdir()
        box = Sandbox(box_id, owner, revision, secrets.token_hex(16), inbound, outbound, ResponseSlot(outbound))
        self.box = box
        box.refresh = asyncio.create_task(self._refresh(box))
        try:
            code, stdout = await self._command("start", "--raw", "--id", box.id, "--config",
                                                configuration(self.engine, inbound, outbound, box.boot), timeout=35)
            # The ID is generated by this broker and supplied to the platform.
            # If the platform rejects it, never act on an inferred instance.
            if code != 0 or str(UUID(box.id)).lower().encode() not in stdout.lower():
                raise ValueError("Windows Sandbox CLI did not confirm the requested instance")
            box.window = await asyncio.create_subprocess_exec(str(self.wsb), "connect", "--id", box.id,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            ready = await self._wait(box, "ready", BOOT_LIMIT - 35)
            if ready.get("ok") is not True:
                raise ValueError("Windows Sandbox guest did not prove readiness")
            reported = ready.get("tools", [])
            if not isinstance(reported, list) or not all(isinstance(name, str) for name in reported):
                raise ValueError("Invalid Windows Sandbox guest availability")
            box.detected = set(reported) & sandbox_tools._DESKTOP_TOOLS
            if not box.detected:
                raise ValueError("The guest has no supported desktop tools")
            return {"state": "ready", "environment": ENVIRONMENT, "tool_count": len(box.detected)}
        except (Exception, asyncio.CancelledError):
            await self._stop()
            raise

    async def _refresh(self, box: Sandbox) -> None:
        while self.box is box and self.policy() == (True, box.revision) and self._response_volume() is not None:
            write_json(box.inbound / "lease.json", {"boot": box.boot, "until": time.time() + LEASE_SECONDS})
            await asyncio.sleep(1)

    async def _wait(self, box: Sandbox, operation: str, timeout: float) -> dict:
        deadline = time.monotonic() + timeout
        while self.box is box and self.policy() == (True, box.revision) and time.monotonic() < deadline:
            reply = box.slot.read()
            if reply.get("boot") == box.boot and reply.get("operation_id") == operation:
                return reply
            await asyncio.sleep(0.12)
        raise TimeoutError("No current Windows Sandbox reply")

    async def _stop(self) -> bool:
        async with self.stop_lock:
            return await self._stop_owned()

    async def _stop_owned(self) -> bool:
        box = self.box
        if not box:
            return True
        if box.refresh:
            box.refresh.cancel()
            await asyncio.gather(box.refresh, return_exceptions=True)
        box.detected = None
        try:
            code, _ = await self._command("stop", "--id", box.id)
        except Exception:
            return False
        if code != 0:
            return False  # retain ownership until this exact sandbox can be stopped
        self.box = None
        box.slot.close()
        # The guest can create other entries in the output mapping. Only remove
        # broker-owned names and empty directories. Never walk guest paths.
        for path in (box.slot.path, box.inbound / "lease.json", box.inbound / "request.json", box.inbound / "lease.new"):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        for directory in (box.outbound, box.inbound, box.inbound.parent):
            try:
                directory.rmdir()
            except OSError:
                pass
        return True

    async def cancel(self, auth: dict) -> bool:
        if not self.box or self.operation_id != auth["operation_id"] or self.box.owner != self._owner(auth):
            return False
        return await self._stop()

    async def disconnected(self) -> None:
        await self._stop()

    async def revoked(self, session_id: str) -> None:
        if self.box is not None and (not session_id or self.box.owner[2] == session_id):
            await self._stop()
