"""Run one allowlisted request against LibreOffice using distribution PyUNO.

The caller opens this script with the system interpreter. The engine and the
office process share a private /tmp, so the UNO pipe is never a TCP listener.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
import re
import shutil
import sys
import time
from urllib.parse import unquote, urlsplit
import zipfile

MAX_CELLS = 20000
KINDS = {
    "excel": ("SpreadsheetDocument", "scalc", {"xlsx": "Calc MS Excel 2007 XML", "ods": "calc8"}),
    "word": ("TextDocument", "swriter", {"docx": "Office Open XML Text", "odt": "writer8",
                                      "pdf": "writer_pdf_Export", "txt": "Text", "rtf": "Rich Text Format"}),
    "powerpoint": ("PresentationDocument", "simpress", {"pptx": "Impress MS PowerPoint 2007 XML",
                                                        "odp": "impress8", "pdf": "impress_pdf_Export"}),
}
OPEN_FORMATS = {
    "excel": ("xlsx", "xls", "xlsm", "ods", "csv"),
    "word": ("docx", "doc", "docm", "odt", "txt", "rtf"),
    "powerpoint": ("pptx", "ppt", "pptm", "odp"),
}
COMPONENT_REGISTRY = {
    "excel": "calc.xcd", "word": "writer.xcd", "powerpoint": "impress.xcd",
}
OFFICE_PARTS = {
    "xlsx": "xl/workbook.xml", "docx": "word/document.xml", "pptx": "ppt/presentation.xml",
    "ods": "content.xml", "odt": "content.xml", "odp": "content.xml",
}
SLIDE_LAYOUTS = {1: 0, 2: 1, 11: 19, 12: 20}
CELL = re.compile(r"\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})")
COLUMN = re.compile(r"\$?([A-Za-z]{1,3})")
ROW = re.compile(r"\$?([1-9][0-9]{0,6})")
QUOTED = re.compile(r'''("(?:[^"]|"")*"|'(?:[^']|'')*')''')
FORMULA_FUNCTION = re.compile(r"([A-Za-z_][A-Za-z0-9_.]*)\s*\(")
LOCAL_FORMULAS = frozenset("""
    ABS ACOS AND ASIN ATAN AVERAGE AVERAGEIF AVERAGEIFS CEILING CHAR CHOOSE CLEAN
    CONCAT CONCATENATE COS COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS DATE DATEDIF
    DATEVALUE DAY DAYS DECIMAL EXACT EXP FIND FLOOR HLOOKUP HOUR IF IFERROR IFNA
    INDEX INT ISBLANK ISERROR ISNA ISNUMBER ISTEXT LEFT LEN LN LOG LOG10 LOOKUP
    LOWER MATCH MAX MAXIFS MEDIAN MID MIN MINIFS MINUTE MOD MONTH MROUND NOT NOW
    OR PI POWER PRODUCT PROPER QUOTIENT RAND RANDBETWEEN RANK REPLACE REPT RIGHT
    ROUND ROUNDDOWN ROUNDUP SECOND SIGN SIN SQRT STDEV SUBSTITUTE SUM SUMIF SUMIFS
    SUMPRODUCT SWITCH TAN TEXT TEXTJOIN TIME TIMEVALUE TODAY TRIM UPPER VALUE
    VLOOKUP WEEKDAY XLOOKUP XOR YEAR
