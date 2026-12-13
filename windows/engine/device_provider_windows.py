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
import time
from urllib.parse import urlsplit
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from computer_use_mcp.device_provider import ExecutionJournal, Identity, enroll, rotate_identity, serve, verify_identity

from chrome_device_provider import (ACCESS_LEVELS as CHROME_ACCESS_LEVELS, ENVIRONMENT as CHROME_ENVIRONMENT,
                                    WindowsChrome, access_level, origin, stage_extension)
import office_device_tools as office
import win_office
import win_platform
from real_desktop_provider import ENVIRONMENT as REAL_ENVIRONMENT, WindowsRealDesktop
from windows_workspace_files import ENVIRONMENT as WORKSPACE_ENVIRONMENT, WindowsWorkspace
from windows_terminal_provider import ENVIRONMENT as TERMINAL_ENVIRONMENT, WindowsTerminal

_ENVIRONMENT = "windows_inventory"
CODING_ENVIRONMENT = "coding"
_LOG = logging.getLogger(__name__)


def _import_coding():
    """The shared coding-workers package (docs/CODING_WORKERS.md), or None.

    The frozen engine bundles ``cindro_coding`` (windows/scripts/build.ps1); a
    source checkout finds it next to this edition. Without it the ``coding``
    environment is simply absent and every other environment works as before.
    """
    try:
        from cindro_coding import environment
        return environment
    except ImportError:
        pass
    if not getattr(sys, "frozen", False):
        checkout = Path(__file__).resolve().parents[2] / "coding-workers"
        if (checkout / "cindro_coding" / "environment.py").is_file():
            sys.path.append(str(checkout))
            try:
                from cindro_coding import environment
                return environment
            except ImportError:
                pass
    return None


try:
    _CODING = _import_coding()
except Exception:  # a damaged bundle must never take the other environments down
    _LOG.warning("Coding workers are unavailable", exc_info=True)
    _CODING = None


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
        value = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(value, dict):
            raise ValueError("Invalid saved sharing state.")
        return value
    except FileNotFoundError:
        return {}


