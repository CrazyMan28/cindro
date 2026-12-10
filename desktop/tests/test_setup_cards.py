"""The in-chat computer setup card: real QML, only the daemon bridge is a fixture.

Run with PySide6 + pytest (QT_QPA_PLATFORM=offscreen).
"""

import os
import shutil
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
_dll_directory = os.add_dll_directory(str(Path(PySide6.__file__).parent)) if os.name == "nt" else None
from PySide6.QtCore import Property, QMetaObject, QObject, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQuick import QQuickItem, QQuickView
from PySide6.QtTest import QTest

PATH = "C:/Users/me/AppData/Local/Cindro/device-provider/chrome-extension"
SAVED = {"enrolled": True, "enabled": True, "inventory": True, "real": True, "origins": [], "files": False,
         "office": False, "uploads": False, "downloads": False, "directories": [], "bots": ["bot-a"],
         "terminal": False, "terminal_elevation": False, "chrome_access": "sites", "extension_path": PATH}


class Bridge(QObject):
    connectedChanged = Signal()
    windowsProviderSetupResult = Signal("QVariantMap", str)
    policyResult = Signal(str, "QVariantMap", str)

    def __init__(self):
        super().__init__()
        self.calls, self.chrome_status, self.clipboard, self.opened = [], {}, "", 0

    connected = Property(bool, lambda self: True, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {}, constant=True)

    @Slot("QVariantMap")
    def windowsProviderSetup(self, value):
        self.calls.append(dict(value))

    @Slot(result="QVariantMap")
    def windowsChromeStatus(self):
        return dict(self.chrome_status)

    @Slot(result=bool)
    def openChromeExtensions(self):
        self.opened += 1
        return True

    @Slot(str)
    def copyToClipboard(self, text):
        self.clipboard = text

    @Slot(str, result=str)
    def folderUrl(self, path):
        return QUrl.fromLocalFile(path).toString()

    @Slot(str, "QVariantMap")
    def policyCall(self, *args):
        pass

    @Slot(result="QVariantMap")
    def lendDefaults(self):
        return {}

    @Slot(str, result=str)
    def detailFor(self, _):
        return "simple"


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _load(app, tmp_path, focus):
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
    harness.write_text(f"""import QtQuick
import QtQuick.Layouts
import CindroSidebar
Item {{ width: 520; height: 900
  ColumnLayout {{ width: parent.width
    ComputerSetupCard {{ objectName: "card"; onWindows: true; setupFocus: "{focus}"; purpose: "To open pages in your browser." }} }} }}
""")
    bridge = Bridge()
    window = QQuickView()
    window.engine().addImportPath(str(tmp_path))
    window.rootContext().setContextProperty("bridge", bridge)
    window.setSource(QUrl.fromLocalFile(str(harness)))
    assert window.status() == QQuickView.Ready, [e.toString() for e in window.errors()]
    window.resize(520, 900)
    window.show()
    QTest.qWait(60)
    card = window.rootObject().findChild(QObject, "card")
    return window, card, bridge


def _click(item):
    assert item is not None and item.isVisible()
    assert QMetaObject.invokeMethod(item, "clicked")
    QTest.qWait(20)


def _find(card, name):
    # Repeater delegates are visual children only, so walk childItems().
    stack = [card]
    while stack:
        item = stack.pop()
        if item.objectName() == name:
            return item
        stack.extend(item.childItems())
    return None


def _status(card):
    return _find(card, "computerSetupStatus").property("text")


def test_chrome_card_is_a_guided_card_not_the_settings_panel(app, tmp_path):
    window, card, bridge = _load(app, tmp_path, "chrome")
    assert bridge.calls == [{}]                      # reads current sharing, changes nothing
    assert card.findChild(QObject, "windowsSharing") is None
    bridge.windowsProviderSetupResult.emit(dict(SAVED), "")
    bridge.chrome_status = {"chrome_state": "waiting", "extension_path": PATH}
    QTest.qWait(60)
    assert _status(card) == "Not set up"

    # one click shares Chrome with full access, keeping every other saved choice
    _click(_find(card, "setupChromeFull"))
    saved = bridge.calls[-1]
    assert saved["chrome_access"] == "full" and saved["terminal"] is False and saved["bots"] == ["bot-a"]
    assert saved["real"] is True and saved["enabled"] is True
    bridge.windowsProviderSetupResult.emit(dict(SAVED, chrome_access="full"), "")
    QTest.qWait(40)

    _click(_find(card, "setupOpenChrome"))
    assert bridge.opened == 1
    _click(_find(card, "setupCopyPath"))
    assert bridge.clipboard == PATH

    # live progress: the extension is found, then the verified handshake completes
    bridge.chrome_status = {"chrome_state": "handshake", "extension_path": PATH}
    QTest.qWait(2200)
    assert _status(card) == "Connecting…"
    bridge.chrome_status = {"chrome_state": "connected", "chrome_connected": True, "extension_path": PATH}
    QTest.qWait(2200)
    assert _status(card) == "Connected"
    window.close()


def test_chrome_card_reports_wrong_profile(app, tmp_path):
    window, card, bridge = _load(app, tmp_path, "chrome")
    bridge.chrome_status = {"chrome_state": "profile_mismatch", "extension_path": PATH}
    bridge.windowsProviderSetupResult.emit(dict(SAVED, chrome_access="full"), "")
    QTest.qWait(2200)
    _click(_find(card, "setupResetProfile"))
    assert bridge.calls[-1] == {"chrome_reset_profile": True}
    window.close()


def test_terminal_card_turns_on_powershell_only(app, tmp_path):
    window, card, bridge = _load(app, tmp_path, "terminal")
    bridge.windowsProviderSetupResult.emit(dict(SAVED, chrome_access="full"), "")
    QTest.qWait(40)
    _click(_find(card, "setupTerminalOn"))
    saved = bridge.calls[-1]
    assert saved["terminal"] is True and saved["terminal_elevation"] is False
    assert saved["chrome_access"] == "full" and saved["bots"] == ["bot-a"]
    bridge.windowsProviderSetupResult.emit(dict(SAVED, terminal=True), "")
    QTest.qWait(40)
    assert _status(card) == "Connected"
    window.close()