""".split())


def property_(name, value):
    entry = uno.createUnoStruct("com.sun.star.beans.PropertyValue")
    entry.Name, entry.Value = name, value
    return entry


def connect(pipe):
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
    deadline = time.monotonic() + 12
    while True:
        try:
            context = resolver.resolve(f"uno:pipe,name={pipe};urp;StarOffice.ComponentContext")
            return context.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", context)
        except Exception:
            if time.monotonic() >= deadline:
                raise RuntimeError("LibreOffice did not open its private automation pipe") from None
            time.sleep(0.05)


def _documents(desktop, kind):
    if desktop is None:
        return []
    items = desktop.getComponents().createEnumeration()
    service = "com.sun.star." + ({"excel": "sheet", "word": "text", "powerpoint": "presentation"}[kind])
    service += "." + KINDS[kind][0]
    result = []
    while items.hasMoreElements():
        component = items.nextElement()
        if hasattr(component, "supportsService") and component.supportsService(service):
            result.append(component)
    return result


def _name(document):
    url = document.getURL()
    if url:
        return Path(unquote(urlsplit(url).path)).name
    return document.getTitle()


def _load(desktop, url, **kwargs):
    properties = {
        "MacroExecutionMode": uno.getConstantByName("com.sun.star.document.MacroExecMode.NEVER_EXECUTE"),
        "UpdateDocMode": uno.getConstantByName("com.sun.star.document.UpdateDocMode.NO_UPDATE"),
        "Silent": True,
        **kwargs,
    }
    loaded = desktop.loadComponentFromURL(url, "_blank", 0,
                                          tuple(property_(name, value) for name, value in properties.items()))
    if loaded is None:
        raise RuntimeError("LibreOffice did not open the document")
    return loaded


def _document(desktop, kind, selector=None, *, create=False):
    docs = _documents(desktop, kind)
    if selector is not None:
        matches = [
            item for item in docs
            if selector in (_name(item), item.getTitle(), unquote(urlsplit(item.getURL()).path))
        ]
        if len(matches) != 1:
            raise ValueError(f"Choose the exact name of one open {kind} document")
        return matches[0]
    current = desktop.getCurrentComponent()
    if current in docs:
        return current
    if len(docs) == 1:
        return docs[0]
    if not docs and create:
        return _load(desktop, "private:factory/" + KINDS[kind][1])
    raise ValueError(f"Choose an open {kind} document by its exact name")


def status(desktop):
    executable = shutil.which("libreoffice") or shutil.which("soffice")
    installations = []
    if executable:
        program = Path(executable).resolve().parent
        if program.name == "program":
            installations.append(program.parent)
        # Some distributions use an executable wrapper in /usr/bin.
        installations.extend(Path(path) for path in ("/usr/lib64/libreoffice", "/usr/lib/libreoffice"))
    result = {"backend": "libreoffice", "pyuno": True}
    for kind, component in COMPONENT_REGISTRY.items():
        documents = _documents(desktop, kind)
        result[kind] = {
            "installed": bool(documents) or any(
                (root / "share" / "registry" / component).is_file() for root in installations
            ),
            "running": bool(documents),
            "documents": [unquote(urlsplit(doc.getURL()).path) if doc.getURL() else _name(doc)
                          for doc in documents],
        }
    return result


def _private_path(path, roots):
    resolved = Path(path).resolve()
    profile = Path.home().resolve() / ".local/state/cindro-office"
    if (not any(resolved != Path(root) and resolved.is_relative_to(root) for root in roots)
            or resolved.is_relative_to(profile)):
        raise PermissionError("The document is outside this computer's private document roots")
    return resolved


def launch(desktop, kind):
    if kind not in KINDS:
        raise ValueError("Choose Calc, Writer or Impress")
    doc = _load(desktop, "private:factory/" + KINDS[kind][1])
    if doc not in _documents(desktop, kind):
        raise RuntimeError("LibreOffice did not open the requested application")
    return {"document": _name(doc), "app": kind, "verified": True}


def open_document(desktop, path, roots):
    path = _private_path(path, roots)
    suffix = Path(path).suffix.lower().lstrip(".")
    kind = next((key for key, extensions in OPEN_FORMATS.items() if suffix in extensions), None)
    if kind is None:
        raise ValueError("Choose a supported spreadsheet, document or presentation format")
    options = {}
    if suffix == "csv":
        options = {"FilterName": "Text - txt - csv (StarCalc)",
                   "FilterOptions": "44,34,76,1,,0,false,true,false,false,false,0,false"}
    already_open = next((doc for doc in _documents(desktop, kind) if doc.getURL() == path.as_uri()), None)
    if already_open is None:
        doc = _load(desktop, path.as_uri(), **options)
    else:
        doc = already_open
        doc.getCurrentController().getFrame().activate()
    if doc not in _documents(desktop, kind) or Path(uno.fileUrlToSystemPath(doc.getURL())) != path:
        raise RuntimeError("Could not verify the opened document type and path")
    return {"opened": str(path), "app": kind, "backend": "libreoffice", "verified": True}


def _verify_output(path, fmt):
    output = Path(path)
    if not output.is_file():
        raise RuntimeError("LibreOffice did not produce the requested output file")
    if fmt in OFFICE_PARTS:
        with zipfile.ZipFile(output) as archive:
            if archive.getinfo(OFFICE_PARTS[fmt]).file_size == 0:
                raise RuntimeError("LibreOffice produced an empty document package")
    elif fmt == "pdf":
        with output.open("rb") as saved:
            if saved.read(5) != b"%PDF-":
                raise RuntimeError("LibreOffice did not produce a PDF")


def _save(doc, kind, path, fmt, roots):
    filters = KINDS[kind][2]
    if fmt not in filters:
        raise ValueError("Format must be one of " + ", ".join(sorted(filters)))
    target = _private_path(path, roots)
    if target.suffix.lower() != "." + fmt:
        raise ValueError(f"The output path must end in .{fmt}")
    opts = (property_("FilterName", filters[fmt]), property_("Overwrite", True),
            property_("Silent", True))
    if fmt in {"pdf", "txt", "rtf"}:
        doc.storeToURL(target.as_uri(), opts)
    else:
        doc.storeAsURL(target.as_uri(), opts)
        if doc.getURL() != target.as_uri():
            raise RuntimeError("The document is not associated with the requested output path")
    _verify_output(target, fmt)
    return {"saved": str(target), "format": fmt, "verified": True}


def _column_number(letters):
    column = 0
    for letter in letters.upper():
        column = column * 26 + ord(letter) - ord("A") + 1
    return column - 1


def _cell_name(column, row):
    letters = ""
    while column >= 0:
        letters = chr(ord("A") + column % 26) + letters
        column = column // 26 - 1
    return f"{letters}{row + 1}"


def _address(area):
    address = area.getRangeAddress()
    start = _cell_name(address.StartColumn, address.StartRow)
    end = _cell_name(address.EndColumn, address.EndRow)
    return start if start == end else f"{start}:{end}"


def _ref(doc, sheet, ref):
    """Resolve an A1 range without accepting URI, expression or name syntax."""
    if not isinstance(ref, str) or len(ref) > 1024:
        raise ValueError("Supply an A1 address")
    prefix, bang, label = ref.strip().rpartition("!")
    if bang:
        if prefix.startswith("'") and prefix.endswith("'"):
            prefix = prefix[1:-1].replace("''", "'")
        sheet = doc.getSheets().getByName(prefix)
    else:
        label = ref.strip()
    first, colon, last = label.partition(":")
    a, b = CELL.fullmatch(first), CELL.fullmatch(last if colon else first)
    if a and b:
        x1, x2 = (_column_number(item[1]) for item in (a, b))
        y1, y2 = (int(item[2]) - 1 for item in (a, b))
    elif colon and (a := COLUMN.fullmatch(first)) and (b := COLUMN.fullmatch(last)):
        x1, x2 = (_column_number(item[1]) for item in (a, b))
        y1, y2 = 0, sheet.getRows().getCount() - 1
    elif colon and (a := ROW.fullmatch(first)) and (b := ROW.fullmatch(last)):
        y1, y2 = (int(item[1]) - 1 for item in (a, b))
        x1, x2 = 0, sheet.getColumns().getCount() - 1
    else:
        raise ValueError("Supply an A1 cell, rectangular range, row or column reference")
    if not (0 <= x1 <= x2 < sheet.getColumns().getCount() and 0 <= y1 <= y2 < sheet.getRows().getCount()):
        raise ValueError("The cell range is outside the sheet or its corners are reversed")
    return sheet, sheet.getCellRangeByPosition(x1, y1, x2, y2)


def _used(sheet):
    cursor = sheet.createCursor()
    cursor.gotoStartOfUsedArea(False)
    cursor.gotoEndOfUsedArea(True)
    return cursor


def _sheet(desktop, sheet, book, *, create=False):
    doc = _document(desktop, "excel", book, create=create)
    current = doc.getCurrentController()
    selected = doc.getSheets().getByName(sheet) if sheet else current.getActiveSheet()
    return doc, selected, current


def _selected(current):
    selected = current.getSelection()
    if not hasattr(selected, "getRangeAddress"):
        raise ValueError("Select a single rectangular cell range in Calc")
    return selected


def _bounded(area):
    address = area.getRangeAddress()
    count = (address.EndColumn - address.StartColumn + 1) * (address.EndRow - address.StartRow + 1)
    if count > MAX_CELLS:
        raise ValueError(f"{_address(area)} exceeds {MAX_CELLS} cells; request a smaller range")
    return address


def _contents(doc, sheet, area, formulas=False, display=False):
    _bounded(area)
    values = [list(row) for row in area.getDataArray()]
    result = {"book": _name(doc), "sheet": sheet.getName(), "address": _address(area), "values": values}
    if formulas:
        result["formulas"] = [list(row) for row in area.getFormulaArray()]
    if display:
        result["rows"] = [
            [area.getCellByPosition(column, row).getString() for column in range(len(items))]
            for row, items in enumerate(values)
        ]
    return result


def _formula_parts(value):
    return QUOTED.split(value)


def _formula_key(value):
    return "".join(segment if index % 2 else re.sub(r"\s+", "", segment).upper()
                   for index, segment in enumerate(_formula_parts(value)))


def _formula(value):
    parts = _formula_parts(value)
    outside = "".join(segment if index % 2 == 0 else '""'
                      for index, segment in enumerate(parts))
    if any(marker in outside for marker in ("[", "]", "#", "{", "}", "|")):
        raise ValueError("Array literals and external formula references need a trusted application workflow")
    if any(name.upper() not in LOCAL_FORMULAS for name in FORMULA_FUNCTION.findall(outside)):
        raise ValueError("Use a built-in local Calc formula from the supported function set")
    # UNO uses Calc's universal A1 form (Sheet.Name and semicolon separators).
    return "".join(segment if index % 2 else segment.replace(",", ";").replace("!", ".")
                   for index, segment in enumerate(parts))


def _cell_value(value, number_text):
    if value is None:
        return ""
    if isinstance(value, str):
        if number_text and re.fullmatch(r"[+-]?(?:0|[1-9][0-9]{0,14})(?:\.[0-9]+)?", value):
            converted = float(value)
            if math.isfinite(converted):
                return converted
        if len(value) > 32767:
            raise ValueError("A spreadsheet cell cannot exceed 32767 characters")
        return value
    if isinstance(value, (float, int)) and abs(value) <= 2**53 and math.isfinite(value):
        return float(value)
    raise ValueError("Cell values must be text, a supported number, a boolean or null")


def _write(doc, sheet, anchor, rows, *, number_text=False):
    if not rows:
        raise ValueError("Supply at least one row")
    width = max(map(len, rows))
    if not width or len(rows) * width > MAX_CELLS:
        raise ValueError(f"Table must contain between 1 and {MAX_CELLS} cells")
    position = anchor.getRangeAddress()
    area = sheet.getCellRangeByPosition(position.StartColumn, position.StartRow,
                                        position.StartColumn + width - 1, position.StartRow + len(rows) - 1)
    normalized = [[_cell_value(value, number_text) for value in row] + [""] * (width - len(row))
                  for row in rows]
    formulas = {(x, y): _formula(value)
                for y, row in enumerate(normalized) for x, value in enumerate(row)
                if isinstance(value, str) and value.startswith("=")}
    data = tuple(tuple("" if (x, y) in formulas else value for x, value in enumerate(row))
                 for y, row in enumerate(normalized))
    undo = doc.getUndoManager()
    label = "Cindro table edit " + str(time.monotonic_ns())
    undo.enterUndoContext(label)
    try:
        try:
            area.setDataArray(data)
            for (x, y), formula in formulas.items():
                area.getCellByPosition(x, y).setFormula(formula)
            received = area.getDataArray()
            for y, row in enumerate(data):
                for x, value in enumerate(row):
                    formula = formulas.get((x, y))
                    if formula is not None:
                        cell = area.getCellByPosition(x, y)
                        verified = (cell.getType().value == "FORMULA"
                                    and _formula_key(cell.getFormula()) == _formula_key(formula))
                    else:
                        verified = (received[y][x] == value)
                    if not verified:
                        raise RuntimeError("Calc did not confirm the requested cell content")
        finally:
            undo.leaveUndoContext()
    except Exception:
        if undo.isUndoPossible() and undo.getCurrentUndoActionTitle() == label:
            undo.undo()
        raise
    return {"book": _name(doc), "sheet": sheet.getName(), "address": _address(area),
            "rows": len(rows), "cols": width, "verified": True}


def _select(current, sheet, area):
    current.setActiveSheet(sheet)
    current.select(area)
    if _selected(current).getRangeAddress() != area.getRangeAddress():
        raise RuntimeError("Calc did not confirm the requested selection")


def excel_read(desktop, ref, sheet, book, formulas):
    doc, ws, _ = _sheet(desktop, sheet, book)
    ws, area = _ref(doc, ws, ref) if ref else (ws, _used(ws))
    return _contents(doc, ws, area, formulas=formulas)


def excel_write(desktop, ref, rows, sheet, book):
    doc, ws, _ = _sheet(desktop, sheet, book, create=True)
    ws, start = _ref(doc, ws, ref)
    return _write(doc, ws, start, rows)


def excel_run(desktop, action, arg, sheet, book, roots):
    if action == "new_workbook":
        return {"action": action, "book": _name(_load(desktop, "private:factory/scalc")), "verified": True}
    doc, ws, current = _sheet(desktop, sheet, book)
    sheets = doc.getSheets()
    result = {"action": action, "book": _name(doc), "sheet": ws.getName(), "verified": True}
    if action == "save":
        url = doc.getURL()
        if not url:
            raise ValueError("Use save_as with a private output path for an untitled workbook")
        path = _private_path(uno.fileUrlToSystemPath(url), roots)
        doc.store()
        if doc.isModified() or not path.is_file():
            raise RuntimeError("Calc did not confirm saving the workbook")
        result["saved"] = uno.fileUrlToSystemPath(url)
    elif action == "save_as":
        result.update(_save(doc, "excel", arg, Path(arg).suffix.lower().lstrip("."), roots))
        result["book"] = _name(doc)
    elif action == "recalc":
        doc.calculateAll()
    elif action == "autofit":
        used = _used(ws)
        used.getColumns().setPropertyValue("OptimalWidth", True)
    elif action == "add_sheet":
        name = arg or next(f"Sheet{i}" for i in range(1, sheets.getCount() + 2)
                           if not sheets.hasByName(f"Sheet{i}"))
        sheets.insertNewByName(name, sheets.getCount())
        if not sheets.hasByName(name):
            raise RuntimeError("Calc did not create the named sheet")
        result["sheet"] = name
    elif action == "activate_sheet":
        current.setActiveSheet(sheets.getByName(arg))
        if current.getActiveSheet().getName() != arg:
            raise RuntimeError("Calc did not activate the named sheet")
        result["sheet"] = arg
    elif action == "list_sheets":
        result["sheets"] = list(sheets.getElementNames())
    elif action == "select":
        ws, area = _ref(doc, ws, arg)
        _select(current, ws, area)
        result.update(sheet=ws.getName(), address=_address(area))
    else:
        raise ValueError("Unknown Calc workbook action")
    return result


def sheet_paste(desktop, rows, ref, book):
    doc, ws, current = _sheet(desktop, None, book)
    ws, anchor = _ref(doc, ws, ref) if ref is not None else (ws, _selected(current))
    return _write(doc, ws, anchor, rows, number_text=True)


def sheet_read_selection(desktop, book):
    doc, ws, current = _sheet(desktop, None, book)
    return _contents(doc, ws, _selected(current), display=True)


def sheet_goto(desktop, ref, book):
    doc, ws, current = _sheet(desktop, None, book)
    ws, area = _ref(doc, ws, ref)
    _select(current, ws, area)
    return {"goto": ref, "via": "uno", "sheet": ws.getName(), "address": _address(area), "verified": True}


def sheet_read_range(desktop, ref, book):
    doc, ws, _ = _sheet(desktop, None, book)
    ws, area = _ref(doc, ws, ref)
    return _contents(doc, ws, area, display=True)


def sheet_active(desktop, book):
    _doc, ws, current = _sheet(desktop, None, book)
    active = _selected(current)
    position = active.getRangeAddress()
    first = active.getCellByPosition(0, 0)
    return {"cell": _cell_name(position.StartColumn, position.StartRow), "address": _address(active),
            "sheet": ws.getName(), "formula_bar": first.getFormula(), "value": first.getString()}


def _sheet_format(area, action, doc):
    if action == "bold":
        field, on, off = "CharWeight", 150.0, 100.0
    elif action == "italic":
        field, on, off = "CharPosture", uno.Enum("com.sun.star.awt.FontSlant", "ITALIC"), uno.Enum("com.sun.star.awt.FontSlant", "NONE")
    elif action == "underline":
        field, on, off = "CharUnderline", 1, 0
    else:
        field = "NumberFormat"
        kind = "CURRENCY" if action == "format_currency" else "PERCENT"
        code = uno.getConstantByName("com.sun.star.util.NumberFormat." + kind)
        on = off = doc.getNumberFormats().getStandardFormat(code, area.getPropertyValue("CharLocale"))
    expected = off if area.getPropertyValue(field) == on else on
    area.setPropertyValue(field, expected)
    if area.getPropertyValue(field) != expected:
        raise RuntimeError("Calc did not confirm the requested formatting")


def _fill(area, down):
    _bounded(area)
    values = area.getDataArray()
    formulas = area.getFormulaArray()
    direction = uno.Enum("com.sun.star.sheet.FillDirection", "TO_BOTTOM" if down else "TO_RIGHT")
    mode = uno.Enum("com.sun.star.sheet.FillMode", "SIMPLE")
    date_mode = uno.Enum("com.sun.star.sheet.FillDateMode", "FILL_DATE_DAY")
    area.fillSeries(direction, mode, date_mode, 1.0, 0.0)
    received = area.getDataArray()
    actual_formulas = area.getFormulaArray()
    for y, row in enumerate(received):
        for x, value in enumerate(row):
            sx, sy = (x, 0) if down else (0, y)
            expected_formula = formulas[sy][sx].startswith("=")
            actual_formula = actual_formulas[y][x].startswith("=")
            if expected_formula != actual_formula or (not expected_formula and value != values[sy][sx]):
                raise RuntimeError("Calc did not confirm the filled cells")


def _next_data_edge(ws, column, row, direction, columns, rows):
    vertical = direction in {"up", "down"}
    forward = direction in {"down", "right"}
    if vertical:
        line = ws.getCellRangeByPosition(column, 0, column, rows)
        anchor, limit = row, rows
    else:
        line = ws.getCellRangeByPosition(0, row, columns, row)
        anchor, limit = column, columns
    occupied = []
    for address in line.queryContentCells(1 | 2 | 4 | 16).getRangeAddresses():
        first = address.StartRow if vertical else address.StartColumn
        last = address.EndRow if vertical else address.EndColumn
        occupied.append((first, last) if forward else (limit - last, limit - first))
    if not forward:
        anchor = limit - anchor
    destination = limit
    for first, last in sorted(occupied):
        if first <= anchor < last:
            destination = last
            break
        if anchor < first:
            destination = first
            break
    if not forward:
        destination = limit - destination
    return (column, destination) if vertical else (destination, row)


def _movement(ws, address, action, columns, rows):
    change, direction = action.split("_", 1)
    if direction not in {"up", "down", "left", "right"}:
        raise ValueError("Spreadsheet direction must be up, down, left or right")
    x1, y1, x2, y2 = address.StartColumn, address.StartRow, address.EndColumn, address.EndRow
    if change == "jump":
        x, y = _next_data_edge(ws, x1, y1, direction, columns, rows)
        return (x, y, x, y)
    x, y = _next_data_edge(ws, x2 if direction == "right" else x1,
                           y2 if direction == "down" else y1, direction, columns, rows)
    return (min(x, x1), min(y, y1), max(x, x2), max(y, y2))


def sheet_shortcut(desktop, action, repeat, book, roots):
    if not 1 <= repeat <= 20:
        raise ValueError("Repeat must be between 1 and 20")
    doc, ws, current = _sheet(desktop, None, book)
    action = action.strip().lower()
    if action == "save":
        if repeat != 1:
            raise ValueError("Save accepts repeat=1")
        return excel_run(desktop, "save", None, None, book, roots)
    for _ in range(repeat):
        ws = current.getActiveSheet()
        area = _selected(current)
        address = area.getRangeAddress()
        if action in {"undo", "redo"}:
            manager = doc.getUndoManager()
            titles = manager.getAllUndoActionTitles if action == "undo" else manager.getAllRedoActionTitles
            count = len(titles())
            if not count:
                raise RuntimeError(f"Calc has no operation available to {action}")
            getattr(manager, action)()
            if len(titles()) != count - 1:
                raise RuntimeError(f"Calc did not confirm the {action} operation")
        elif action in {"bold", "italic", "underline", "format_currency", "format_percent"}:
            _sheet_format(area, action, doc)
        elif action in {"fill_down", "fill_right"}:
            _fill(area, action == "fill_down")
        elif action == "clear":
            _bounded(area)
            area.clearContents(1 | 2 | 4 | 16)
            if any(value != "" for row in area.getDataArray() for value in row):
                raise RuntimeError("Calc did not confirm clearing the selected cells")
        elif action in {"next_sheet", "prev_sheet"}:
            sheets = doc.getSheets()
            next_index = (address.Sheet + (1 if action == "next_sheet" else -1)) % sheets.getCount()
            target_name = sheets.getByIndex(next_index).getName()
            excel_run(desktop, "activate_sheet", target_name, None, book, roots)
        else:
            columns, rows = ws.getColumns().getCount() - 1, ws.getRows().getCount() - 1
            if action == "select_all":
                bounds = (0, 0, columns, rows)
            elif action == "select_column":
                bounds = (address.StartColumn, 0, address.EndColumn, rows)
            elif action == "select_row":
                bounds = (0, address.StartRow, columns, address.EndRow)
            elif action == "go_top":
                bounds = (0, 0, 0, 0)
            elif action == "go_last_cell":
                end = _used(ws).getRangeAddress()
                bounds = (end.EndColumn, end.EndRow, end.EndColumn, end.EndRow)
            elif action == "next_cell":
                x, y = address.StartColumn, address.StartRow
                x, y = (x + 1, y) if x < columns else (0, min(y + 1, rows))
                bounds = (x, y, x, y)
            elif action.startswith(("jump_", "extend_")):
                bounds = _movement(ws, address, action, columns, rows)
            else:
                raise ValueError("Calc cannot verify that shortcut. Use scoped keyboard input for the interactive command.")
            _select(current, ws, ws.getCellRangeByPosition(*bounds))
    return {"action": action, "repeat": repeat, "verified": True, **sheet_active(desktop, book)}


def word_read(desktop, doc, max_chars):
    document = _document(desktop, "word", doc)
    text = document.getText().getString()
    limit = min(max(0, max_chars), 200000)
    return {"document": _name(document), "chars": len(text), "text": text[:limit], "truncated": len(text) > limit}


def word_insert(desktop, text, where, doc):
    if where not in {"start", "end", "cursor"}:
        raise ValueError("Where must be start, end or cursor")
    document = _document(desktop, "word", doc, create=True)
    if where == "cursor":
        target = document.getCurrentController().getViewCursor()
        area = target.getText()
        cursor = area.createTextCursorByRange(target)
    else:
        area = document.getText()
        cursor = area.createTextCursor()
        (cursor.gotoStart if where == "start" else cursor.gotoEnd)(False)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    cursor.setString(text)
    if cursor.getString().replace("\r\n", "\n").replace("\r", "\n") != text:
        raise RuntimeError("Writer did not confirm the inserted text")
    return {"document": _name(document), "inserted_chars": len(text), "where": where, "verified": True}


def word_replace(desktop, find, replace, doc, match_case, whole_word):
    if not find:
        raise ValueError("Supply nonempty text to find")
    document = _document(desktop, "word", doc)
    descriptor = document.createReplaceDescriptor()
    descriptor.setSearchString(find)
    descriptor.setReplaceString(replace)
    descriptor.setPropertyValue("SearchCaseSensitive", match_case)
    descriptor.setPropertyValue("SearchWords", whole_word)
    descriptor.setPropertyValue("SearchRegularExpression", False)
    count = document.replaceAll(descriptor)
    return {"document": _name(document), "replaced": count, "replaced_approx": count, "verified": True}


def word_save(desktop, path, fmt, doc, roots):
    return _save(_document(desktop, "word", doc), "word", path, fmt, roots)


def _shape_text(shape):
    return shape.getString() if hasattr(shape, "getString") else None


def _shape_name(shape, index):
    return shape.getName() or f"{shape.getShapeType().rsplit('.', 1)[-1]} {index}"


def ppt_list(desktop, pres):
    doc = _document(desktop, "powerpoint", pres)
    pages = doc.getDrawPages()
    if pages.getCount() > 300:
        raise ValueError("Presentation contains more than 300 slides")
    slides = []
    for i in range(pages.getCount()):
        page = pages.getByIndex(i)
        shapes = []
        if page.getCount() > 500:
            raise ValueError("Slide contains more than 500 shapes")
        for j in range(page.getCount()):
            shape = page.getByIndex(j)
            shapes.append({"index": j + 1, "name": _shape_name(shape, j + 1), "text": _shape_text(shape)})
        layout = page.getPropertyValue("Layout")
        compatible_layout = next((key for key, value in SLIDE_LAYOUTS.items() if value == layout), None)
        slides.append({"slide": i + 1, "layout": compatible_layout,
                       "libreoffice_layout": layout, "shapes": shapes})
    return {"presentation": _name(doc), "slides": slides}


def _shape_write(shape, text):
    if not hasattr(shape, "setString"):
        raise ValueError("The selected shape does not support text")
    shape.setString(text)
    if shape.getString().replace("\r", "\n") != text.replace("\r", "\n"):
        raise RuntimeError("Impress did not confirm the requested shape text")


def ppt_add(desktop, title, body, layout, index, pres):
    if layout not in SLIDE_LAYOUTS or (layout == 12 and (title or body)) or (layout == 11 and body):
        raise ValueError("Choose layout 1, 2, 11 or 12 and supply text for its available placeholders")
    existing = _documents(desktop, "powerpoint")
    if not existing and index not in (None, 1):
        raise ValueError("A new presentation begins with slide 1")
    doc = _document(desktop, "powerpoint", pres, create=True)
    pages = doc.getDrawPages()
    i = (index - 1 if index is not None else pages.getCount()) if existing else 0
    if not 0 <= i <= pages.getCount():
        raise ValueError("Slide index is outside the presentation")
    page = pages.insertNewByIndex(i) if existing else pages.getByIndex(0)
    page.setPropertyValue("Layout", SLIDE_LAYOUTS[layout])
    for value, suffixes in ((title, ("TitleTextShape",)), (body, ("OutlinerShape", "SubtitleShape"))):
        if not value:
            continue
        placeholder = next((shape for j in range(page.getCount()) if
                            (shape := page.getByIndex(j)).getShapeType().endswith(suffixes)), None)
        if placeholder is None:
            raise RuntimeError("Impress did not provide the expected layout placeholder")
        _shape_write(placeholder, value)
    return {"presentation": _name(doc), "slide": i + 1, "verified": True}


def ppt_set(desktop, slide, shape, text, pres):
    doc = _document(desktop, "powerpoint", pres)
    pages = doc.getDrawPages()
    if not 1 <= slide <= pages.getCount():
        raise ValueError("Choose a slide index from ppt_list_slides")
    page = pages.getByIndex(slide - 1)
    if shape.isdecimal():
        j = int(shape)
        matches = [(page.getByIndex(j - 1), j)] if 1 <= j <= page.getCount() else []
    else:
        matches = [(item, j + 1) for j in range(page.getCount())
                   if _shape_name(item := page.getByIndex(j), j + 1) == shape]
    if len(matches) != 1:
        raise ValueError("Choose a unique shape name or a 1-based index from ppt_list_slides")
    target, index = matches[0]
    _shape_write(target, text)
    return {"presentation": _name(doc), "slide": slide, "shape": _shape_name(target, index), "verified": True}


def ppt_export(desktop, path, fmt, pres, roots):
    return _save(_document(desktop, "powerpoint", pres), "powerpoint", path, fmt, roots)


OPERATIONS = {
    "status": status, "open": open_document, "launch": launch,
    "excel_read": excel_read, "excel_write": excel_write,
    "excel_run": excel_run, "sheet_paste": sheet_paste, "sheet_read_selection": sheet_read_selection,
    "sheet_goto": sheet_goto, "sheet_read_range": sheet_read_range, "sheet_active": sheet_active,
    "sheet_shortcut": sheet_shortcut, "word_read": word_read, "word_insert": word_insert,
    "word_replace": word_replace, "word_save": word_save, "ppt_list": ppt_list,
    "ppt_add": ppt_add, "ppt_set": ppt_set, "ppt_export": ppt_export,
}


def main():
    global uno
    try:
        import uno
    except ImportError:
        print(json.dumps({"error": "The system Python PyUNO package is missing",
                          "dependency_unavailable": True}))
        return
    try:
        request = json.load(sys.stdin)
        op = request["operation"]
        if op not in OPERATIONS or (not sys.argv[1] and op != "status"):
            raise ValueError("Invalid LibreOffice operation")
        desktop = connect(sys.argv[1]) if sys.argv[1] else None
        result = OPERATIONS[op](desktop, **request["arguments"])
        print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    except (RuntimeError, ValueError, OSError) as error:
        print(json.dumps({"error": str(error)[:600]}, ensure_ascii=False))
    except Exception as error:
        # UNO types may include file names or document text in their messages.
        print(json.dumps({"error": f"LibreOffice refused the operation ({type(error).__name__})"}))


if __name__ == "__main__":
    main()
