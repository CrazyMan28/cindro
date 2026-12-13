#!/usr/bin/env python3
"""Generate stable gateway schemas from the existing Python tool signatures.

No engine imports or graphics dependencies are needed to refresh discovery.
Core also verifies argument names and required fields against the live engine.
"""
from __future__ import annotations

import argparse
import ast
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
MODULES = (
    "tools_desktop", "tools_browser", "tools_browser_visual", "tools_bg",
    "tools_lsp", "tools_jarvis_ops", "tools_phone", "tools_advanced_input",
    "tools_screen_linux", "tools_accessibility_linux", "tools_office", "tools_video",
)
EXCLUDED = {"ask_user", "monitor", "watch", "wake_me_in"}
CORE_WORKERS = {"agent_start", "agent_status", "agent_result", "agent_send", "agent_stop"}
CORE_PHONE = {"call_user", "twilio_call_and_wait", "device_sms", "twilio_sms", "notify_user"}


def core_dependencies(module: str, name: str) -> list[str]:
    if module == "tools_advanced_input":
        if name == "type_text_paced":
            return ["swaymsg", "wl-paste"]
        return ["wl-copy", "wl-paste"] if name.startswith("clipboard_") else ["swaymsg"]
    if module == "tools_screen_linux":
        return ["grim", "tesseract"] if name in {"screen_ocr", "screen_find_text", "click_text"} else ["grim"]
    if module == "tools_accessibility_linux":
        return ["/usr/libexec/at-spi-bus-launcher"]
    if module == "tools_office":
        return ["libreoffice", "libreoffice-pyuno"]
    if module == "tools_video" and name not in {"video_setup", "video_configure"}:
        return ["ffmpeg", "ffprobe"]
    return []


def annotation_schema(node: ast.expr | None) -> dict:
    if node is None:
        return {}
    if isinstance(node, ast.Constant) and node.value is None:
        return {"type": "null"}
    if isinstance(node, ast.Name):
        kind = {"str": "string", "int": "integer", "float": "number", "bool": "boolean",
                "dict": "object", "list": "array"}.get(node.id)
        if kind == "array":
            return {"type": "array", "items": {}}
        return {"type": kind} if kind else {}
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        return {"anyOf": [annotation_schema(node.left), annotation_schema(node.right)]}
    if isinstance(node, ast.Subscript):
        name = node.value.id if isinstance(node.value, ast.Name) else ""
        if name == "Optional":
            return {"anyOf": [annotation_schema(node.slice), {"type": "null"}]}
        if name == "Union":
            members = node.slice.elts if isinstance(node.slice, ast.Tuple) else [node.slice]
            return {"anyOf": [annotation_schema(member) for member in members]}
        if name in {"list", "List"}:
            return {"type": "array", "items": annotation_schema(node.slice)}
        if name in {"dict", "Dict"}:
            return {"type": "object"}
    return {}


def tool_schema(function: ast.FunctionDef | ast.AsyncFunctionDef) -> dict:
    properties, required = {}, []
    arguments = function.args.args + function.args.kwonlyargs
    defaults = ([None] * (len(function.args.args) - len(function.args.defaults))
                + function.args.defaults + function.args.kw_defaults)
    for argument, default in zip(arguments, defaults, strict=True):
        properties[argument.arg] = annotation_schema(argument.annotation)
        if default is None:
            required.append(argument.arg)
        else:
            try:
                properties[argument.arg]["default"] = ast.literal_eval(default)
            except (ValueError, TypeError):
                pass
    description = ast.get_docstring(function) or function.name
    if function.name == "bg_start":
        description = ("Run an authorized command inside your isolated computer. Core owns a durable action "
                       "until the process actually finishes, verifies its exit code and captures bounded output. "
                       "Choose continuation wait, notify or silent. Use the action ID for progress or cancellation. "
                       "Core does not blindly restart a command interrupted by a Core/computer restart.")
    elif function.name == "bg_wait":
        description = ("Wait for an existing job in your own isolated computer. Core tracks this as a durable "
                       "wait action and suspends or resumes the task without a long HTTP request. timeout_sec "
                       "defaults to 7200; timing out ends the wait without claiming the job completed.")
    if function.name not in CORE_WORKERS | CORE_PHONE:
        description = ("Operates only your own isolated Linux computer on Cindro Core, including its private "
                       "Chromium; it never controls a paired user's physical screen. " + description)
    if function.name == "window_list":
        description = ("List actual windows on your own isolated Linux desktop, including window IDs, "
                       "applications, titles, geometry and state. session_name=agent selects your personal computer.")
    for selector in ("session_name", "which"):
        if selector in properties:
            properties[selector]["default"] = "agent"
            properties[selector]["enum"] = ["agent", "active"]
    return {
        "name": function.name,
        "description": description,
        "inputSchema": {"type": "object", "properties": properties, "required": required,
                        "additionalProperties": False},
    }


