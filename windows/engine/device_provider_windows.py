"""Outbound provider for explicitly lent Windows capabilities."""
from __future__ import annotations

import argparse
import asyncio
import base64
from contextlib import contextmanager
from getpass import getpass
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from computer_use_mcp.device_provider import ExecutionJournal, Identity, enroll, rotate_identity, serve, verify_identity

from chrome_device_provider import ENVIRONMENT as CHROME_ENVIRONMENT, WindowsChrome, origin, stage_extension
import office_device_tools as office
import win_office
import win_platform
from real_desktop_provider import ENVIRONMENT as REAL_ENVIRONMENT, WindowsRealDesktop
from windows_workspace_files import ENVIRONMENT as WORKSPACE_ENVIRONMENT, WindowsWorkspace

_ENVIRONMENT = "windows_inventory"


def _load_identity(config: dict) -> Identity:
    import win32crypt

    _, secret = win32crypt.CryptUnprotectData(base64.b64decode(config["identity"], validate=True), None, None, None, 1)
    return Identity(Ed25519PrivateKey.from_private_bytes(secret), config["core_fingerprint"], config.get("device_id", ""))


@contextmanager
def _config_lock(path: Path):
    import msvcrt

    with path.with_name("provider-config.lock").open("a+b") as lock:
        if lock.tell() == 0:
            lock.write(b"\0")
            lock.flush()
        lock.seek(0)
        msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        yield


