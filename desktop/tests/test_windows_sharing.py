"""Real Qt/QML layout and validation; only the daemon bridge is a fixture.

Run with PySide6 + pytest. No permissions on the host are changed.
"""

import os
import shutil
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
# QML loads plugins outside Python's extension loader; keep the wheel's DLL
# search directory alive for those plugins on Windows.
_dll_directory = (
    os.add_dll_directory(str(Path(PySide6.__file__).parent))
    if os.name == "nt"
    else None
)
QtCore = pytest.importorskip("PySide6.QtCore")
from PySide6.QtCore import Q_ARG, Property, QMetaObject, QObject, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQuick import QQuickItem, QQuickView
from PySide6.QtTest import QTest


class Bridge(QObject):
    connectedChanged = Signal()
    windowsProviderSetupResult = Signal("QVariantMap", str)
    policyResult = Signal(str, "QVariantMap", str)

    def __init__(self):
        super().__init__()
        self.calls = []
        self.chrome_status = {}
        self.clipboard = ""
        self.opened = 0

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
        self.clipboard = "chrome://extensions"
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

    @Slot()
    def discoverServers(self):
        pass


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


@pytest.fixture
def view(app, tmp_path):
    source = Path(__file__).resolve().parents[1] / "qml"
    module = tmp_path / "CindroSidebar"
    module.mkdir()
    entries = ["module CindroSidebar"]
    for path in source.iterdir():
        if path.suffix not in (".qml", ".js"):
            continue
        shutil.copy(path, module / path.name)
        if path.suffix == ".qml":
            singleton = (
                "singleton "
                if "pragma Singleton" in path.read_text(encoding="utf-8")
                else ""
            )
            entries.append(f"{singleton}{path.stem} 1.0 {path.name}")
    (module / "qmldir").write_text("\n".join(entries))
    shutil.copytree(source.parent / "fonts", tmp_path / "fonts")
    harness = tmp_path / "Harness.qml"
    harness.write_text("""import QtQuick
import CindroSidebar
ConnectSetup { }
""")
    bridge = Bridge()
    window = QQuickView()
    window.engine().addImportPath(str(tmp_path))
    window.rootContext().setContextProperty("bridge", bridge)
    window.setSource(QUrl.fromLocalFile(str(harness)))
    assert window.status() == QQuickView.Ready, [e.toString() for e in window.errors()]
    window.setResizeMode(QQuickView.SizeRootObjectToView)
    window.resize(460, 720)
    window.rootObject().setProperty("step", "lend")
    window.show()
    QTest.qWait(80)
    sharing = window.rootObject().findChild(QObject, "windowsSharing")
    if os.name != "nt":
        # The Windows panel itself is shared QML; use it directly on Linux.
        window.close()
        # A fresh URL is necessary: QQmlEngine caches the already-loaded
        # ConnectSetup component even if its source file is overwritten.
        sharing_directory = tmp_path / "sharing"
        sharing_directory.mkdir()
        harness = sharing_directory / "Harness.qml"
        harness.write_text("""import QtQuick
import QtQuick.Controls.Basic
import CindroSidebar
Item { ScrollView { id: scroll; anchors.fill: parent; contentWidth: availableWidth
    Loader { width: scroll.availableWidth; height: item ? item.implicitHeight : 0
        sourceComponent: WindowsSharing {} } } }
""")
        window.setSource(QUrl.fromLocalFile(str(harness)))
        assert window.status() == QQuickView.Ready
        window.show()
        QTest.qWait(80)
        sharing = window.rootObject().findChild(QObject, "windowsSharing")
    assert sharing
    bridge.windowsProviderSetupResult.emit(
        {
            "enabled": True,
            "inventory": True,
            "real": True,
            "origins": [],
            "files": False,
            "office": False,
            "uploads": False,
            "downloads": False,
            "directories": [],
            "bots": [],
            "core": {"bots": [{"id": "exec", "name": "A very long bot name " * 8}]},
        },
        "",
    )
    QTest.qWait(50)
    yield window, sharing, bridge
    window.close()
    window.setSource(QUrl())
    window.deleteLater()
    app.processEvents()


