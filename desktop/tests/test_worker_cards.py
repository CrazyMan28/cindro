"""Worker and subagent cards in the bot's chat: real QML, only the daemon bridge is a fixture.

A job worker's approval is written into the bot's chat with the job it is for
(docs/TALKER_WORKER.md › Approvals from workers). The chat renders it as the
normal approval card with "For <job>"; a worker's question card says it too.

Run with PySide6 + pytest (QT_QPA_PLATFORM=offscreen).
"""

import json
import os
import shutil
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
_dll_directory = os.add_dll_directory(str(Path(PySide6.__file__).parent)) if os.name == "nt" else None
from PySide6.QtCore import Property, QObject, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQml import QQmlEngine, QQmlExpression
from PySide6.QtQuick import QQuickView
from PySide6.QtTest import QTest

CHAT = "sess_chat"
WORKER = "sess_worker"
APPROVAL = "ask-1234"
CARD = {"title": "Post the update to the team", "why": "Ask mode: you review every change", "risk": "high",
        "what": "mcp.fakeup.post_message", "choices": ["once", "deny"]}


class Bridge(QObject):
    connectedChanged = Signal()
    approvalsChanged = Signal()
    approvalForwarded = Signal(str, str, str)
    questionResolved = Signal(str)

    def __init__(self):
        super().__init__()
        self.answers = []
        self._pending = [{"id": APPROVAL, "session_id": WORKER, "chat_session_id": CHAT,
                          "job_title": "Post the update", "kind": "mcp", "question": "Post it?",
                          "card": CARD, "at": 1, "waiting": False}]

    connected = Property(bool, lambda self: True, notify=connectedChanged)
    pendingApprovals = Property("QVariantList", lambda self: self._pending, notify=approvalsChanged)
    uiPrefs = Property("QVariantMap", lambda self: {}, constant=True)
    actionHistory = Property("QVariantList", lambda self: [], constant=True)
    approvalOutcomes = Property("QVariantMap", lambda self: {}, constant=True)

    @Slot(str, result="QVariantMap")
    def approvalCard(self, _):
        return {}

    @Slot(str, str)
    def answerQuestion(self, qid, answer):
        self.answers.append((qid, answer))

    @Slot(str, str, str)
    def decideApproval(self, *args):
        self.answers.append(args)

    @Slot(str, result="QVariantMap")
    def cachedAction(self, _):
        return {}

    @Slot(str)
    def inspectAction(self, _):
        pass

    @Slot(str, result=str)
    def detailFor(self, _):
        return "simple"


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _load(tmp_path, body):
    source = Path(__file__).resolve().parents[1] / "qml"
    module = tmp_path / "CindroSidebar"
    module.mkdir()
    entries = ["module CindroSidebar"]
    for path in source.iterdir():
        if path.suffix not in (".qml", ".js"):
            continue
        shutil.copy(path, module / path.name)
        if path.suffix == ".qml":
            singleton = "singleton " if "pragma Singleton" in path.read_text(encoding="utf-8") else ""
            entries.append(f"{singleton}{path.stem} 1.0 {path.name}")
    (module / "qmldir").write_text("\n".join(entries))
    shutil.copytree(source.parent / "fonts", tmp_path / "fonts")
    harness = tmp_path / "Harness.qml"
    harness.write_text("import QtQuick\nimport QtQuick.Layouts\nimport CindroSidebar\n"
                       "Item { width: 560; height: 900\n" + body + "\n}\n")
    bridge = Bridge()
    window = QQuickView()
    window.engine().addImportPath(str(tmp_path))
    window.rootContext().setContextProperty("bridge", bridge)
    window.setSource(QUrl.fromLocalFile(str(harness)))
    assert window.status() == QQuickView.Ready, [e.toString() for e in window.errors()]
    window.resize(560, 900)
    window.show()
    QTest.qWait(80)
    return window, bridge


def _find(root, name):
    stack = [root]
    while stack:
        item = stack.pop()
        if item.objectName() == name:
            return item
        stack.extend(item.childItems())
    return None


def _plain(window, item):
    expression = QQmlExpression(QQmlEngine.contextForObject(item), item, "textFormat === Text.PlainText")
    value, _ = expression.evaluate()
    return value is True


def _delegate(kind, text, approval_id):
    return ("ChatDelegate { objectName: \"row\"; width: 540; index: 0; kind: \"%s\"; role: \"system\"; "
            "text: %s; callId: \"%s\"; toolName: \"\"; approvalId: \"%s\"; risk: \"\"; ok: true; "
            "streaming: false }" % (kind, json.dumps(text), approval_id, approval_id))


def test_approval_card_says_which_job_it_is_for(app, tmp_path):
    window, _ = _load(tmp_path, 'ApprovalCard { objectName: "card"; width: 540; compact: false\n'
                                '  ask: ({ id: "%s", card: %s, at: 1, jobTitle: "Post the update" }) }'
                      % (APPROVAL, json.dumps(CARD)))
    label = _find(window.rootObject(), "approvalFor")
    assert label is not None and label.isVisible()
    assert label.property("text") == "For Post the update"
    assert _plain(window, label)  # Text.PlainText: the title is model-written
    window.close()


def test_approval_card_without_a_job_has_no_for_line(app, tmp_path):
    window, _ = _load(tmp_path, 'ApprovalCard { objectName: "card"; width: 540; compact: false\n'
                                '  ask: ({ id: "%s", card: %s, at: 1 }) }' % (APPROVAL, json.dumps(CARD)))
    label = _find(window.rootObject(), "approvalFor")
    assert label is None or not label.isVisible()
    window.close()


def test_worker_approval_in_the_chat_transcript_is_the_normal_card_for_its_job(app, tmp_path):
    event = {"kind": "chat_card", "card_type": "approval", "card_id": APPROVAL, "chat_session_id": CHAT,
             "job_id": "job_1", "job_title": "Post the update", "card": CARD, "ts": 1}
    window, _ = _load(tmp_path, _delegate("chat_card", json.dumps(event), APPROVAL))
    root = window.rootObject()
    label = _find(root, "approvalFor")
    assert label is not None and label.isVisible() and label.property("text") == "For Post the update"
    card = label
    while card is not None and card.property("actionable") is None:
        card = card.parentItem()
    assert card is not None and card.property("actionable") is True  # answerable right here
    window.close()


def test_worker_question_card_says_which_job_asked(app, tmp_path):
    envelope = {"q": "Red or blue?", "options": ["Red", "Blue"], "kind": "", "for": "Pick a colour"}
    window, _ = _load(tmp_path, _delegate("question", json.dumps(envelope), "q-1"))
    label = _find(window.rootObject(), "questionFor")
    assert label is not None and label.isVisible()
    assert label.property("text") == "For Pick a colour"
    assert _plain(window, label)
    window.close()


def test_talker_question_card_has_no_job_line(app, tmp_path):
    envelope = {"q": "Which folder?", "options": ["Docs"], "kind": ""}
    window, _ = _load(tmp_path, _delegate("question", json.dumps(envelope), "q-2"))
    label = _find(window.rootObject(), "questionFor")
    assert label is None or not label.isVisible()
    window.close()
