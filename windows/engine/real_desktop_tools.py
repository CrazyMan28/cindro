"""Shared Windows engine handlers exposed through an approved real-desktop lease."""
from __future__ import annotations

import base64
import json
import math
import re

from mcp.server.fastmcp import FastMCP, Image

from computer_use_mcp import tools_desktop

import tools_windows
import win_platform

# Names use the shared desktop schema with the actual Windows desktop bound by the provider.
_REAL_TOOLS = frozenset("""
app_launch app_list click_text clipboard_formats clipboard_get clipboard_get_table
clipboard_set clipboard_set_table desktop_calibrate desktop_screenshot
input_release_all key_down key_press key_up mouse_click mouse_click_ex mouse_down
mouse_drag mouse_drag_smooth mouse_hover mouse_move mouse_position mouse_up
screen_find_text screen_ocr scroll scroll_smooth session_info type_text type_text_paced
ui_click ui_element_at ui_expand ui_find ui_focused ui_select ui_set_value ui_toggle
ui_tree wait_for_screen_change wait_for_screen_idle window_activate window_close
window_list window_screenshot window_set workspace_create workspace_list workspace_switch
sheet_active_cell sheet_goto sheet_paste_table sheet_read_range sheet_read_selection
sheet_set_cell sheet_shortcut
""".split())
_OCR = {"click_text", "screen_find_text", "screen_ocr"}
_IMAGE_TOOLS = {"clipboard_get", "desktop_screenshot", "window_screenshot"}
POINTER_BOUND = frozenset({"click_text", "mouse_click", "mouse_click_ex", "mouse_down", "mouse_drag",
    "mouse_drag_smooth", "mouse_hover", "mouse_move", "mouse_up", "scroll", "scroll_smooth"})
FOREGROUND_BOUND = frozenset({"key_down", "key_press", "type_text", "type_text_paced", "ui_focused",
    "ui_click", "ui_set_value", "ui_toggle", "ui_expand", "ui_select"} |
    {name for name in _REAL_TOOLS if name.startswith("sheet_")}) | POINTER_BOUND


def registry() -> FastMCP:
    mcp = FastMCP("cindro-windows-provider")
    tools_desktop.register(mcp)
    tools_windows.register(mcp)
    return mcp


async def catalog(mcp: FastMCP, *, available: bool, detected: set[str] | None = None) -> list[dict]:
    result = []
    for tool in sorted(await mcp.list_tools(), key=lambda entry: entry.name):
        if tool.name not in _REAL_TOOLS:
            continue
        schema = dict(tool.inputSchema)
        properties = dict(schema.get("properties", {}))
        for selector in ("which", "session_name"):
            properties.pop(selector, None)
        description = tool.description or tool.name
        if tool.name == "app_launch":
            properties["app"] = {"type": "string", "minLength": 1, "maxLength": 160}
            properties["app_ref"] = {"type": "string", "pattern": "^[a-f0-9]{64}$"}
            schema["required"] = [*schema.get("required", []), "app_ref"]
            description = "Launch a pinned installed app using its exact name and app_ref from app_list."
        schema.update(properties=properties, additionalProperties=False)
        if tool.name in FOREGROUND_BOUND:
            properties["window_scope"] = {"type": "string", "pattern": "^[a-f0-9]{64}$",
                                          "description": "Current window fingerprint from real_desktop_bind_window"}
            schema["required"] = [*schema.get("required", []), "window_scope"]
        descriptor = {"name": tool.name, "description": description,
                      "schemaVersion": 1, "inputSchema": schema, "outputSchema": {"type": "object"},
                      "available": available and (detected is None or tool.name in detected),
                      "constraints": ["Local desktop control lease required"]}
        if tool.name in _OCR:
            descriptor["dependencies"] = ["Windows.Media.Ocr recognition language"]
        if tool.name.startswith("ui_"):
            descriptor["dependencies"] = ["Windows UI Automation and an accessible application"]
        result.append(descriptor)
    if {tool["name"] for tool in result} != _REAL_TOOLS:
        raise RuntimeError("The Windows device catalog does not match the registered backends")
    return result


def _json_result(text: str) -> dict:
    result = json.loads(text)
    if not isinstance(result, dict):
        raise ValueError("Invalid desktop backend result")
    return result


async def execute(mcp: FastMCP, tool: str, arguments: dict, *, permit) -> dict:
    if tool not in _REAL_TOOLS:
        raise ValueError("Tool is outside the Windows desktop catalog")
    # The registration is shared with the standalone Windows engine. Keep the
    # backend's validation and process-local screenshot/UIA state.
    handler = mcp._tool_manager.get_tool(tool)
    if handler is None:
        raise ValueError("This Windows desktop backend is unavailable")
    properties = handler.parameters.get("properties", {})
    provider_fields = {"app_ref"} if tool == "app_launch" else set()
    if set(arguments) - ((properties.keys() - {"which", "session_name"}) | provider_fields):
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
            bound[selector] = "active"
    if tool == "app_list":
        search = bound.get("filter")
        if search is not None and (not isinstance(search, str) or len(search) > 160):
            raise ValueError("Invalid application filter")
        entries = win_platform.lent_applications(search)
        permit()
        names = [{"name": item["name"], "app_ref": item["app_ref"]} for item in entries[:300]]
        return {"count": len(names), "apps": names}
    if tool == "app_launch":
        app = bound.get("app")
        ref = bound.get("app_ref")
        if (not isinstance(app, str) or not 0 < len(app) <= 160 or
                not isinstance(ref, str) or not re.fullmatch(r"[a-f0-9]{64}", ref)):
            raise ValueError("Specify an exact installed application name and app_ref")
        entry = next((item for item in win_platform.lent_applications(app)
                      if item["name"] == app and item["app_ref"] == ref), None)
        if entry is None:
            raise PermissionError("The approved application identity is no longer available")
        permit()
        return win_platform.launch_lent_application(entry, bound.get("wait_for_window", True))
    if tool in _IMAGE_TOOLS and "max_width" in properties:
        width = bound.get("max_width")
        if width is None:
            bound["max_width"] = 1280
        elif type(width) is not int or not 160 <= width <= 1280:
            raise ValueError("Screenshot width must be 160 to 1280 pixels")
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
