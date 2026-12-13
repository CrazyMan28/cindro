"""Approval card: plain words on the card, internals only behind "Details".

Renders the real ApprovalCard.qml (and the chat row that hosts it) offscreen
with a fake Bridge and a remote Windows PC approval shaped exactly like the
daemon's action record and card. The plain-words helpers are checked against
design/approval-words.json, which Android's ApprovalWordsTest reads too.
Set CINDRO_QML_CAPTURE_DIR to save pictures of the rendered cards.
"""

import copy
import json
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
from PySide6.QtQml import QJSEngine
from PySide6.QtQuick import QQuickView
from PySide6.QtTest import QTest

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = json.loads((ROOT / "design" / "approval-words.json").read_text(encoding="utf-8"))
CASES = {case["name"]: case for case in FIXTURE["cases"]}
DEVICE = "3709f1c2a4b84e5d9c0e7a61b2d3c4e5"
NOW = int(time.time() * 1000)
# Internals and policy wording that must never reach the face of the card.
FORBIDDEN = ("device:", "act_", "ask_", "remote__", "device.execute", "shell_run", "{",
             "independent authentication", "bound action", "Time limit", "Only this one action",
             "existing tool rule", "default tool policy", "supervised restriction", "saved Ask override",
             "signed approval", "[REDACTED]", "Cancel action")


class Bridge(QObject):
    connectedChanged = Signal()
    actionsChanged = Signal()
    approvalsChanged = Signal()
    approvalForwarded = Signal(str, str, str)

    def __init__(self, actions, detailed, card=None):
        super().__init__()
        self._actions = actions
        self._detailed = detailed
        self._card = card or {}
        self.decisions = []
        self.answers = []

    connected = Property(bool, lambda self: True, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {"chat": "detailed" if self._detailed else "simple"}, constant=True)
    actionHistory = Property("QVariantList", lambda self: self._actions, notify=actionsChanged)
    approvalOutcomes = Property("QVariantMap", lambda self: {}, constant=True)
    pendingApprovals = Property("QVariantList", lambda self: [], notify=approvalsChanged)

    @Slot(str, result=str)
    def detailFor(self, _):
        return "detailed" if self._detailed else "simple"

    @Slot(str, result="QVariantMap")
    def cachedAction(self, _):
        return {}

    @Slot(str, result="QVariantMap")
    def approvalCard(self, _):
        return self._card

    @Slot(str, str, str)
    def decideApproval(self, ask_id, choice, note):
        self.decisions.append((ask_id, choice, note))

    @Slot(str, str)
    def answerQuestion(self, ask_id, answer):
        self.answers.append((ask_id, answer))

    @Slot(str)
    def inspectAction(self, _):
        pass

    @Slot(str)
    def cancelAction(self, _):
        pass

    @Slot(str, str)
    def approveWithRecoveryPin(self, _id, _pin):
        pass