def _promote_rotation(path: Path, pending: Path, stage: dict) -> bool:
    with _config_lock(path):
        config = _read_config(path)
        staged = _read_config(pending)
        if not config or staged != stage:
            return config.get("identity") == stage["identity"]
        if config["identity"] == stage["previous"]:
            config.update(device_id=stage["device_id"], identity=stage["identity"], credential_created=time.time())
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
        # Withdraw immediately while the paired app saves new grants/catalog.
        # A lost Core response must not leave its previous bot grants usable.
        return (config.get(permission) is True and config.get("paused") is not True and
                config.get("setup_pending") is not True), revision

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
    def __init__(self, config_path: Path, engine: Path | None, terminal: WindowsTerminal | None = None,
                 coding=None):
        super().__init__(config_path)
        # The long-running provider passes one reconciled terminal that outlives
        # reconnects; catalog-only instances get an inert one (no disk changes).
        self.terminal = terminal or _terminal(config_path)
        # Likewise one coding environment outlives reconnects, so a running CLI
        # session keeps working while Core is briefly unreachable.
        self.coding = coding if coding is not None else _coding(config_path)
        self._coding_watch: asyncio.Task | None = None
        self.real = WindowsRealDesktop(lambda: self._policy("lend_real"),
            office_paths=lambda: office.roots(self._config().get("office_directories")) if self._policy("lend_office")[0] else ())
        self.chrome = WindowsChrome(config_path.parent, _extension_assets(engine), lambda: self._policy("lend_chrome"),
                                   lambda: self._config().get("chrome_origins", []),
                                   uploads=lambda: office.roots(self._config().get("chrome_upload_directories"))
                                   if self._policy("lend_chrome_uploads")[0] else (),
                                   downloads=lambda: self._policy("lend_chrome_downloads")[0],
                                   access=lambda: self._config().get("chrome_access"))
        self.workspace = WindowsWorkspace(lambda: self._policy("lend_workspace"),
                                          lambda: office.roots(self._config().get("workspace_directories")))

    async def report(self) -> dict:
        report = await super().report()
        report["environments"].extend([await self.real.report(), await self.chrome.report(), self.workspace.report(),
                                       self.terminal.report(), *self.coding_reports()])
        from computer_use_mcp.browser_bridge import bridge
        _save_config(self.config_path.parent / "status.json", {"updated": time.time(), "pid": os.getpid(), "chrome_connected": bridge.ready,
                     "chrome_state": self.chrome.state(), "chrome_profile_pinned": self.chrome.channel.profile_pinned(),
                     "chrome_access": self.chrome.access(), "desktop_unlocked": self.chrome.authority.desktop.available()})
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
        if authorization["args"]["environment"] == TERMINAL_ENVIRONMENT:
            return await self.terminal.invoke(authorization, progress)
        if authorization["args"]["environment"] == CODING_ENVIRONMENT and self.coding is not None:
            # CodingEnvironment re-checks lending, revision and expiry itself.
            return await self.coding.invoke(authorization, progress)
        raise ValueError("Unknown Windows provider environment")

    async def cancel(self, authorization: dict) -> bool:
        if authorization["args"]["environment"] == REAL_ENVIRONMENT:
            return await self.real.cancel(authorization)
        if authorization["args"]["environment"] == CHROME_ENVIRONMENT:
            return await self.chrome.cancel(authorization)
        if authorization["args"]["environment"] == TERMINAL_ENVIRONMENT:
            return await self.terminal.cancel(authorization)
        if authorization["args"]["environment"] == CODING_ENVIRONMENT and self.coding is not None:
            return await self.coding.cancel(authorization)
        return False

    async def disconnected(self) -> None:
        await self.real.disconnected()
        await self.chrome.disconnected()

    async def revoked(self, session_id: str) -> None:
        await self.real.revoked(session_id)
        await self.chrome.revoked(session_id)
        await self.terminal.revoked(session_id)
        if self.coding is not None:
            await self.coding.revoked(session_id)

    # ------------------------------------------------------------ coding workers
    def coding_lent(self) -> bool:
        """The user chose to share coding (paused or not): the catalog lists it.

        Only then is ``coding`` part of the catalog, so a Core that predates
        coding workers keeps accepting this computer's registration.
        """
        return self.coding is not None and self._config().get("lend_coding") is True

    def coding_reports(self) -> list[dict]:
        return [self.coding.report()] if self.coding_lent() else []

    def attach(self, emit) -> None:
        """Protocol 1.1 events (only when Core accepts them): coding progress."""
        if self.coding is None:
            return

        def sink(event: dict) -> None:
            # Nothing about the CLIs or their sessions leaves while coding is not lent.
            if self.coding_lent():
                emit(event)

        self.coding.attach(sink)
        if self._coding_watch is None or self._coding_watch.done():
            self._coding_watch = asyncio.ensure_future(self._watch_coding())

    def detach(self) -> None:
        if self.coding is not None:
            self.coding.detach()
        if self._coding_watch is not None:
            self._coding_watch.cancel()
            self._coding_watch = None

    async def _watch_coding(self, interval: float = 5.0, refresh: float = 60.0) -> None:
        """Send a fresh snapshot when coding becomes lent, and re-check the CLIs
        now and then (an install or sign-in outside Cindro)."""
        lent, waited = self.coding_lent(), 0.0
        while True:
            await asyncio.sleep(interval)
            waited += interval
            try:
                now = self.coding_lent()
                if now and not lent:
                    await asyncio.to_thread(self.coding.catalog.all)  # probe the CLIs off the event loop
                    self.coding.push_agents(force=True)
                    self.coding.sessions.emit_sessions()
                elif now and waited >= refresh:
                    waited = 0.0
                    self.coding.catalog.invalidate()
                    await asyncio.to_thread(self.coding.catalog.all)
                    self.coding.push_agents()
                lent = now
            except Exception:
                _LOG.warning("Coding agent refresh failed", exc_info=True)


