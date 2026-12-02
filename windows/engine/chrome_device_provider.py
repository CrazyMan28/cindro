"""Device-local broker for an explicitly enrolled Windows Chrome profile."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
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
from computer_use_mcp.device_provider import OperationUncertain

from real_desktop_provider import WindowsRealDesktop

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
browser_screenshot browser_accessibility_snapshot browser_dialog_status browser_dialog_respond browser_console browser_cdp
""".split()) | _VISUAL_ACTIONS
_ELEMENT_ACTIONS = {"browser_click", "browser_type", "browser_select"}
_READ_CDP = {"Page.getLayoutMetrics", "Page.getFrameTree"}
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


def stage_extension(source: Path, target: Path) -> None:
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    for name in ("content.js", "managed.js", "page_tools.js", "paired.html", "paired.js", "sw.js", "visual.js"):
        shutil.copyfile(source / name, target / name)
    manifest.update(name="Cindro Paired Chrome", key=_EXTENSION_KEY)
    manifest.pop("options_page", None)
    manifest["action"]["default_popup"] = "paired.html"
    _write(target / "manifest.json", manifest)


class ChromeChannel:
    def __init__(self, root: Path):
        self.root = root
        self.token = secrets.token_hex(32)
        self.instance = ""

    def extension_origin(self) -> str:
        digest = hashlib.sha256(base64.b64decode(_EXTENSION_KEY)).hexdigest()[:32]
        return "chrome-extension://" + digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))

    def accepts_token(self, token: str) -> bool:
        return hmac.compare_digest(token.encode(), self.token.encode())

    def accepts_hello(self, hello: dict) -> bool:
        profile = hello.get("profileId") if isinstance(hello, dict) else None
        if not isinstance(profile, str) or not re.fullmatch(r"[a-f0-9-]{36}", profile):
            return False
        pin = self.root / "chrome-profile.json"
        if pin.exists():
            if json.loads(pin.read_text(encoding="utf-8")) != profile:
                return False
        else:
            _write(pin, profile)
        self.instance = secrets.token_hex(16)
        return True


