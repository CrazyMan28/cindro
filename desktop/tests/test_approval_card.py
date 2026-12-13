"""Approval card: plain words on the card, internals only behind "Details".

Renders the real ApprovalCard.qml offscreen with a fake Bridge and a remote
Windows PC approval shaped exactly like the daemon's action record and card.
Set CINDRO_QML_CAPTURE_DIR to save a picture of the rendered card.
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
from PySide6.QtCore import Property, QObject, QPointF, Qt, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQuick import QQuickItem, QQuickView
from PySide6.QtTest import QTest

DEVICE = "3709f1c2a4b84e5d9c0e7a61b2d3c4e5"
NOW = int(time.time() * 1000)
FORBIDDEN = ("device:", "act_", "ask_", "remote__", "device.execute", "shell_run", "{")


class Bridge(QObject):
    connectedChanged = Signal()
    actionsChanged = Signal()
    approvalForwarded = Signal(str, str, str)

    def __init__(self, actions, detailed):
        super().__init__()
        self._actions = actions
        self._detailed = detailed
        self.decisions = []
        self.inspected = []

    connected = Property(bool, lambda self: True, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {"chat": "detailed" if self._detailed else "simple"}, constant=True)
    actionHistory = Property("QVariantList", lambda self: self._actions, notify=actionsChanged)
    approvalOutcomes = Property("QVariantMap", lambda self: {}, constant=True)
    pendingApprovals = Property("QVariantList", lambda self: [], constant=True)

    @Slot(str, result=str)
    def detailFor(self, _):
        return "detailed" if self._detailed else "simple"

    @Slot(str, result="QVariantMap")
    def cachedAction(self, _):
        return {}

    @Slot(str, str, str)
    def decideApproval(self, ask_id, choice, note):
        self.decisions.append((ask_id, choice, note))

    @Slot(str)
    def inspectAction(self, action_id):
        self.inspected.append(action_id)

    @Slot(str)
    def cancelAction(self, _):
        pass

    @Slot(str, str)
    def approveWithRecoveryPin(self, _id, _pin):
        pass


def changes(tool="shell_run", environment="windows_terminal", arguments=None, **extra):
    return {"device": DEVICE, "environment": environment, "where": "PowerShell/CMD on your Windows PC",
            "tool": tool, "arguments": arguments if arguments is not None else {
                "shell": "powershell", "command": "Get-ChildItem C:\\Users\\me\\Downloads | Remove-Item",
                "cwd": "C:\\Users\\me", "timeout_s": 60, "env": {"SECRET_LOOKING": "x"}}} | extra


def remote_record(change, choices=("once", "deny")):
    """The daemon's action record (ActionRow::publicJson) and approval card for a device call."""
    target = f"device:{DEVICE}/{change['environment']}"
    record = {"action_id": "act_9f3c1e2a77", "approval_id": "ask_77ab01cd", "session_id": "s1", "bot_id": "exec",
              "task_id": "task_5521", "tool": "remote__" + change["tool"], "operation": "device.execute",
              "continuation": "wait", "status": "awaiting_approval", "created_at": NOW, "expires_at": NOW + 600000,
              "approval_required": True, "can_cancel": True, "label": "Use shell run on yourmom — PowerShell/CMD on your Windows PC",
              "reason": "An existing tool rule requires your approval", "risk": "medium", "target": target,
              "bot_name": "Cindro", "decision_source": "mandatory_ask", "changes": change}
    card = {"title": record["label"], "risk": "medium", "choices": list(choices), "continuation": "wait",
            "target": target, "what": "device.execute", "rule_ids": ["GRANT-ASK"], "hash": "9a8b7c6d5e",
            "effective_mode": "Auto", "reviewer_called": False, "detail": change, "action_id": "act_9f3c1e2a77"}
    return record, {"id": "ask_77ab01cd", "card": card, "at": NOW}


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _load(tmp_path, ask, actions=(), detailed=False):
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
Rectangle { width: 460; height: 560; color: Tokens.bg
  ApprovalCard { id: card; objectName: "card"; x: 16; y: 16; width: 428; compact: false } }
