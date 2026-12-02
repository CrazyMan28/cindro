"""Exercise Office COM handler selection with explicit document authorization."""
import asyncio
import sys
from types import SimpleNamespace

import pytest

if sys.platform == "win32":
    import server_windows  # noqa: F401

import office_device_tools as office
import sandbox_tools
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
    registry = sandbox_tools.registry()
    result = asyncio.run(office.execute(registry, "word_read", {"document_path": str(selected)}, (folder,), lambda: None))
    assert result["document"] == "allowed.docx" and result["text"] == "allowed"
    with pytest.raises(PermissionError):
        asyncio.run(office.execute(registry, "word_read", {"document_path": str(foreign)}, (folder,), lambda: None))
    with pytest.raises(ValueError):
        asyncio.run(office.execute(registry, "word_read", {"document_path": str(selected), "doc": str(foreign)},
                                   (folder,), lambda: None))
