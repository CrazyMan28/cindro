"""Workspace-scoped access to the existing Windows Office COM handlers."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

import win_office

_APPS = {"excel": ".xlsx", "word": ".docx", "powerpoint": ".pptx"}
_TYPES = {".xlsx", ".docx", ".pptx"}
_EXPORT = {"docx": ".docx", "pptx": ".pptx", "pdf": ".pdf", "txt": ".txt", "rtf": ".rtf"}
_TOOLS = frozenset("""
office_open office_status excel_read_range excel_write_range excel_run word_read
word_insert word_find_replace word_save_as ppt_list_slides ppt_add_slide ppt_set_text ppt_export
""".split())
_EXCEL_ACTIONS = {"save", "save_as", "autofit", "add_sheet", "activate_sheet", "list_sheets", "select"}


def _app(name):
    if name.startswith("ppt_"):
        return "powerpoint"
    return name.partition("_")[0]


def roots(values) -> tuple[Path, ...]:
    if not isinstance(values, list):
        return ()
    resolved = []
    for value in values[:32]:
        try:
            configured = _absolute(value)
            path = configured.resolve(strict=True)
            if configured != path:
                continue
            if path.is_dir() and path != Path(path.anchor):
                resolved.append(path)
        except (OSError, TypeError, ValueError):
            continue
    return tuple(resolved)


def shared_roots(local: tuple[Path, ...], core: tuple[Path, ...]) -> tuple[Path, ...]:
    common = set()
    for folder in local:
        for granted in core:
            if folder.is_relative_to(granted):
                common.add(folder)
            elif granted.is_relative_to(folder):
                common.add(granted)
    return tuple(sorted(common))


def _absolute(value) -> Path:
    if not isinstance(value, str) or not value or len(value) > 1024 or "\0" in value:
        raise ValueError("Use an absolute Office workspace path")
    path = Path(value)
    if (not path.is_absolute() or path.drive.startswith("\\") or
            any(part == ".." or ":" in part for part in path.parts[1:]) or path.is_reserved()):
        raise ValueError("Use a local Office workspace path")
    return path


def approved(value, allowed: tuple[Path, ...], *, exists=True) -> Path:
    path = _absolute(value)
    if exists:
        path = path.resolve(strict=True)
        if not path.is_file():
            raise PermissionError("The Office document is unavailable")
    else:
        directory = path.parent.resolve(strict=True)
        if not directory.is_dir() or path.exists() or path.is_symlink():
            raise PermissionError("Office exports require a new destination file")
        path = directory / path.name
    if not any(path.is_relative_to(root) and path != root for root in allowed):
        raise PermissionError("The path is outside the lent Office workspaces")
    return path


async def catalog(registry, available: bool) -> list[dict]:
    installed = await asyncio.to_thread(lambda: {app: win_office.installed(app) for app in _APPS}) if available else {}
    answer = []
    for tool in await registry.list_tools():
        if tool.name not in _TOOLS:
            continue
        app = _app(tool.name)
        schema = dict(tool.inputSchema)
        fields = dict(schema.get("properties", {}))
        required = list(schema.get("required", []))
        for original in ("book", "doc", "pres"):
            fields.pop(original, None)
            if original in required:
                required.remove(original)
        if app in _APPS:
            fields["document_path"] = {"type": "string", "maxLength": 1024,
                                       "description": "Exact absolute path of the open document in a lent Windows workspace"}
            required.append("document_path")
        if tool.name == "excel_run":
            fields["action"] = {"type": "string", "enum": sorted(_EXCEL_ACTIONS)}
        schema.update(properties=fields, required=required, additionalProperties=False)
        ready = (tool.name == "office_status" or (any(installed.values()) if app == "office" else installed.get(app, False)))
        answer.append({"name": tool.name, "description": tool.description or tool.name, "schemaVersion": 1,
                       "inputSchema": schema, "outputSchema": {"type": "object"}, "available": available and ready,
                       "permissions": ["workspace.files"],
                       "dependencies": ["Microsoft Office desktop" + (f" {app}" if app in _APPS else "")],
                       "constraints": ["Exact document in a Windows workspace lent by the local user",
                                       "Live real-desktop lease", "Macro-free documents only"]})
    return answer


async def execute(registry, name: str, arguments: dict, allowed: tuple[Path, ...], permit) -> dict:
    if name not in _TOOLS or not allowed:
        raise PermissionError("Office workspace automation is unavailable")
    handler = registry._tool_manager.get_tool(name)
    params = dict(arguments)
    document_path = params.pop("document_path", None)
    if handler is None or params.keys() - (handler.parameters["properties"].keys() - {"doc", "book", "pres"}):
        raise ValueError("Unknown Office operation arguments")
    app = _app(name)
    document = None
    if app in _APPS:
        document = approved(document_path, allowed)
        if document.suffix.lower() != _APPS[app]:
            raise ValueError("Choose an open macro-free document for the selected Office app")
    elif document_path is not None:
        raise ValueError("Use the path argument to open a document")
    if name == "office_open":
        source = approved(params["path"], allowed)
        if source.suffix.lower() not in _TYPES:
            raise ValueError("Only macro-free Office documents are eligible")
        params["path"] = str(source)
    output = None
    if name == "excel_run":
        if params.get("action") not in _EXCEL_ACTIONS:
            raise PermissionError("Use a workspace-scoped Excel operation")
        if params["action"] == "save_as":
            output = ("arg", ".xlsx")
    if name in {"word_save_as", "ppt_export"}:
        fmt = params.get("format", "docx" if name == "word_save_as" else "pptx")
        output = ("path", _EXPORT.get(fmt))
    if output is not None:
        key, extension = output
        target = approved(params[key], allowed, exists=False)
        if extension is None or target.suffix.lower() != extension:
            raise ValueError("Use a matching file extension for the Office export format")
        params[key] = str(target)
    if name == "word_insert" and params.get("where") == "cursor":
        raise PermissionError("Choose the start or end of the exact document")

    def check(path, *, exists=True):
        permit()
        return approved(path, allowed, exists=exists)

    token = win_office.workspace_scope.set((document, check))
    try:
        permit()
        result = json.loads(await handler.run(params))
        permit()
        if name == "office_status" and not result.get("error"):
            result["approved_directories"] = [str(folder) for folder in allowed]
        return result
    finally:
        win_office.workspace_scope.reset(token)