@pytest.mark.parametrize("width,height", [(320, 600), (460, 720), (1000, 800)])
def test_onboarding_content_fits_and_scrolls(view, width, height):
    window, sharing, _ = view
    window.resize(width, height)
    QTest.qWait(100)
    assert 0 < sharing.width() <= window.width(), (
        window.width(),
        window.rootObject().width(),
        sharing.width(),
    )
    for name in ("inventory", "real", "terminal", "terminal_elevation", "office", "uploads", "downloads"):
        checkbox = sharing.findChild(QQuickItem, "sharing_" + name)
        assert checkbox and checkbox.property("wrapText")
        assert checkbox.width() <= sharing.width() + 1
        content = checkbox.property("contentItem")
        assert content.property("truncated") is False
    origins = sharing.findChild(QQuickItem, "sharingOrigins")
    assert origins and 0 < origins.width() <= sharing.width()
    assert sharing.height() > height - 220  # body is scrollable, never squeezed away
    if os.name == "nt":
        scrolls = [
            c
            for c in window.rootObject().findChildren(QQuickItem)
            if c.metaObject().indexOfProperty("contentHeight") >= 0
        ]
        assert any(
            c.property("contentHeight") > c.height() and c.height() > 0 for c in scrolls
        )
    if capture := os.environ.get("CINDRO_QML_CAPTURE_DIR"):
        directory = Path(capture)
        directory.mkdir(parents=True, exist_ok=True)
        assert window.grabWindow().save(str(directory / f"sharing-{width}.png"))


def test_transfer_validation_preserves_choices_and_reaches_save(view):
    _, sharing, bridge = view
    uploads = sharing.findChild(QObject, "sharing_uploads")
    uploads.setProperty("checked", True)
    QTest.qWait(20)
    assert "Chrome origin" in sharing.property("validationError")
    before = len(bridge.calls)
    assert QMetaObject.invokeMethod(sharing, "save", Q_ARG("QVariant", False))
    assert len(bridge.calls) == before
    origins = sharing.findChild(QObject, "sharingOrigins")
    origins.setProperty("text", "https://example.com\nhttps://example.org")
    QTest.qWait(20)
    assert "folder" in sharing.property("validationError")
    sharing.setProperty("folders", ["C:/shared"])
    QTest.qWait(20)
    assert sharing.property("validationError") == ""
    assert uploads.property("checked") is True
    assert QMetaObject.invokeMethod(sharing, "save", Q_ARG("QVariant", False))
    assert bridge.calls[-1]["origins"] == ["https://example.com", "https://example.org"]
    assert bridge.calls[-1]["uploads"] is True
    bridge.windowsProviderSetupResult.emit(
        {"enabled": True, "origins": [], "uploads": False},
        "Use Chrome origins without paths.",
    )
    assert origins.property("text") == "https://example.com\nhttps://example.org"
    assert uploads.property("checked") is True
    assert sharing.property("busy") is False


def test_many_origins_remain_visible_without_overlapping_permissions(view):
    _, sharing, _ = view
    origins = sharing.findChild(QQuickItem, "sharingOrigins")
    origins.setProperty(
        "text", "\n".join(f"https://site-{i}.example.com" for i in range(32))
    )
    QTest.qWait(100)
    assert origins.height() >= origins.property("contentHeight")
    files = sharing.findChild(QQuickItem, "sharing_files")
    assert files.y() >= origins.y() + origins.height()


def test_bottom_controls_are_reachable_by_scrolling(view):
    window, sharing, _ = view
    window.resize(460, 600)
    QTest.qWait(80)
    flickable = next(
        child
        for child in window.rootObject().findChildren(QQuickItem)
        if child.metaObject().indexOfProperty("contentY") >= 0
        and child.property("contentHeight") > child.height() > 0
    )
    flickable.setProperty(
        "contentY", flickable.property("contentHeight") - flickable.height()
    )
    QTest.qWait(80)
    save = sharing.findChild(QQuickItem, "saveSharing")
    position = save.mapToScene(QtCore.QPointF(0, 0))
    assert 0 <= position.y() < window.height() - save.height()