def remote_record(change, choices=("once", "deny"), status="awaiting_approval", reason=None):
    """The daemon's action record (ActionRow::publicJson) and approval card for a device call."""
    change = copy.deepcopy(change)
    target = f"device:{DEVICE}/{change.get('environment', 'windows_terminal')}"
    record = {"action_id": "act_9f3c1e2a77", "approval_id": "ask_77ab01cd", "session_id": "s1", "bot_id": "exec",
              "task_id": "task_5521", "tool": "remote__" + change.get("tool", "shell_run"), "operation": "device.execute",
              "continuation": "wait", "status": status, "created_at": NOW, "expires_at": NOW + 600000,
              "approval_required": True, "can_cancel": True, "label": change.get("plain_title", "Use shell run"),
              "reason": reason or "This bot is set to ask you before each use of this device.", "risk": "medium",
              "target": target, "target_label": "Work PC (PowerShell)", "bot_name": change.get("bot_name", "Cindro"),
              "decision_source": "mandatory_ask", "changes": change}
    card = {"title": record["label"], "risk": "medium", "choices": list(choices), "continuation": "wait",
            "target": target, "what": "device.execute", "rule_ids": ["GRANT-ASK"], "hash": "9a8b7c6d5e",
            "effective_mode": "Auto", "reviewer_called": False, "detail": change, "action_id": "act_9f3c1e2a77",
            "action_hash": "9a8b7c6d5e4f3a2b1c", "policy_rev": 7, "why": record["reason"]}
    return record, {"id": "ask_77ab01cd", "card": card, "at": NOW}


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (ROOT / "desktop" / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _module(tmp_path):
    source = ROOT / "desktop" / "qml"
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


def _view(tmp_path, qml, bridge):
    _module(tmp_path)
    harness = tmp_path / "Harness.qml"
    harness.write_text(qml)
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.rootContext().setContextProperty("bridge", bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    view.bridge = bridge
    return view


def _load(tmp_path, ask, actions=(), detailed=False):
    view = _view(tmp_path, """import QtQuick
import CindroSidebar
Rectangle { width: 460; height: 900; color: Tokens.bg
  ApprovalCard { id: card; objectName: "card"; x: 16; y: 16; width: 428; compact: false } }
""", Bridge(list(actions), detailed))
    card = view.rootObject().findChild(QObject, "card")
    card.setProperty("ask", ask)
    QTest.qWait(80)
    return view, card


def _items(item):
    for child in item.childItems():
        yield child
        yield from _items(child)


def _shown_text(root):
    """Every visible text on the card, as the user would read it."""
    return "\n".join(item.property("text") for item in _items(root)
                     if item.metaObject().className().startswith("QQuickText") and item.isVisible()
                     and item.property("text"))


def _named(root, name):
    return next(item for item in _items(root) if item.objectName() == name)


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


# ---------------------------------------------------------------- shared words

@pytest.fixture(scope="module")
def words(app):
    engine = QJSEngine()
    source = (ROOT / "desktop" / "qml" / "ApprovalText.js").read_text(encoding="utf-8")
    result = engine.evaluate(source.replace(".pragma library", "", 1))
    assert not result.isError(), result.toString()

    def call(expression, *values):
        literals = ", ".join(json.dumps(value) for value in values)
        out = engine.evaluate(f"JSON.stringify({expression}({literals}))")
        assert not out.isError(), out.toString()
        return json.loads(out.toString())
    return call


@pytest.mark.parametrize("name", list(CASES))
def test_words_match_the_shared_fixture(words, name):
    case = CASES[name]
    changes = case["changes"]
    assert words("title", changes, case["status"]) == case["title"]
    assert words("command", changes) == case["command"]
    assert words("stdin", changes) == case["stdin"]
    assert words("commandStats", changes) == case["stats"]
    assert words("lines", changes) == case["lines"]
    assert words("lines", changes, True) == case["lines_all"]
    assert words("details", changes) == case["details"]
    assert words("warning", changes) == case["warning"]
    assert words("risk", changes, case["risk"]) == case["risk_shown"]
    assert words("fitsInline", changes) == case["fits_inline"]
    assert words("isCut", case["command"], False) == case["cut"]
    assert words("readyToApprove", changes, False, False) == case["ready"]
    assert words("readyToApprove", changes, True, True) == case["ready_open"]
    assert words("blockReason", changes, False, False) == case["block_reason"]


# ---------------------------------------------------------------- the card

@pytest.mark.parametrize("detailed", [False, True])
def test_remote_command_reads_in_plain_words(app, tmp_path, detailed):
    case = CASES["shell command waiting for approval"]
    record, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, [record], detailed)
    shown = _shown_text(card)
    assert case["title"] in shown
    assert _named(card, "approvalCommand").property("code") == case["command"]
    assert _named(card, "approvalStdin").property("code") == case["stdin"]  # in full, never cut
    for line in case["lines"]:
        assert line in shown, (line, shown)
    assert "This bot is set to ask you before each use of this device." in shown
    assert "Allow once allows only this one command." in shown
    assert "Expires in 10 min" in shown
    assert shown.count("Cindro") == 1, shown  # named once, in the title
    for internal in FORBIDDEN:
        assert internal not in shown, (internal, shown)
    assert _named(card, "approvalOnce").property("text") == "Allow once"
    assert _named(card, "approvalDeny").property("text") == "Deny"
    # A job-wide grant is only offered where the daemon offers one; device calls ask every time.
    assert not _named(card, "approvalTask").isVisible()
    _capture(view, f"approval_{'detailed' if detailed else 'simple'}.png")

    _click(view, _named(card, "approvalDetails"))
    details = _shown_text(card)
    for internal in ["act_9f3c1e2a77", "ask_77ab01cd", "task_5521", "remote__shell_run", "device.execute",
                     f"device:{DEVICE}/windows_terminal", "GRANT-ASK"] + case["details"]:
        assert internal in details, (internal, details)
    _capture(view, f"approval_{'detailed' if detailed else 'simple'}_details.png")
    _click(view, _named(card, "approvalOnce"))
    assert view.bridge.decisions == [("ask_77ab01cd", "once", "")]
    _close(view)


def test_long_command_is_never_cut_silently(app, tmp_path):
    change = copy.deepcopy(CASES["shell command waiting for approval"]["changes"])
    long_command = "\n".join(f"Write-Output step{i}" for i in range(40))
    change["command"] = change["arguments"]["command"] = long_command
    record, ask = remote_record(change)
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert f"40 lines · {len(long_command)} chars" in shown
    assert "continues, 30 more lines" in shown
    once = _named(card, "approvalOnce")
    assert not once.property("enabledBtn")  # nothing is approved unseen
    _click(view, once)
    assert view.bridge.decisions == []
    _click(view, _named(card, "approvalCommandMore"))
    assert "continues," not in _shown_text(card)
    assert once.property("enabledBtn")
    assert _named(card, "approvalCommand").property("code") == long_command
    _close(view)


def test_long_single_line_is_never_cut_silently(app, tmp_path):
    case = CASES["a long command must be opened before it is allowed"]
    record, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert case["stats"] in shown and "continues," in shown
    assert case["block_reason"] in shown  # says why Allow is off
    once = _named(card, "approvalOnce")
    assert not once.property("enabledBtn")
    _capture(view, "approval_long_line.png")
    _click(view, _named(card, "approvalCommandMore"))
    shown = _shown_text(card)
    assert case["command"] in shown and case["block_reason"] not in shown
    assert once.property("enabledBtn")
    _close(view)


@pytest.mark.parametrize("name", ["a part an older daemon hid can't be allowed",
                                  "a shell call whose command can't be shown can't be allowed"])
def test_a_command_the_card_cannot_show_cannot_be_allowed(app, tmp_path, name):
    case = CASES[name]
    record, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert case["block_reason"] in shown
    once = _named(card, "approvalOnce")
    assert not once.property("enabledBtn")
    _click(view, once)
    _click(view, _named(card, "approvalDetails"))
    assert not once.property("enabledBtn")
    assert view.bridge.decisions == []
    _close(view)


def test_typing_into_a_running_command_shows_no_job_id(app, tmp_path):
    case = CASES["typing into a running command names it, not its job id"]
    record, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert case["title"] in shown and "job_" not in shown
    _click(view, _named(card, "approvalDetails"))
    assert "job_id = job_0123456789abcdef" in _shown_text(card)
    _close(view)


def test_a_job_worker_card_names_the_bot_that_started_the_job_once(app, tmp_path):
    case = CASES["shell command waiting for approval"]
    record, ask = remote_record(case["changes"])
    record["bot_name"] = "job: Hold for names"  # what an older daemon stored for a job's worker
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert "job:" not in shown and shown.count("Cindro") == 1, shown
    _close(view)


def test_hidden_characters_are_shown_and_flagged(app, tmp_path):
    case = CASES["hidden characters become visible"]
    record, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert case["title"] in shown and case["command"] in shown
    assert "This command has hidden characters" in shown
    for hidden in ("\u009c", "\u202e", "\u200b", "\u2060", "\U000e0041", "\u00ad"):
        assert hidden not in shown
    _close(view)


def test_a_windows_line_ending_is_not_a_warning(app, tmp_path):
    case = CASES["a Windows line ending is just a new line"]
    record, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert case["stats"] in shown and "hidden" not in shown and "U+000D" not in shown
    _close(view)


def test_elevated_command_is_high_risk(app, tmp_path):
    case = CASES["elevated runs are high risk"]
    record, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert case["title"] in shown and "high risk" in shown and "As administrator: yes" in shown
    _close(view)


def test_other_device_tools_list_their_arguments(app, tmp_path):
    case = CASES["another device tool lists every argument, never JSON"]
    record, ask = remote_record(case["changes"], choices=("once", "task", "deny"))
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert case["title"] in shown
    for line in case["lines"]:
        assert line in shown, (line, shown)
    assert "allows only this one command" not in shown and "[object Object]" not in shown
    for internal in FORBIDDEN:
        assert internal not in shown, (internal, shown)
    # Some settings are only in Details: Allow waits until Details was opened, and says so.
    assert case["block_reason"] in shown
    task = _named(card, "approvalTask")
    assert task.isVisible() and task.property("text") == "Allow for this job"
    assert not task.property("enabledBtn")
    _click(view, _named(card, "approvalDetails"))
    assert task.property("enabledBtn") and case["block_reason"] not in _shown_text(card)
    _click(view, task)
    assert view.bridge.decisions == [("ask_77ab01cd", "task", "")]
    _close(view)


def test_card_without_action_record_uses_the_card_detail(app, tmp_path):
    case = CASES["shell command waiting for approval"]
    _, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, detailed=True)
    shown = _shown_text(card)
    assert case["title"] in shown and case["command"] in shown
    for internal in FORBIDDEN[:-1]:
        assert internal not in shown, (internal, shown)
    _close(view)