def _coding(config_path: Path):
    """The ``coding`` environment, or None when cindro_coding is not bundled.

    State (sessions.json, worktrees) lives under the provider's own folder,
    %LOCALAPPDATA%\\Cindro\\device-provider\\coding, apart from the standalone
    ``cindro-coding-provider`` (%LOCALAPPDATA%\\Cindro\\coding) so both never
    share one session store.
    """
    if _CODING is None:
        return None

    def config() -> dict:
        return WindowsInventory(config_path)._config()

    def roots() -> list[str]:
        return [str(folder) for folder in office.roots(config().get("coding_directories"))]

    def policy() -> tuple[bool, int]:
        enabled, revision = WindowsInventory(config_path)._policy("lend_coding")
        return enabled and bool(roots()), revision

    try:
        return _CODING.CodingEnvironment(config_path.parent / "coding", policy, roots)
    except Exception:
        _LOG.warning("Could not prepare coding workers", exc_info=True)
        return None


def _terminal(config_path: Path, reconcile: bool = False) -> WindowsTerminal:
    def policy() -> tuple[bool, int]:
        return WindowsInventory(config_path)._policy("lend_terminal")

    def elevation() -> bool:
        return WindowsInventory(config_path)._config().get("terminal_elevation") is True

    return WindowsTerminal(policy, elevation, config_path.parent / "terminal", reconcile=reconcile)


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
        if reported.keys() != {_ENVIRONMENT, REAL_ENVIRONMENT, CHROME_ENVIRONMENT, WORKSPACE_ENVIRONMENT, TERMINAL_ENVIRONMENT}:
            raise RuntimeError("The packaged provider did not register its execution environments.")
        if any(tool["available"] for item in reported.values() for tool in item["tools"]):
            raise RuntimeError("The packaged provider enabled execution without local lending.")
        if getattr(sys, "frozen", False) and full.coding is None:
            raise RuntimeError("The packaged provider did not bundle the coding workers (cindro_coding).")
        if full.coding is not None:
            _save_config(config_path, {"lend_inventory": False, "lend_coding": True, "permission_revision": 3,
                                       "coding_directories": [str(Path(directory).resolve())]})
            coding = {item["id"]: item for item in (await full.report())["environments"]}.get(CODING_ENVIRONMENT)
            if not coding or not all(tool["available"] for tool in coding["tools"]):
                raise RuntimeError("The packaged provider did not offer coding in a shared folder.")
        staged = Path(directory) / "staged-extension"
        staged.mkdir()
        stage_extension(_extension_assets(engine), staged)
        if not (staged / "paired.html").is_file():
            raise RuntimeError("The packaged paired Chrome extension did not prepare its profile selector.")


def _windows_name() -> str:
    return os.environ.get("COMPUTERNAME", "Windows laptop")[:80]


def _enroll_windows(path: Path, pending: Path, url: str, fingerprint: str, credentials) -> dict:
    import win32crypt

    if not re.fullmatch(r"[0-9a-f]{64}", fingerprint):
        raise ValueError("The Core identity fingerprint is invalid.")
    with _config_lock(path):
        if path.exists():
            raise ValueError("This Windows provider is already enrolled.")
        config = _read_config(pending)
        if config:
            if config["core_fingerprint"] != fingerprint:
                raise ValueError("A pending enrollment belongs to another Core. Clear it locally before switching servers.")
        else:
            key = Ed25519PrivateKey.generate()
            device_id = hashlib.sha256(key.public_key().public_bytes_raw()).hexdigest()[:16]
            protected = win32crypt.CryptProtectData(key.private_bytes_raw(), "Cindro provider", None, None, None, 1)
            config = {"core_fingerprint": fingerprint, "lend_inventory": True, "device_id": device_id,
                      "permission_revision": 1, "identity": base64.b64encode(protected).decode("ascii")}
        config["core_url"] = url
        _save_config(pending, config)
        identity = _load_identity(config)
        try:
            asyncio.run(verify_identity(url, identity))
        except Exception:
            code, name = credentials()
            try:
                accepted_id = asyncio.run(enroll(url, identity, {"pair_code": code, "kind": "laptop",
                                                                  "platform": "windows", "name": name}))
                if accepted_id != identity.device_id:
                    raise ValueError("Core returned an unexpected device identity.")
            except Exception:
                try:
                    asyncio.run(verify_identity(url, identity))
                except Exception:
                    raise ValueError("Core did not confirm enrollment. Check the connection and enter a fresh Windows tool pairing code.") from None
        _save_config(path, config)
        pending.unlink(missing_ok=True)
        return config