class WindowsChrome:
    def __init__(self, root: Path, source: Path, policy, allowed_origins, *, desktop=None):
        self.root = root
        self.target = root / "chrome-extension"
        self.source = source
        self.policy = policy
        self.origins = allowed_origins
        self.authority = WindowsRealDesktop(policy, desktop=desktop, label="the enrolled Chrome profile")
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

    def _start_server(self):
        if self.server_task is not None:
            return
        self.target.mkdir(exist_ok=True, parents=True)
        stage_extension(self.source, self.target)
        app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)
        app.websocket("/ws/extension")(bridge.handle)
        bridge.paired_channel = self.channel
        service = uvicorn.Server(uvicorn.Config(app, access_log=False, log_config=None,
                                                ws_max_size=2_000_000, lifespan="off"))
        sock = socket.socket()
        try:
            sock.bind(("127.0.0.1", 0))
            _write(self.target / "sessions.json", [{"port": sock.getsockname()[1], "token": self.channel.token}])
        except BaseException:
            sock.close()
            raise
        self.server = service
        self.server_task = asyncio.create_task(service.serve(sockets=[sock]))
        self.ping_task = asyncio.create_task(bridge.ping_loop())

    async def _stop_server(self):
        if self.server_task is None:
            return
        try:
            await self._pause()
        except OperationUncertain:
            pass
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

    async def report(self) -> dict:
        enabled, revision = self.policy()
        installed = (self.source / "manifest.json").is_file()
        async with self.server_lock:
            try:
                if self.server_task is not None and (not enabled or not installed or self.server_task.done()):
                    await self._stop_server()
                if enabled and installed:
                    self._start_server()
            except (OSError, ValueError):
                installed = False
        available = enabled and installed and bridge.ready and self.authority.desktop.available()
        names = _ACCOUNT_ACTIONS | _DOCUMENT_ACTIONS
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
            if handler.name == "browser_click":
                properties.pop("trusted", None)
            if handler.name == "browser_type":
                properties.pop("submit", None)
            if handler.name in {"browser_tab_new", "browser_window_new"}:
                properties["url"] = {"type": "string", "maxLength": 4000}
                required.append("url")
            if handler.name == "browser_window_new":
                properties["instance"] = {"type": "string"}
                required.append("instance")
            if handler.name == "browser_cdp":
                properties["method"] = {"type": "string", "enum": sorted(_READ_CDP)}
                properties.pop("params_json", None)
            schema.update(properties=properties, required=required, additionalProperties=False)
            tools.append(self._describe(handler.name, handler.description, schema, available))
        for name, description, properties in [
            ("browser_lend_begin", "Request local consent to use the enrolled Windows Chrome profile.", {}),
            ("browser_lend_end", "Return the Chrome profile to the user and release browser input.", {}),
            ("browser_bind_tab", "Identify the exact Chrome document for a subsequent signed operation.",
             {"tab_id": {"type": "integer"}, "tool": {"type": "string", "enum": sorted(_ELEMENT_ACTIONS)},
              "ref": {"type": "string"}, "selector": {"type": "string"}}),
        ]:
            schema = {"type": "object", "properties": properties, "additionalProperties": False}
            if properties:
                schema["required"] = ["tab_id"]
            tools.append(self._describe(name, description, schema, available))
        return {"id": ENVIRONMENT, "type": "real", "permission_revision": revision, "tools": tools}

    @staticmethod
    def _describe(name, description, schema, available):
        return {"name": name, "description": description or name, "schemaVersion": 1, "inputSchema": schema,
                "outputSchema": {"type": "object"}, "available": available,
                "dependencies": ["Connected Cindro Paired Chrome extension"],
                "constraints": ["Paired Chrome profile", "Laptop consent and locally approved origins"]}

    def _allowed(self, url: str) -> bool:
        try:
            return origin(url) in self.origins()
        except (ValueError, UnicodeError):
            return False

    async def _watch(self, lease):
        try:
            while self.authority._valid(lease) and bridge.ready and self.channel.instance == self.owner_instance:
                await asyncio.sleep(0.05)
        finally:
            lease.revoked.set()
            await self._pause()

    async def _pause(self):
        self.owner_instance = ""
        self.inspections.clear()
        if bridge.connected:
            try:
                await self._control(True)
            except Exception:
                await bridge.disconnect()
                raise OperationUncertain("Chrome did not confirm that input stopped") from None

    @staticmethod
    async def _control(held: bool) -> None:
        result = await bridge.send_command("control.user", {"held": held}, timeout=3, bind_context=False)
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
            result = await self.authority._begin(auth)
            lease = self.authority.lease
            try:
                if instance != self.channel.instance or not bridge.ready or not self.authority._valid(lease):
                    raise PermissionError("The enrolled Chrome connection changed during consent")
                await self._control(False)
                if instance != self.channel.instance or not self.authority._valid(lease):
                    raise PermissionError("Chrome lending expired during consent")
                self.owner_instance = instance
                self.watcher = asyncio.create_task(self._watch(lease))
                self.watcher.add_done_callback(lambda task: task.exception() if not task.cancelled() else None)
                return result
            except BaseException:
                lease.revoked.set()
                await self._pause()
                raise
        lease = self.authority.lease
        if lease is None or lease.owner != self.authority._owner(auth):
            raise PermissionError("This task does not own the Chrome lease")
        if name == "browser_lend_end" and not args:
            lease.revoked.set()
            if self.watcher is not None:
                await asyncio.shield(self.watcher)
            return {"state": "released"}

        def permit():
            if (not self.authority._valid(lease) or not bridge.ready or self.owner_instance != self.channel.instance or
                    int(time.time() * 1000) >= auth["operation_expires"]):
                raise PermissionError("Chrome consent, connection or authorization expired")

        permit()
        if name == "browser_bind_tab":
            return await self._bind(args, permit)
        if name not in _ACCOUNT_ACTIONS | _DOCUMENT_ACTIONS:
            raise ValueError("The enrolled Chrome profile does not provide this operation")
        if name == "browser_status" and not args:
            return {"state": "ready", "instance": self.owner_instance}
        if name in {"browser_tabs", "browser_windows"} and not args:
            return await self._inventory(name, permit)
        if name == "browser_window_new" and args.pop("instance", None) != self.owner_instance:
            raise PermissionError("Bind the new window to the current Chrome instance")
        scope = args.pop("scope", None)
        if name in _DOCUMENT_ACTIONS:
            self._check_scope(scope, name)
            scope = dict(scope, same_origin_frames=name in _VISUAL_ACTIONS | {
                "browser_screenshot", "browser_accessibility_snapshot", "browser_snapshot", "browser_console", "browser_cdp"})
            if "tab_id" in args:
                raise ValueError("Use the signed tab scope")
            if name != "browser_tab_new":
                args["tab_id"] = scope["tab_id"]
            if name == "browser_click" and "trusted" in args:
                raise PermissionError("Use a semantic click in the paired profile")
            if name == "browser_type" and "submit" in args:
                raise PermissionError("Use a separately authorized semantic click to submit a form")
            if name == "browser_cdp" and (args.get("method") not in _READ_CDP or "params_json" in args):
                raise PermissionError("The paired Chrome profile allows only the listed read-only CDP methods")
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
