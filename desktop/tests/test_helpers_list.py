"""Helpers (temporary workers) list: real QML, sample session-tree rows."""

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
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQuick import QQuickView
from PySide6.QtTest import QTest


class Bridge(QObject):
    def __init__(self, detail="simple"):
        super().__init__()
        self.detail = detail

    connectedChanged = Signal()
    connected = Property(bool, lambda self: True, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {}, constant=True)

    @Slot(str, result=str)
    def detailFor(self, _):
        return self.detail


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _load(app, tmp_path, rows, detail="detailed"):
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
import QtQuick.Layouts
import CindroSidebar
Item { width: 240; height: 400; property alias list: helpers
  ColumnLayout { width: parent.width; HelpersList { id: helpers; objectName: "helpers"; Layout.fillWidth: true
    bots: [{id: "bot-a", identity: {name: "Idea Spark"}}] } } }
""")
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.bridge = Bridge(detail)  # keep it alive: QML holds no Python reference
    view.rootContext().setContextProperty("bridge", view.bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    helpers = view.rootObject().findChild(QObject, "helpers")
    helpers.setProperty("rows", rows)
    QTest.qWait(80)
    return view, helpers


def test_helpers_show_running_failed_and_recent_done_with_parent(app, tmp_path):
    now = int(time.time() * 1000)
    rows = [{"id": "parent", "parent": "", "standing_bot_id": "bot-a", "status": "idle", "updated": now},
            {"id": "w1", "parent": "parent", "agent": "video-watcher", "status": "worker_failed", "updated": now},
            {"id": "w2", "parent": "parent", "agent": "researcher", "status": "waiting_action", "updated": now - 5000},
            {"id": "w3", "parent": "parent", "agent": "old", "status": "worker_complete", "updated": now - 5 * 3600 * 1000}]
    view, helpers = _load(app, tmp_path, rows)
    shown = helpers.property("helpers").toVariant()
    assert [h["id"] for h in shown] == ["w2", "w1"]          # running first; stale finished hidden
    assert shown[0]["phase"] == "running" and shown[1]["phase"] == "failed"
    assert shown[1]["parentName"] == "Idea Spark"
    assert helpers.property("visible")
    view.close()


def test_helpers_hidden_without_helpers(app, tmp_path):
    view, helpers = _load(app, tmp_path, [{"id": "parent", "parent": "", "status": "idle"}])
    assert not helpers.property("visible")
    view.close()


def test_simple_mode_shows_one_chat_per_bot_without_helpers(app, tmp_path):
    # Simple mode: the bot's own chat is the only place; its workers stay out of sight.
    now = int(time.time() * 1000)
    rows = [{"id": "parent", "parent": "", "standing_bot_id": "bot-a", "status": "idle", "updated": now},
            {"id": "w1", "parent": "parent", "agent": "researcher", "status": "running", "updated": now}]
    view, helpers = _load(app, tmp_path, rows, detail="simple")
    assert not helpers.property("visible")
    view.close()
