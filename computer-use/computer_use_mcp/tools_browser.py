"""Browser MCP tools, served by the Chrome extension over the WS bridge.

All tools are async: bridge futures resolve on the server's event loop.
tab_id is optional everywhere — the extension defaults to the active tab.
"""

import base64
import asyncio
import hashlib
import json
import mimetypes
import os
import re
import stat
import sys
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlsplit

from mcp.server.fastmcp import FastMCP, Image

from computer_use_mcp import managed_browser, tools_browser_visual
from computer_use_mcp.browser_bridge import bridge

MANAGED_CDP_METHODS = frozenset({
    "Page.captureScreenshot", "Page.getLayoutMetrics", "Page.reload", "Page.getFrameTree",
    "Runtime.evaluate", "Runtime.callFunctionOn", "Runtime.getProperties", "Runtime.releaseObject",
    "Runtime.enable", "DOM.getDocument", "DOM.querySelector", "DOM.querySelectorAll",
    "DOM.describeNode", "DOM.getBoxModel", "DOM.getOuterHTML", "DOM.resolveNode",
    "Input.dispatchMouseEvent", "Input.dispatchKeyEvent", "Input.insertText",
    "Accessibility.getFullAXTree", "Accessibility.getPartialAXTree", "Log.enable",
})


def validate_cdp_method(method: str) -> None:
    # Navigation, history and file uploads have scoped operations. Cookies,
    # browser targets and browser-wide configuration stay outside this escape hatch.
    if managed_browser.enabled() and method not in MANAGED_CDP_METHODS:
        raise PermissionError("This CDP method is unavailable in the AI browser; use the scoped browser tools")


def _err(exc: Exception) -> str:
    return json.dumps({"error": redact_browser_result(str(exc))})


def _j(result: Any) -> str:
    if result is None:
        raise RuntimeError("The browser extension returned no result")
    if isinstance(result, dict) and result.get("error"):
        raise RuntimeError(str(result["error"]))
    return json.dumps(redact_browser_result(result))


def redact_browser_result(value: Any) -> Any:
    """Withhold callback credentials in browser metadata and snapshot text.

    Core's internal context observation remains exact for authorization. OAuth
    codes and SAML assertions must not become ordinary model tool output.
    """
    from computer_use_mcp import policy

    if isinstance(value, str):
        value = re.sub(r"([?&](?:code|state|access_token|id_token|refresh_token|client_secret|"
                       r"password|assertion|SAMLResponse)=)[^&#\s\"']+",
                       r"\1[REDACTED]", value, flags=re.IGNORECASE)
        return policy.redact_text(value)
    if isinstance(value, dict):
        return {key: redact_browser_result(item) for key, item in value.items()}
    if isinstance(value, list):
        return [redact_browser_result(item) for item in value]
    return value


_NATIVE_POINTER = frozenset({"mouse_click", "mouse_drag", "mouse_click_ex", "mouse_drag_smooth",
                            "mouse_down", "mouse_up", "mouse_move", "mouse_hover", "scroll", "scroll_smooth"})
_NATIVE_DRAG = frozenset({"mouse_drag", "mouse_drag_smooth"})
NATIVE_INPUT_TOOLS = _NATIVE_POINTER | {"key_press", "key_down", "key_up", "type_text", "type_text_paced", "click_text"}
SEMANTIC_INPUT_TOOLS = frozenset({"ui_click", "ui_set_value", "ui_toggle", "ui_expand", "ui_select"})
VISUAL_INPUT_TOOLS = frozenset({"browser_click_xy", "browser_move_xy", "browser_drag_xy", "browser_scroll_xy",
    "browser_mouse_down", "browser_mouse_down_xy", "browser_mouse_move_xy", "browser_mouse_up", "browser_mouse_up_xy",
    "browser_key_press", "browser_type_trusted", "browser_input_release"})