""")
    bridge = Bridge(list(actions), detailed)
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.rootContext().setContextProperty("bridge", bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    card = view.rootObject().findChild(QObject, "card")
    card.setProperty("ask", ask)
    QTest.qWait(80)
    view.bridge = bridge
    return view, card


def _items(item):
    for child in item.childItems():
        yield child
        yield from _items(child)


def _shown_text(card):
    """Every visible Text on the card, as the user would read it."""
    return "\n".join(item.property("text") for item in _items(card)
                     if item.metaObject().className().startswith("QQuickText") and item.isVisible()
                     and item.property("text"))


def _button(card, name):
    return next(item for item in _items(card) if item.objectName() == name)


def _click(view, item):
    point = item.mapToScene(QPointF(item.width() / 2, item.height() / 2))
    QTest.mouseClick(view, Qt.LeftButton, Qt.NoModifier, point.toPoint())
    QTest.qWait(60)


def _close(view):
    # Tear the card down while the fake Bridge is still alive.
    view.setSource(QUrl())
    view.close()


def _capture(view, name):
    folder = os.environ.get("CINDRO_QML_CAPTURE_DIR")
    if folder:
        view.grabWindow().save(str(Path(folder) / name))


@pytest.mark.parametrize("detailed", [False, True])
def test_remote_command_reads_in_plain_words(app, tmp_path, detailed):
    record, ask = remote_record(changes(device_name="yourmom", place="PowerShell"))
    view, card = _load(tmp_path, ask, [record], detailed)
    shown = _shown_text(card)
    assert "Cindro wants to run this on yourmom (PowerShell)" in shown
    assert "Get-ChildItem C:\\Users\\me\\Downloads | Remove-Item" in shown
    assert "Folder: C:\\Users\\me" in shown
    assert "Only this one command is allowed." in shown
    assert "independent authentication" not in shown and "bound action" not in shown
    for internal in FORBIDDEN:
        assert internal not in shown, (internal, shown)
    assert _button(card, "approvalOnce").property("text") == "Allow once"
    assert _button(card, "approvalDeny").property("text") == "Deny"
    assert not _button(card, "approvalTask").isVisible()  # this approval offers no job-wide choice
    _capture(view, f"approval_{'detailed' if detailed else 'simple'}.png")

    _click(view, _button(card, "approvalDetails"))
    details = _shown_text(card)
    for internal in ("act_9f3c1e2a77", "ask_77ab01cd", "task_5521", "remote__shell_run", "device.execute",
                     f"device:{DEVICE}/windows_terminal", "GRANT-ASK"):
        assert internal in details, (internal, details)
    _capture(view, f"approval_{'detailed' if detailed else 'simple'}_details.png")
    _click(view, _button(card, "approvalOnce"))
    assert view.bridge.decisions == [("ask_77ab01cd", "once", "")]
    _close(view)


def test_card_without_action_record_uses_the_card_detail(app, tmp_path):
    # Before the action history arrives the card has only the daemon's ask card.
    _, ask = remote_record(changes(device_name="yourmom", place="CMD", arguments={"shell": "cmd", "command": "dir"}))
    view, card = _load(tmp_path, ask, detailed=True)
    shown = _shown_text(card)
    assert "Cindro wants to run this on yourmom (CMD)" in shown and "dir" in shown
    for internal in FORBIDDEN:
        assert internal not in shown, (internal, shown)
    _close(view)


def test_other_device_tools_list_their_arguments_not_json(app, tmp_path):
    change = changes("read_file", "windows_workspace", {"path": "C:\\Share\\notes.txt", "max_bytes": 4096,
                                                         "options": {"raw": True}}, device_name="yourmom")
    record, ask = remote_record(change, choices=("once", "task", "deny"))
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert "Cindro wants to use “read file” on yourmom (shared folders)" in shown
    assert "Path: C:\\Share\\notes.txt" in shown and "Max bytes: 4096" in shown
    assert "Only this one action is allowed." in shown
    for internal in FORBIDDEN + ("raw",):
        assert internal not in shown, (internal, shown)
    task = _button(card, "approvalTask")
    assert task.isVisible() and task.property("text") == "Always for this job"
    _click(view, task)
    assert view.bridge.decisions == [("ask_77ab01cd", "task", "")]
    _close(view)


def test_non_device_approval_keeps_its_own_title(app, tmp_path):
    ask = {"id": "ask_1", "at": NOW, "card": {"title": "Send the weekly report to Alice", "risk": "low",
                                              "choices": ["once", "deny"], "what": "mail.send", "target": "mail:alice"}}
    view, card = _load(tmp_path, ask)
    shown = _shown_text(card)
    assert "Send the weekly report to Alice" in shown and "mail.send" not in shown
    _close(view)