def test_card_keeps_plain_words_while_waiting_for_the_phone(app, tmp_path):
    case = CASES["shell command waiting for approval"]
    record, ask = remote_record(case["changes"])
    view, card = _load(tmp_path, ask, [record])
    _click(view, _named(card, "approvalOnce"))
    view.bridge.approvalForwarded.emit("ask_77ab01cd", "forwarded_to_phone", "")
    QTest.qWait(60)
    shown = _shown_text(card)
    assert "Waiting for your fingerprint on your phone…" in shown and case["title"] in shown
    _close(view)


def test_past_actions_read_in_the_past_tense(app, tmp_path):
    case = CASES["shell command waiting for approval"]
    record, ask = remote_record(case["changes"], status="completed")
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert "Ran a command on Work PC (PowerShell)" in shown and "wants to" not in shown
    _close(view)


def test_reviewer_verdict_stays_on_the_card(app, tmp_path):
    record, ask = remote_record(CASES["shell command waiting for approval"]["changes"])
    ask["card"].update(reviewer_called=True, reviewer_verdict={"verdict": "ask"})
    view, card = _load(tmp_path, ask, [record])
    assert "Reviewer: ask" in _shown_text(card)
    _close(view)


def test_a_bot_named_admin_keeps_its_name(app, tmp_path):
    change = copy.deepcopy(CASES["shell command waiting for approval"]["changes"])
    change["plain_title"] = "admin wants to run this on Work PC (PowerShell)"
    record, ask = remote_record(change)
    view, card = _load(tmp_path, ask, [record])
    assert "admin wants to run this on Work PC (PowerShell)" in _shown_text(card)
    _close(view)


