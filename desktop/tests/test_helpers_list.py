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
from PySide6.QtQml import QQmlEngine, QQmlExpression
from PySide6.QtQuick import QQuickItem, QQuickView
from PySide6.QtTest import QTest


class Bridge(QObject):
    def __init__(self, detail):
        super().__init__()
        self.detail = detail

    connectedChanged = Signal()
    uiPrefsChanged = Signal()
    connected = Property(bool, lambda self: True, notify=connectedChanged)
    # Notifies like the real Bridge, so Theme.detailedChat follows a live flip.
    uiPrefs = Property("QVariantMap", lambda self: {"detail": self.detail}, notify=uiPrefsChanged)

    def set_detail(self, detail):
        self.detail = detail
        self.uiPrefsChanged.emit()

    @Slot(str, result=str)
    def detailFor(self, _):
        return self.detail


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _texts(root):
    # Walk the visual tree: Repeater delegates are not QObject children.
    out, stack = [], [root]
    while stack:
        item = stack.pop()
        if item.metaObject().className().startswith("QQuickText") and not item.inherits("QQuickTextEdit"):
            out.append(item)
        stack.extend(item.childItems())
    return out


def _format(item):
    # PySide cannot convert QQuickText::TextFormat; read it as a number in QML.
    value, error = QQmlExpression(QQmlEngine.contextForObject(item), item, "Number(textFormat)").evaluate()
    assert not error, error
    return int(value)


def _load(app, tmp_path, rows, detail="detailed", bots=None):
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
  ColumnLayout { width: parent.width; HelpersList { id: helpers; objectName: "helpers"; Layout.fillWidth: true } } }
""")
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.bridge = Bridge(detail)  # keep it alive: QML holds no Python reference
    view.rootContext().setContextProperty("bridge", view.bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    helpers = view.rootObject().findChild(QObject, "helpers")
    helpers.setProperty("bots", bots if bots is not None else [{"id": "bot-a", "identity": {"name": "Idea Spark"}}])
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
    texts = [t.property("text") for t in _texts(helpers)]
    assert "Workers" in texts                                 # one word for every worker list
    assert "Worker for Idea Spark" in texts
    assert not any("Core" in t for t in texts)               # no "· Core" jargon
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
    assert len(helpers.property("helpers").toVariant()) == 1   # known, just not shown
    view.bridge.set_detail("detailed")                          # the user flips to Detailed
    QTest.qWait(30)
    assert helpers.property("visible")
    view.bridge.set_detail("simple")
    QTest.qWait(30)
    assert not helpers.property("visible")
    view.close()


def test_helper_labels_are_plain_text(app, tmp_path):
    # A model names its helpers: markup must never render (an <img src> made the app fetch a URL).
    now = int(time.time() * 1000)
    spoof = '<img src="http://127.0.0.1:9/x.png">Pay <b>Bob</b>'
    rows = [{"id": "parent", "parent": "", "standing_bot_id": "bot-a", "status": "idle", "updated": now},
            {"id": "w1", "parent": "parent", "agent": spoof, "parent_bot": "", "status": "running", "updated": now}]
    view, helpers = _load(app, tmp_path, rows, bots=[{"id": "bot-a", "identity": {"name": spoof}}])
    texts = [t for t in _texts(helpers) if "<img" in t.property("text")]
    assert len(texts) == 2, [t.property("text") for t in _texts(helpers)]
    assert all(_format(t) == 0 for t in texts)   # Text.PlainText
    view.close()


def test_hidden_ids_are_left_out(app, tmp_path):
    # The Bots page lists a job's worker session once, as the job.
    now = int(time.time() * 1000)
    rows = [{"id": "parent", "parent": "", "standing_bot_id": "bot-a", "status": "idle", "updated": now},
            {"id": "w1", "parent": "parent", "agent": "researcher", "status": "running", "updated": now},
            {"id": "w2", "parent": "parent", "agent": "writer", "status": "running", "updated": now}]
    view, helpers = _load(app, tmp_path, rows)
    helpers.setProperty("hideIds", ["w1"])
    QTest.qWait(30)
    assert [h["id"] for h in helpers.property("helpers").toVariant()] == ["w2"]
    view.close()
