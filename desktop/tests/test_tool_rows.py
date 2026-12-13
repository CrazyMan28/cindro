"""I4: Detailed tool rows read as plain sentences (real QML, real ToolWords.js).

The raw tool name and JSON sit behind the row's expander, hidden characters are
made visible there, and the sentence is plain text. The QML engine itself must
reproduce design/tool-words.json, the fixture Android's ToolWordsTest.kt reads.

Run with PySide6 + pytest (QT_QPA_PLATFORM=offscreen). Set CINDRO_TOOL_ROWS_SHOT
to a .png path to save a screenshot of the rows.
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
from PySide6.QtCore import Q_ARG, Q_RETURN_ARG, Property, QMetaObject, QObject, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQuick import QQuickItem, QQuickView
from PySide6.QtTest import QTest

ROOT = Path(__file__).resolve().parents[2]


class Bridge(QObject):
    connectedChanged = Signal()
    connected = Property(bool, lambda self: True, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {"chat": "detailed"}, constant=True)
    pendingApprovals = Property("QVariantList", lambda self: [], constant=True)

    @Slot(str, result=str)
    def detailFor(self, _):
        return "detailed"


def tool(name, args, output="", done=True, ok=True, label="", server=""):
    text = json.dumps({"i": json.dumps(args, indent=2, ensure_ascii=False), "o": output, "d": done,
                       "s": server, "l": label})
    return {"kind": "tool", "text": text, "toolName": name, "ok": ok}


ROWS = [
    tool("mcp__cindro_gateway__office_pc__shell_run", {"shell": "powershell", "command": "Get-ChildItem C:\\Users\\me\\src"},
         "    Directory: C:\\Users\\me\\src\n\nMode  Name\nd---- auth", label="Listing the project folder",
         server="cindro_gateway"),
    tool("computer_use__app_launch", {"app": "chrome"}, "Chrome is open on the agent desktop."),
    tool("Read", {"file_path": "/home/me/src/README.md"}, "# Auth service\nIssues and verifies session tokens."),
    tool("mcp__cindro__notes_append", {"text": "Token logic now lives in src/auth/token.ts"}, "ok"),
    tool("Bash", {"command": "echo \u202egnp.exe <b>bold</b>"}, "", done=False),
    tool("mcp__cindro_gateway__frobnicate_widget", {}, "nope", ok=False, label="Checking your schedule"),
]
SENTENCES = [
    "Ran a command on office pc (PowerShell): Get-ChildItem C:\\Users\\me\\src",
    "Opened Chrome",
    "Read README.md",
    "Added to the shared notes",
    "Running a command: echo gnp.exe <b>bold</b>",
    "Checking your schedule",
]


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (ROOT / "desktop" / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _load(tmp_path, rows):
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
    harness = tmp_path / "Harness.qml"
    harness.write_text("""import QtQuick
