"""Workspace-scoped access to the existing Windows Office COM handlers."""
from __future__ import annotations

import asyncio
from contextlib import nullcontext
import json
from pathlib import Path
import re
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

import win_office
from windows_file_scope import pinned_path

_APPS = {"excel": ".xlsx", "word": ".docx", "powerpoint": ".pptx"}
_TYPES = {".xlsx", ".docx", ".pptx"}
_EXPORT = {"docx": ".docx", "pptx": ".pptx", "pdf": ".pdf", "txt": ".txt", "rtf": ".rtf"}
_TOOLS = frozenset("""
office_open office_status excel_read_range excel_write_range excel_run word_read
word_insert word_find_replace word_save_as ppt_list_slides ppt_add_slide ppt_set_text ppt_export
""".split())
_EXCEL_ACTIONS = {"save_as", "autofit", "add_sheet", "activate_sheet", "list_sheets", "select"}
_PACKAGE_TYPES = {
    ".xlsx": ("/xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"),
    ".docx": ("/word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"),
    ".pptx": ("/ppt/presentation.xml", "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"),
}
_A1 = re.compile(r"([A-Z]{1,3})([1-9][0-9]{0,6})", re.IGNORECASE | re.ASCII)


def _xml(package, member):
    if package.getinfo(member).file_size > 256_000:
        raise PermissionError("The Office package metadata exceeds its limit")
    return ElementTree.fromstring(package.read(member))


def validate_package(path: Path) -> None:
    expected = _PACKAGE_TYPES.get(path.suffix.lower())
    if expected is None:
        raise PermissionError("Use a macro-free Office document")
    try:
        with ZipFile(path) as package:
            names = package.namelist()
            if (len(names) > 4000 or len(names) != len({name.casefold() for name in names}) or
                    expected[0][1:] not in names or sum(member.file_size for member in package.infolist()) > 64 * 1024 * 1024):
                raise ValueError("unexpected Office package")
            overrides = {(item.get("PartName"), item.get("ContentType"))
                         for item in _xml(package, "[Content_Types].xml")}
            if expected not in overrides or any(
                    name in (kind or "").casefold() for _, kind in overrides
                    for name in ("macro", "activex", "oleobject", "vba")):
                raise ValueError("Office active content")
            for name in names:
                lower = name.casefold()
                if any(part in lower for part in ("vbaproject", "/macrosheets/", "/activex/", "/embeddings/",
                                             "/externallinks/", "/connections.xml", "/querytables/", "/model/")):
                    raise ValueError("Office active or external content")
                if lower.endswith(".rels") and any(
                        item.get("TargetMode", "").casefold() == "external" for item in _xml(package, name)):
                    raise ValueError("Office external relationships")
                if path.suffix.lower() == ".xlsx" and (lower == "xl/workbook.xml" or
                        (lower.startswith(("xl/worksheets/", "xl/tables/")) and lower.endswith(".xml"))):
                    if package.getinfo(name).file_size > 8 * 1024 * 1024:
                        raise ValueError("The worksheet exceeds the validation limit")
                    for field in ElementTree.fromstring(package.read(name)).iter():
                        if field.tag.rsplit("}", 1)[-1] in {"f", "definedName", "calculatedColumnFormula", "totalsRowFormula"} and re.search(
                                r"(?:\b(?:WEBSERVICE|HYPERLINK|RTD|CALL|REGISTER|INDIRECT|STOCKHISTORY|IMAGE)\s*\(|[|\[\]])",
                                field.text or "", re.IGNORECASE):
                            raise ValueError("Excel formula uses an external-capable operation")
    except (BadZipFile, ElementTree.ParseError, KeyError, ValueError) as error:
        raise PermissionError("Office lending requires a standard document without macros, embedded objects or external links") from error


def _a1(value, *, cell=False):
    if not isinstance(value, str) or len(value) > 24:
        raise ValueError("Choose a literal A1 address")
    addresses = value.split(":")
    if len(addresses) > (1 if cell else 2):
        raise ValueError("Choose one literal A1 address or a bounded rectangular range")
    points = []
    for address in addresses:
        match = _A1.fullmatch(address)
        if not match:
            raise ValueError("Choose a literal A1 address")
        column = 0
        for char in match[1].upper():
            column = 26 * column + ord(char) - ord("A") + 1
        row = int(match[2])
        if column > 16_384 or row > 1_048_576:
            raise ValueError("Address is outside an Excel workbook")
        points.append((column, row))
    if len(points) == 2 and (1 + abs(points[1][0] - points[0][0])) * (1 + abs(points[1][1] - points[0][1])) > 20_000:
        raise ValueError("Excel operations are limited to 20,000 cells")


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
        resolved = path.resolve(strict=True)
        if path != resolved or not path.is_file() or path.stat().st_nlink != 1:
            raise PermissionError("The Office document is unavailable")
        path = resolved
    else:
        directory = path.parent.resolve(strict=True)
        if directory != path.parent or not directory.is_dir() or path.exists() or path.is_symlink():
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


async def execute(registry, name: str, arguments: dict, allowed: tuple[Path, ...], permit, opened: dict[Path, object]) -> dict:
    if name not in _TOOLS or not allowed:
        raise PermissionError("Office workspace automation is unavailable")
    handler = registry._tool_manager.get_tool(name)
    params = dict(arguments)
    document_path = params.pop("document_path", None)
    if handler is None or params.keys() - (handler.parameters["properties"].keys() - {"doc", "book", "pres"}):
        raise ValueError("Unknown Office operation arguments")
    app = _app(name)
    document = None
    source = None
    if app in _APPS:
        document = approved(document_path, allowed)
        if document.suffix.lower() != _APPS[app]:
            raise ValueError("Choose an open macro-free document for the selected Office app")
        if document not in opened:
            raise PermissionError("Open this document through the current Windows lending lease first")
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
        if params["action"] == "select":
            _a1(params.get("arg"))
    if name == "excel_read_range" and params.get("range") is not None:
        _a1(params["range"])
    if name == "excel_write_range":
        _a1(params.get("start"), cell=True)
        rows = params.get("rows")
        if (not isinstance(rows, list) or not rows or any(not isinstance(row, list) for row in rows) or
                len(rows) * max(map(len, rows)) > 20_000 or
                any(cell is not None and not isinstance(cell, (str, int, float, bool)) for row in rows for cell in row)):
            raise ValueError("Supply at most 20,000 scalar spreadsheet cells")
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
    opened_token = win_office.workspace_opened_documents.set(opened)
    try:
        guarded = source or document
        with pinned_path(guarded) if guarded is not None else nullcontext():
            if source is not None:
                validate_package(source)
            permit()
            result = json.loads(await handler.run(params))
            permit()
        if not result.get("error"):
            if name == "office_status":
                result["approved_directories"] = [str(folder) for folder in allowed]
        return result
    finally:
        win_office.workspace_opened_documents.reset(opened_token)
        win_office.workspace_scope.reset(token)