def _visual(root, name):
    """Repeater delegates are visual children only, so findChild cannot see them."""
    for child in root.childItems():
        if child.objectName() == name:
            return child
        if found := _visual(child, name):
            return found
    return None


def _click(item):
    assert QMetaObject.invokeMethod(item, "clicked")
    QTest.qWait(20)


def test_chrome_access_selector_is_saved_and_validated(view):
    _, sharing, bridge = view
    origins = sharing.findChild(QQuickItem, "sharingOrigins")
    assert sharing.property("chromeAccess") == "sites" and origins.isVisible()
    _click(_visual(sharing, "chromeAccess_full"))
    assert sharing.property("chromeAccess") == "full" and not origins.isVisible()
    downloads = sharing.findChild(QObject, "sharing_downloads")
    downloads.setProperty("checked", True)
    QTest.qWait(20)
    assert sharing.property("validationError") == ""  # full access needs no origin list
    assert QMetaObject.invokeMethod(sharing, "save", Q_ARG("QVariant", False))
    assert bridge.calls[-1]["chrome_access"] == "full" and bridge.calls[-1]["downloads"] is True
    _click(_visual(sharing, "chromeAccess_read"))
    assert "Read-only" in sharing.property("validationError")
    before = len(bridge.calls)
    assert QMetaObject.invokeMethod(sharing, "save", Q_ARG("QVariant", False))
    assert len(bridge.calls) == before
    # A saved state from the engine restores the selection.
    bridge.windowsProviderSetupResult.emit({"enabled": True, "chrome": True, "chrome_access": "read", "origins": []}, "")
    QTest.qWait(20)
    assert sharing.property("chromeAccess") == "read"


def test_connect_chrome_card_shows_local_connection_separately(view):
    _, sharing, bridge = view
    card = sharing.findChild(QQuickItem, "chromeConnectCard")
    assert card and not card.isVisible()  # nothing staged yet
    bridge.chrome_status = {"chrome_connected": False, "chrome_state": "waiting", "chrome_profile_pinned": False,
                            "extension_path": "C:/Users/me/AppData/Local/Cindro/device-provider/chrome-extension"}
    bridge.windowsProviderSetupResult.emit({"enabled": True, "chrome": True, "chrome_access": "full", "origins": [],
        "extension_path": "C:/Users/me/AppData/Local/Cindro/device-provider/chrome-extension",
        "core": {"bots": []}}, "")
    QTest.qWait(80)
    assert card.isVisible() and card.property("polled")
    assert "Not connected" in card.findChild(QQuickItem, "chromeConnectState").property("text")
    _click(card.findChild(QQuickItem, "copyExtensionPath"))
    assert bridge.clipboard.endswith("chrome-extension")
    _click(card.findChild(QQuickItem, "openChromeExtensions"))
    assert bridge.opened == 1 and bridge.clipboard == "chrome://extensions"
    assert not card.findChild(QQuickItem, "resetChromeProfile").isVisible()
    facts = sharing.findChild(QQuickItem, "chromeFacts")
    assert "Extension connected: no" in facts.property("text")

    bridge.chrome_status = dict(bridge.chrome_status, chrome_state="profile_mismatch", chrome_profile_pinned=True)
    assert QMetaObject.invokeMethod(card, "poll")
    QTest.qWait(20)
    assert "Another Chrome profile" in card.findChild(QQuickItem, "chromeConnectState").property("text")
    reset = card.findChild(QQuickItem, "resetChromeProfile")
    assert reset.isVisible()
    _click(reset)
    assert bridge.calls[-1] == {"chrome_reset_profile": True}

    bridge.chrome_status = dict(bridge.chrome_status, chrome_connected=True, chrome_state="connected")
    assert QMetaObject.invokeMethod(card, "poll")
    QTest.qWait(20)
    assert card.findChild(QQuickItem, "chromeConnectState").property("text").startswith("\u2713")
    text = facts.property("text")
    # Locally connected is not the same as usable by bots: Core still has to make it available.
    assert "Extension connected: yes" in text and "Available to bots: no" in text
    assert sharing.property("chromeUnavailableReason")


