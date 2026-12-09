"""Device-local broker for an explicitly enrolled Windows Chrome profile."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import mimetypes
from pathlib import Path
import re
import secrets
import shutil
import socket
import time
from urllib.parse import urlsplit

from fastapi import FastAPI
from mcp.server.fastmcp import FastMCP, Image
import uvicorn

from computer_use_mcp import tools_browser
from computer_use_mcp.browser_bridge import bridge, paired_browser_scope
from computer_use_mcp.device_provider import OperationRefused, OperationUncertain

from real_desktop_provider import WindowsRealDesktop
from office_device_tools import roots, shared_roots
from windows_workspace_files import SNAPSHOT_LIMIT, document_snapshot

ENVIRONMENT = "windows_chrome"
_EXTENSION_KEY = (
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3tW8k+l3gWY9q6R+URYCdFNuQNpBiKYOflPQbVm177nAYV/C6mIqt8RDMIQrQOnq68d7xyxgB0kX/Dm/"
    "ctnVx1dEeNnMp7/E02m/YOT7AGh6SqZWM1Pgk4OhS9iyLYTFyKuqrLPO3WU71xLWg0zmYgk1LkOAq7imn733o264XO1K2VESsCYCbE1TmduOyYF6K8q1y"
    "Px3p7pVFsOGV/A+6ISSg0eQCi0n/FA3Mnh53uh8fb0c0kDJqJV3C1pGtGhvPzndCN9lar0N+Knc16JGh1AKepqdynCP6mpRbQ50BX+4KCxbzVm4WuDQEi"
    "AWpnKqu/p5XlluYj19XaE7dv9htQIDAQAB"
)
_ACCOUNT_ACTIONS = {"browser_status", "browser_tabs", "browser_windows", "browser_window_new"}
_VISUAL_ACTIONS = tools_browser.VISUAL_INPUT_TOOLS | {"browser_visual_inspect"}
_DOCUMENT_ACTIONS = set("""
browser_tab_new browser_tab_activate browser_tab_close browser_navigate browser_reload browser_wait browser_history
browser_snapshot browser_click browser_type browser_select browser_scroll
browser_screenshot browser_accessibility_snapshot browser_dialog_status browser_dialog_respond browser_console browser_cdp browser_eval
""".split()) | _VISUAL_ACTIONS
_ELEMENT_ACTIONS = {"browser_click", "browser_type", "browser_select", "browser_upload"}
_TRANSFER_ACTIONS = {"browser_download", "browser_downloads", "browser_upload", "browser_upload_file"}
_READ_CDP = {"Page.getLayoutMetrics", "Page.getFrameTree"}
# "full" access reuses the AI browser's CDP allowlist plus network inspection.
_FULL_CDP = set(tools_browser.MANAGED_CDP_METHODS) | {
    "Network.enable", "Network.disable", "Network.getResponseBody", "Runtime.disable", "DOM.enable"}
ACCESS_LEVELS = ("sites", "full", "read")
# "read" lends observation, navigation and tab management, never page input.
_READ_ACTIONS = _ACCOUNT_ACTIONS | {
    "browser_tab_new", "browser_tab_activate", "browser_tab_close", "browser_navigate", "browser_reload",
    "browser_wait", "browser_history", "browser_snapshot", "browser_scroll", "browser_screenshot",
    "browser_accessibility_snapshot", "browser_dialog_status", "browser_console", "browser_visual_inspect",
    "browser_lend_begin", "browser_lend_end", "browser_bind_tab"}
_EVAL_LIMIT = {"sites": 600, "read": 600, "full": 20000}
PERSONAL_BROWSER_NAME = "Cindro \u2014 Personal Browser"
BROWSER_IDENTITY = "personal_chrome"
_SCOPE = {"type": "object", "additionalProperties": False,
          "properties": {key: {"type": kind} for key, kind in {
              "instance": "string", "tab_id": "integer", "window_id": "integer", "origin": "string",
              "document_id": "string", "target_fingerprint": "string"}.items()},
          "required": ["instance", "tab_id", "window_id", "origin", "document_id"]}


def origin(value: str, *, origin_only=False) -> str:
    if not isinstance(value, str) or len(value) > 4000 or any(ord(char) <= 32 or char == "\\" for char in value):
        raise ValueError("Use a valid Web URL")
    parsed = urlsplit(value)
    if (parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username is not None or
            (origin_only and (parsed.path not in ("", "/") or parsed.query or parsed.fragment))):
        raise ValueError("Use an HTTP(S) URL without embedded credentials")
    host = parsed.hostname.encode("idna").decode("ascii").lower()
    if ":" in host:
        host = f"[{host}]"
    port = parsed.port
    suffix = "" if port in (None, {"http": 80, "https": 443}[parsed.scheme]) else f":{port}"
    return f"{parsed.scheme}://{host}{suffix}"


def _write(path: Path, value) -> None:
    temporary = path.with_suffix(".new")
    temporary.write_text(json.dumps(value), encoding="utf-8")
    temporary.replace(path)


_STAGED_FILES = ("content.js", "managed.js", "page_tools.js", "paired.html", "paired.js", "sw.js", "visual.js")


def access_level(value) -> str:
    return value if value in ACCESS_LEVELS else "sites"


def extension_version(source: Path) -> str:
    """A Chrome manifest version derived from the bundled extension contents.

    It changes whenever Cindro ships different extension code, so the bridge
    can tell a profile still running the previous code to reload itself.
    """
    digest = hashlib.sha256(_EXTENSION_KEY.encode())
    for name in ("manifest.json", *_STAGED_FILES):
        digest.update(name.encode() + b"\0" + (source / name).read_bytes() + b"\0")
    value = digest.hexdigest()
    # Chrome accepts up to four dot-separated integers in 0..65535.
    return "1." + ".".join(str(int(value[start:start + 4], 16)) for start in (0, 4, 8))


def stage_extension(source: Path, target: Path) -> str:
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    version = extension_version(source)
    for name in _STAGED_FILES:
        shutil.copyfile(source / name, target / name)
    manifest.update(name=PERSONAL_BROWSER_NAME, version=version, key=_EXTENSION_KEY)
    manifest.pop("options_page", None)
    manifest["permissions"].append("declarativeNetRequestWithHostAccess")
    for script in manifest["content_scripts"]:
        script["all_frames"] = True
    manifest["action"]["default_popup"] = "paired.html"
    manifest["action"]["default_title"] = PERSONAL_BROWSER_NAME
    _write(target / "manifest.json", manifest)
    return version


class ChromeChannel:
    def __init__(self, root: Path, version: str = ""):
        self.root = root
        self.token = secrets.token_hex(32)
        self.instance = ""
        self.version = version
        # Why the last hello was refused, for the extension close reason and the app status.
        self.rejection = ""
        self.rejected_at = 0.0

    def extension_origin(self) -> str:
        digest = hashlib.sha256(base64.b64decode(_EXTENSION_KEY)).hexdigest()[:32]
        return "chrome-extension://" + digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))

    def accepts_token(self, token: str) -> bool:
        return hmac.compare_digest(token.encode(), self.token.encode())

    def accepts_hello(self, hello: dict) -> bool:
        if not isinstance(hello, dict):
            return False
        profile = hello.get("profileId")
        if hello.get("pairedSecurity") != 1 or not isinstance(profile, str) or not re.fullmatch(r"[a-f0-9-]{36}", profile):
            return self._reject("invalid_hello")
        # Older code must reload before it may pin or keep a profile.
        if self.version and hello.get("extVersion") != self.version:
            return self._reject("version_mismatch")
        pin = self.root / "chrome-profile.json"
        if pin.exists():
            if json.loads(pin.read_text(encoding="utf-8")) != profile:
                return self._reject("profile_mismatch")
        else:
            _write(pin, profile)
        self.instance = secrets.token_hex(16)
        self.rejection = ""
        return True

    def _reject(self, reason: str) -> bool:
        self.rejection = reason
        self.rejected_at = time.time()
        return False

    def profile_pinned(self) -> bool:
        return (self.root / "chrome-profile.json").is_file()


class WindowsChrome:
    def __init__(self, root: Path, source: Path, policy, allowed_origins, *, desktop=None,
                 uploads=None, downloads=None, access=None):
        self.root = root
        self.target = root / "chrome-extension"
        self.source = source
        self.policy = policy
        self.origins = allowed_origins
        self.access = lambda: access_level(access() if access else "sites")
        self.lease_access = "sites"
        self.uploads = uploads or (lambda: ())
        self.downloads = downloads or (lambda: False)
        self.authority = WindowsRealDesktop(policy, desktop=desktop, label="the enrolled Chrome profile", external_handoff=True)
        self.channel = ChromeChannel(root)
        self.registry = FastMCP("cindro-windows-chrome")
        tools_browser.register(self.registry)
        self.server = None
        self.server_task = None
        self.ping_task = None
        self.server_lock = asyncio.Lock()
        self.watcher = None
        self.owner_instance = ""
        self.inspections: dict[int, tuple[str, str]] = {}
        self.download_receipts: dict[str, tuple[int, str]] = {}

    def _start_server(self):
        if self.server_task is not None:
            return
        self.target.mkdir(exist_ok=True, parents=True)
        self.channel.version = stage_extension(self.source, self.target)
        app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)
        app.websocket("/ws/extension")(bridge.handle)
        bridge.paired_channel = self.channel
        service = uvicorn.Server(uvicorn.Config(app, access_log=False, log_config=None,
                                                ws_max_size=2_000_000, lifespan="off"))
        sock = socket.socket()
        try:
            sock.bind(("127.0.0.1", 0))
            _write(self.target / "sessions.json", [{"port": sock.getsockname()[1], "token": self.channel.token,
                                                    "version": self.channel.version}])
        except BaseException:
            sock.close()
            raise
        self.server = service
        self.server_task = asyncio.create_task(service.serve(sockets=[sock]))
        self.ping_task = asyncio.create_task(bridge.ping_loop())

    async def _stop_server(self):
        if self.server_task is None:
            return
        lease = self.authority.lease
        if lease is not None and lease.ready.is_set() and not lease.external_released.is_set():
            lease.revoked.set()
            await asyncio.to_thread(lease.external_released.wait, 4)
        self.server.should_exit = True
        self.ping_task.cancel()
        try:
            await asyncio.wait_for(asyncio.shield(self.server_task), timeout=4)
        except Exception:
            self.server_task.cancel()
        finally:
            await asyncio.gather(self.server_task, self.ping_task, return_exceptions=True)
            self.server_task = self.ping_task = self.server = None
            self.channel = ChromeChannel(self.root)
            (self.target / "sessions.json").unlink(missing_ok=True)

    def state(self) -> str:
        """The local connection fact the desktop app shows: verified hello + ready, or why not."""
        if bridge.ready:
            return "connected"
        if self.channel.rejection and time.time() - self.channel.rejected_at < 10:
            return self.channel.rejection
        return "handshake" if bridge.connected else "waiting"

    async def report(self, *, start_bridge: bool = True) -> dict:
        enabled, revision = self.policy()
        access = self.access()
        installed = (self.source / "manifest.json").is_file()
        async with self.server_lock:
            try:
                if self.server_task is not None and (not enabled or not installed or self.server_task.done()):
                    await self._stop_server()
                if enabled and installed and start_bridge:
                    self._start_server()
            except (OSError, ValueError):
                installed = False
        available = enabled and installed and bridge.ready and self.authority.desktop.available()
        names = _ACCOUNT_ACTIONS | _DOCUMENT_ACTIONS
        usable = (lambda name: name in _READ_ACTIONS) if access == "read" else (lambda name: True)
        tools = []
        for handler in await self.registry.list_tools():
            if handler.name not in names:
                continue
            schema = dict(handler.inputSchema)
            properties = dict(schema.get("properties", {}))
            required = list(schema.get("required", []))
            if handler.name in _DOCUMENT_ACTIONS:
                properties.pop("tab_id", None)
                required = [name for name in required if name != "tab_id"]
                properties["scope"] = _SCOPE
                required.append("scope")
            if handler.name == "browser_click" and access != "full":
                properties.pop("trusted", None)
            if handler.name == "browser_type" and access != "full":
                properties.pop("submit", None)
            if handler.name in {"browser_tab_new", "browser_window_new"}:
                properties["url"] = {"type": "string", "maxLength": 4000}
                required.append("url")
            if handler.name == "browser_window_new":
                properties["instance"] = {"type": "string"}
                required.append("instance")
            if handler.name == "browser_cdp":
                properties["method"] = {"type": "string", "enum": sorted(_FULL_CDP if access == "full" else _READ_CDP)}
                if access != "full":
                    properties.pop("params_json", None)
            description = handler.description
            if handler.name == "browser_eval":
                properties["js"] = {"type": "string", "maxLength": _EVAL_LIMIT[access]}
                if access != "full":
                    description = ("Read document.title, document.readyState, document.documentElement.lang, "
                                   "window.innerWidth, window.innerHeight, or document.querySelectorAll(\"selector\").length. "
                                   "The paired browser does not run arbitrary scripts.")
            schema.update(properties=properties, required=required, additionalProperties=False)
            tools.append(self._describe(handler.name, description, schema, available and usable(handler.name), access))
        for name, description, properties in [
            ("browser_lend_begin", "Request local consent to use the enrolled Windows Chrome profile.", {}),
            ("browser_lend_end", "Return the Chrome profile to the user and release browser input.", {}),
            ("browser_bind_tab", "Identify the exact Chrome document for a subsequent signed operation.",
             {"tab_id": {"type": "integer"}} if access == "read" else
             {"tab_id": {"type": "integer"}, "tool": {"type": "string", "enum": sorted(_ELEMENT_ACTIONS)},
              "ref": {"type": "string"}, "selector": {"type": "string"}}),
        ]:
            schema = {"type": "object", "properties": properties, "additionalProperties": False}
            if properties:
                schema["required"] = ["tab_id"]
            tools.append(self._describe(name, description, schema, available, access))
        tools.extend(self._transfer_catalog(available and access != "read", access))
        return {"id": ENVIRONMENT, "type": "real", "permission_revision": revision, "access": access, "tools": tools}

    def _transfer_catalog(self, available, access="sites"):
        text = {"type": "string"}
        file = {"type": "object", "additionalProperties": False, "required": ["path", "sha256", "bytes"],
                "properties": {"path": text, "sha256": {"type": "string", "pattern": "^[a-f0-9]{64}$"},
                               "bytes": {"type": "integer", "minimum": 0, "maximum": SNAPSHOT_LIMIT}}}
        tools = []
        for name, description, fields in (
            ("browser_download", "Download a bounded same-origin file without browser credentials into the profile's Cindro Downloads folder.",
             {"scope": _SCOPE, "url": text, "filename": text}),
            ("browser_downloads", "Check a download started by this Chrome lease.", {"receipt": text}),
            ("browser_upload_file", "Inspect the size and digest of an approved document before authorizing its upload.", {"path": text}),
            ("browser_upload", "Select exact approved documents on the bound file input. The site may submit the files.",
             {"scope": _SCOPE, "files": {"type": "array", "items": file, "minItems": 1, "maxItems": 4}, "selector": text}),
        ):
            upload = name.startswith("browser_upload")
            enabled = bool(self.uploads()) if upload else self.downloads()
            descriptor = self._describe(name, description,
                {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False},
                available and enabled, access)
            if upload:
                descriptor["permissions"] = ["workspace.files"]
            tools.append(descriptor)
        return tools

    _CONSTRAINTS = {"sites": "Laptop consent and locally approved origins",
                    "full": "Laptop consent; full browser access to any web origin",
                    "read": "Laptop consent; read-only access to any web origin"}

    @classmethod
    def _describe(cls, name, description, schema, available, access="sites"):
        return {"name": name, "description": description or name, "schemaVersion": 1, "inputSchema": schema,
                "outputSchema": {"type": "object"}, "available": available,
                "dependencies": [f"Connected {PERSONAL_BROWSER_NAME} extension"],
                "constraints": ["Paired Chrome profile", cls._CONSTRAINTS[access]]}

    def _allowed(self, url: str) -> bool:
        try:
            value = origin(url)
        except (ValueError, UnicodeError):
            return False
        # Full and read-only access lend any HTTP(S) origin; origin() already
        # refuses browser-internal, file, extension and credential-bearing URLs.
        return self.access() != "sites" or value in self.origins()

    async def _watch(self, lease):
        try:
            while self.authority._valid(lease) and bridge.ready and self.channel.instance == self.owner_instance:
                await asyncio.sleep(0.05)
        finally:
            lease.revoked.set()
            await self._pause(lease)

    async def _pause(self, lease):
        self.owner_instance = ""
        self.inspections.clear()
        self.download_receipts.clear()
        while True:
            if bridge.connected:
                try:
                    await self._control(True)
                except (RuntimeError, TimeoutError):
                    await bridge.disconnect()
                else:
                    lease.external_released.set()
                    return
            await asyncio.sleep(0.25)

    def _track_handback(self, lease):
        self.watcher = asyncio.create_task(self._pause(lease))
        self.watcher.add_done_callback(lambda task: task.exception() if not task.cancelled() else None)

    @staticmethod
    async def _control(held: bool, access: str = "sites") -> None:
        params = {"held": held} if held else {"held": held, "access": access}
        result = await bridge.send_command("control.user", params, timeout=3, bind_context=False)
        if result != {"user_control": held, "quiescent": True}:
            raise RuntimeError("Chrome did not confirm control")

    async def invoke(self, auth: dict, progress) -> dict:
        call = auth["args"]
        revision = call["local_permission_revision"]
        if call["environment"] != ENVIRONMENT or self.policy() != (True, revision) or not bridge.ready:
            raise PermissionError("Lent Chrome is unavailable")
        name, args = call["tool"], dict(call["arguments"])
        if name == "browser_lend_begin" and not args:
            if self.watcher and not self.watcher.done():
                raise PermissionError("The previous browser authorization is still finalizing")
            instance = self.channel.instance
            self.lease_access = self.access()
            result = await self.authority._begin(auth)
            lease = self.authority.lease
            try:
                if instance != self.channel.instance or not bridge.ready or not self.authority._valid(lease):
                    raise PermissionError("The enrolled Chrome connection changed during consent")
                await self._control(False, self.lease_access)
                if instance != self.channel.instance or not self.authority._valid(lease):
                    raise PermissionError("Chrome lending expired during consent")
                self.owner_instance = instance
                self.watcher = asyncio.create_task(self._watch(lease))
                self.watcher.add_done_callback(lambda task: task.exception() if not task.cancelled() else None)
                return result
            except BaseException:
                lease.revoked.set()
                self._track_handback(lease)
                raise
        lease = self.authority.lease
        if lease is None or lease.owner != self.authority._owner(auth):
            raise OperationRefused("local_control_unavailable")
        if name == "browser_lend_end" and not args:
            lease.revoked.set()
            if not await asyncio.to_thread(lease.released.wait, 5):
                raise OperationUncertain("Windows has not confirmed browser hand-back")
            return {"state": "released"}

        def permit():
            if not self.authority._valid(lease):
                raise OperationRefused("local_control_unavailable")
            if (not bridge.ready or self.owner_instance != self.channel.instance or
                    int(time.time() * 1000) >= auth["operation_expires"] or self.access() != self.lease_access):
                raise PermissionError("Chrome consent, connection or authorization expired")

        permit()
        access = self.lease_access
        if access == "read" and (name not in _READ_ACTIONS or (name == "browser_bind_tab" and args.keys() - {"tab_id"})):
            raise PermissionError("Chrome is shared read-only on this computer")
        if name == "browser_bind_tab":
            return await self._bind(args, permit)
        if name in _TRANSFER_ACTIONS:
            return await self._transfer(name, args, call, permit)
        if name not in _ACCOUNT_ACTIONS | _DOCUMENT_ACTIONS:
            raise ValueError("The enrolled Chrome profile does not provide this operation")
        if name == "browser_status" and not args:
            return {"state": "ready", "instance": self.owner_instance, "browser_identity": BROWSER_IDENTITY,
                    "access": access}
        if name in {"browser_tabs", "browser_windows"} and not args:
            return await self._inventory(name, permit)
        if name == "browser_window_new" and args.pop("instance", None) != self.owner_instance:
            raise PermissionError("Bind the new window to the current Chrome instance")
        scope = args.pop("scope", None)
        if name in _DOCUMENT_ACTIONS:
            self._check_scope(scope, name)
            scope = dict(scope, same_origin_frames=access == "sites" and name in _VISUAL_ACTIONS | {
                "browser_screenshot", "browser_accessibility_snapshot", "browser_snapshot", "browser_console", "browser_cdp"})
            if "tab_id" in args:
                raise ValueError("Use the signed tab scope")
            if name != "browser_tab_new":
                args["tab_id"] = scope["tab_id"]
            if name == "browser_click" and "trusted" in args and access != "full":
                raise PermissionError("Use a semantic click in the paired profile")
            if name == "browser_type" and "submit" in args and access != "full":
                raise PermissionError("Use a separately authorized semantic click to submit a form")
            if name == "browser_cdp" and (
                    args.get("method") not in (_FULL_CDP if access == "full" else _READ_CDP) or
                    ("params_json" in args and access != "full")):
                raise PermissionError("The paired Chrome profile does not allow this CDP method")
            if name == "browser_eval" and (not isinstance(args.get("js"), str) or len(args["js"]) > _EVAL_LIMIT[access]):
                raise ValueError("Supply a supported expression")
            if name in _VISUAL_ACTIONS:
                self._check_visual(name, args, scope)
        if name in {"browser_navigate", "browser_window_new", "browser_tab_new"} and not self._allowed(args.get("url", "")):
            raise PermissionError("Supply an approved origin URL")
        handler = self.registry._tool_manager.get_tool(name)
        if handler is None or set(args) - handler.parameters["properties"].keys():
            raise ValueError("Unknown Chrome operation arguments")
        try:
            with paired_browser_scope(scope or {}, permit):
                result = await handler.run(args)
            permit()
            result = self._result(result)
            if name in _VISUAL_ACTIONS:
                capture = result.get("capture", {})
                if isinstance(capture.get("inspect_id"), str):
                    self.inspections[scope["tab_id"]] = (scope["document_id"], capture["inspect_id"])
            if name in {"browser_navigate", "browser_window_new", "browser_tab_new", "browser_reload"}:
                if "url" in result and not self._allowed(result["url"]):
                    raise PermissionError("Chrome navigated outside its approved origins")
            return result
        except Exception:
            raise OperationUncertain("Chrome did not confirm the authorized operation") from None

    def _check_scope(self, scope, name):
        if (not isinstance(scope, dict) or not set(_SCOPE["required"]) <= scope.keys() <= _SCOPE["properties"].keys() or
                scope["instance"] != self.owner_instance or type(scope["tab_id"]) is not int or
                type(scope["window_id"]) is not int or not isinstance(scope["document_id"], str) or
                not re.fullmatch(r"[a-fA-F0-9-]{16,64}", scope["document_id"]) or not self._allowed(scope["origin"])):
            raise PermissionError("Select the bound Chrome instance and approved document")
        fingerprint = scope.get("target_fingerprint")
        if name in _ELEMENT_ACTIONS and (not isinstance(fingerprint, str) or not re.fullmatch(r"[a-f0-9]{64}", fingerprint)):
            raise PermissionError("Bind the exact Chrome element before executing")
        if name not in _ELEMENT_ACTIONS and fingerprint is not None:
            raise PermissionError("Bind a document scope for this browser operation")

    async def _transfer(self, name, args, call, permit):
        if name.startswith("browser_upload"):
            shared = shared_roots(self.uploads(), roots(call.get("approved_directories")))
            if not shared:
                raise PermissionError("The local and Core upload folder grants do not overlap")
            if name == "browser_upload_file" and args.keys() == {"path"}:
                path, data, digest = await asyncio.to_thread(document_snapshot, args["path"], shared)
                permit()
                return {"path": str(path), "bytes": len(data), "sha256": digest}
            return await self._upload(args, shared, permit)
        if not self.downloads():
            raise PermissionError("Chrome downloads have not been enabled on the laptop")
        if name == "browser_downloads" and args.keys() == {"receipt"}:
            receipt = args["receipt"]
            item = self.download_receipts.get(receipt) if isinstance(receipt, str) else None
            if item is None:
                raise PermissionError("This Chrome lease does not own the download receipt")
            download_id, filename = item
            with paired_browser_scope({}, permit):
                results = await bridge.send_command("downloads.list", {"id": download_id}, timeout=5)
            result = results[0] if results else {"state": "unknown"}
            return {key: value for key, value in result.items() if key != "id"} | {
                "receipt": receipt, "requested_filename": filename}
        if name != "browser_download" or args.keys() != {"scope", "url", "filename"}:
            raise ValueError("Specify a document, exact URL and filename")
        scope, url, filename = args["scope"], args["url"], args["filename"]
        self._check_scope(scope, name)
        if origin(url) != scope["origin"]:
            raise PermissionError("Downloads must come from the current document origin")
        if (not isinstance(filename, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_. -]{0,95}", filename) or
                filename.rstrip(" .") != filename or Path(filename).is_reserved() or
                Path(filename).suffix.casefold() not in {".csv", ".gif", ".jpeg", ".jpg", ".json",
                    ".pdf", ".png", ".tsv", ".txt", ".webp"} or
                re.fullmatch(r"(?i)(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?", filename)):
            raise ValueError("Choose one regular filename for the Cindro Downloads folder")
        try:
            with paired_browser_scope(scope, permit):
                result = await bridge.send_command("downloads.start", {"url": url, "filename": "Cindro/" + filename}, timeout=15)
            receipt = secrets.token_hex(16)
            self.download_receipts[receipt] = (result["id"], filename)
            return {key: value for key, value in result.items() if key != "id"} | {
                "receipt": receipt, "requested_filename": filename}
        except (RuntimeError, PermissionError, TimeoutError):
            raise OperationUncertain("Chrome did not confirm the requested download") from None

    async def _upload(self, args, shared, permit):
        if args.keys() != {"scope", "files", "selector"}:
            raise ValueError("Specify documents and a bound Chrome file input")
        self._check_scope(args["scope"], "browser_upload")
        files, selector = args["files"], args["selector"]
        if not isinstance(files, list) or not 1 <= len(files) <= 4 or not isinstance(selector, str) or not 1 <= len(selector) <= 1000:
            raise ValueError("Specify up to four documents and an exact file input selector")
        payload, remaining = [], SNAPSHOT_LIMIT
        for item in files:
            if (not isinstance(item, dict) or item.keys() != {"path", "sha256", "bytes"} or
                    type(item["bytes"]) is not int or not 0 <= item["bytes"] <= remaining or
                    not isinstance(item["sha256"], str) or not re.fullmatch(r"[a-f0-9]{64}", item["sha256"])):
                raise ValueError("Each document needs its exact approved size and digest")
            permit()
            path, data, digest = await asyncio.to_thread(document_snapshot, item["path"], shared, remaining)
            if len(data) != item["bytes"] or not hmac.compare_digest(digest, item["sha256"]):
                raise PermissionError("The approved document changed before upload")
            remaining -= len(data)
            payload.append({"name": path.name, "type": mimetypes.guess_type(path.name)[0],
                            "base64": base64.b64encode(data).decode("ascii")})
        try:
            with paired_browser_scope(args["scope"], permit):
                return await bridge.send_command("page.upload", {"selector": selector, "files": payload}, timeout=10)
        except (RuntimeError, PermissionError, TimeoutError):
            raise OperationUncertain("Chrome could not confirm the file selection or site submission") from None

    def _check_visual(self, name, args, scope):
        saved = self.inspections.get(scope["tab_id"])
        if name == "browser_visual_inspect":
            if args.get("format", "png") != "png":
                raise ValueError("Paired browser captures use PNG")
            if (args.get("surface") or (args.get("region_x") is not None and args.get("region_space") != "viewport")):
                if saved is None or saved[0] != scope["document_id"]:
                    raise PermissionError("Inspect this Chrome document before using image coordinates")
            return
        if "x" in args or "x1" in args:
            coordinate_space = args.get("coord_space", "image")
            if (coordinate_space != "viewport" or args.get("inspect_id") is not None) and (
                    saved is None or saved != (scope["document_id"], args.get("inspect_id"))):
                raise PermissionError("Use the current Chrome inspection ID for image or surface coordinates")

    async def _bind(self, args, permit):
        tab = args.get("tab_id")
        if type(tab) is not int or args.keys() - {"tab_id", "tool", "ref", "selector"}:
            raise ValueError("Specify a Chrome tab")
        if "tool" in args and args["tool"] not in _ELEMENT_ACTIONS:
            raise ValueError("Choose a supported browser element action")
        document = await bridge.send_command("tabs.document", {"tabId": tab}, timeout=4, bind_context=False)
        permit()
        if not self._allowed(document.get("url", "")):
            raise PermissionError("Chrome document origin is outside its local grants")
        context = {"instance": self.owner_instance, "tab_id": document["id"], "window_id": document["windowId"],
                   "origin": origin(document["url"]), "document_id": document["documentId"]}
        if tool := args.get("tool"):
            with paired_browser_scope(context, permit):
                target = await bridge.send_command("page.context", {"tabId": tab, "tool": tool,
                    "arguments": {key: args[key] for key in ("ref", "selector") if key in args}}, timeout=4)
            context["target_fingerprint"] = target["target_fingerprint"]
        return context

    async def _inventory(self, name, permit):
        tabs = await bridge.send_command("tabs.list", timeout=4, bind_context=False)
        permit()
        rows = [tools_browser.redact_browser_result(row) for row in tabs if self._allowed(row.get("url", ""))]
        if name == "browser_windows":
            return {"windows": [{"windowId": value} for value in sorted({row["windowId"] for row in rows})]}
        return {"tabs": rows}

    @staticmethod
    def _result(result):
        if isinstance(result, list):
            if len(result) == 1 and isinstance(result[0], str):
                result = result[0]
            elif (len(result) == 2 and isinstance(result[0], Image) and isinstance(result[1], str) and
                  len(result[0].data) <= 980_000):
                return {"capture": json.loads(result[1]), "mcp_image": {"mimeType": "image/png",
                        "data": base64.b64encode(result[0].data).decode("ascii")}}
        value = json.loads(result) if isinstance(result, str) else result
        if not isinstance(value, dict) or value.get("error"):
            raise ValueError("Chrome did not verify the operation")
        return value

    async def cancel(self, auth) -> bool:
        await self.authority.cancel(auth)
        # Earlier browser events may already have taken effect.
        return False

    async def disconnected(self) -> None:
        await self.authority.disconnected()

    async def revoked(self, session_id: str) -> None:
        await self.authority.revoked(session_id)

    async def close(self) -> None:
        await self.disconnected()
        async with self.server_lock:
            await self._stop_server()
        if self.watcher is not None and not self.watcher.done():
            self.watcher.cancel()
            await asyncio.gather(self.watcher, return_exceptions=True)