def _native_window_context(tool: str, arguments: dict) -> tuple[dict, dict | None]:
    from computer_use_mcp import held_input, screen, session, windows

    point = None
    if tool in _NATIVE_POINTER:
        smooth = tool == "mouse_drag_smooth"
        start = ("from_x", "from_y") if smooth else ("x1", "y1") if tool == "mouse_drag" else ("x", "y")
        end = ("to_x", "to_y") if smooth else ("x2", "y2")
        space = arguments.get("coord_space", "desktop" if smooth else "image")
        x, y = (arguments.get(key) for key in start)
        if (x is None) != (y is None):
            raise ValueError("Supply both pointer coordinates")
        if x is not None and y is not None:
            x, y = screen.map_to_desktop(x, y, space, "agent")
            point = {"x": x, "y": y, "desktop": True}
            if tool in _NATIVE_DRAG:
                end_x, end_y = screen.map_to_desktop(arguments[end[0]], arguments[end[1]], space, "agent")
                if (end_x, end_y) != (x, y):
                    point["end_point"] = {"x": end_x, "y": end_y, "desktop": True}
        elif tool in {"mouse_click_ex", "mouse_down", "mouse_up", "scroll", "scroll_smooth"}:
            from computer_use_mcp import advanced_input

            position = advanced_input.pointer_location()
            if position is not None:
                point = {"x": position[0], "y": position[1], "desktop": True}
    entries = [window for window in windows.list_windows("agent")
               if window.get("visible") is not False and not window.get("minimized") and not window.get("error")]
    selected = next((window for window in entries if window.get("active")), {})

    def window_at(location):
        return next((window for window in reversed(entries) if
            (rect := window.get("rect", {})).get("x", 0) <= location["x"] < rect.get("x", 0) + rect.get("w", 0) and
            rect.get("y", 0) <= location["y"] < rect.get("y", 0) + rect.get("h", 0)), {})

    destination = {}
    if point:
        selected = window_at(point)
        if point.get("end_point"):
            destination = window_at(point["end_point"])
    rect = selected.get("client_rect") or selected.get("rect", {})
    output_scale = 1.0
    if rect:
        outputs = session.get_session("agent").outputs
        output = next((item for item in outputs if item.contains(
            rect.get("x", 0) + rect.get("w", 0) / 2, rect.get("y", 0) + rect.get("h", 0) / 2)), None)
        if output:
            output_scale = output.scale
    return {"id": selected.get("id", ""), "app": selected.get("app", ""),
            "rect": selected.get("rect", {}), "client_rect": rect, "output_scale": output_scale,
            "active": bool(selected.get("active")),
            "pointer_unknown": tool in _NATIVE_POINTER and point is None, "point": dict(point or {}),
            "pointer_held": held_input.has_buttons(),
            "destination_app": destination.get("app", ""), "destination_id": destination.get("id", "")}, point