import CindroSidebar
import "CindroSidebar/ToolWords.js" as TW
import "CindroSidebar/ToolRows.js" as ToolRows
Rectangle {
  width: 680; height: 620; color: Tokens.bg
  property var rows: []
  property var fixture: null
  // PySide6 cannot convert QQuickText::TextFormat; read it here.
  function formatOf(item) { return item.textFormat === Text.PlainText ? "plain" : "other:" + item.textFormat }
  function setSimple(on) { Theme.detailedChat = !on }
  // An activity transcript (the Computer page's): raw brain events in.
  ListModel { id: tx }
  function feed(events) { for (var i = 0; i < events.length; i++) ToolRows.append(tx, events[i]) }
  function activityKinds() { var out = []; for (var i = 0; i < tx.count; i++) out.push(tx.get(i).kind); return out }
  // The QML engine (not only node) must reproduce the shared fixture.
  readonly property var failures: {
    if (!fixture) return null
    var out = []
    function eq(label, got, want) { if (got !== want) out.push(label + ": got " + JSON.stringify(got) + " want " + JSON.stringify(want)) }
    for (var i = 0; i < fixture.cases.length; i++) {
      var c = fixture.cases[i]
      var a = c.argsText !== undefined ? c.argsText : JSON.stringify(c.args)
      eq(c.name + " running", TW.describe(c.name, a, false, c.label || ""), c.running)
      eq(c.name + " done", TW.describe(c.name, a, true, c.label || ""), c.done)
    }
    for (var j = 0; j < fixture.clean.length; j++) eq("clean " + j, TW.clean(fixture.clean[j]["in"]), fixture.clean[j].out)
    for (var k = 0; k < fixture.reveal.length; k++) eq("reveal " + k, TW.reveal(fixture.reveal[k]["in"]), fixture.reveal[k].out)
    for (var t in fixture.bare) {
      eq("bare " + t + " running", TW.describe(t, "", false, ""), fixture.bare[t][0])
      eq("bare " + t + " done", TW.describe(t, "", true, ""), fixture.bare[t][1])
    }
    eq("known tools", JSON.stringify(TW.knownTools().sort()), JSON.stringify(Object.keys(fixture.bare).sort()))
    return out
  }
  Column {
    id: col; x: 8; y: 14; width: parent.width - 30
    Repeater {
      model: rows
      delegate: ChatDelegate {
        required property var modelData
        objectName: "row" + index
        width: col.width
        rowGap: 8
        animateIn: false
        kind: modelData.kind; role: "tool"; text: modelData.text; callId: "c" + index
        toolName: modelData.toolName; approvalId: ""; risk: ""; ok: modelData.ok; streaming: false
      }
    }
    Repeater {
      model: tx
      delegate: ChatDelegate {
        objectName: "act" + index
        width: col.width; simpleProjection: false; animateIn: false; rowGap: 0
      }
    }
  }
}
""")
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.bridge = Bridge()  # keep it alive: the context property alone does not
    view.rootContext().setContextProperty("bridge", view.bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    view.rootObject().setProperty("rows", rows)
    QTest.qWait(120)
    return view


def _items(item):
    """Every visual descendant (delegates are visual children, not QObject children)."""
    for child in item.childItems():
        yield child
        yield from _items(child)


def _find(item, name):
    return next((child for child in _items(item) if child.objectName() == name), None)


def _row(view, i):
    row = _find(view.rootObject(), f"row{i}")
    assert row is not None, f"row{i} missing"
    return row


def _format(view, item):
    return QMetaObject.invokeMethod(view.rootObject(), "formatOf", Q_RETURN_ARG("QVariant"), Q_ARG("QVariant", item))


def _visible_texts(item):
    return [child.property("text") for child in _items(item)
            if child.metaObject().className().startswith("QQuickText") and child.isVisible()]


def test_qml_engine_reproduces_the_shared_fixture(app, tmp_path):
    view = _load(tmp_path, [])
    view.rootObject().setProperty("fixture", json.loads((ROOT / "design" / "tool-words.json").read_text(encoding="utf-8")))
    failures = view.rootObject().property("failures")
    failures = failures.toVariant() if hasattr(failures, "toVariant") else failures
    assert failures == [], "\n".join(failures)
    view.close()


def test_detailed_rows_read_as_sentences_with_raw_behind_the_expander(app, tmp_path):
    view = _load(tmp_path, ROWS)
    for i, (row_data, want) in enumerate(zip(ROWS, SENTENCES)):
        row = _row(view, i)
        sentence = _find(row, "toolSentence")
        assert sentence is not None and sentence.isVisible()
        assert sentence.property("text") == want
        assert _format(view, sentence) == "plain"
        shown = "\n".join(_visible_texts(row))
        # Collapsed: no raw tool name, no JSON, no hidden characters anywhere.
        if "_" in row_data["toolName"]:  # a raw identifier; "Read" is also the verb
            assert row_data["toolName"] not in shown and "__" not in shown
        assert '"command"' not in shown and '"file_path"' not in shown and '"app"' not in shown
        assert "\u202e" not in shown
        assert not _find(row, "toolRaw").isVisible()
    if os.environ.get("CINDRO_TOOL_ROWS_SHOT"):
        _find(_row(view, 0), "toolCard").setProperty("expanded", True)
        QTest.qWait(400)
        assert view.grabWindow().save(os.environ["CINDRO_TOOL_ROWS_SHOT"])
    view.close()


def test_expander_shows_the_raw_name_and_json_with_hidden_characters_revealed(app, tmp_path):
    view = _load(tmp_path, ROWS)
    row = _row(view, 4)  # the Bash call with a right-to-left override in it
    _find(row, "toolCard").setProperty("expanded", True)
    QTest.qWait(300)
    assert _find(row, "toolRaw").isVisible()
    assert _find(row, "toolRawName").property("text") == "Bash"
    raw = _find(row, "toolRawInput")
    assert raw.isVisible() and _format(view, raw) == "plain"
    assert '"command"' in raw.property("text")
    assert "\\u202E" in raw.property("text") and "\u202e" not in raw.property("text")
    first = _row(view, 0)
    _find(first, "toolCard").setProperty("expanded", True)
    QTest.qWait(300)
    assert _find(first, "toolRawName").property("text") == \
        "mcp__cindro_gateway__office_pc__shell_run  · cindro_gateway"
    view.close()


def test_activity_transcript_merges_a_finished_call_into_one_done_row(app, tmp_path):
    """The Computer page's transcript (ToolRows.js) folds tool_result into its
    tool_call row, so a finished call reads in the past tense and keyboard and
    screen-reader users get the same card as the chat."""
    view = _load(tmp_path, [])
    activity = view.rootObject()
    QMetaObject.invokeMethod(activity, "feed", Q_ARG("QVariant", [
        {"kind": "tool_call", "call_id": "k1", "name": "cindro_gateway__office_pc__shell_run",
         "args": {"shell": "powershell", "command": "dir"}, "label": "Listing files"},
        {"kind": "tool_result", "call_id": "k1", "ok": True, "output": "a.txt"},
        {"kind": "tool_call", "call_id": "k2", "name": "Read", "args": {"file_path": "/x/notes.md"}},
    ]))
    QTest.qWait(150)
    kinds = QMetaObject.invokeMethod(activity, "activityKinds", Q_RETURN_ARG("QVariant"))
    kinds = kinds.toVariant() if hasattr(kinds, "toVariant") else kinds
    assert list(kinds) == ["tool", "tool"]
    done = _find(activity, "act0")
    assert _find(done, "toolSentence").property("text") == "Ran a command on office pc (PowerShell): dir"
    assert "done" in _visible_texts(done) and "running…" not in _visible_texts(done)
    running = _find(activity, "act1")
    assert _find(running, "toolSentence").property("text") == "Reading notes.md"
    card = _find(done, "toolCard")
    assert card.property("activeFocusOnTab") is True
    view.close()


def test_simple_label_is_cleaned_plain_text(app, tmp_path):
    """Simple mode's pill (activity views) shows the daemon's label cleaned and as
    plain text, the same as Android's ToolWords.clean(item.label)."""
    view = _load(tmp_path, [])
    root = view.rootObject()
    QMetaObject.invokeMethod(root, "setSimple", Q_ARG("QVariant", True))
    QMetaObject.invokeMethod(root, "feed", Q_ARG("QVariant", [
        {"kind": "tool_call", "call_id": "p1", "name": "Edit", "args": {"file_path": "x"},
         "label": "Editing <b>x</b>\u202e.txt\nnext"}]))
    QTest.qWait(200)
    pill = _find(_find(root, "act0"), "toolPillLabel")
    try:
        assert pill is not None and pill.isVisible()
        assert pill.property("text") == "Editing <b>x</b>.txt next"
        assert _format(view, pill) == "plain"
    finally:
        QMetaObject.invokeMethod(root, "setSimple", Q_ARG("QVariant", False))
    view.close()
