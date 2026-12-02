"""Exercise Office COM handler selection with explicit document authorization."""
import asyncio
import sys
from types import SimpleNamespace
from zipfile import ZipFile

import pytest

if sys.platform == "win32":
    import server_windows  # noqa: F401

import office_device_tools as office
import real_desktop_tools
import win_office


def test_office_workspace_intersection_and_new_export_path(tmp_path):
    parent = tmp_path / "work"
    allowed = parent / "approved"
    private = tmp_path / "private"
    for folder in (allowed, private):
        folder.mkdir(parents=True)
    paths = office.shared_roots(office.roots([str(parent)]), office.roots([str(allowed)]))
    assert paths == (allowed,)
    private_file = private / "private.docx"
    private_file.touch()
    with pytest.raises(PermissionError):
        office.approved(str(private_file), paths)
    output = allowed / "export.pdf"
    assert office.approved(str(output), paths, exists=False) == output
    output.touch()
    with pytest.raises(PermissionError):
        office.approved(str(output), paths, exists=False)


def test_office_handler_reads_the_signed_document_even_if_another_is_active(tmp_path, monkeypatch):
    folder = tmp_path / "lent"
    folder.mkdir()
    selected, foreign = folder / "allowed.docx", tmp_path / "other.docx"
    for path in (selected, foreign):
        path.touch()
    documents = [SimpleNamespace(Name=p.name, FullName=str(p), Content=SimpleNamespace(Text=p.stem))
                 for p in (foreign, selected)]
    app = SimpleNamespace(ActiveDocument=documents[0], Documents=SimpleNamespace(Count=2, Item=lambda i: documents[i - 1]))
    monkeypatch.setattr(win_office, "_app", lambda *args, **kwargs: app)
    registry = real_desktop_tools.registry()
    call = lambda args, opened: asyncio.run(office.execute(registry, "word_read", args, (folder,), lambda: None, opened))
    result = call({"document_path": str(selected)}, {selected: documents[1]})
    assert result["document"] == "allowed.docx" and result["text"] == "allowed"
    with pytest.raises(PermissionError):
        call({"document_path": str(foreign)}, {foreign: documents[0]})
    with pytest.raises(PermissionError):
        call({"document_path": str(selected)}, {})
    with pytest.raises(ValueError):
        call({"document_path": str(selected), "doc": str(foreign)}, {selected: documents[1]})


def test_office_checks_package_and_excel_addresses(tmp_path):
    input_file = tmp_path / "fixture.xlsx"
    name, mime = office._PACKAGE_TYPES[".xlsx"]
    with ZipFile(input_file, "w") as package:
        package.writestr("[Content_Types].xml", f'<Types><Override PartName="{name}" ContentType="{mime}"/></Types>')
        package.writestr(name[1:], "<workbook/>")
    office.validate_package(input_file)
    with ZipFile(input_file, "a") as package:
        package.writestr("xl/macrosheets/sheet1.xml", "<macro/>")
    with pytest.raises(PermissionError):
        office.validate_package(input_file)
    office._a1("A1:B20")
    for address in ("global_range", "[book.xlsx]Sheet1!A1", "A1:XFD1048576"):
        with pytest.raises(ValueError):
            office._a1(address)


def test_office_export_preserves_a_destination_created_during_render(tmp_path):
    destination = tmp_path / "report.pdf"

    def write(staged):
        from pathlib import Path
        Path(staged).write_bytes(b"export")
        destination.write_bytes(b"existing document")

    token = win_office.workspace_scope.set((None, lambda path, **kwargs: office.approved(path, (tmp_path,), **kwargs)))
    try:
        with pytest.raises(PermissionError):
            win_office._workspace_export(str(destination), write)
    finally:
        win_office.workspace_scope.reset(token)
    assert destination.read_bytes() == b"existing document"
