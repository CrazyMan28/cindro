"""Shared Windows desktop handlers for the paired provider environments."""
from __future__ import annotations

import base64
import json
import math

from mcp.server.fastmcp import FastMCP, Image

from computer_use_mcp import tools_desktop

import tools_windows
import win_platform

# Names use the shared desktop schema, with request validation performed by
# FastMCP and host/guest selectors bound by the provider.
_DESKTOP_TOOLS = frozenset("""
app_launch app_list click_text clipboard_formats clipboard_get clipboard_get_table
clipboard_set clipboard_set_table desktop_calibrate desktop_reset desktop_screenshot
input_release_all key_down key_press key_up mouse_click mouse_click_ex mouse_down
mouse_drag mouse_drag_smooth mouse_hover mouse_move mouse_position mouse_up
screen_find_text screen_ocr scroll scroll_smooth session_info type_text type_text_paced
ui_click ui_element_at ui_expand ui_find ui_focused ui_select ui_set_value ui_toggle
ui_tree wait_for_screen_change wait_for_screen_idle window_activate window_close
window_list window_screenshot window_set workspace_create workspace_list workspace_switch
""".split())
_OCR = {"click_text", "screen_find_text", "screen_ocr"}
_IMAGE_TOOLS = {"clipboard_get", "desktop_screenshot", "window_screenshot"}
_REAL_TOOLS = (_DESKTOP_TOOLS - {"desktop_reset"}) | frozenset("""
sheet_active_cell sheet_goto sheet_paste_table sheet_read_range sheet_read_selection
sheet_set_cell sheet_shortcut
""".split())

# The initial sandbox has no network and no host-installed applications. Use
# known guest executables instead of passing an arbitrary command to ShellExecute.
_APPS = {"notepad": "notepad.exe", "mspaint": "mspaint.exe", "calc": "calc.exe", "explorer": "explorer.exe"}


def registry() -> FastMCP:
    mcp = FastMCP("cindro-windows-provider")
    tools_desktop.register(mcp)
    tools_windows.register(mcp)
    return mcp


async def catalog(mcp: FastMCP, *, available: bool, detected: set[str] | None = None, real: bool = False) -> list[dict]:
    allowed = _REAL_TOOLS if real else _DESKTOP_TOOLS
    result = []
    for tool in sorted(await mcp.list_tools(), key=lambda entry: entry.name):
        if tool.name not in allowed:
            continue
        schema = dict(tool.inputSchema)
        properties = dict(schema.get("properties", {}))
        for selector in ("which", "session_name"):
            properties.pop(selector, None)
        description = tool.description or tool.name
        if tool.name == "app_launch":
            properties["app"] = {"type": "string", "minLength": 1, "maxLength": 160} if real else {"type": "string", "enum": sorted(_APPS)}
            description = ("Launch an installed app by its exact name from app_list." if real
                           else "Launch an app installed in the isolated Windows Sandbox.")
        schema.update(properties=properties, additionalProperties=False)
        descriptor = {"name": tool.name, "description": description,
                      "schemaVersion": 1, "inputSchema": schema, "outputSchema": {"type": "object"},
                      "available": available and (detected is None or tool.name in detected),
                      "constraints": ["Local desktop control lease required"] if real else
                                     ["Windows Sandbox guest only", "Networking disabled"]}
        if tool.name in _OCR:
            descriptor["dependencies"] = ["Windows.Media.Ocr recognition language"]
        if tool.name.startswith("ui_"):
            descriptor["dependencies"] = ["Windows UI Automation and an accessible application"]
        result.append(descriptor)
    if {tool["name"] for tool in result} != allowed:
        raise RuntimeError("The Windows device catalog does not match the registered backends")
    return result


def _json_result(text: str) -> dict:
    result = json.loads(text)
    if not isinstance(result, dict):
        raise ValueError("Invalid desktop backend result")
    return result


async def execute(mcp: FastMCP, tool: str, arguments: dict, *, real: bool = False, permit=None) -> dict:
    if tool not in (_REAL_TOOLS if real else _DESKTOP_TOOLS):
        raise ValueError("Tool is outside the Windows desktop catalog")
    # The registration is shared with the standalone Windows engine. Keep the
    # backend's validation and process-local screenshot/UIA state.
    handler = mcp._tool_manager.get_tool(tool)
    if handler is None:
        raise ValueError("This Windows desktop backend is unavailable")
    properties = handler.parameters.get("properties", {})
    if set(arguments) - (properties.keys() - {"which", "session_name"}):
        raise ValueError("The Windows desktop arguments contain an unknown field")
    bound = dict(arguments)
    limits = {"repeat": 40, "amount": 120, "steps": 80, "step_delay_ms": 250, "hold_ms": 3000,
              "dwell_ms": 5000, "timeout_s": 15, "max_depth": 12, "max_nodes": 600,
              "scale": 3, "width": 4096, "height": 4096, "region_w": 4096, "region_h": 4096,
              "interval_s": 1, "quiet_s": 10, "timeout_ms": 5000}
    for name, maximum in limits.items():
        value = bound.get(name)
        if value is not None and (type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= maximum):
            raise ValueError("A Windows desktop argument exceeds its operating limit")
    text = bound.get("text")
    if text is not None and (not isinstance(text, str) or len(text) > (240 if tool == "type_text_paced" else 10000)):
        raise ValueError("Windows desktop text exceeds its operating limit")
    if tool == "type_text_paced" and (len(text or "") * bound.get("delay_ms", 40) > 12000):
        raise ValueError("Paced typing exceeds the Windows desktop time budget")
    for selector in ("which", "session_name"):
        if selector in properties:
            bound[selector] = "active" if real else "agent"
    if real and tool == "app_list":
        search = bound.get("filter")
        if search is not None and (not isinstance(search, str) or len(search) > 160):
            raise ValueError("Invalid application filter")
        entries = win_platform.list_apps(search)
        permit()
        names = [{"name": entry["name"]} for entry in entries[:300]]
        return {"count": len(names), "apps": names}
    if tool == "app_launch":
        app = bound.get("app")
        if real:
            if not isinstance(app, str) or not 0 < len(app) <= 160:
                raise ValueError("Specify an exact installed application name")
            entries = [entry for entry in win_platform.list_apps() if entry["name"].casefold() == app.casefold()]
            if len(entries) != 1:
                raise ValueError("Choose an exact installed application name from app_list")
            permit()
            return win_platform.launch_registered(entries[0], bound.get("wait_for_window", True))
        if not isinstance(app, str) or app not in _APPS:
            raise ValueError("Choose an installed Sandbox application from the tool schema")
        bound["app"] = _APPS[app]
    if tool in _IMAGE_TOOLS and "max_width" in properties:
        width = bound.get("max_width")
        if width is None:
            bound["max_width"] = 1280
        elif type(width) is not int or not 160 <= width <= 1280:
            raise ValueError("Screenshot width must be 160 to 1280 pixels")
    if permit is not None:
        permit()
    result = await handler.run(bound)
    if isinstance(result, str):
        return _json_result(result)
    if tool in _IMAGE_TOOLS and isinstance(result, list):
        if len(result) == 1 and isinstance(result[0], str):
            return _json_result(result[0])
        if len(result) == 2 and isinstance(result[0], Image) and isinstance(result[1], str):
            metadata = _json_result(result[1])
            png = result[0].data
            if not png or len(png) > 980_000:
                raise ValueError("This screenshot is too large. Capture a smaller area.")
            return {"capture": metadata, "mcp_image": {"mimeType": "image/png", "data": base64.b64encode(png).decode("ascii")}}
    raise ValueError("Unsupported desktop backend result")
