"""Guest-only entry for the Windows Sandbox provider. No network listeners."""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time

import backend_windows
import sandbox_tools
import win_ocr
import win_uia

INBOX = Path(r"C:\CindroRequests")
REPLY = Path(r"C:\CindroResponses\response.json")


def read_object(path: Path) -> dict:
    try:
        with path.open("rb") as file:
            data = file.read(96 * 1024 + 1)
        if len(data) > 96 * 1024:
            return {}
        value = json.loads(data)
        return value if isinstance(value, dict) else {}
    except (OSError, UnicodeError, ValueError):
        return {}


def lease_active(boot: str) -> bool:
    lease = read_object(INBOX / "lease.json")
    until = lease.get("until")
    now = time.time()
    return lease.get("boot") == boot and type(until) in (int, float) and now < until < now + 10


def publish(boot: str, operation_id: str, **fields) -> None:
    payload = json.dumps({"boot": boot, "operation_id": operation_id, **fields}, ensure_ascii=False,
                         allow_nan=False, separators=(",", ":")).encode("utf-8")
    if len(payload) > 1_450_000:
        payload = json.dumps({"boot": boot, "operation_id": operation_id, "ok": False}).encode("utf-8")
    # The host has pinned the existing file. Replacing or creating it is not
    # needed and fails outside a correctly provisioned Sandbox.
    with REPLY.open("r+b") as response:
        response.seek(0)
        response.write(payload)
        response.truncate()
        response.flush()


def _watchdog(boot: str) -> None:
    while lease_active(boot):
        time.sleep(0.3)
    # This process can be blocked in a Win32 call. Stop the disposable guest
    # so any app or held input left behind cannot continue after host loss.
    shutdown = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "shutdown.exe"
    try:
        subprocess.Popen([str(shutdown), "/s", "/f", "/t", "0"], creationflags=subprocess.CREATE_NO_WINDOW)
    finally:
        os._exit(7)


async def run(boot: str) -> None:
    mcp = sandbox_tools.registry()
    registered = set(sandbox_tools._DESKTOP_TOOLS)
    frame = await sandbox_tools.execute(mcp, "desktop_screenshot", {"max_width": 200})
    if "mcp_image" not in frame:
        publish(boot, "ready", ok=False)
        return
    try:
        win_uia._auto()
    except Exception:
        registered.difference_update({name for name in registered if name.startswith("ui_")})
    try:
        win_ocr.read(region={"x": 0, "y": 0, "w": 160, "h": 90}, scale=1)
    except Exception:
        registered.difference_update(sandbox_tools._OCR)
    # A failed virtual desktop backend is a missing guest dependency.
    try:
        result = await sandbox_tools.execute(mcp, "workspace_list", {})
        if result.get("error"):
            raise RuntimeError("virtual desktop unavailable")
    except Exception:
        registered.difference_update({"workspace_list", "workspace_switch", "workspace_create"})
    publish(boot, "ready", ok=True, tools=sorted(registered))
    last_operation = ""
    while lease_active(boot):
        request = read_object(INBOX / "request.json")
        operation = request.get("operation_id")
        if (request.get("boot") != boot or not isinstance(operation, str) or
                not re.fullmatch(r"act_[0-9a-f-]{36}", operation) or operation == last_operation):
            await asyncio.sleep(0.10)
            continue
        last_operation = operation
        name, arguments, expires = request.get("tool"), request.get("arguments"), request.get("expires")
        if (not isinstance(name, str) or name not in registered or not isinstance(arguments, dict) or type(expires) is not int or
                expires <= int(time.time() * 1000) or not lease_active(boot)):
            publish(boot, operation, ok=False)
            continue
        try:
            result = await sandbox_tools.execute(mcp, name, arguments)
            publish(boot, operation, ok=not bool(result.get("error")), result=result)
        except Exception:
            publish(boot, operation, ok=False)
    backend_windows.release_all()


def main(argv: list[str]) -> None:
    if (sys.platform != "win32" or os.environ.get("USERNAME", "").casefold() != "wdagutilityaccount" or
            len(argv) != 1 or not re.fullmatch(r"[0-9a-f]{32}", argv[0]) or
            not Path(r"C:\CindroEngine\jarvis-engine.exe").is_file() or not REPLY.is_file() or not lease_active(argv[0])):
        raise SystemExit("The Windows Sandbox guest dispatcher requires its provisioned Sandbox and active lease.")
    os.environ["JARVIS_AGENT_INSANDBOX"] = "1"
    threading.Thread(target=_watchdog, args=(argv[0],), daemon=True).start()
    asyncio.run(run(argv[0]))
