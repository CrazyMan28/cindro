"""One chat per bot: a bot's workers in its chat, real QML with a stub Bridge.

Simple mode shows no worker lists and never pops the side panel open for one, but
the status line still counts running helpers and Stop still reaches them. Detailed
mode titles every worker list "Workers" and says whose worker a job is.
"""

import os
import shutil
import time
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
_dll_directory = os.add_dll_directory(str(Path(PySide6.__file__).parent)) if os.name == "nt" else None
from PySide6.QtCore import Property, QMetaObject, QObject, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQml import QQmlEngine, QQmlExpression
from PySide6.QtQuick import QQuickItem, QQuickView
from PySide6.QtTest import QTest

PLAIN_TEXT = 0  # Text.PlainText
SPOOF = '<img src="http://127.0.0.1:9/x.png">Pay <b>Bob</b>'


class Bridge(QObject):
    connectedChanged = Signal()
    sessionIdChanged = Signal()
    uiPrefsChanged = Signal()
    agentDispatched = Signal(str, str)
    subAgentTree = Signal("QVariantList")
    jobsResult = Signal(str, "QVariantMap", str)
    sessionsListed = Signal("QVariantList")

    def __init__(self, detail):
        super().__init__()
        self.detail = detail
        self.online = False
        self.calls = []

    connected = Property(bool, lambda self: self.online, notify=connectedChanged)
    sessionId = Property(str, lambda self: "chat1", notify=sessionIdChanged)
    uiPrefs = Property("QVariantMap", lambda self: {"detail": self.detail}, notify=uiPrefsChanged)

    def set_detail(self, detail):
        self.detail = detail
        self.uiPrefsChanged.emit()

    @Slot(str, result=str)
    def detailFor(self, _):
        return self.detail

    @Slot()
    def cancelSession(self):
        self.calls.append("cancelSession")

    @Slot()
    def loadSubAgentTree(self):
        self.calls.append("loadSubAgentTree")

    @Slot(str, "QVariantMap")
    def jobsCall(self, method, params):
        self.calls.append((method, dict(params)))

    @Slot(str)
    def openSession(self, sid):
        self.calls.append(("openSession", sid))


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _module(tmp_path):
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