def _start_enrolled_provider() -> None:
    if getattr(sys, "frozen", False):
        import msvcrt
        root = Path(os.environ["LOCALAPPDATA"]) / "Cindro" / "device-provider"
        with (root / "provider.lock").open("a+b") as lock:
            if lock.tell() == 0:
                lock.write(b"\0")
                lock.flush()
            lock.seek(0)
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                return  # an enrolled provider already owns the lifecycle
            msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        subprocess.Popen([sys.executable, "--device-provider"], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)


def _desktop_setup(path: Path, pending: Path, engine: Path | None, request: dict) -> dict:
    """Every status reply says whether this engine has coding agents, the
    not-enrolled and damaged ones too: the app offers "Let bots code on this
    PC" before this PC ever shared anything."""
    reply = _desktop_setup_status(path, pending, engine, request)
    reply.setdefault("coding_available", _CODING is not None)
    return reply


def _desktop_setup_status(path: Path, pending: Path, engine: Path | None, request: dict) -> dict:
    """Prepare locally, register through the paired app, then acknowledge.

    The DPAPI identity and pending choices survive lost responses and upgrades.
    No client key or Core administrator credential enters the provider process.
    """
    if not isinstance(request, dict) or not set(request) <= {"core_url", "fingerprint", "client_id", "settings", "ack_revision", "reset", "forget", "supervise", "minimum_revision", "chrome_reset_profile"}:
        raise ValueError("Invalid Windows sharing input.")
    url, fingerprint, client_id = (request.get(k, "") for k in ("core_url", "fingerprint", "client_id"))
    if (not isinstance(url, str) or urlsplit(url).scheme not in {"ws", "wss"} or not urlsplit(url).hostname or
            not isinstance(fingerprint, str) or not re.fullmatch(r"[0-9a-f]{64}", fingerprint) or
            not isinstance(client_id, str) or (client_id and not re.fullmatch(r"[0-9a-f]{16}", client_id))):
        raise ValueError("Connect this Windows app to Core before sharing.")
    target = path.parent / "chrome-extension"
    chrome_pin = path.parent / "chrome-profile.json"
    settings = request.get("settings")
    rotating = path.with_name("provider-rotation.json")
    if "chrome_reset_profile" in request and request["chrome_reset_profile"] is not True:
        raise ValueError("Invalid Chrome profile reset.")
    with _config_lock(path):
        if request.get("forget") is True:
            path.unlink(missing_ok=True)
            pending.unlink(missing_ok=True)
            rotating.unlink(missing_ok=True)
            chrome_pin.unlink(missing_ok=True)
            return {"enrolled": False, "enabled": False}
        if request.get("chrome_reset_profile") is True:
            # The next Chrome profile that connects becomes the enrolled one.
            chrome_pin.unlink(missing_ok=True)
            try:
                current = _read_config(path)
            except ValueError:
                current = {}  # damaged state keeps its own recovery path below
            if current:
                current["permission_revision"] = current.get("permission_revision", 0) + 1
                _save_config(path, current)
        try:
            config = _read_config(path) or _read_config(pending)
        except (ValueError, KeyError):
            return {"enrolled": False, "enabled": False, "damaged": True, "reset_requested": request.get("reset") is True}
        if config and not {"identity", "device_id", "core_fingerprint"} <= config.keys():
            return {"enrolled": False, "enabled": False, "damaged": True, "reset_requested": request.get("reset") is True}
        if config:
            try:
                _load_identity(config)
            except Exception:
                # DPAPI damage must expose the same app recovery as damaged
                # JSON. The paired owner can withdraw its enrollment without
                # decrypting this key; no replacement is created implicitly.
                return {"enrolled": False, "enabled": False, "damaged": True, "reset_requested": request.get("reset") is True}
        other_core = bool(config) and config.get("core_fingerprint") != fingerprint
        if not config and isinstance(settings, dict) and settings.get("enabled") is False:
            return {"enrolled": False, "enabled": False}
        if request.get("supervise") is True:
            if config and not other_core and not config.get("setup_pending"):
                _start_enrolled_provider()
            return {"pending": not other_core and (bool(config.get("setup_pending")) or
                (config.get("owner_client") == client_id and config.get("paused") is not True and
                 time.time() - config.get("credential_created", time.time()) > 90 * 86400))}
        if config and (request.get("reset") is True or (isinstance(settings, dict) and settings.get("enabled") is False)):
            config.update(paused=True, bots=[], setup_pending=True, setup_revision=config.get("setup_revision", config.get("permission_revision", 0)) + 1,
                          permission_revision=config.get("permission_revision", 0) + 1)
            _save_config(path, config)
            settings = None  # stopping must work even when a configured folder no longer exists
        if other_core and settings is not None:
            raise ValueError("This computer's tools belong to another Core. Turn off sharing there before switching Core.")
        if settings is not None:
            fields = {"enabled", "inventory", "real", "origins", "files", "office", "uploads", "downloads", "directories", "bots"}
            # Optional so an older paired app's settings (without them) still validate.
            optional = {"rotate_key", "chrome_access", "terminal", "terminal_elevation", "coding"}
            if (not client_id or not isinstance(settings, dict) or not fields <= set(settings) or
                    set(settings) - fields - optional):
                raise ValueError("Choose what to share and which bots may use it.")
            if (any(type(settings[k]) is not bool for k in fields - {"origins", "directories", "bots"}) or
                    any(k in settings and type(settings[k]) is not bool for k in optional - {"chrome_access"})):
                raise ValueError("Invalid sharing switch.")
            terminal = settings.get("terminal", config.get("lend_terminal") is True if config else False)
            elevation = terminal and settings.get("terminal_elevation", config.get("terminal_elevation") is True if config else False)
            for key, limit in (("origins", 256), ("directories", 1024), ("bots", 120)):
                values = settings[key]
                if (not isinstance(values, list) or len(values) > 32 or
                        any(not isinstance(value, str) or len(value) > limit or "\x00" in value for value in values)):
                    raise ValueError("Choose at most 32 origins, folders and bots.")
            try:
                origins = sorted({origin(value, origin_only=True) for value in settings["origins"]})
            except (ValueError, UnicodeError):
                raise ValueError("Use Chrome origins such as https://example.com, without paths.") from None
            paths = office.roots(settings["directories"])
            if len(paths) != len(set(settings["directories"])):
                raise ValueError("Choose existing local folders with absolute paths.")
            if any(settings[k] for k in ("files", "office", "uploads")) and not paths:
                raise ValueError("Choose folders before sharing files, Office documents or Chrome uploads.")
            # Coding agents (Claude Code, Codex, Cursor) work only inside the chosen
            # folders. An older app that does not send the switch keeps the saved
            # choice while folders remain.
            if settings.get("coding") is True and not paths:
                raise ValueError("Choose folders before sharing coding agents.")
            if settings.get("coding") is True and _CODING is None:
                raise ValueError("This Windows app was installed without coding agents. Update Cindro.")
            coding = settings.get("coding", config.get("lend_coding") is True if config else False) and bool(paths)
            if settings["office"] and not settings["real"]:
                raise ValueError("Office automation needs desktop control with local consent. Enable desktop control before sharing Office.")
            # Optional so older desktop apps still validate; "sites" is the original behavior.
            chrome_access = settings.get("chrome_access", "sites")
            if chrome_access not in CHROME_ACCESS_LEVELS:
                raise ValueError("Choose specific sites, full browser access or read-only Chrome access.")
            lend_chrome = bool(origins) or chrome_access != "sites"
            if (settings["uploads"] or settings["downloads"]) and not lend_chrome:
                raise ValueError("Choose Chrome origins before sharing uploads or downloads.")
            if (settings["uploads"] or settings["downloads"]) and chrome_access == "read":
                raise ValueError("Read-only Chrome access cannot upload or download files.")
            if not config:
                if not settings["enabled"]:
                    return {"enrolled": False, "enabled": False}
                import win32crypt
                key = Ed25519PrivateKey.generate()
                protected = win32crypt.CryptProtectData(key.private_bytes_raw(), "Cindro provider", None, None, None, 1)
                config = {"identity": base64.b64encode(protected).decode("ascii"),
                          "device_id": hashlib.sha256(key.public_key().public_bytes_raw()).hexdigest()[:16],
                          "core_fingerprint": fingerprint, "permission_revision": 0}
            if lend_chrome:
                target.mkdir(exist_ok=True)
                # Refresh bundled code on upgrades while retaining profile credentials.
                stage_extension(_extension_assets(engine), target)
            enabled = settings["enabled"]
            directories = sorted({str(folder) for folder in paths})
            config.update(core_url=url, owner_client=client_id, paused=not enabled,
                          lend_inventory=settings["inventory"], lend_real=settings["real"],
                          lend_chrome=lend_chrome, chrome_origins=origins, chrome_access=chrome_access,
                          lend_workspace=settings["files"], workspace_directories=directories,
                          lend_office=settings["office"], office_directories=directories,
                          lend_chrome_uploads=settings["uploads"], chrome_upload_directories=directories,
                          lend_chrome_downloads=settings["downloads"], bots=sorted(set(settings["bots"])),
                          lend_terminal=terminal, terminal_elevation=elevation,
                          lend_coding=coding, coding_directories=directories if coding else [],
                          setup_pending=True, setup_revision=config.get("setup_revision", config.get("permission_revision", 0)) + 1,
                          permission_revision=config.get("permission_revision", 0) + 1)
            _save_config(path, config)
            pending.unlink(missing_ok=True)
        # Rotate automatically through the same paired ownership proof; a
        # catalog-only refresh must preserve Core's current grants.
        due = (config and config.get("owner_client") == client_id and
               config.get("paused") is not True and time.time() - config.get("credential_created", time.time()) > 90 * 86400)
        if config and (due or (settings is not None and settings.get("rotate_key") is True)) and not rotating.exists():
            import win32crypt
            candidate = Ed25519PrivateKey.generate()
            protected = win32crypt.CryptProtectData(candidate.private_bytes_raw(), "Cindro provider", None, None, None, 1)
            _save_config(rotating, {"previous": config["identity"], "identity": base64.b64encode(protected).decode("ascii"),
                                    "device_id": config["device_id"]})
        if config and "ack_revision" in request:
            if request["ack_revision"] != config.get("permission_revision") or config.get("owner_client") != client_id:
                raise ValueError("Sharing changed while Core was saving it. Retry with the current choices.")
            stage = _read_config(rotating)
            if stage and stage.get("previous") == config["identity"]:
                config["identity"] = stage["identity"]
                config["credential_created"] = time.time()
                rotating.unlink()
            minimum = request.get("minimum_revision", 0)
            if type(minimum) is not int or not 0 <= minimum < 2**53:
                raise ValueError("Invalid saved sharing revision.")
            config["setup_revision"] = max(config.get("setup_revision", config.get("permission_revision", 0)), minimum)
            config.setdefault("credential_created", time.time())
            config.update(setup_pending=False, enrolled=True)
            _save_config(path, config)
        if config and not other_core and config.get("core_url") != url:
            config["core_url"] = url
            _save_config(path, config)
    if not config:
        return {"enrolled": False, "enabled": False}
    if "ack_revision" in request or config.get("enrolled", not config.get("setup_pending", False)):
        _start_enrolled_provider()
    stage = _read_config(rotating)
    rotation_pending = bool(stage and stage.get("previous") == config["identity"])
    result = {"enrolled": config.get("enrolled", not config.get("setup_pending", False)),
              "enabled": config.get("paused") is not True, "other_core": other_core,
              "reset_requested": request.get("reset") is True, "inventory": config.get("lend_inventory") is True,
              "real": config.get("lend_real") is True,
              "origins": config.get("chrome_origins", []) if config.get("lend_chrome") else [],
              "chrome": config.get("lend_chrome") is True, "chrome_access": access_level(config.get("chrome_access")),
              "files": config.get("lend_workspace") is True, "office": config.get("lend_office") is True,
              "uploads": config.get("lend_chrome_uploads") is True, "downloads": config.get("lend_chrome_downloads") is True,
              "terminal": config.get("lend_terminal") is True,
              "terminal_elevation": config.get("lend_terminal") is True and config.get("terminal_elevation") is True,
              "coding": config.get("lend_coding") is True and _CODING is not None, "coding_available": _CODING is not None,
              "directories": sorted(set(config.get("workspace_directories", []) + config.get("office_directories", []) +
                                        config.get("chrome_upload_directories", []) + config.get("coding_directories", []))),
              "bots": config.get("bots", []), "device_id": config["device_id"],
              "revision": config.get("permission_revision", 0), "setup_revision": config.get("setup_revision", config.get("permission_revision", 0)), "pending": config.get("setup_pending", False) or rotation_pending,
              "extension_path": str(target) if (target / "manifest.json").is_file() else ""}
    runtime = _read_config(path.parent / "status.json")
    fresh = time.time() - runtime.get("updated", 0) < 30
    result["chrome_connected"] = fresh and runtime.get("chrome_connected") is True
    result["chrome_state"] = runtime.get("chrome_state", "waiting") if fresh else "provider_offline"
    result["chrome_profile_pinned"] = chrome_pin.is_file()
    if request.get("reset") is True:
        if not other_core:
            result["registration"] = {"device_id": config["device_id"]}
            try:
                identity = _load_identity(config)
                result["registration"].update(public_key=base64.b64encode(identity.private_key.public_key().public_bytes_raw()).decode(),
                    proof=base64.b64encode(identity.private_key.sign(b"cindro-provider-owner-v1\0" + client_id.encode() + b"\0" + identity.device_id.encode())).decode())
            except Exception:
                pass  # a paired owner can withdraw even when this credential is damaged
        return result
    # The GUI forwards this only over its already authenticated Core channel.
    # Building a catalog here must not bind the running provider's Chrome port.
    if client_id and not other_core and "ack_revision" not in request and (result["pending"] or config.get("owner_client") == client_id):
        current = _load_identity(config)
        identity = _load_identity(config | stage) if rotation_pending else current
        async def catalog():
            provider = WindowsProvider(path, engine)
            report = await WindowsInventory.report(provider)
            report["environments"].extend([await provider.real.report(), await provider.chrome.report(start_bridge=False),
                                           provider.workspace.report(), provider.terminal.report(),
                                           *provider.coding_reports()])
            return report
        environments = {"windows_inventory": "ask" if result["inventory"] else "off",
                        "windows_real": "ask" if result["real"] else "off",
                        "windows_chrome": "ask" if result["chrome"] else "off",
                        "windows_workspace": "ask" if result["files"] else "off",
                        "windows_terminal": "ask" if result["terminal"] else "off"}
        if result["coding"]:
            # Listed only while lent, exactly like the catalog: a Core without
            # coding workers never sees the unknown environment.
            environments["coding"] = "ask"
        result["registration"] = {"device_id": identity.device_id,
            "public_key": base64.b64encode(identity.private_key.public_key().public_bytes_raw()).decode(),
            "proof": base64.b64encode(identity.private_key.sign(b"cindro-provider-owner-v1\0" + client_id.encode() + b"\0" + identity.device_id.encode())).decode(),
            "report": asyncio.run(catalog()), "setup_revision": result["setup_revision"], "sync_only": not config.get("setup_pending", False), "enabled": result["enabled"],
            "environments": environments, "directories": result["directories"], "bots": result["bots"]}
        if rotation_pending:
            message = b"cindro-provider-owner-v1\0" + client_id.encode() + b"\0" + identity.device_id.encode()
            result["registration"]["rotation"] = base64.b64encode(current.private_key.sign(message + identity.private_key.public_key().public_bytes_raw())).decode()
    return result


