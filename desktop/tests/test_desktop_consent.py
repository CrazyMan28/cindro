"""Desktop consent asked by the Cindro app itself: real QML, a fake bridge."""

import os
import shutil
import time
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
_dll_directory = os.add_dll_directory(str(Path(PySide6.__file__).parent)) if os.name == "nt" else None
from PySide6.QtCore import Property, QObject, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication, QWindow
from PySide6.QtQml import QQmlApplicationEngine
from PySide6.QtTest import QTest


class Bridge(QObject):
    connectedChanged = Signal()
    desktopConsentRequested = Signal("QVariantMap")
    desktopConsentClosed = Signal(str)
    teamResult = Signal(str, "QVariantMap", str)
    connected = Property(bool, lambda self: True, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {}, constant=True)

    def __init__(self):
        super().__init__()
        self.replies = []

    @Slot(str, "QVariantMap")
    def teamCall(self, method, _params):
        if method == "bots.list":
            self.teamResult.emit(method, {"bots": [{"id": "bot-a", "identity": {"name": "Idea Spark", "colour": "#a185ff"}}]}, "")

    @Slot(str, bool, bool)
    def respondDesktopConsent(self, request_id, allow, remember):
        self.replies.append((request_id, allow, remember))

    @Slot(str, result=str)
    def detailFor(self, _):
        return "simple"


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _load(tmp_path):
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
    harness.write_text("import QtQuick\nimport CindroSidebar\nDesktopConsentDialog { }\n")
    bridge = Bridge()
    engine = QQmlApplicationEngine()
    engine.addImportPath(str(tmp_path))
    engine.rootContext().setContextProperty("bridge", bridge)
    engine.load(QUrl.fromLocalFile(str(harness)))
    roots = engine.rootObjects()
    assert roots, "DesktopConsentDialog did not load"
    return engine, bridge, roots[0]


def _find(item, name):
    for child in item.findChildren(QObject):
        if child.objectName() == name:
            return child
    return None


def _request(request_id="a" * 32, real_desktop=True):
    return {"id": request_id, "bot_id": "bot-a", "label": "this Windows desktop", "real_desktop": real_desktop,
            "expires": int(time.time() * 1000) + 60000}


def test_consent_window_names_the_bot_and_remembers_by_default(app, tmp_path):
    engine, bridge, dialog = _load(tmp_path)
    assert not dialog.property("visible")
    bridge.desktopConsentRequested.emit(_request())
    QTest.qWait(80)
    assert dialog.property("visible")
    assert dialog.property("botName") == "Idea Spark"
    assert "Let Idea Spark use this computer?" in _find(dialog, "consentTitle").property("text")
    assert _find(dialog, "consentRemember").property("checked")
    _find(dialog, "consentAllow").clicked.emit()
    QTest.qWait(30)
    assert bridge.replies == [("a" * 32, True, True)]
    assert not dialog.property("visible")


def test_consent_window_deny_and_engine_withdrawal(app, tmp_path):
    engine, bridge, dialog = _load(tmp_path)
    bridge.desktopConsentRequested.emit(_request("b" * 32, real_desktop=False))
    QTest.qWait(50)
    assert "use Chrome" in _find(dialog, "consentTitle").property("text")
    _find(dialog, "consentDeny").clicked.emit()
    assert bridge.replies == [("b" * 32, False, True)]
    bridge.desktopConsentRequested.emit(_request("c" * 32))
    QTest.qWait(50)
    assert dialog.property("visible")
    bridge.desktopConsentClosed.emit("c" * 32)   # the engine stopped waiting
    QTest.qWait(30)
    assert not dialog.property("visible")