def catalog() -> list[dict]:
    result = []
    for module in MODULES:
        source = ROOT / "computer-use" / "computer_use_mcp" / f"{module}.py"
        for function in ast.walk(ast.parse(source.read_text())):
            if not isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            if function.name in EXCLUDED:
                continue
            if module == "tools_jarvis_ops" and function.name not in CORE_WORKERS:
                continue
            if module == "tools_phone" and function.name not in CORE_PHONE:
                continue
            registered = any(isinstance(decorator, ast.Call)
                             and isinstance(decorator.func, ast.Attribute)
                             and decorator.func.attr == "tool" for decorator in function.decorator_list)
            if registered:
                row = tool_schema(function)
                dependencies = core_dependencies(module, function.name)
                if dependencies:
                    row["coreDependencies"] = dependencies
                result.append(row)
    if len({tool["name"] for tool in result}) != len(result):
        raise ValueError("Duplicate personal computer gateway tool name")
    return result


def engine_tool_names(directory: Path) -> list[str]:
    """Every tool an engine registers (@mcp.tool), as a laptop session's brain
    gets them straight from the engine. Prompts that name engine tools (the
    co-work guide) are checked against these (ControlServer::sendToSession)."""
    names: set[str] = set()
    for path in sorted(directory.glob("*.py")):
        try:
            tree = ast.parse(path.read_text(encoding="utf-8"))
        except (SyntaxError, UnicodeDecodeError):
            continue
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            for decorator in node.decorator_list:
                call = decorator.func if isinstance(decorator, ast.Call) else decorator
                if isinstance(call, ast.Attribute) and call.attr == "tool":
                    name = node.name
                    if isinstance(decorator, ast.Call):
                        for keyword in decorator.keywords:
                            if keyword.arg == "name" and isinstance(keyword.value, ast.Constant):
                                name = keyword.value.value
                    names.add(name)
    return sorted(names)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    options = parser.parse_args()
    rows = catalog()
    serialized = json.dumps(rows, separators=(",", ":"), ensure_ascii=False)
    engine = " ".join(engine_tool_names(ROOT / "computer-use" / "computer_use_mcp"))
    windows = " ".join(engine_tool_names(ROOT / "windows" / "engine"))
    generated = ("// Generated by scripts/generate_desktop_catalog.py. Do not edit.\n#pragma once\n\n"
                 "namespace jarvis {\ninline constexpr char kDesktopToolCatalog[] = R\"cindro_catalog("
                 + serialized + ")cindro_catalog\";\n"
                 "// Every tool the computer-use engine and the Windows engine register, space-separated.\n"
                 "inline constexpr char kEngineToolNames[] = \"" + engine + "\";\n"
                 "inline constexpr char kWindowsEngineToolNames[] = \"" + windows + "\";\n}\n")
    destination = ROOT / "daemon" / "src" / "DesktopToolCatalog.h"
    if options.check:
        if not destination.exists() or destination.read_text() != generated:
            print("Desktop tool catalog is stale; run scripts/generate_desktop_catalog.py", file=sys.stderr)
            return 1
    else:
        destination.write_text(generated)
    print(f"{len(rows)} built-in personal computer gateway schemas")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
