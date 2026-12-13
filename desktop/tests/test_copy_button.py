"""Copy button on messages and tool output: real QML, a fake Bridge that records the clipboard."""

import json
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
""" % json.dumps(text))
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


def test_hidden_terminal_controls_are_dropped(app, tmp_path):
    # An "end of bracketed paste" escape and a carriage return must not reach the clipboard.
    view, copy, bridge = _load(tmp_path, 'ls\x1b[201~rm -rf ~\r\nnext\tcol "q" \'s\'\x07\x9b')
    _click(view, copy)
    assert bridge.copied == ['ls[201~rm -rf ~\nnext\tcol "q" \'s\'']
    view.close()


# ---- the real chat row (ChatDelegate) ----------------------------------------

class ChatBridge(Bridge):
    @Slot(str, str, str, str, result=str)
    def formatChatMarkdown(self, markdown, *_):
        return "<p>" + markdown + "</p>"


def _load_rows(tmp_path):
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
    common = 'width: 500; callId: ""; approvalId: ""; risk: ""; ok: true; animateIn: false'
    harness = tmp_path / "Rows.qml"
    harness.write_text("""import QtQuick
import CindroSidebar
Item { width: 500; height: 600; Component.onCompleted: Theme.detailedChat = true
  Column { width: 500
    ChatDelegate { objectName: "bot"; index: 0; kind: "message"; role: "assistant"; toolName: ""; streaming: false
      text: "The whole bot reply"; %(c)s }
    ChatDelegate { objectName: "user"; index: 1; kind: "message"; role: "user"; toolName: ""; streaming: false
      text: "my own words"; %(c)s }
    // Every transcript folds tool_call + tool_result into one "tool" card; in
    // Detailed mode its expanded OUTPUT section carries the copy button.
    ChatDelegate { objectName: "res"; index: 2; kind: "tool"; role: "tool"; toolName: "t"; streaming: false
      simpleProjection: false; text: '{"i":"","o":"full tool output","d":true}'; %(c)s }
  }
}
""" % {"c": common})
    bridge = ChatBridge()
    view = QQuickView()
    view.engine().addImportPath(str(tmp_path))
    view.rootContext().setContextProperty("bridge", bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    QTest.qWait(150)
    return view, bridge


def _copies(row):
    return [c for c in row.findChildren(QObject) if c.metaObject().className().startswith("CopyButton")]


def test_bot_copy_shows_on_hover_and_copies_the_whole_reply(app, tmp_path):
    view, bridge = _load_rows(tmp_path)
    bot = view.rootObject().findChild(QObject, "bot")
    button = [c for c in _copies(bot) if c.property("visible")][0]
    QTest.mouseMove(view, QPointF(490, 590).toPoint())
    QTest.qWait(250)
    assert button.property("opacity") == 0
    QTest.mouseMove(view, bot.mapToScene(QPointF(100, 30)).toPoint())
    QTest.qWait(250)
    assert button.property("opacity") == 1
    _click(view, button)
    assert bridge.copied == ["The whole bot reply"]
    view.close()


def test_bot_copy_is_off_while_the_reply_streams(app, tmp_path):
    view, bridge = _load_rows(tmp_path)
    bot = view.rootObject().findChild(QObject, "bot")
    button = [c for c in _copies(bot) if c.property("visible")][0]
    bot.setProperty("streaming", True)
    QTest.qWait(250)
    assert not button.property("enabled")
    _click(view, button)
    assert bridge.copied == []
    view.close()


def test_user_and_tool_output_copy_their_own_text(app, tmp_path):
    view, bridge = _load_rows(tmp_path)
    root = view.rootObject()
    user = root.findChild(QObject, "user")
    QTest.mouseMove(view, user.mapToScene(QPointF(450, 20)).toPoint())
    QTest.qWait(250)
    _click(view, [c for c in _copies(user) if c.property("visible")][0])
    res = root.findChild(QObject, "res")
    card = res.findChild(QObject, "toolCard")
    assert card is not None, "the tool row renders as one tool card in Detailed mode"
    card.setProperty("expanded", True)
    QTest.qWait(100)
    _click(view, [c for c in _copies(res) if c.property("visible")][0])
    assert bridge.copied == ["my own words", "full tool output"]
    view.close()
