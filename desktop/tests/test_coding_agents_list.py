"""Settings → Coding agents (CodingAgentsList.qml): real QML, a fake bridge.

No dead ends: every online laptop's agent rows get working Install / Sign in
buttons (through Core's coding.install / coding.login, or the local Linux
helper when it exists), an offline laptop says to turn Cindro on there, and
on Windows this PC gets "Let bots code on this PC" with the folder + bot
choice inline. No terminal instructions anywhere.
"""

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
from PySide6.QtQuick import QQuickView
from PySide6.QtTest import QTest

DEAD_ENDS = ("install.sh", "Install from that laptop", "Not checked yet")


class Bridge(QObject):
    connectedChanged = Signal()
    jobsResult = Signal(str, "QVariantMap", str)
    codingChanged = Signal(str)
    codingInstall = Signal("QVariantMap")
    codingProviderLine = Signal(str, str, str)
    codingProviderResult = Signal(str, bool, str)
    codingProviderFinished = Signal(str, str, bool, str)
    windowsProviderSetupResult = Signal("QVariantMap", str)

    def __init__(self, provider="", devices=None, status=None):
        super().__init__()
        self.provider = provider
        self.devices = devices or []
        self.status = status
        self.jobs = []
        self.local_runs = []
        self.setups = []
        self.approvals = []

    approvalsChanged = Signal()
    approvalForwarded = Signal(str, str, str)
    connected = Property(bool, lambda self: True, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {}, constant=True)
    pendingApprovals = Property("QVariantList", lambda self: self.approvals, notify=approvalsChanged)
    actionHistory = Property("QVariantList", lambda self: [], constant=True)
    approvalOutcomes = Property("QVariantMap", lambda self: {}, constant=True)

    @Slot(str, result="QVariantMap")
    def cachedAction(self, _):
        return {}

    @Slot(str, result=str)
    def detailFor(self, _):
        return "simple"

    @Slot(result=str)
    def thisDeviceId(self):
        return ""

    @Slot(result=str)
    def thisHostName(self):
        return "nobody-here"

    @Slot(result=str)
    def codingProviderPath(self):
        return self.provider

    @Slot(result=bool)
    def codingLocalSharing(self):
        return bool(self.provider)

    @Slot("QStringList", result=bool)
    def codingProviderCommand(self, args):
        return False

    @Slot(str, str, result=bool)
    def runCodingProvider(self, action, agent):
        self.local_runs.append((action, agent))
        return True

    @Slot(str, str, result=bool)
    def codingProviderRunning(self, action, agent):
        return False

    @Slot(str, result=str)
    def localPath(self, url):
        return QUrl(url).toLocalFile() or url

    @Slot(str, "QVariantMap")
    def jobsCall(self, method, params):
        params = dict(params)
        self.jobs.append((method, params))
        if method == "coding.agents":
            self.jobsResult.emit(method, {"_tag": params.get("_tag", ""), "devices": self.devices}, "")

    @Slot("QVariantMap")
    def windowsProviderSetup(self, settings):
        settings = dict(settings)
        self.setups.append(settings)
        if self.status is None:
            return
        if settings:
            self.status = dict(self.status, coding=settings.get("coding") is True,
                               directories=list(settings["directories"]), bots=list(settings["bots"]))
        self.windowsProviderSetupResult.emit(self.status, "")


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


_alive = []


def _load(tmp_path, bridge, platform):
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
Rectangle { width: 560; height: 900; color: Tokens.bg
  ColumnLayout { x: 16; y: 16; width: parent.width - 32
    CodingAgentsList { objectName: "coding"; Layout.fillWidth: true; platformOs: "%s" } } }