def test_non_device_card_keeps_its_title_and_notices(app, tmp_path):
    record = {"action_id": "act_2", "approval_id": "ask_2", "status": "awaiting_approval", "label": "Send the weekly report",
              "risk": "low", "decision_source": "fail_closed", "continuation": "wait", "bot_name": "Ledger",
              "created_at": NOW, "expires_at": NOW + 600000, "can_cancel": True}
    ask = {"id": "ask_2", "at": NOW, "card": {"title": "Send the weekly report", "risk": "low",
                                              "choices": ["once", "deny"], "what": "mail.send", "target": "mail:alice"}}
    view, card = _load(tmp_path, ask, [record])
    shown = _shown_text(card)
    assert "Send the weekly report" in shown and "mail.send" not in shown
    assert "Approval required while reviewer is unavailable" in shown
    assert "Task suspended until this action resolves" in shown
    assert "Cancel action" not in shown
    _close(view)


# ---------------------------------------------------------------- the chat row

def test_chat_row_keeps_the_plain_card_after_allow_once(app, tmp_path):
    """The chat row used to fall back to its old layout (What: device.execute →
    device:…, policy rev) once the approval was sent to the phone."""
    case = CASES["shell command waiting for approval"]
    record, ask = remote_record(case["changes"])
    bridge = Bridge([record], False, card=ask["card"])
    text = json.dumps({"kind": "approval", "q": "Approve?", "options": ["Allow once", "Deny"]})
    view = _view(tmp_path, """import QtQuick
import CindroSidebar
Rectangle { width: 520; height: 900; color: Tokens.bg
  ChatDelegate { id: row; objectName: "row"; width: 480; index: 0; kind: "question"; role: ""
    text: %s; callId: ""; toolName: ""; approvalId: "ask_77ab01cd"; risk: "medium"; ok: true; streaming: false } }
""" % json.dumps(text), bridge)
    QTest.qWait(120)
    row = view.rootObject().findChild(QObject, "row")
    assert case["title"] in _shown_text(row)
    _click(view, _named(row, "approvalOnce"))
    assert bridge.decisions == [("ask_77ab01cd", "once", "")]
    bridge.approvalForwarded.emit("ask_77ab01cd", "forwarded_to_phone", "")
    QTest.qWait(120)
    shown = _shown_text(row)
    assert case["title"] in shown and "Waiting for your fingerprint on your phone…" in shown
    for internal in ("What: ", "device.execute", "device:", "policy rev"):
        assert internal not in shown, (internal, shown)
    _close(view)
