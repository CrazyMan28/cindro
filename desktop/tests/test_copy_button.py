"""Copy button on messages and tool output: real QML, a fake Bridge that records the clipboard."""

import os
import shutil
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
_dll_directory = os.add_dll_directory(str(Path(PySide6.__file__).parent)) if os.name == "nt" else None
from PySide6.QtCore import QObject, QPointF, Qt, QUrl, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQuick import QQuickView
from PySide6.QtTest import QTest


class Bridge(QObject):
    def __init__(self):
        super().__init__()
        self.copied = []

    @Slot(str)
    def copyToClipboard(self, text):
        self.copied.append(text)


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _load(tmp_path, text):
    source = Path(__file__).resolve().parents[1] / "qml"
    module = tmp_path / "CindroSidebar"
    module.mkdir()
    entries = ["module CindroSidebar"]
    for path in source.iterdir():
        if path.suffix in (".qml", ".js"):
            shutil.copy(path, module / path.name)
            if path.suffix == ".qml":
                single = "singleton " if "pragma Singleton" in path.read_text(encoding="utf-8") else ""
                entries.append(f"{single}{path.stem} 1.0 {path.name}")
    (module / "qmldir").write_text("\n".join(entries))
    shutil.copytree(source.parent / "fonts", tmp_path / "fonts")
    harness = tmp_path / "Harness.qml"
    harness.write_text("""import QtQuick
import CindroSidebar
Item { width: 200; height: 60
  CopyButton { id: copy; objectName: "copy"; x: 10; y: 10; text: %s } }
""" % repr(text).replace("'", '"'))
    bridge = Bridge()
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.rootContext().setContextProperty("bridge", bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    QTest.qWait(50)
    return view, view.rootObject().findChild(QObject, "copy"), bridge


def _click(view, item):
    centre = item.mapToScene(QPointF(item.property("width") / 2, item.property("height") / 2)).toPoint()
    QTest.mouseClick(view, Qt.LeftButton, Qt.NoModifier, centre)
    QTest.qWait(30)


def test_click_copies_the_exact_text_and_says_copied(app, tmp_path):
    view, copy, bridge = _load(tmp_path, "line one\nline two")
    assert not copy.property("copied")
    _click(view, copy)
    assert bridge.copied == ["line one\nline two"]
    assert copy.property("copied")
    view.close()


def test_copied_resets_after_a_moment(app, tmp_path):
    view, copy, bridge = _load(tmp_path, "hello")
    _click(view, copy)
    assert copy.property("copied")
    QTest.qWait(1700)
    assert not copy.property("copied")
    view.close()


def test_keyboard_enter_copies(app, tmp_path):
    view, copy, bridge = _load(tmp_path, "keyed")
    copy.forceActiveFocus()
    QTest.keyClick(view, Qt.Key_Return)
    QTest.qWait(30)
    assert bridge.copied == ["keyed"]
    view.close()


def test_empty_text_copies_nothing(app, tmp_path):
    view, copy, bridge = _load(tmp_path, "")
    _click(view, copy)
    assert bridge.copied == []
    assert not copy.property("copied")
    view.close()