async def browser_context(tab_id: Optional[int] = None, tool: str = "", arguments: dict | None = None) -> dict:
    """Resolve actual browser identity for Core's execution-time policy broker.

    This is observation only. Callers must authorize the returned origin and
    bind its tab ID before sending an operation; a caller-supplied URL is never
    evidence of the current document's identity.
    """
    arguments = arguments or {}
    point, end_point, native_window = None, None, None
    native_resolution = ""
    if tool in SEMANTIC_INPUT_TOOLS:
        from computer_use_mcp import accessibility_linux

        resolved = await asyncio.to_thread(accessibility_linux.action_target, tool, arguments)
        target = {**resolved["control"], "kind": "accessibility", "native_window": resolved["native_window"]}
        return {"tab_id": None, "url": "", "origin": "", "title": "", "status": "native",
                "target": target, "target_fingerprint": resolved["fingerprint"],
                "native_resolution": resolved["fingerprint"]}
    if tool in NATIVE_INPUT_TOOLS:
        input_tool, input_args = tool, arguments
        if tool == "click_text":
            from computer_use_mcp import screen_linux

            resolution = await asyncio.to_thread(screen_linux.text_target, arguments)
            x, y = resolution["center"]
            native_resolution = resolution["fingerprint"]
            input_tool, input_args = "mouse_click", {"x": x, "y": y, "coord_space": "desktop"}
        native_window, point = await asyncio.to_thread(_native_window_context, input_tool, input_args)
        if tool == "click_text" and native_window["id"] != resolution["window_id"]:
            raise PermissionError("The recognized text is covered by a different window")
        if point:
            end_point = point.pop("end_point", None)
        chrome = re.search(r"chrom(?:e|ium)", str(native_window["app"]), re.IGNORECASE)
        unbound = native_window["pointer_unknown"] or point and not native_window.get("active")
        if tool in {"mouse_click_ex", "mouse_down", "mouse_up"} and native_window["pointer_unknown"]:
            raise PermissionError("Supply coordinates or move the desktop pointer before holding or releasing it")
        if tool in {"mouse_click_ex", "mouse_down", "mouse_up", "mouse_hover", "scroll_smooth", "click_text"} and chrome and unbound:
            raise PermissionError("Activate the target Chromium window or use the tab's browser tools")
        if tool in _NATIVE_DRAG and end_point and native_window["destination_id"] != native_window["id"]:
            if re.search(r"chrom(?:e|ium)|foot|konsole|terminal|xterm",
                         f'{native_window["app"]} {native_window["destination_app"]}', re.IGNORECASE):
                raise PermissionError("Use a bound browser or terminal operation for this drag target")
        if not chrome or unbound:
            # The extension's active tab belongs to the focused browser window.
            # A click into another window must not inherit that tab's harmless
            # control semantics before the compositor actually focuses it.
            target = {"kind": "native", "unknown": True, "native_window": native_window,
                      "label": "", "tag": "", "type": "", "role": "", "form_method": "", "form_action": ""}
            fingerprint = hashlib.sha256(json.dumps(target, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
            return {"tab_id": None, "url": "", "origin": "", "title": "", "status": "native",
                    "target": target, "target_fingerprint": fingerprint, "native_resolution": native_resolution}
    elif tool in VISUAL_INPUT_TOOLS:
        context = tools_browser_visual._Ctx(tab_id, arguments.get("inspect_id"), arguments.get("coord_space", "viewport" if tool == "browser_key_press" else "image"))
        tab_id = context.tab
        x, y = arguments.get("x", arguments.get("x1")), arguments.get("y", arguments.get("y1"))
        if x is not None and y is not None:
            x, y = context.point(x, y, arguments.get("surface"))
            point = {"x": x, "y": y}
        elif tool in {"browser_mouse_up", "browser_mouse_up_xy"}:
            last = tools_browser_visual.bv.store.last_point.get(context.tab)
            if last:
                point = {"x": last[0], "y": last[1]}
        if tool == "browser_drag_xy":
            end_x, end_y = context.point(arguments["x2"], arguments["y2"], arguments.get("surface"))
            if point and (end_x, end_y) != (point["x"], point["y"]):
                end_point = {"x": end_x, "y": end_y}
    command = "page.context" if tool else "nav.status"
    params = {"tabId": tab_id}
    if tool:
        params.update(tool=tool, arguments=arguments)
        if point:
            params["point"] = point
        if end_point:
            params["end_point"] = end_point
        if native_window:
            params["native_window"] = native_window
    status = await bridge.send_command(command, params, bind_context=False)
    if not isinstance(status, dict) or not isinstance(status.get("id"), int):
        raise RuntimeError("The browser did not identify its selected tab")
    url = status.get("url", "")
    parsed = urlsplit(url)
    origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme in {"http", "https"} else ""
    result = {"tab_id": status["id"], "url": url, "origin": origin,
              "title": status.get("title", ""), "status": status.get("status", "")}
    if tool:
        if not isinstance(status.get("target"), dict) or not re.fullmatch(r"[a-f0-9]{64}", status.get("target_fingerprint", "")):
            raise RuntimeError("The browser did not identify the requested control")
        result.update(target=status["target"], target_fingerprint=status["target_fingerprint"])
    if native_resolution:
        result["native_resolution"] = native_resolution
    return result


async def validate_execution_context(tool: str, arguments: dict) -> None:
    """Recheck native input targets immediately before the existing tool runs."""
    from computer_use_mcp import desktop_authorization

    expected = desktop_authorization.browser_context()
    if tool not in NATIVE_INPUT_TOOLS | SEMANTIC_INPUT_TOOLS or not expected.get("target_fingerprint"):
        return
    actual = await browser_context(arguments.get("tab_id"), tool, arguments)
    if (actual.get("target_fingerprint") != expected["target_fingerprint"] or
            (actual.get("native_resolution") or "") != (expected.get("native_resolution") or "")):
        raise PermissionError("The focused application or target control changed after authorization")


def upload_files(paths: list[str]) -> list[str]:
    """Limit browser uploads to desktop data and explicitly mounted workspaces.

    Core still authorizes the upload action and destination. In particular the
    profile and application configuration directories are not upload roots.
    """
    roots = [os.environ.get(key, "") for key in
             ("JARVIS_DESKTOP_DOWNLOADS_DIR", "JARVIS_DESKTOP_SCRATCH_DIR")]
    raw_roots = os.environ.get("JARVIS_DESKTOP_WORKSPACE_ROOTS", "[]")
    try:
        workspaces = json.loads(raw_roots)
        if not isinstance(workspaces, list) or any(not isinstance(root, str) for root in workspaces):
            raise ValueError()
    except (ValueError, TypeError):
        raise PermissionError("The desktop workspace mount configuration is invalid") from None
    allowed = [Path(root).resolve(strict=True) for root in [*roots, *workspaces] if root]
    if not paths or len(paths) > 32 or any(not isinstance(path, str) for path in paths):
        raise ValueError("Choose between one and 32 desktop files to upload")
    files = []
    for path in paths:
        candidate = Path(path).resolve(strict=True)
        if not candidate.is_file() or not any(candidate.is_relative_to(root) for root in allowed):
            raise PermissionError("Uploads must use files in this desktop's downloads, scratch or authorized workspaces")
        files.append(str(candidate))
    return files


def upload_payload(paths: list[str]) -> list[dict]:
    """Snapshot checked file descriptors instead of reopening paths in Chrome.

    A writable desktop can rename files while an operation runs. Walking each
    component with O_NOFOLLOW and passing immutable bytes prevents a later
    symlink replacement from turning an authorized upload into a profile read.
    """
    if sys.platform != "linux":
        raise PermissionError("Personal desktop uploads require the isolated Linux desktop file gateway")
    files = upload_files(paths)
    remaining = 16 * 1024 * 1024
    payload = []
    for filename in files:
        path = Path(filename)
        directory = os.open("/", os.O_RDONLY | os.O_DIRECTORY)
        try:
            for component in path.parts[1:-1]:
                child = os.open(component, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
                os.close(directory)
                directory = child
            descriptor = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
            with os.fdopen(descriptor, "rb") as source:
                before = os.fstat(source.fileno())
                if not stat.S_ISREG(before.st_mode) or before.st_size > remaining:
                    raise ValueError("Browser uploads are limited to 16 MiB of regular files per operation")
                data = source.read(remaining + 1)
                after = os.fstat(source.fileno())
                if len(data) > remaining or (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
                    raise ValueError("The upload file changed while being read; choose it again")
                remaining -= len(data)
                payload.append({"name": path.name, "type": mimetypes.guess_type(path.name)[0] or "application/octet-stream",
                                "base64": base64.b64encode(data).decode("ascii")})
        finally:
            os.close(directory)
    return payload


def download_arguments(url: str, filename: Optional[str] = None) -> dict:
    parsed = urlsplit(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username is not None:
        raise ValueError("Downloads require an HTTP or HTTPS URL")
    args = {"url": url}
    if filename is not None:
        path = Path(filename)
        if (not filename or path.is_absolute() or ".." in path.parts or
                "\\" in filename or any(ord(ch) < 32 for ch in filename)):
            raise ValueError("The download filename must stay inside the desktop downloads directory")
        args["filename"] = filename
    return args


def register(mcp: FastMCP) -> None:
    @mcp.tool()
    async def browser_status() -> str:
        """Is the Chrome extension connected? Returns extension version/UA when
        it is, plus per-tab debugger attach state."""
        try:
            if not bridge.connected and not managed_browser.enabled():
                return json.dumps({
                    "connected": False, "browser_identity": bridge.browser_identity,
                    "hint": "Open Chrome with the computer-use extension loaded "
                            "(chrome://extensions, Developer mode, Load unpacked -> "
                            "extension/ dir; set token+port in its Options page).",
                })
            info = await bridge.send_command("ping")
            return json.dumps({"connected": True, "browser_identity": bridge.browser_identity,
                               "hello": bridge.hello, "ping": info})
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_tabs() -> str:
        """List open tabs: id, windowId, title, url, active, status."""
        try:
            return _j(await bridge.send_command("tabs.list"))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_windows() -> str:
        """List normal windows in this browser, with actual bounds, state and tab IDs."""
        try:
            return _j(await bridge.send_command("windows.list"))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_window_new(url: str = "about:blank", focused: bool = True) -> str:
        """Open a normal window in this browser at an authorized URL. Returns its window and tab IDs."""
        try:
            return _j(await bridge.send_command("windows.create", {"url": url, "focused": focused}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_tab_new(url: str = "about:blank", activate: bool = True) -> str:
        """Open a new tab (returns its id)."""
        try:
            return _j(await bridge.send_command("tabs.create", {"url": url, "active": activate}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_tab_activate(tab_id: int) -> str:
        """Focus the given tab (and its window)."""
        try:
            return _j(await bridge.send_command("tabs.activate", {"tabId": tab_id}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_tab_close(tab_id: int) -> str:
        """Close the given tab."""
        try:
            return _j(await bridge.send_command("tabs.close", {"tabId": tab_id}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_navigate(url: str, tab_id: Optional[int] = None) -> str:
        """Navigate a tab (default: active tab) to a URL and wait for load.
        Also accepts 'back' or 'forward' for history navigation within the
        authorized origin in a personal computer."""
        try:
            return _j(await bridge.send_command("nav.goto", {"url": url, "tabId": tab_id}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_reload(tab_id: Optional[int] = None, bypass_cache: bool = False) -> str:
        """Reload and verify completion in the selected tab. Reloading can prompt to resend a form."""
        try:
            return _j(await bridge.send_command("nav.reload", {"tabId": tab_id, "bypassCache": bypass_cache}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_history(tab_id: Optional[int] = None, limit: int = 30) -> str:
        """Inspect this tab's session history. Distance zero is the current entry. A personal computer returns entries for the authorized origin."""
        try:
            if not 1 <= limit <= 100:
                raise ValueError("History limit must be between 1 and 100")
            return _j(await bridge.send_command("nav.history", {"tabId": tab_id, "limit": limit}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_wait(state: str = "loaded", selector: Optional[str] = None,
                           timeout_ms: int = 8000, tab_id: Optional[int] = None) -> str:
        """Wait for the current document to finish loading, or for a CSS selector to become visible or hidden. Returns the last measured state and timed_out."""
        try:
            if state not in {"loaded", "visible", "hidden"}:
                raise ValueError("Choose loaded, visible or hidden")
            if state != "loaded" and (not selector or len(selector) > 1000):
                raise ValueError("Provide a CSS selector of at most 1000 characters")
            if not 0 <= timeout_ms <= 15000:
                raise ValueError("Wait time must be between 0 and 15000 milliseconds")
            return _j(await bridge.send_command(
                "page.wait", {"tabId": tab_id, "state": state, "selector": selector, "timeoutMs": timeout_ms},
                timeout=timeout_ms / 1000 + 7))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_accessibility_snapshot(tab_id: Optional[int] = None, depth: int = 10,
                                             max_nodes: int = 200) -> str:
        """Inspect the selected tab's main document through Chromium's accessibility tree. Returns bounded roles, names and states without editable values. Use a DOM snapshot for action references."""
        try:
            if not 1 <= depth <= 15 or not 1 <= max_nodes <= 400:
                raise ValueError("Accessibility depth must be 1 to 15 and max_nodes must be 1 to 400")
            return _j(await bridge.send_command("page.accessibility", {"tabId": tab_id, "depth": depth,
                                                                       "maxNodes": max_nodes}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_dialog_status(tab_id: Optional[int] = None) -> str:
        """Start watching this tab for JavaScript dialogs or return the dialog already observed. Arm this before an action expected to open a dialog."""
        try:
            return _j(await bridge.send_command("dialogs.status", {"tabId": tab_id}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_dialog_respond(dialog_id: str, accept: bool, prompt_text: Optional[str] = None,
                                    tab_id: Optional[int] = None) -> str:
        """Accept or dismiss the exact JavaScript dialog reported by browser_dialog_status. Optional prompt_text applies only to an accepted prompt."""
        try:
            if not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", dialog_id):
                raise ValueError("Use the dialog ID returned by browser_dialog_status")
            if prompt_text is not None and (not accept or len(prompt_text) > 4000):
                raise ValueError("Accepted prompt text is limited to 4000 characters")
            return _j(await bridge.send_command("dialogs.respond", {"tabId": tab_id, "dialogId": dialog_id,
                                                                    "accept": accept, "promptText": prompt_text}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_snapshot(tab_id: Optional[int] = None, max_nodes: int = 600) -> str:
        """Read the page: title/url plus an outline of interactive elements,
        each with a ref like e7. Pass refs to browser_click/browser_type/
        browser_select. Refs go stale after navigation — re-snapshot then.
        If the tab shows a VM console / remote desktop / big canvas, the result
        carries graphical=true + a hint: switch to browser_visual_inspect and
        the *_xy / browser_type_trusted / browser_key_press tools there."""
        try:
            snap = await bridge.send_command(
                "page.snapshot", {"tabId": tab_id, "maxNodes": max_nodes})
            hint = await tools_browser_visual.graphical_hint(tab_id)
            if hint and isinstance(snap, dict):
                snap = dict(snap, graphical=hint)
            return _j(snap)
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_click(
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        tab_id: Optional[int] = None,
        trusted: bool = False,
    ) -> str:
        """Click an element by snapshot ref (e.g. 'e7') or CSS selector.
        trusted=True dispatches a real input event through the debugger
        (needed for sites that ignore synthetic clicks; shows Chrome's
        'being debugged' banner)."""
        try:
            if not ref and not selector:
                raise ValueError("Pass ref or selector")
            return _j(await bridge.send_command(
                "page.click",
                {"ref": ref, "selector": selector, "tabId": tab_id, "trusted": trusted}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_type(
        text: str,
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        clear: bool = True,
        submit: bool = False,
        tab_id: Optional[int] = None,
    ) -> str:
        """Type into an input/textarea/contenteditable (by ref or selector).
        clear replaces existing content; submit presses Enter after."""
        try:
            if not ref and not selector:
                raise ValueError("Pass ref or selector")
            return _j(await bridge.send_command(
                "page.type",
                {"text": text, "ref": ref, "selector": selector,
                 "clear": clear, "submit": submit, "tabId": tab_id}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_select(
        value: str,
        ref: Optional[str] = None,
        selector: Optional[str] = None,
        tab_id: Optional[int] = None,
    ) -> str:
        """Choose an option in a <select> by value or visible label."""
        try:
            if not ref and not selector:
                raise ValueError("Pass ref or selector")
            return _j(await bridge.send_command(
                "page.select",
                {"value": value, "ref": ref, "selector": selector, "tabId": tab_id}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_scroll(
        direction: str = "down",
        amount: int = 600,
        ref: Optional[str] = None,
        tab_id: Optional[int] = None,
    ) -> str:
        """Scroll the page by ~amount px (up/down), or scroll the element with
        the given ref into view."""
        try:
            return _j(await bridge.send_command(
                "page.scroll",
                {"direction": direction, "amount": amount, "ref": ref, "tabId": tab_id}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_screenshot(tab_id: Optional[int] = None, full_page: bool = False) -> list:
        """Screenshot a tab (default: active). full_page captures beyond the
        viewport. Returns a PNG image of the selected browser tab."""
        try:
            result = await bridge.send_command(
                "page.screenshot", {"tabId": tab_id, "fullPage": full_page}, timeout=45)
            data_url = result.get("dataUrl", "")
            if "," not in data_url:
                raise RuntimeError(f"extension returned no image: {result}")
            import base64
            head, b64 = data_url.split(",", 1)
            fmt = "jpeg" if "jpeg" in head else "png"
            return [Image(data=base64.b64decode(b64), format=fmt),
                    json.dumps({k: v for k, v in result.items() if k != "dataUrl"})]
        except Exception as exc:
            return [_err(exc)]

    @mcp.tool()
    async def browser_eval(js: str, tab_id: Optional[int] = None) -> str:
        """Run JavaScript in the page (main world) and return the JSON-able
        result. Example: 'document.title' or '[...document.images].length'."""
        try:
            return _j(await bridge.send_command("page.eval", {"js": js, "tabId": tab_id}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_console(tab_id: Optional[int] = None, limit: int = 50) -> str:
        """Read recent console messages of a tab (requires the debugger to have
        been attached — it auto-attaches on first use and stays on the tab)."""
        try:
            return _j(await bridge.send_command("console.read", {"tabId": tab_id, "limit": limit}))
        except Exception as exc:
            return _err(exc)

    @mcp.tool()
    async def browser_cdp(method: str, params_json: str = "{}", tab_id: Optional[int] = None) -> str:
        """Escape hatch: send a raw Chrome DevTools Protocol command to a tab,
        e.g. method='Page.captureScreenshot', params_json='{"format":"png"}'.
        Attaches the debugger to the tab if needed."""
        try:
            validate_cdp_method(method)
            params = json.loads(params_json) if params_json else {}
            return _j(await bridge.send_command(
                "cdp.send", {"method": method, "params": params, "tabId": tab_id}, timeout=45))
        except Exception as exc:
            return _err(exc)

    # Transfer endpoints are part of the built-in personal desktop bridge.
    # The separately lent laptop extension does not implement these handlers.
    if managed_browser.enabled():
        @mcp.tool()
        async def browser_download(url: str, filename: Optional[str] = None) -> str:
            """Start a permitted HTTP(S) download in your browser's downloads directory.
            Returns its actual ID and state; in_progress is not completion. Inspect
            browser_downloads before opening the completed file. filename is relative
            to downloads. Core authorizes the destination and transfer separately."""
            try:
                return _j(await bridge.send_command("downloads.start", download_arguments(url, filename)))
            except Exception as exc:
                return _err(exc)

        @mcp.tool()
        async def browser_downloads(download_id: Optional[int] = None) -> str:
            """Inspect actual browser downloads, including completion or interruption,
            local filename, received bytes and total size. No download is started."""
            try:
                return _j(await bridge.send_command("downloads.list", {"id": download_id}))
            except Exception as exc:
                return _err(exc)

        @mcp.tool()
        async def browser_upload(paths: list[str], selector: str,
                                 tab_id: Optional[int] = None) -> str:
            """Choose authorized desktop files for an input[type=file] CSS selector.
            This may trigger the site's upload handler. Only downloads, scratch and
            authorized workspace files can be selected; Core authorizes the site and
            data transfer. Never use browser profile or credential files."""
            try:
                return _j(await bridge.send_command("page.upload", {
                    "files": upload_payload(paths), "selector": selector, "tabId": tab_id}))
            except Exception as exc:
                return _err(exc)

    tools_browser_visual.register(mcp)