def test_terminal_and_elevation_toggles_reach_save(view):
    _, sharing, bridge = view
    terminal = sharing.findChild(QObject, "sharing_terminal")
    elevation = sharing.findChild(QObject, "sharing_terminal_elevation")
    assert terminal.property("checked") is False and elevation.property("enabled") is False
    terminal.setProperty("checked", True)
    QTest.qWait(20)
    assert elevation.property("enabled") is True
    elevation.setProperty("checked", True)
    assert QMetaObject.invokeMethod(sharing, "save", Q_ARG("QVariant", False))
    assert bridge.calls[-1]["terminal"] is True and bridge.calls[-1]["terminal_elevation"] is True
    bridge.windowsProviderSetupResult.emit({"enabled": True, "terminal": True, "terminal_elevation": True}, "")
    QTest.qWait(20)
    assert sharing.property("busy") is False
    assert terminal.property("checked") is True and elevation.property("checked") is True
    terminal.setProperty("checked", False)  # elevation never outlives terminal sharing
    QTest.qWait(20)
    assert elevation.property("checked") is False
    assert QMetaObject.invokeMethod(sharing, "save", Q_ARG("QVariant", False))
    assert bridge.calls[-1]["terminal"] is False and bridge.calls[-1]["terminal_elevation"] is False


def test_coding_toggle_follows_engine_availability(view):
    _, sharing, bridge = view
    coding = sharing.findChild(QObject, "sharing_coding")
    # older engines don't report coding_available: hidden and never sent
    assert coding.property("visible") is False
    assert QMetaObject.invokeMethod(sharing, "save", Q_ARG("QVariant", False))
    assert "coding" not in bridge.calls[-1]
    bridge.windowsProviderSetupResult.emit({"enabled": True, "coding_available": True, "coding": False}, "")
    QTest.qWait(20)
    assert coding.property("visible") is True and coding.property("checked") is False
    coding.setProperty("checked", True)
    assert QMetaObject.invokeMethod(sharing, "save", Q_ARG("QVariant", False))
    assert bridge.calls[-1]["coding"] is True
    # turning it on without a folder is the engine's error, shown as is
    bridge.windowsProviderSetupResult.emit({"enabled": True, "coding_available": True},
                                           "Choose folders before sharing coding agents.")
    QTest.qWait(20)
    assert sharing.property("message") == "Choose folders before sharing coding agents."
    assert coding.property("checked") is True


def test_paired_install_is_not_sent_back_through_first_run_setup():
    # Upgrading a Core-connected Windows install reopened the setup flow: QML asks
    # setupModeChosen() before the first connection has loaded the pairing.
    source = (Path(__file__).resolve().parents[1] / "src" / "Bridge.cpp").read_text(encoding="utf-8")
    body = source[source.index("bool Bridge::setupModeChosen() const"):]
    body = body[:body.index("\n}\n")]
    assert '"/remote_server.json"' in body and '"/remote_server.parked.json"' in body
    assert "QFile::exists" in body


def test_connect_chrome_card_is_reachable_while_chrome_and_sharing_are_off(view):
    # Connecting the extension comes first; it must not wait for Chrome sharing.
    _, sharing, bridge = view
    card = sharing.findChild(QQuickItem, "chromeConnectCard")
    bridge.windowsProviderSetupResult.emit({"enabled": False, "chrome": False, "chrome_access": "sites", "origins": [],
        "extension_path": "C:/Users/me/AppData/Local/Cindro/device-provider/chrome-extension",
        "core": {"bots": []}}, "")
    QTest.qWait(80)
    assert card.isVisible() and card.isEnabled()
    _click(card.findChild(QQuickItem, "openChromeExtensions"))
    assert bridge.clipboard == "chrome://extensions"