def _view(app, tmp_path, qml, detail):
    _module(tmp_path)
    harness = tmp_path / "Harness.qml"
    harness.write_text(qml)
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.bridge = Bridge(detail)  # keep it alive: QML holds no Python reference
    view.rootContext().setContextProperty("bridge", view.bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    QTest.qWait(50)
    return view


def _texts(root):
    # Walk the visual tree: Repeater delegates are not QObject children.
    out, stack = [], [root]
    while stack:
        item = stack.pop()
        if item.metaObject().className().startswith("QQuickText") and not item.inherits("QQuickTextEdit"):
            out.append(item)
        stack.extend(item.childItems())
    return out


def _qml(item, expression):
    # PySide cannot convert QQuickText's enums; read them as numbers in QML.
    value, error = QQmlExpression(QQmlEngine.contextForObject(item), item, expression).evaluate()
    assert not error, error
    return value


def _format(item):
    return int(_qml(item, "Number(textFormat)"))


def _shown(item):
    while item is not None:
        if not item.property("visible"):
            return False
        item = item.parentItem()
    return True


# ---------------------------------------------------------------- JobCard

JOB_CARD = """import QtQuick
import CindroSidebar
Item { width: %(w)d; height: 200
  JobCard { id: card; objectName: "card"; width: parent.width; botName: "%(bot)s"
    job: ({ id: "job_1", title: "%(title)s", state: "%(state)s", active: true, question: "%(q)s",
            status: "", started: Date.now() %(extra)s }) } }
"""


def _card(app, tmp_path, bot="Ada", title="Run the auth tests", state="running", q="", w=420, extra=""):
    qml = JOB_CARD % {"bot": bot, "title": title, "state": state, "q": q, "w": w, "extra": extra}
    view = _view(app, tmp_path, qml, "detailed")
    return view, view.rootObject().findChild(QObject, "card")


def test_job_card_names_its_bot_in_a_label_that_never_elides(app, tmp_path):
    view, card = _card(app, tmp_path, title="A very long job title that will not fit in the card at all " * 3, w=360)
    label = card.findChild(QQuickItem, "jobCardBot")
    assert label is not None and _shown(label)
    assert label.property("text") == "Worker for Ada"
    assert _qml(label, "elide === Text.ElideNone") is True
    assert label.property("truncated") is False
    title = card.findChild(QQuickItem, "jobCardTitle")
    assert "Worker for" not in title.property("text")           # only the title elides
    assert title.property("truncated") is True
    view.close()


def test_job_card_accessible_name_says_whose_worker(app, tmp_path):
    view, card = _card(app, tmp_path)
    assert card.property("accessibleName") == "Run the auth tests, Worker for Ada, Working"
    view.close()


def test_job_card_without_a_bot_has_no_worker_label(app, tmp_path):
    view, card = _card(app, tmp_path, bot="")
    label = card.findChild(QQuickItem, "jobCardBot")
    assert label is None or not _shown(label)
    assert card.property("accessibleName") == "Run the auth tests, Working"
    view.close()


@pytest.mark.parametrize("state,question,chip,detail", [
    ("running", "", "Working", ""),
    ("queued", "", "Waiting to start", ""),
    ("needs_input", "Which branch?", "Needs you", "Needs you · Which branch?"),
])
def test_job_card_words_match_android(app, tmp_path, state, question, chip, detail):
    view, card = _card(app, tmp_path, state=state, q=question)
    assert card.property("stateText") == chip
    assert card.findChild(QQuickItem, "jobCardDetail").property("text") == detail
    view.close()


def test_coding_job_card_names_its_bot(app, tmp_path):
    view, card = _card(app, tmp_path, extra=', agent: "claude_code", agent_label: "Claude Code"')
    label = card.findChild(QQuickItem, "codingJobBot")
    assert label is not None and _shown(label)
    assert label.property("text") == "Worker for Ada"
    assert _qml(label, "elide === Text.ElideNone") is True
    view.close()


def test_jobs_feed_words_match_android(app, tmp_path):
    qml = """import QtQuick
import CindroSidebar
Item { JobsFeed { id: feed }
  property string running: feed.labelOf("running"); property string queued: feed.labelOf("queued") }
"""
    view = _view(app, tmp_path, qml, "detailed")
    root = view.rootObject()
    assert (root.property("running"), root.property("queued")) == ("Working", "Waiting to start")
    view.close()


# ---------------------------------------------------------------- the bot's chat

PANEL = """import QtQuick
import CindroSidebar
Item { width: 1100; height: 760
  JarvisPanel { id: panel; objectName: "panel"; anchors.fill: parent; botName: "Ada" } }
"""


def _panel(app, tmp_path, detail):
    view = _view(app, tmp_path, PANEL, detail)
    return view, view.rootObject().findChild(QObject, "panel")


def _helper_tree(view, title="Find flights", status="running"):
    now = int(time.time() * 1000)
    view.bridge.subAgentTree.emit([
        {"id": "chat1", "parent": "", "status": "idle", "updated": now},
        {"id": "kid", "parent": "chat1", "agent": "researcher", "title": title, "status": status, "updated": now},
    ])
    QTest.qWait(30)


def test_simple_mode_never_pops_the_side_panel_for_a_helper(app, tmp_path):
    view, panel = _panel(app, tmp_path, "simple")
    view.bridge.agentDispatched.emit("kid", "researcher")
    QTest.qWait(30)
    assert panel.property("peekOpen") is False
    view.close()


def test_detailed_mode_opens_the_side_panel_titled_workers(app, tmp_path):
    view, panel = _panel(app, tmp_path, "detailed")
    _helper_tree(view)
    view.bridge.agentDispatched.emit("kid", "researcher")
    QTest.qWait(30)
    assert panel.property("peekOpen") is True
    header = panel.findChild(QQuickItem, "peekTitle")
    assert header.property("text") == "Workers"
    view.close()


def test_workers_card_is_detailed_only_and_plain_text(app, tmp_path):
    view, panel = _panel(app, tmp_path, "simple")
    _helper_tree(view, title=SPOOF)
    panel.setProperty("peekOpen", True)                  # the user opened the side panel ("Watch")
    QTest.qWait(300)
    card = panel.findChild(QQuickItem, "workersCard")
    assert card is not None
    assert card.property("visible") is False
    view.bridge.set_detail("detailed")
    QTest.qWait(30)
    assert card.property("visible") is True
    texts = _texts(card)
    assert any(t.property("text") == "Workers" for t in texts)
    spoofed = [t for t in texts if "<img" in t.property("text")]
    assert spoofed, [t.property("text") for t in texts]
    assert all(_format(t) == PLAIN_TEXT for t in spoofed)
    view.close()


def test_simple_status_line_counts_running_helpers(app, tmp_path):
    view, panel = _panel(app, tmp_path, "simple")
    line = panel.findChild(QQuickItem, "chatStatusLine")
    assert line.property("shown") is False
    _helper_tree(view)
    assert line.property("shown") is True
    assert line.property("text") == "1 helper working · Find flights"
    _helper_tree(view, status="idle")                    # a finished helper does not count
    assert line.property("shown") is False
    view.close()


def test_status_line_skips_helpers_that_are_job_workers(app, tmp_path):
    view, panel = _panel(app, tmp_path, "simple")
    panel.setProperty("chatJobs", [{"id": "job_1", "title": "Run", "status": "Running tests", "state": "running",
                                    "active": True, "worker_session_id": "kid", "status_at": 1}])
    _helper_tree(view)
    line = panel.findChild(QQuickItem, "chatStatusLine")
    assert line.property("text") == "Running tests"
    view.close()


def test_stop_reaches_running_helpers_while_the_bot_is_idle(app, tmp_path):
    view, panel = _panel(app, tmp_path, "simple")
    send = panel.findChild(QQuickItem, "sendButton")
    assert send.property("stop") is False
    panel.setProperty("chatJobs", [{"id": "job_1", "title": "Run", "state": "running", "active": True,
                                    "worker_session_id": "w_job"}])
    _helper_tree(view)
    assert panel.property("busy") is False
    assert send.property("stop") is True
    QMetaObject.invokeMethod(panel, "stopTurn")
    assert ("jobs.cancel", {"id": "job_1"}) in view.bridge.calls
    assert "cancelSession" in view.bridge.calls          # session.cancel stops the children
    view.close()


def test_back_pill_names_the_bot(app, tmp_path):
    view, panel = _panel(app, tmp_path, "simple")
    now = int(time.time() * 1000)
    view.bridge.subAgentTree.emit([{"id": "chat1", "parent": "parent_chat", "status": "running", "updated": now}])
    QTest.qWait(30)
    back = panel.findChild(QQuickItem, "backToBot")
    assert back is not None and back.property("visible")
    assert back.property("text") == "Back to Ada"
    view.close()


# ---------------------------------------------------------------- Bots and Sessions pages

def test_bots_page_polls_helpers_only_in_detailed(app, tmp_path):
    qml = """import QtQuick
import CindroSidebar
Item { width: 1280; height: 800
  BotsPage { id: page; objectName: "page"; anchors.fill: parent } }
"""
    view = _view(app, tmp_path, qml, "simple")
    view.bridge.online = True
    view.bridge.connectedChanged.emit()
    page = view.rootObject().findChild(QObject, "page")
    page.setProperty("active", True)
    QTest.qWait(200)
    assert view.bridge.calls.count("loadSubAgentTree") == 0    # Simple lists no helpers: no polling
    view.bridge.set_detail("detailed")
    QTest.qWait(200)
    assert view.bridge.calls.count("loadSubAgentTree") >= 1
    view.close()


def _sessions(view):
    now = int(time.time() * 1000)
    view.bridge.sessionsListed.emit([
        {"id": "chat1", "title": "Plan the trip", "state": "idle", "updated": now},
        {"id": "kid1", "parent_session_id": "chat1", "state": "running", "updated": now},
        {"id": "kid2", "parent_session_id": "chat1", "state": "running", "updated": now},
    ])
    QTest.qWait(100)


def _badges(root):
    out, stack = [], [root]
    while stack:
        item = stack.pop()
        if item.objectName() == "liveWorkersBadge":
            out.append(item)
        stack.extend(item.childItems())
    return out


SESSIONS = """import QtQuick
import CindroSidebar
Item { width: 1100; height: 700
  SessionsPage { id: page; objectName: "page"; anchors.fill: parent } }
"""


def test_sessions_page_hides_the_workers_badge_in_simple(app, tmp_path):
    view = _view(app, tmp_path, SESSIONS, "simple")
    _sessions(view)
    badges = _badges(view.rootObject())
    assert len(badges) == 1
    assert badges[0].property("visible") is False
    view.close()


def test_sessions_page_says_workers_in_detailed(app, tmp_path):
    view = _view(app, tmp_path, SESSIONS, "detailed")
    _sessions(view)
    badges = _badges(view.rootObject())
    assert len(badges) == 1 and badges[0].property("visible") is True
    assert [t.property("text") for t in _texts(badges[0])] == ["2 workers"]
    view.close()


@pytest.mark.parametrize("job,text", [
    ({"id": "q", "state": "queued", "active": True}, "Waiting to start"),
    ({"id": "r", "state": "running", "active": True}, "Working"),
    ({"id": "t", "state": "running", "active": True, "title": "Book a trip"}, "Book a trip"),
    ({"id": "n", "state": "needs_input", "active": True}, "Needs you"),
    ({"id": "n", "state": "needs_input", "active": True, "question": "Which date?"}, "Needs you · Which date?"),
])
def test_status_line_words_match_android(app, tmp_path, job, text):
    # Android ChatStatus.kt statusLineText / jobPhrase say the same for the same state.
    qml = """import QtQuick
import CindroSidebar
Item { width: 600; height: 60; StatusLine { objectName: "line"; width: parent.width } }
"""
    view = _view(app, tmp_path, qml, "simple")
    line = view.rootObject().findChild(QQuickItem, "line")
    line.setProperty("jobs", [job])
    assert line.property("text") == text
    view.close()