def _read_config(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def _promote_rotation(path: Path, pending: Path, stage: dict) -> bool:
    with _config_lock(path):
        config = _read_config(path)
        staged = _read_config(pending)
        if not config or staged != stage:
            return config.get("identity") == stage["identity"]
        if config["identity"] == stage["previous"]:
            config.update(device_id=stage["device_id"], identity=stage["identity"])
            _save_config(path, config)
        if config["identity"] == stage["identity"]:
            pending.unlink()
            return True
        return False


async def _recover_rotation(path: Path, pending: Path, config: dict) -> bool:
    if not pending.is_file():
        return False
    try:
        stage = _read_config(pending)
        if stage["identity"] == config["identity"]:
            _promote_rotation(path, pending, stage)
            return False
        if stage["previous"] != config["identity"]:
            return False
        await verify_identity(config["core_url"], _load_identity(config | stage))
        return _promote_rotation(path, pending, stage)
    except Exception:
        return False


def _extension_assets(engine: Path | None) -> Path:
    return engine.parent / "paired-chrome" if engine is not None else Path(__file__).resolve().parents[2] / "computer-use" / "extension"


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

    def _config(self) -> dict:
        try:
            config = json.loads(self.config_path.read_text(encoding="utf-8"))
            return config if isinstance(config, dict) else {}
        except (OSError, ValueError):
            return {}

    def _policy(self, permission: str = "lend_inventory") -> tuple[bool, int]:
        config = self._config()
        revision = config.get("permission_revision", 0)
        if type(revision) is not int or revision < 0:
            return False, 0
        return config.get(permission) is True and config.get("paused") is not True, revision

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


class WindowsProvider(WindowsInventory):
    def __init__(self, config_path: Path, engine: Path | None):
        super().__init__(config_path)
        from sandbox_device_provider import WindowsSandboxProvider
        self.sandbox = WindowsSandboxProvider(config_path.parent / "sandboxes", engine,
                                             lambda: self._policy("lend_sandbox"),
                                             lambda: self._config().get("sandbox_result_drive"))
        self.real = WindowsRealDesktop(lambda: self._policy("lend_real"),
            office_paths=lambda: office.roots(self._config().get("office_directories")) if self._policy("lend_office")[0] else ())
        self.chrome = WindowsChrome(config_path.parent, _extension_assets(engine), lambda: self._policy("lend_chrome"),
                                   lambda: self._config().get("chrome_origins", []),
                                   uploads=lambda: office.roots(self._config().get("chrome_upload_directories"))
                                   if self._policy("lend_chrome_uploads")[0] else (),
                                   downloads=lambda: self._policy("lend_chrome_downloads")[0])
        self.workspace = WindowsWorkspace(lambda: self._policy("lend_workspace"),
                                          lambda: office.roots(self._config().get("workspace_directories")))

    async def report(self) -> dict:
        report = await super().report()
        report["environments"].extend([await self.sandbox.report(), await self.real.report(),
                                       await self.chrome.report(), self.workspace.report()])
        return report

    async def invoke(self, authorization: dict, progress) -> dict:
        if authorization["args"]["environment"] == _ENVIRONMENT:
            return await super().invoke(authorization, progress)
        if authorization["args"]["environment"] == REAL_ENVIRONMENT:
            return await self.real.invoke(authorization, progress)
        if authorization["args"]["environment"] == CHROME_ENVIRONMENT:
            return await self.chrome.invoke(authorization, progress)
        if authorization["args"]["environment"] == WORKSPACE_ENVIRONMENT:
            return await self.workspace.invoke(authorization, progress)
        return await self.sandbox.invoke(authorization, progress)

    async def cancel(self, authorization: dict) -> bool:
        if authorization["args"]["environment"] == _ENVIRONMENT:
            return await super().cancel(authorization)
        if authorization["args"]["environment"] == REAL_ENVIRONMENT:
            return await self.real.cancel(authorization)
        if authorization["args"]["environment"] == CHROME_ENVIRONMENT:
            return await self.chrome.cancel(authorization)
        if authorization["args"]["environment"] == WORKSPACE_ENVIRONMENT:
            return False
        return await self.sandbox.cancel(authorization)

    async def disconnected(self) -> None:
        await self.real.disconnected()
        await self.chrome.disconnected()
        await self.sandbox.disconnected()

    async def revoked(self, session_id: str) -> None:
        await self.real.revoked(session_id)
        await self.chrome.revoked(session_id)
        await self.sandbox.revoked(session_id)


def _save_config(path: Path, config: dict) -> None:
    temporary = path.with_suffix(".new")
    with temporary.open("w", encoding="utf-8") as stream:
        json.dump(config, stream)
        stream.flush()
        os.fsync(stream.fileno())
    if os.name == "nt":
        import win32file

        # MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH
        win32file.MoveFileEx(str(temporary), str(path), 0x01 | 0x08)
    else:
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

        engine = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else None
        full = WindowsProvider(config_path, engine)
        reported = {item["id"]: item for item in (await full.report())["environments"]}
        if reported.keys() != {_ENVIRONMENT, "windows_sandbox", REAL_ENVIRONMENT, CHROME_ENVIRONMENT, WORKSPACE_ENVIRONMENT}:
            raise RuntimeError("The packaged provider did not register its execution environments.")
        if any(tool["available"] for item in reported.values() for tool in item["tools"]):
            raise RuntimeError("The packaged provider enabled execution without local lending.")
        staged = Path(directory) / "staged-extension"
        staged.mkdir()
        stage_extension(_extension_assets(engine), staged)
        if not (staged / "paired.html").is_file():
            raise RuntimeError("The packaged paired Chrome extension did not prepare its profile selector.")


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
    mode.add_argument("--rotate", action="store_true", help="Replace the Windows provider key using a Core rotation code")
    mode.add_argument("--enable-sandbox", metavar="RESULT_DRIVE", help="Lend offline Sandbox automation using a dedicated writable volume, e.g. S:\\")
    mode.add_argument("--disable-sandbox", action="store_true")
    mode.add_argument("--enable-real", action="store_true", help="Allow desktop control requests with local consent")
    mode.add_argument("--disable-real", action="store_true", help="Stop real Windows desktop lending")
    mode.add_argument("--enable-chrome", nargs="+", metavar="ORIGIN",
                      help="Prepare a Chrome profile extension with a local list of approved origins")
    mode.add_argument("--disable-chrome", action="store_true", help="Stop paired Chrome lending")
    mode.add_argument("--enable-chrome-uploads", nargs="+", metavar="FOLDER", help="Lend document uploads from exact folders")
    mode.add_argument("--disable-chrome-uploads", action="store_true")
    mode.add_argument("--enable-chrome-downloads", action="store_true", help="Allow bounded downloads into Chrome's Cindro Downloads folder")
    mode.add_argument("--disable-chrome-downloads", action="store_true")
    mode.add_argument("--enable-files", nargs="+", metavar="FOLDER", help="Lend read-only workspace documents")
    mode.add_argument("--disable-files", action="store_true")
    mode.add_argument("--enable-office", nargs="+", metavar="FOLDER", help="Lend local directories for desktop Office automation")
    mode.add_argument("--disable-office", action="store_true", help="Stop Windows Office automation lending")
    mode.add_argument("--forget", action="store_true")
    mode.add_argument("--self-test", action="store_true", help=argparse.SUPPRESS)
    options = parser.parse_args(argv)
    if options.self_test:
        asyncio.run(_test_inventory())
        seed = Ed25519PrivateKey.generate().private_bytes_raw()
        protected = win32crypt.CryptProtectData(seed, "Cindro provider test", None, None, None, 1)
        if win32crypt.CryptUnprotectData(protected, None, None, None, 1)[1] != seed:
            raise RuntimeError("Windows DPAPI did not recover the original provider key.")
        print("Packaged Windows provider catalog, application inventory, Chrome staging and DPAPI passed.")
        return
    root = Path(os.environ["LOCALAPPDATA"]) / "Cindro" / "device-provider"
    root.mkdir(parents=True, exist_ok=True)
    path = root / "provider.json"
    pending = root / "provider-rotation.json"
    if options.enroll:
        if path.exists():
            raise SystemExit("This Windows provider is already enrolled.")
        url = input("Core device WebSocket URL: ").strip()
        fingerprint = input("Core pairing fingerprint: ").strip().lower()
        if not re.fullmatch(r"[0-9a-f]{64}", fingerprint):
            raise SystemExit("Invalid Core fingerprint.")
        identity = Identity(Ed25519PrivateKey.generate(), fingerprint)
        name = input("Device name: ").strip() or os.environ.get("COMPUTERNAME", "Windows laptop")
        code = getpass("Provider pairing code: ")
        with _config_lock(path):
            if path.exists():
                raise SystemExit("This Windows provider is already enrolled.")
            device_id = asyncio.run(enroll(url, identity, {"pair_code": code, "kind": "laptop", "platform": "windows", "name": name}))
            protected = win32crypt.CryptProtectData(identity.private_key.private_bytes_raw(), "Cindro provider", None, None, None, 1)
            _save_config(path, {"core_url": url, "core_fingerprint": fingerprint, "lend_inventory": True, "device_id": device_id,
                                "permission_revision": 1, "identity": base64.b64encode(protected).decode("ascii")})
        if getattr(sys, "frozen", False):
            subprocess.Popen([sys.executable, "--device-provider"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        print(f"Windows inventory provider enrolled as {device_id}.")
        return
    if not path.is_file():
        return
    if options.forget:
        with _config_lock(path):
            path.unlink(missing_ok=True)
            pending.unlink(missing_ok=True)
        return
    if options.rotate:
        if asyncio.run(_recover_rotation(path, pending, _read_config(path))):
            print("Recovered the earlier provider credential rotation.")
            return
        with _config_lock(path):
            config = _read_config(path)
            if not config:
                return
            current = _load_identity(config)
            device_id = current.device_id or hashlib.sha256(current.private_key.public_key().public_bytes_raw()).hexdigest()[:16]
            stage = _read_config(pending)
            if stage.get("previous") != config["identity"] or stage.get("device_id") != device_id:
                key = Ed25519PrivateKey.generate()
                protected = win32crypt.CryptProtectData(key.private_bytes_raw(), "Cindro provider", None, None, None, 1)
                stage = {"previous": config["identity"], "device_id": device_id, "identity": base64.b64encode(protected).decode("ascii")}
                _save_config(pending, stage)
        code = getpass(f"Core rotation code for provider {device_id}: ").strip()
        if not re.fullmatch(r"[0-9]{6}", code):
            raise SystemExit("Enter the single-use Core rotation code.")
        try:
            asyncio.run(rotate_identity(config["core_url"], _load_identity(config | stage), code))
        except Exception:
            if not asyncio.run(_recover_rotation(path, pending, config)):
                raise SystemExit("Core did not confirm rotation. The candidate key is staged for recovery.")
        else:
            if not _promote_rotation(path, pending, stage):
                raise SystemExit("Local enrollment changed while Core was rotating the key.")
        print(f"Rotated the provider credential for {device_id}.")
        return
    engine = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else None
    if (options.pause or options.resume or options.enable_sandbox or options.disable_sandbox or options.enable_real or
            options.disable_real or options.enable_chrome or options.disable_chrome or options.enable_office or options.disable_office or
            options.enable_chrome_uploads or options.disable_chrome_uploads or options.enable_chrome_downloads or options.disable_chrome_downloads or
            options.enable_files or options.disable_files):
        if options.pause or options.resume:
            category, enabled = "paused", options.pause
        elif options.enable_real or options.disable_real:
            category, enabled = "lend_real", options.enable_real
        elif options.enable_chrome or options.disable_chrome:
            category, enabled = "lend_chrome", bool(options.enable_chrome)
        elif options.enable_chrome_uploads or options.disable_chrome_uploads:
            category, enabled = "lend_chrome_uploads", bool(options.enable_chrome_uploads)
        elif options.enable_chrome_downloads or options.disable_chrome_downloads:
            category, enabled = "lend_chrome_downloads", options.enable_chrome_downloads
        elif options.enable_files or options.disable_files:
            category, enabled = "lend_workspace", bool(options.enable_files)
        elif options.enable_office or options.disable_office:
            category, enabled = "lend_office", bool(options.enable_office)
        else:
            category, enabled = "lend_sandbox", bool(options.enable_sandbox)
        changes = {category: enabled}
        folders = options.enable_office or options.enable_chrome_uploads or options.enable_files
        if folders:
            paths = office.roots(folders)
            if len(paths) != len(folders):
                parser.error("Specify existing local folders with canonical absolute paths")
            key = {"lend_office": "office_directories", "lend_chrome_uploads": "chrome_upload_directories",
                   "lend_workspace": "workspace_directories"}[category]
            changes[key] = sorted({str(directory) for directory in paths})
        if options.enable_chrome:
            try:
                changes["chrome_origins"] = sorted({origin(value, origin_only=True) for value in options.enable_chrome})
            except (ValueError, UnicodeError) as exc:
                parser.error(str(exc))
            target = root / "chrome-extension"
            target.mkdir(exist_ok=True)
            stage_extension(_extension_assets(engine), target)
            print(f"Load Cindro Paired Chrome into one profile from {target}, then open its toolbar menu and select Connect this profile.")
        if options.enable_sandbox:
            if not re.fullmatch(r"[A-Za-z]:\\", options.enable_sandbox):
                parser.error("Specify the dedicated result volume as a drive root such as S:\\")
            changes["sandbox_result_drive"] = options.enable_sandbox
        with _config_lock(path):
            config = _read_config(path)
            if config and any(config.get(key) != value for key, value in changes.items()):
                config.update(changes)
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
        journal = ExecutionJournal(root / "operations.sqlite")

        async def recover_while_running() -> None:
            while current := _read_config(path):
                await _recover_rotation(path, pending, current)
                await asyncio.sleep(5)

        async def run_connection(current: dict) -> bool:
            identity = _load_identity(current)
            device = WindowsProvider(path, engine)
            runner = asyncio.create_task(serve(current["core_url"], identity, device, journal))
            try:
                while not runner.done():
                    await asyncio.sleep(1)
                    updated = device._config()
                    if not updated:
                        return False
                    if updated.get("identity") != current["identity"]:
                        return True
                await runner
                return False
            finally:
                runner.cancel()
                await asyncio.gather(runner, return_exceptions=True)
                await device.chrome.close()

        async def run() -> None:
            recovery = asyncio.create_task(recover_while_running())
            try:
                while current := _read_config(path):
                    if not await run_connection(current):
                        break
            finally:
                recovery.cancel()
                await asyncio.gather(recovery, return_exceptions=True)

        try:
            asyncio.run(run())
        finally:
            journal.close()
