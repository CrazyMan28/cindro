"""Windows provider for explicitly lent host inventory.

This process owns no MCP listener and never starts a real-screen engine.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
from getpass import getpass
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from computer_use_mcp.device_provider import ExecutionJournal, Identity, enroll, serve

import win_office
import win_platform

_ENVIRONMENT = "windows_inventory"


def _schema(properties: dict) -> dict:
    return {"type": "object", "properties": properties, "additionalProperties": False}


_TOOLS = (
    {"name": "app_list", "description": "List installed Windows applications by name.", "schemaVersion": 1,
     "inputSchema": _schema({"filter": {"type": "string", "maxLength": 100}}),
     "outputSchema": {"type": "object", "properties": {"apps": {"type": "array", "items": {"type": "object"}}}}},
    {"name": "office_status", "description": "Check whether Excel, Word and PowerPoint desktop automation is installed.",
     "schemaVersion": 1, "inputSchema": _schema({}),
     "outputSchema": {"type": "object", "properties": {"installed": {"type": "object"}}}},
)


class WindowsInventory:
    def __init__(self, config_path: Path):
        self.config_path = config_path

    def _policy(self) -> tuple[bool, int]:
        try:
            config = json.loads(self.config_path.read_text(encoding="utf-8"))
            revision = config.get("permission_revision", 0) if isinstance(config, dict) else 0
            if not isinstance(config, dict) or type(revision) is not int or revision < 0:
                return False, 0
            return config.get("lend_inventory") is True, revision
        except (OSError, ValueError):
            return False, 0

    async def report(self) -> dict:
        available, revision = self._policy()
        return {"provider": "windows", "version": "1.0.0", "environments": [
            {"id": _ENVIRONMENT, "type": "native", "permission_revision": revision, "tools": [dict(tool, available=available) for tool in _TOOLS]}
        ]}

    async def invoke(self, authorization: dict, progress) -> dict:
        args = authorization["args"]
        policy = self._policy()
        if not policy[0] or args["local_permission_revision"] != policy[1] or args["environment"] != _ENVIRONMENT:
            raise PermissionError("Windows inventory lending is off")
        tool, values = args["tool"], args["arguments"]
        if tool == "app_list" and values.keys() <= {"filter"}:
            search = values.get("filter", "")
            if not isinstance(search, str) or len(search) > 100 or "\x00" in search:
                raise ValueError("invalid application filter")
            apps = await asyncio.to_thread(win_platform.list_apps)
            if self._policy() != policy:
                raise PermissionError("Windows inventory lending was withdrawn")
            names = sorted({app["name"] for app in apps if search.casefold() in app["name"].casefold()}, key=str.casefold)
            return {"apps": [{"name": name} for name in names[:300]]}
        if tool == "office_status" and not values:
            installed = await asyncio.to_thread(lambda: {app: win_office.installed(app) for app in win_office.PROGIDS})
            if self._policy() != policy:
                raise PermissionError("Windows inventory lending was withdrawn")
            return {"installed": installed}
        raise ValueError("unsupported Windows inventory operation")

    async def cancel(self, authorization: dict) -> bool:
        # The registry enumeration may complete in a worker thread. Return
        # false because we cannot prove the OS operation itself stopped.
        return False


def _save_config(path: Path, config: dict) -> None:
    temporary = path.with_suffix(".new")
    temporary.write_text(json.dumps(config), encoding="utf-8")
    os.replace(temporary, path)


async def _test_inventory() -> None:
    # Exercise both shipped Windows backends without sending data or enrolling.
    async def progress(_data: dict) -> None:
        pass

    with TemporaryDirectory(prefix="cindro-provider-") as directory:
        config_path = Path(directory) / "provider.json"
        _save_config(config_path, {"lend_inventory": True, "permission_revision": 1})
        provider = WindowsInventory(config_path)
        basis = {"environment": _ENVIRONMENT, "local_permission_revision": 1, "arguments": {}}
        apps = await provider.invoke({"args": basis | {"tool": "app_list"}}, progress)
        office = await provider.invoke({"args": basis | {"tool": "office_status"}}, progress)
        if not apps["apps"] or not all(set(app) == {"name"} and app["name"] for app in apps["apps"]):
            raise RuntimeError("The packaged Windows application probe returned no installed apps.")
        if set(office["installed"]) != set(win_office.PROGIDS) or not all(type(x) is bool for x in office["installed"].values()):
            raise RuntimeError("The packaged Windows Office probe did not return installation status.")
        _save_config(config_path, {"lend_inventory": False, "permission_revision": 2})
        try:
            await provider.invoke({"args": basis | {"tool": "app_list"}}, progress)
        except PermissionError:
            pass
        else:
            raise RuntimeError("The provider accepted an invocation after local withdrawal.")


def main(argv: list[str]) -> None:
    if sys.platform != "win32":
        raise RuntimeError("The Windows device provider requires Windows")
    import msvcrt
    import win32crypt

    parser = argparse.ArgumentParser(prog="jarvis-engine --device-provider")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--enroll", action="store_true")
    mode.add_argument("--pause", action="store_true")
    mode.add_argument("--resume", action="store_true")
    mode.add_argument("--forget", action="store_true")
    mode.add_argument("--self-test", action="store_true", help=argparse.SUPPRESS)
    options = parser.parse_args(argv)
    if options.self_test:
        asyncio.run(_test_inventory())
        seed = Ed25519PrivateKey.generate().private_bytes_raw()
        protected = win32crypt.CryptProtectData(seed, "Cindro provider test", None, None, None, 1)
        if win32crypt.CryptUnprotectData(protected, None, None, None, 1)[1] != seed:
            raise RuntimeError("Windows DPAPI did not recover the original provider key.")
        print("Packaged Windows inventory provider and DPAPI passed.")
        return
    root = Path(os.environ["LOCALAPPDATA"]) / "Cindro" / "device-provider"
    root.mkdir(parents=True, exist_ok=True)
    path = root / "provider.json"
    if options.enroll:
        if path.exists():
            raise SystemExit("This Windows provider is already enrolled.")
        url = input("Core device WebSocket URL: ").strip()
        fingerprint = input("Core pairing fingerprint: ").strip().lower()
        if not re.fullmatch(r"[0-9a-f]{64}", fingerprint):
            raise SystemExit("Invalid Core fingerprint.")
        identity = Identity(Ed25519PrivateKey.generate(), fingerprint)
        name = input("Device name: ").strip() or os.environ.get("COMPUTERNAME", "Windows laptop")
        device_id = asyncio.run(enroll(url, identity, {"pair_code": getpass("Provider pairing code: "),
                                                      "kind": "laptop", "platform": "windows", "name": name}))
        protected = win32crypt.CryptProtectData(identity.private_key.private_bytes_raw(), "Cindro provider", None, None, None, 1)
        _save_config(path, {"core_url": url, "core_fingerprint": fingerprint, "lend_inventory": True,
                            "permission_revision": 1, "identity": base64.b64encode(protected).decode("ascii")})
        if getattr(sys, "frozen", False):
            subprocess.Popen([sys.executable, "--device-provider"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        print(f"Windows inventory provider enrolled as {device_id}.")
        return
    if not path.is_file():
        return
    if options.forget:
        path.unlink()
        return
    config = json.loads(path.read_text(encoding="utf-8"))
    if options.pause or options.resume:
        if config.get("lend_inventory") != options.resume:
            config["lend_inventory"] = options.resume
            config["permission_revision"] = config.get("permission_revision", 0) + 1
            _save_config(path, config)
        return
    with (root / "provider.lock").open("a+b") as lock:
        if lock.tell() == 0:
            lock.write(b"\0")
            lock.flush()
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            return
        logging.basicConfig(filename=root / "provider.log", level=logging.WARNING)
        _, secret = win32crypt.CryptUnprotectData(base64.b64decode(config["identity"], validate=True), None, None, None, 1)
        identity = Identity(Ed25519PrivateKey.from_private_bytes(secret), config["core_fingerprint"])
        journal = ExecutionJournal(root / "operations.sqlite")
        async def run() -> None:
            runner = asyncio.create_task(serve(config["core_url"], identity, WindowsInventory(path), journal))
            try:
                while not runner.done():
                    await asyncio.sleep(1)
                    try:
                        current = json.loads(path.read_text(encoding="utf-8"))
                    except (OSError, ValueError):
                        return
                    if not isinstance(current, dict) or current.get("identity") != config["identity"]:
                        return
                await runner
            finally:
                runner.cancel()
                await asyncio.gather(runner, return_exceptions=True)

        try:
            asyncio.run(run())
        finally:
            journal.close()