def main(argv: list[str]) -> None:
    if sys.platform != "win32":
        raise RuntimeError("The Windows device provider requires Windows")
    import msvcrt
    import win32crypt

    parser = argparse.ArgumentParser(prog="jarvis-engine --device-provider")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--enroll", action="store_true")
    mode.add_argument("--desktop-setup", action="store_true", help=argparse.SUPPRESS)
    mode.add_argument("--pause", action="store_true")
    mode.add_argument("--resume", action="store_true")
    mode.add_argument("--rotate", action="store_true", help="Replace the Windows provider key using a Core rotation code")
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
    mode.add_argument("--enable-terminal", action="store_true", help="Lend PowerShell, CMD and installed shells")
    mode.add_argument("--disable-terminal", action="store_true", help="Stop Windows terminal lending")
    mode.add_argument("--enable-coding", nargs="+", metavar="FOLDER",
                      help="Lend Claude Code, Codex and Cursor in exact folders (the paired app then syncs the catalog)")
    mode.add_argument("--disable-coding", action="store_true", help="Stop lending coding agents")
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
    engine = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else None
    path = root / "provider.json"
    pending = root / "provider-rotation.json"
    enrolling = root / "provider-enrollment.json"
    if options.desktop_setup:
        try:
            raw = sys.stdin.buffer.read(16385)
            if len(raw) > 16384:
                raise ValueError("Windows lending setup input is too large.")
            reply = _desktop_setup(path, enrolling, engine, json.loads(raw))
        except ValueError as exc:
            reply = {"error": str(exc) if type(exc) is ValueError else "Invalid Windows lending setup input."}
        except Exception:
            reply = {"error": "Windows could not save or verify its provider setup."}
        print(json.dumps(reply))
        return
    if options.enroll:
        staged = _read_config(enrolling)
        if staged:
            url, fingerprint = staged["core_url"], staged["core_fingerprint"]
        else:
            if path.exists():
                raise SystemExit("This Windows provider is already enrolled.")
            url = input("Core device WebSocket URL: ").strip()
            fingerprint = input("Core pairing fingerprint: ").strip().lower()
        def prompt():
            name = input("Device name: ").strip() or _windows_name()
            return getpass("Provider pairing code: "), name
        try:
            config = _enroll_windows(path, enrolling, url, fingerprint, prompt)
        except ValueError as exc:
            raise SystemExit(str(exc)) from None
        _start_enrolled_provider()
        print(f"Windows inventory provider enrolled as {config['device_id']}.")
        return
    if options.forget:
        with _config_lock(path):
            path.unlink(missing_ok=True)
            pending.unlink(missing_ok=True)
            enrolling.unlink(missing_ok=True)
            (root / "chrome-profile.json").unlink(missing_ok=True)
        return
    if not path.is_file():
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
    if (options.pause or options.resume or options.enable_real or
            options.disable_real or options.enable_chrome or options.disable_chrome or options.enable_office or options.disable_office or
            options.enable_chrome_uploads or options.disable_chrome_uploads or options.enable_chrome_downloads or options.disable_chrome_downloads or
            options.enable_files or options.disable_files or options.enable_terminal or options.disable_terminal or
            options.enable_coding or options.disable_coding):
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
        elif options.enable_terminal or options.disable_terminal:
            category, enabled = "lend_terminal", options.enable_terminal
        elif options.enable_coding or options.disable_coding:
            if options.enable_coding and _CODING is None:
                parser.error("This engine was built without coding agents (cindro_coding)")
            category, enabled = "lend_coding", bool(options.enable_coding)
        else:
            category, enabled = "lend_office", bool(options.enable_office)
        changes = {category: enabled}
        folders = options.enable_office or options.enable_chrome_uploads or options.enable_files or options.enable_coding
        if folders:
            paths = office.roots(folders)
            if len(paths) != len(folders):
                parser.error("Specify existing local folders with canonical absolute paths")
            key = {"lend_office": "office_directories", "lend_chrome_uploads": "chrome_upload_directories",
                   "lend_workspace": "workspace_directories", "lend_coding": "coding_directories"}[category]
            changes[key] = sorted({str(directory) for directory in paths})
        if options.enable_chrome:
            try:
                changes["chrome_origins"] = sorted({origin(value, origin_only=True) for value in options.enable_chrome})
            except (ValueError, UnicodeError) as exc:
                parser.error(str(exc))
            target = root / "chrome-extension"
            target.mkdir(exist_ok=True)
            stage_extension(_extension_assets(engine), target)
            print(f"Load Cindro \u2014 Personal Browser into one profile from {target}, then open its toolbar menu and select Connect this profile.")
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

        terminal = _terminal(path, reconcile=True)
        coding = _coding(path)

        async def run_connection(current: dict) -> bool:
            identity = _load_identity(current)
            device = WindowsProvider(path, engine, terminal, coding)
            runner = asyncio.create_task(serve(current["core_url"], identity, device, journal))
            try:
                while not runner.done():
                    await asyncio.sleep(1)
                    updated = device._config()
                    if not updated:
                        return False
                    if (updated.get("identity") != current["identity"] or updated.get("core_url") != current["core_url"]):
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
                if coding is not None:
                    await coding.shutdown()  # end the CLI processes this provider started

        try:
            asyncio.run(run())
        finally:
            terminal.close()
            journal.close()
