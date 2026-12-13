"""Job cards say in plain words when a job waits for the user's OK (real QML).

The daemon adds waiting_for_approval {action_id, approval_id, label} to a job
while its worker's action waits on an approval card. The card and the shared
JobsFeed helpers (BotPanel, Home, Bots pages) must show it, not "In progress".
Desktop and the Windows edition share these files.
"""

import os
import shutil
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
_dll_directory = os.add_dll_directory(str(Path(PySide6.__file__).parent)) if os.name == "nt" else None
from PySide6.QtCore import Q_ARG, Q_RETURN_ARG, Property, QMetaObject, QObject, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQuick import QQuickView
from PySide6.QtTest import QTest


class Bridge(QObject):
    connectedChanged = Signal()
    jobsResult = Signal(str, "QVariant", str)
    connected = Property(bool, lambda self: False, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {}, constant=True)

    @Slot(str, result=str)
    def detailFor(self, _):
        return "simple"

    @Slot(str, "QVariantMap")
    def jobsCall(self, _method, _params):
        pass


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
    harness.write_text("""import QtQuick
import CindroSidebar
Item { width: 420; height: 300
  JobsFeed { id: feed; objectName: "feed" }
  JobCard { id: card; objectName: "card"; width: parent.width } }
""")
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.bridge = Bridge(view)  # kept alive with the view
    view.rootContext().setContextProperty("bridge", view.bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    return view, view.rootObject().findChild(QObject, "card"), view.rootObject().findChild(QObject, "feed")


def call(obj, name, arg):
    return QMetaObject.invokeMethod(obj, name, Q_RETURN_ARG("QVariant"), Q_ARG("QVariant", arg))


WAITING = {"id": "j1", "title": "List the files on the PC", "state": "running", "active": True,
           "status": "Running a command on the PC", "started": 1, "created": 1,
           "waiting_for_approval": {"action_id": "a1", "approval_id": "p1",
                                    "label": "Run Get-ChildItem in PowerShell on Windows PC"}}


def test_card_and_feed_say_the_job_waits_for_your_ok(app, tmp_path):
    view, card, feed = _load(tmp_path)
    card.setProperty("job", WAITING)
    QTest.qWait(50)
    chip = card.findChild(QObject, "jobStateChip")
    line = card.findChild(QObject, "jobStatusLine")
    assert chip.property("text") == "Waiting for your OK"
    assert line.property("text") == "Waiting for your OK: Run Get-ChildItem in PowerShell on Windows PC"
    assert card.property("needsYou") is True
    assert call(feed, "labelOf", WAITING) == "Waiting for your OK"
    assert call(feed, "kindOf", WAITING) == "warn"
    view.close()


def test_without_an_open_approval_the_card_is_unchanged(app, tmp_path):
    view, card, feed = _load(tmp_path)
    plain = {k: v for k, v in WAITING.items() if k != "waiting_for_approval"}
    card.setProperty("job", plain)
    QTest.qWait(50)
    assert card.findChild(QObject, "jobStateChip").property("text") == "In progress"
    assert card.findChild(QObject, "jobStatusLine").property("text") == "Running a command on the PC"
    assert call(feed, "labelOf", plain) == "In progress" and call(feed, "labelOf", "needs_input") == "Needs you"
    # A finished job never shows an old wait.
    ended = dict(WAITING, active=False, state="done", result="Listed.")
    card.setProperty("job", ended)
    QTest.qWait(50)
    assert card.findChild(QObject, "jobStateChip").property("text") == "Done"
    assert call(feed, "labelOf", ended) == "Done"
    view.close()