""" % platform)
    view = QQuickView()
    _alive.append((view, bridge))  # the bridge must outlive the view's bindings
    view.engine().addImportPath(str(tmp_path))
    view.rootContext().setContextProperty("bridge", bridge)
    view.setSource(QUrl.fromLocalFile(str(harness)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    QTest.qWait(120)
    return view, view.rootObject().findChild(QObject, "coding")


def _items(item):
    yield item
    for child in item.childItems():
        yield from _items(child)


def _shown(item):
    while item is not None:
        if not item.isVisible():
            return False
        item = item.parentItem()
    return True


def _texts(view):
    return [i.property("text") for i in _items(view.rootObject())
            if isinstance(i.property("text"), str) and i.property("text") and _shown(i)]


def _button(view, name):
    # Repeater delegates are only visual children: walk the item tree.
    found = [i for i in _items(view.rootObject()) if i.objectName() == name]
    assert found, name
    return found[0]


def _click(view, name):
    button = _button(view, name)
    assert _shown(button) and button.property("enabledBtn") is not False, name
    button.clicked.emit()
    QTest.qWait(60)


def _no_dead_ends(view):
    joined = "\n".join(_texts(view))
    for phrase in DEAD_ENDS:
        assert phrase not in joined, (phrase, joined)


LAPTOP = {"device_id": "lap", "name": "Victus", "online": True, "agents": [
    {"agent": "claude_code", "label": "Claude Code", "installed": True, "version": "2.1", "signed_in": True},
    {"agent": "codex", "label": "Codex", "installed": True, "version": "0.48", "signed_in": False},
    {"agent": "cursor", "label": "Cursor", "installed": False, "signed_in": False}]}
OFFICE = {"device_id": "off", "name": "Office PC", "online": False, "agents": [
    {"agent": "cursor", "label": "Cursor", "installed": False, "signed_in": False}]}
STATUS = {"enrolled": True, "enabled": True, "coding": False, "coding_available": True, "device_id": "pc1",
          "inventory": True, "real": False, "origins": ["https://example.com"], "chrome_access": "sites",
          "files": False, "office": False, "uploads": False, "downloads": False, "terminal": True,
          "terminal_elevation": False, "directories": [], "bots": [],
          "core": {"bots": [{"id": "exec", "name": "Cindro"}, {"id": "b2", "name": "Helper"}]}}


def test_windows_this_pc_lets_bots_code_inline(app, tmp_path):
    bridge = Bridge(status=dict(STATUS))
    view, ca = _load(tmp_path, bridge, "windows")
    _no_dead_ends(view)
    assert "Let bots code on this PC" in _texts(view)
    assert not _shown(_button(view, "codingWinPanel"))
    _click(view, "codingWinSetup")
    assert _shown(_button(view, "codingWinPanel"))          # inline, no trip to another page
    assert not _button(view, "codingWinTurnOn").property("enabledBtn")  # needs a folder first
    ca.winAddFolder("C:/Users/me/src")
    QTest.qWait(40)
    _click(view, "codingWinTurnOn")
    saved = bridge.setups[-1]
    assert saved["coding"] is True and saved["enabled"] is True
    assert saved["directories"] == ["C:/Users/me/src"] and saved["bots"] == ["exec"]
    # What this PC already shares is kept as it was.
    assert saved["inventory"] is True and saved["terminal"] is True and saved["origins"] == ["https://example.com"]
    assert {"enabled", "inventory", "real", "origins", "files", "office", "uploads", "downloads",
            "directories", "bots"} <= set(saved)
    QTest.qWait(40)
    assert not _shown(_button(view, "codingWinPanel"))
    assert "Let bots code on this PC" not in _texts(view)
    assert any("C:/Users/me/src" in t for t in _texts(view))
    _no_dead_ends(view)
    view.close()


def test_windows_new_sharing_only_turns_on_coding(app, tmp_path):
    status = dict(STATUS, enrolled=False, enabled=False, inventory=True, terminal=True)
    bridge = Bridge(status=status)
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingWinSetup")
    ca.winAddFolder("C:/code")
    QTest.qWait(40)
    _click(view, "codingWinTurnOn")
    saved = bridge.setups[-1]
    assert saved["coding"] is True and saved["enabled"] is True
    assert not any(saved[k] for k in ("inventory", "real", "files", "office", "uploads", "downloads", "terminal"))
    assert saved["origins"] == []
    view.close()


def test_windows_this_pc_rows_install_through_core(app, tmp_path):
    pc = {"device_id": "pc1", "name": "DESKTOP-1", "online": True, "agents": [
        {"agent": "claude_code", "label": "Claude Code", "installed": False, "signed_in": False}]}
    bridge = Bridge(devices=[pc, LAPTOP, OFFICE], status=dict(STATUS, coding=True, directories=["C:/src"],
                                                             bots=["exec"]))
    view, ca = _load(tmp_path, bridge, "windows")
    _no_dead_ends(view)
    texts = _texts(view)
    assert "this PC" in texts and "Let bots code on this PC" not in texts
    _click(view, "codingInstall_pc1_claude_code")
    assert ("coding.install", {"device_id": "pc1", "agent": "claude_code", "_tag": "coding-setup:pc1:claude_code"}) \
        in bridge.jobs and bridge.local_runs == []
    view.close()


def test_every_online_laptop_installs_and_signs_in_with_progress(app, tmp_path):
    bridge = Bridge(devices=[LAPTOP, OFFICE], status=dict(STATUS, coding=True, directories=["C:/src"]))
    view, ca = _load(tmp_path, bridge, "windows")
    _no_dead_ends(view)
    _click(view, "codingInstall_lap_cursor")
    _click(view, "codingLogin_lap_codex")
    calls = [(m, p.get("device_id"), p.get("agent")) for m, p in bridge.jobs if m != "coding.agents"]
    assert calls == [("coding.install", "lap", "cursor"), ("coding.login", "lap", "codex")]
    bridge.codingInstall.emit({"device_id": "lap", "agent": "cursor", "state": "running"})
    QTest.qWait(40)
    assert "Installing…" in _texts(view)
    bridge.codingInstall.emit({"device_id": "lap", "agent": "cursor", "state": "failed", "message": "npm not found"})
    bridge.codingInstall.emit({"device_id": "lap", "agent": "codex", "action": "login", "state": "done"})
    QTest.qWait(40)
    texts = _texts(view)
    assert "npm not found" in texts
    assert "Finish signing in on Victus." in texts
    # The RPC itself can refuse (e.g. not shared): its words show on the row.
    bridge.jobsResult.emit("coding.install", {"_tag": "coding-setup:lap:cursor"}, "Bots can't code on Victus yet.")
    QTest.qWait(40)
    assert "Bots can't code on Victus yet." in _texts(view)
    # Offline: plain words, no buttons.
    assert "Offline — turn on Cindro on Office PC" in _texts(view)
    assert not _shown(_button(view, "codingInstall_off_cursor"))
    view.close()


def test_linux_without_helper_installs_through_core(app, tmp_path):
    bridge = Bridge(provider="", devices=[LAPTOP])
    view, ca = _load(tmp_path, bridge, "linux")
    _no_dead_ends(view)
    assert "Let bots code on this PC" not in _texts(view) and bridge.setups == []
    _click(view, "codingInstall_lap_cursor")
    assert [m for m, _ in bridge.jobs if m != "coding.agents"] == ["coding.install"] and bridge.local_runs == []
    view.close()


def test_linux_helper_keeps_local_install(app, tmp_path):
    bridge = Bridge(provider="/usr/bin/cindro-coding-provider", devices=[LAPTOP])
    view, ca = _load(tmp_path, bridge, "linux")
    _no_dead_ends(view)
    _click(view, "codingInstall_lap_cursor")              # the only laptop is this one
    assert bridge.local_runs == [("install", "cursor")]
    assert [m for m, _ in bridge.jobs if m != "coding.agents"] == []
    view.close()


def test_approval_core_waits_for_shows_on_the_row(app, tmp_path):
    bridge = Bridge(devices=[LAPTOP], status=dict(STATUS, coding=True, directories=["C:/src"]))
    view, ca = _load(tmp_path, bridge, "windows")
    assert not [i for i in _items(view.rootObject()) if i.objectName() == "codingApproval_lap_cursor"]
    _click(view, "codingInstall_lap_cursor")
    bridge.approvals = [{"id": "ask-1", "session_id": "s1", "kind": "ask", "question": "Use coding install on Victus",
                         "card": {"title": "Use coding install on Victus", "risk": "high", "choices": ["once", "deny"]},
                         "at": 1, "waiting": False}]
    bridge.approvalsChanged.emit()
    bridge.jobsResult.emit("coding.install", {"_tag": "coding-setup:lap:cursor", "started": True,
                                              "approval_id": "ask-1"}, "")
    QTest.qWait(60)
    card = _button(view, "codingApproval_lap_cursor")
    assert _shown(card) and card.property("ask")["id"] == "ask-1"
    assert "Waiting for your OK." in _texts(view)
    bridge.codingInstall.emit({"device_id": "lap", "agent": "cursor", "state": "done"})
    QTest.qWait(40)
    assert not [i for i in _items(view.rootObject())
                if i.objectName() == "codingApproval_lap_cursor" and _shown(i)]
    view.close()
