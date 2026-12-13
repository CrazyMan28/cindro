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

# Words that send the user somewhere else instead of giving them a button.
DEAD_ENDS = ("install.sh", "Install from that laptop", "Not checked yet", "Settings →", "terminal",
             "packaging", "run `", "laptops'")


class Bridge(QObject):
    connectedChanged = Signal()
    jobsResult = Signal(str, "QVariantMap", str)
    codingChanged = Signal(str)
    codingInstall = Signal("QVariantMap")
    codingProviderLine = Signal(str, str, str)
    codingProviderResult = Signal(str, bool, str)
    codingProviderFinished = Signal(str, str, bool, str)
    windowsProviderSetupResult = Signal("QVariantMap", str)
    policyResult = Signal(str, "QVariantMap", str)
    updateChecked = Signal(str, str, bool, str, str)
    updateApplied = Signal(bool, str, str)

    def __init__(self, provider="", devices=None, status=None, bots=None):
        super().__init__()
        self.provider = provider
        self.devices = devices or []
        self.bots = [{"id": "exec", "name": "Cindro"}, {"id": "b2", "name": "Helper"}] if bots is None else bots
        self.status = status
        self.answer = True          # windowsProviderSetup answers at once
        self.jobs = []
        self.local_runs = []
        self.commands = []
        self.setups = []
        self.approvals = []
        self.policy = []
        self.lends = []
        self.updates = []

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
        self.commands.append(list(args))
        return bool(self.provider)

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
            self.jobsResult.emit(method, {"_tag": params.get("_tag", ""), "devices": self.devices,
                                          "bots": self.bots}, "")

    @Slot(str, "QVariantMap")
    def policyCall(self, method, params):
        self.policy.append((method, dict(params)))

    @Slot(str, "QVariantMap")
    def lendSet(self, device_id, patch):
        self.lends.append((device_id, dict(patch)))

    @Slot()
    def checkForUpdates(self):
        self.updates.append("check")

    @Slot()
    def applyUpdate(self):
        self.updates.append("apply")

    @Slot("QVariantMap")
    def windowsProviderSetup(self, settings):
        settings = dict(settings)
        self.setups.append(settings)
        if self.status is None or not self.answer:
            return
        if settings.get("reset"):
            self.status = dict(self.status, other_core=False, damaged=False, enrolled=False, enabled=False)
        elif settings:
            self.status = dict(self.status, coding=settings.get("coding") is True, enabled=settings["enabled"],
                               directories=list(settings["directories"]), bots=list(settings["bots"]))
        self.windowsProviderSetupResult.emit(self.status, "")


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


_alive = []


def _load(tmp_path, bridge, platform, inner=None):
    source = Path(__file__).resolve().parents[1] / "qml"
    tmp_path.mkdir(parents=True, exist_ok=True)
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
Rectangle { width: 560; height: 1400; color: Tokens.bg
  property string lastGo: ""
  function go(key) { lastGo = key }
  ColumnLayout { x: 16; y: 16; width: parent.width - 32
    %s } }
""" % (inner or 'CodingAgentsList { objectName: "coding"; Layout.fillWidth: true; platformOs: "%s" }' % platform))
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


def _tick(view, name, on=True):
    box = _button(view, name)
    assert _shown(box), name
    box.setProperty("checked", on)
    box.toggled.emit()
    QTest.qWait(40)


def _gone(view, name):
    return not [i for i in _items(view.rootObject()) if i.objectName() == name and _shown(i)]


def _win(view):
    return _button(view, "codingWin")


def _no_dead_ends(view):
    joined = "\n".join(_texts(view))
    for phrase in DEAD_ENDS:
        assert phrase not in joined, (phrase, joined)


LAPTOP = {"device_id": "lap", "name": "Victus", "online": True, "shared": True, "agents": [
    {"agent": "claude_code", "label": "Claude Code", "installed": True, "version": "2.1", "signed_in": True},
    {"agent": "codex", "label": "Codex", "installed": True, "version": "0.48", "signed_in": False},
    {"agent": "cursor", "label": "Cursor", "installed": False, "signed_in": False}]}
OFFICE = {"device_id": "off", "name": "Office PC", "online": False, "shared": True, "agents": [
    {"agent": "cursor", "label": "Cursor", "installed": False, "signed_in": False}]}
# Core's grants for this PC: Helper may use it, Cindro was revoked in Core
# (the engine's own list still names both).
STATUS = {"enrolled": True, "enabled": True, "coding": False, "coding_available": True, "device_id": "pc1",
          "inventory": True, "real": False, "origins": ["https://example.com"], "chrome_access": "sites",
          "files": False, "office": False, "uploads": False, "downloads": False, "terminal": True,
          "terminal_elevation": False, "directories": [], "bots": ["exec", "b2"],
          "core": {"bots": [{"id": "exec", "name": "Cindro"}, {"id": "b2", "name": "Helper"}],
                   "devices": [{"device_id": "pc1", "grants": {"exec": "n", "b2": "y"}}]}}
NEW_PC = dict(STATUS, enrolled=False, enabled=False, bots=[], core=dict(STATUS["core"], devices=[]))


def test_windows_this_pc_lets_bots_code_inline(app, tmp_path):
    bridge = Bridge(status=dict(NEW_PC))
    view, ca = _load(tmp_path, bridge, "windows")
    _no_dead_ends(view)
    assert "Let bots code on this PC" in _texts(view)
    assert not _shown(_button(view, "codingWinPanel"))
    _click(view, "codingWinSetup")
    texts = _texts(view)
    assert _shown(_button(view, "codingWinPanel"))          # inline, no trip to another page
    assert "Folders you share with bots" in texts and "Bots that can use this PC" in texts
    assert not any("any repo inside" in t for t in texts)
    # Nothing is chosen for the user: no folder, no bot.
    assert not _button(view, "codingWinBot_exec").property("checked")
    assert not _button(view, "codingWinBot_b2").property("checked")
    assert not _button(view, "codingWinTurnOn").property("enabledBtn")
    _win(view).addFolder("C:/Users/me/src")
    QTest.qWait(40)
    assert not _button(view, "codingWinTurnOn").property("enabledBtn")  # still needs a bot
    assert "Pick at least one bot." in _texts(view)
    _tick(view, "codingWinBot_b2")
    _click(view, "codingWinTurnOn")
    saved = bridge.setups[-1]
    assert saved["coding"] is True and saved["enabled"] is True
    assert saved["directories"] == ["C:/Users/me/src"] and saved["bots"] == ["b2"]
    assert {"enabled", "inventory", "real", "origins", "files", "office", "uploads", "downloads",
            "directories", "bots"} <= set(saved)
    QTest.qWait(40)
    assert not _shown(_button(view, "codingWinPanel"))
    assert "Let bots code on this PC" not in _texts(view)
    assert any("C:/Users/me/src" in t for t in _texts(view))
    _no_dead_ends(view)
    view.close()


# What device_provider_windows.py answered before this PC ever shared anything
# (engines before coding_available was in every reply), plus what the Bridge adds.
NEVER_SHARED = {"enrolled": False, "enabled": False, "standalone": False,
                "core": {"bots": [{"id": "exec", "name": "Cindro"}]}}


def test_a_pc_that_never_shared_anything_can_set_up_coding(app, tmp_path):
    for status in (NEVER_SHARED, dict(NEVER_SHARED, coding_available=True)):
        bridge = Bridge(status=dict(status))
        view, ca = _load(tmp_path / str(len(_alive)), bridge, "windows")
        assert _shown(_button(view, "codingWinSetup")), "Set up hidden on a fresh PC"
        _click(view, "codingWinSetup")
        _win(view).addFolder("C:/code")
        _tick(view, "codingWinBot_exec")
        _click(view, "codingWinTurnOn")
        saved = bridge.setups[-1]
        assert saved["coding"] is True and saved["enabled"] is True and saved["bots"] == ["exec"]
        assert not any(saved[k] for k in ("inventory", "real", "files", "office", "terminal"))
        view.close()


def test_scope_is_said_plainly_when_this_pc_already_shares_more(app, tmp_path):
    bridge = Bridge(status=dict(STATUS))
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingWinSetup")
    assert any("everything this PC shares" in t for t in _texts(view))
    _click(view, "codingWinShareAll")                    # the whole sharing panel, right here
    assert [i for i in _items(view.rootObject()) if i.objectName() == "windowsSharing" and _shown(i)]
    view.close()
    bridge = Bridge(status=dict(NEW_PC))
    view, ca = _load(tmp_path / "new", bridge, "windows")
    _click(view, "codingWinSetup")
    assert not any("everything this PC shares" in t for t in _texts(view))
    view.close()


def test_turning_off_the_only_thing_shared_stops_sharing(app, tmp_path):
    only = dict(NEW_PC, enrolled=True, enabled=True, inventory=False, terminal=False, origins=[], coding=True,
                directories=["C:/src"])
    bridge = Bridge(status=only)
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingWinSetup")
    _click(view, "codingWinTurnOff")
    assert bridge.setups[-1]["coding"] is False and bridge.setups[-1]["enabled"] is False
    view.close()


def test_first_run_without_pairing_hides_the_row(app, tmp_path):
    bridge = Bridge(status={})
    bridge.answer = False
    view, ca = _load(tmp_path, bridge, "windows")
    bridge.windowsProviderSetupResult.emit({}, "Pair this Windows app with Core before sharing.")
    QTest.qWait(40)
    assert not any("Pair this Windows app" in t for t in _texts(view))
    assert _gone(view, "codingWin")
    view.close()


def test_windows_keeps_what_this_pc_already_shares(app, tmp_path):
    bridge = Bridge(status=dict(STATUS))
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingWinSetup")
    _win(view).addFolder("C:/code")
    QTest.qWait(40)
    _click(view, "codingWinTurnOn")
    saved = bridge.setups[-1]
    assert saved["inventory"] is True and saved["terminal"] is True and saved["origins"] == ["https://example.com"]
    view.close()


def test_windows_bots_come_from_core_grants_never_a_revoked_one(app, tmp_path):
    bridge = Bridge(status=dict(STATUS, coding=True, directories=["C:/src"]))
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingWinSetup")
    # Core revoked Cindro: it stays unticked even though the engine still lists it.
    assert _button(view, "codingWinBot_b2").property("checked")
    assert not _button(view, "codingWinBot_exec").property("checked")
    _click(view, "codingWinTurnOn")
    assert bridge.setups[-1]["bots"] == ["b2"]
    view.close()


def test_windows_new_sharing_only_turns_on_coding(app, tmp_path):
    status = dict(NEW_PC, inventory=True, terminal=True)
    bridge = Bridge(status=status)
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingWinSetup")
    _win(view).addFolder("C:/code")
    _tick(view, "codingWinBot_exec")
    _click(view, "codingWinTurnOn")
    saved = bridge.setups[-1]
    assert saved["coding"] is True and saved["enabled"] is True
    assert not any(saved[k] for k in ("inventory", "real", "files", "office", "uploads", "downloads", "terminal"))
    assert saved["origins"] == []
    view.close()


def test_windows_turn_off_and_cancel(app, tmp_path):
    bridge = Bridge(status=dict(STATUS, coding=True, directories=["C:/src"]))
    view, ca = _load(tmp_path, bridge, "windows")
    assert "Bots can code on this PC" in _texts(view)
    _click(view, "codingWinSetup")                     # "Change"
    before = len(bridge.setups)
    _click(view, "codingWinCancel")
    assert len(bridge.setups) == before and not _shown(_button(view, "codingWinPanel"))
    _click(view, "codingWinSetup")
    _click(view, "codingWinTurnOff")
    saved = bridge.setups[-1]
    assert saved["coding"] is False and saved["enabled"] is True   # the rest of the sharing stays on
    QTest.qWait(40)
    assert "Let bots code on this PC" in _texts(view)
    view.close()


def test_windows_save_survives_a_refresh_from_another_panel(app, tmp_path):
    # Settings also shows WindowsSharing, which refreshes the same engine
    # status. The bridge drops a setup call while one is running, so a stale
    # status can arrive while this panel is saving: it must not count as saved.
    bridge = Bridge(status=dict(STATUS))
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingWinSetup")
    _win(view).addFolder("C:/code")
    QTest.qWait(40)
    bridge.answer = False
    _click(view, "codingWinTurnOn")
    sent = len(bridge.setups)
    bridge.windowsProviderSetupResult.emit(dict(STATUS), "")  # someone else's refresh
    QTest.qWait(40)
    assert _shown(_button(view, "codingWinPanel"))
    assert len(bridge.setups) == sent + 1 and bridge.setups[-1]["coding"] is True   # sent again
    bridge.windowsProviderSetupResult.emit(dict(STATUS, coding=True, directories=["C:/code"], bots=["b2"]), "")
    QTest.qWait(40)
    assert not _shown(_button(view, "codingWinPanel"))
    view.close()


def test_windows_no_bot_yet_offers_to_create_one(app, tmp_path):
    bridge = Bridge(status=dict(NEW_PC, core={"bots": [], "devices": []}))
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingWinSetup")
    assert "You don't have a bot yet." in _texts(view)
    _click(view, "codingWinCreateBot")
    assert view.rootObject().property("lastGo") == "bots"
    _no_dead_ends(view)
    view.close()


def test_windows_sharing_of_another_core_resets_inline(app, tmp_path):
    for broken in ({"other_core": True}, {"damaged": True}):
        bridge = Bridge(status=dict(STATUS, **broken))
        view, ca = _load(tmp_path / str(len(_alive)), bridge, "windows")
        _no_dead_ends(view)
        _click(view, "codingWinReset")
        assert bridge.setups[-1] == {"reset": True}
        QTest.qWait(40)
        assert not _gone(view, "codingWinSetup")
        view.close()


@pytest.mark.parametrize("status", [{k: v for k, v in STATUS.items() if k != "coding_available"},
                                    dict(STATUS, coding_available=False)])
def test_windows_old_engine_offers_the_update(app, tmp_path, status):
    bridge = Bridge(status=status)
    view, ca = _load(tmp_path, bridge, "windows")
    _no_dead_ends(view)
    assert _gone(view, "codingWinSetup")            # it would only fail on this engine
    _click(view, "codingWinUpdate")
    assert bridge.updates == ["check"]
    bridge.updateChecked.emit("0.30", "0.31", True, "0.31", "")
    QTest.qWait(40)
    _click(view, "codingWinUpdate")
    assert bridge.updates == ["check", "apply"]
    view.close()


def test_windows_this_pc_rows_install_through_core(app, tmp_path):
    pc = {"device_id": "pc1", "name": "DESKTOP-1", "online": True, "shared": True, "agents": [
        {"agent": "claude_code", "label": "Claude Code", "installed": False, "signed_in": False}]}
    bridge = Bridge(devices=[pc, LAPTOP, OFFICE], status=dict(STATUS, coding=True, directories=["C:/src"]))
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
    bridge.codingInstall.emit({"device_id": "lap", "agent": "codex", "action": "login", "state": "done"})
    QTest.qWait(40)
    assert "Finish signing in on Victus." in _texts(view)
    # Once the laptop reports it signed in, the hint goes away.
    bridge.devices = [dict(LAPTOP, agents=[dict(a, signed_in=True) for a in LAPTOP["agents"]]), OFFICE]
    bridge.codingChanged.emit("lap")
    QTest.qWait(40)
    assert "Finish signing in on Victus." not in _texts(view)
    view.close()


def test_failures_are_plain_words_with_retry_and_details(app, tmp_path):
    bridge = Bridge(devices=[LAPTOP], status=dict(STATUS, coding=True, directories=["C:/src"]))
    view, ca = _load(tmp_path, bridge, "windows")
    _click(view, "codingInstall_lap_cursor")
    raw = "npm ERR! code EACCES /usr/lib/node_modules"
    bridge.codingInstall.emit({"device_id": "lap", "agent": "cursor", "state": "failed", "message": raw})
    QTest.qWait(40)
    texts = _texts(view)
    assert "Couldn't install Cursor on Victus. Try again." in texts
    assert not any(raw in t for t in texts)
    _click(view, "codingDetails_lap_cursor")
    assert any(raw in t for t in _texts(view))
    _click(view, "codingRetry_lap_cursor")
    assert [m for m, _ in bridge.jobs if m == "coding.install"] == ["coding.install", "coding.install"]
    # A refusal from Core itself reads the same way.
    bridge.jobsResult.emit("coding.login", {"_tag": "coding-setup:lap:codex"}, "denied: The user denied it.")
    QTest.qWait(40)
    texts = _texts(view)
    assert "Couldn't open Codex's sign-in on Victus. Try again." in texts
    assert not any("denied:" in t for t in texts)
    _no_dead_ends(view)
    view.close()


def test_offline_says_so_once(app, tmp_path):
    bridge = Bridge(devices=[LAPTOP, OFFICE], status=dict(STATUS, coding=True, directories=["C:/src"]))
    view, ca = _load(tmp_path, bridge, "windows")
    assert "Offline — turn on Cindro on Office PC" in _texts(view)
    assert sum("Offline" in t for t in _texts(view)) == 1
    assert _gone(view, "codingInstall_off_cursor")
    view.close()


def test_unshared_laptop_lets_you_pick_the_bots(app, tmp_path):
    bridge = Bridge(devices=[dict(LAPTOP, shared=False)], provider="")
    view, ca = _load(tmp_path, bridge, "linux")
    _no_dead_ends(view)
    # Install would only be refused: first choose who may code there.
    assert _gone(view, "codingInstall_lap_cursor") and _gone(view, "codingLogin_lap_codex")
    assert "Let bots code on Victus" in _texts(view)
    assert not _button(view, "codingShareBot_lap_exec").property("checked")
    assert not _button(view, "codingShare_lap").property("enabledBtn")
    _tick(view, "codingShareBot_lap_b2")
    _click(view, "codingShare_lap")
    assert bridge.lends == [("lap", {"provider_environments": {"coding": "on"}})]
    assert bridge.policy == [("grants.set_agent", {"agent": "b2", "group": "device.lap", "mode": "y"})]
    loads = len([m for m, _ in bridge.jobs if m == "coding.agents"])
    bridge.devices = [LAPTOP]
    bridge.policyResult.emit("grants.set_agent", {"ok": True}, "")
    QTest.qWait(60)
    assert len([m for m, _ in bridge.jobs if m == "coding.agents"]) > loads
    assert not _gone(view, "codingInstall_lap_cursor")
    view.close()


def test_no_bot_at_all_offers_to_create_one(app, tmp_path):
    bridge = Bridge(devices=[dict(LAPTOP, shared=False)], bots=[])
    view, ca = _load(tmp_path, bridge, "linux")
    assert "You don't have a bot yet." in _texts(view)
    _click(view, "codingCreateBot")
    assert view.rootObject().property("lastGo") == "bots"
    view.close()


def test_linux_without_helper_installs_through_core(app, tmp_path):
    bridge = Bridge(provider="", devices=[LAPTOP])
    view, ca = _load(tmp_path, bridge, "linux")
    _no_dead_ends(view)
    assert "Let bots code on this PC" not in _texts(view) and bridge.setups == []
    _click(view, "codingInstall_lap_cursor")
    assert [m for m, _ in bridge.jobs if m != "coding.agents"] == ["coding.install"] and bridge.local_runs == []
    view.close()


def test_linux_without_helper_or_computers_gives_a_next_step(app, tmp_path):
    bridge = Bridge(provider="", devices=[])
    view, ca = _load(tmp_path, bridge, "linux")
    _no_dead_ends(view)
    assert "No computer shares coding agents yet." in _texts(view)
    assert any("Open Cindro on the computer" in t for t in _texts(view))
    before = len(bridge.jobs)
    _click(view, "codingRecheck")
    assert [m for m, _ in bridge.jobs[before:]] == ["coding.agents"]
    view.close()


def test_load_error_is_plain_with_try_again(app, tmp_path):
    bridge = Bridge(provider="", devices=[LAPTOP])
    view, ca = _load(tmp_path, bridge, "linux")
    bridge.jobsResult.emit("coding.agents", {"_tag": "coding-agents"}, "unavailable: socket closed")
    QTest.qWait(40)
    texts = _texts(view)
    assert "Couldn't check the coding agents." in texts and not any("socket closed" in t for t in texts)
    before = len(bridge.jobs)
    _click(view, "codingRecheck")
    assert [m for m, _ in bridge.jobs[before:]] == ["coding.agents"]
    _no_dead_ends(view)
    view.close()


def test_linux_helper_keeps_local_install(app, tmp_path):
    bridge = Bridge(provider="/usr/bin/cindro-coding-provider", devices=[LAPTOP])
    view, ca = _load(tmp_path, bridge, "linux")
    _no_dead_ends(view)
    _click(view, "codingInstall_lap_cursor")              # the only laptop is this one
    assert bridge.local_runs == [("install", "cursor")]
    assert [m for m, _ in bridge.jobs if m != "coding.agents"] == []
    view.close()


def test_linux_not_connected_connects_with_a_pairing_code(app, tmp_path):
    bridge = Bridge(provider="/usr/bin/cindro-coding-provider", devices=[])
    view, ca = _load(tmp_path, bridge, "linux")
    assert bridge.commands == [["status", "--json"]]
    bridge.codingProviderResult.emit("status", True, '{"paired": false, "enabled": true, "folders": []}')
    QTest.qWait(40)
    assert "Not connected to Cindro yet." in _texts(view)
    _no_dead_ends(view)
    _click(view, "codingConnect")
    assert bridge.policy == [("mcp.provider.pair_start", {})]
    bridge.policyResult.emit("mcp.provider.pair_start", {
        "code": "123456", "payload": "jarvis://pair?host=100.64.0.7:8796&code=123456&fp=aa",
        "provider_fingerprint": "ff00"}, "")
    QTest.qWait(40)
    assert bridge.commands[-1] == ["pair", "--url", "ws://100.64.0.7:8796/device/ws", "--code", "123456",
                                   "--fingerprint", "ff00"]
    bridge.codingProviderResult.emit("pair", True, '{"paired": true}')
    QTest.qWait(40)
    assert bridge.commands[-1] == ["status", "--json"]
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
    assert _gone(view, "codingApproval_lap_cursor")
    view.close()


# ---- the in-chat card a bot gets when it can't code yet ----------------------

def test_chat_card_shows_only_that_computer_with_its_buttons(app, tmp_path):
    other = dict(LAPTOP, device_id="lap2", name="Other")
    bridge = Bridge(devices=[LAPTOP, other], provider="")
    card = ('CodingSetupCard { objectName: "coding"; Layout.fillWidth: true; platformOs: "linux"; '
            'card: ({need: "install", device_id: "lap", agent: "cursor", device_name: "Victus", '
            'purpose: "To fix the README"}) }')
    view, ca = _load(tmp_path, bridge, "linux", inner=card)
    texts = _texts(view)
    assert "Victus" in texts and "Other" not in texts and "To fix the README" in texts
    _click(view, "codingInstall_lap_cursor")
    assert ("coding.install", "lap", "cursor") in [(m, p.get("device_id"), p.get("agent")) for m, p in bridge.jobs]
    _no_dead_ends(view)
    view.close()


def test_chat_delegate_renders_the_coding_card():
    source = (Path(__file__).resolve().parents[1] / "qml" / "ChatDelegate.qml").read_text(encoding="utf-8")
    assert 'card_type === "coding_setup"' in source and "CodingSetupCard" in source


# ---- one shared rule for what a Windows sharing save sends -------------------

def _sharing_js():
    from PySide6.QtQml import QJSEngine
    engine = QJSEngine()
    code = (Path(__file__).resolve().parents[1] / "qml" / "SharingSettings.js").read_text(encoding="utf-8")
    engine.evaluate(code.replace(".pragma library", ""))
    _alive.append(engine)
    return engine


def _js(engine, expr):
    value = engine.evaluate("JSON.stringify(%s)" % expr)
    assert not value.isError(), value.toString()
    import json
    return json.loads(value.toString())


def test_sharing_settings_keeps_the_saved_choice_and_only_known_fields():
    engine = _sharing_js()
    import json
    status = json.dumps(STATUS)
    s = _js(engine, "sharingSettings(%s, {})" % status)
    assert s["inventory"] is True and s["terminal"] is True and s["origins"] == ["https://example.com"]
    assert s["coding"] is False and s["bots"] == ["b2"]            # Core's grants, never a revoked bot
    fresh = _js(engine, "sharingSettings({enrolled: false, enabled: false}, {enabled: true, coding: true})")
    assert fresh["inventory"] is False and fresh["enabled"] is True  # never shares more than was chosen
    assert fresh["coding"] is True                                   # a PC that never shared: unknown, offered
    old = _js(engine, "sharingSettings({enrolled: true, enabled: true}, {coding: true})")
    assert "coding" not in old                                       # an engine without coding never gets it
    s = _js(engine, "sharingSettings(%s, {terminal: false, terminal_elevation: true, coding: true})" % status)
    assert s["terminal_elevation"] is False and s["coding"] is True
    for name in ("WindowsSharing.qml", "ComputerSetupCard.qml", "WindowsCodingSetup.qml"):
        text = (Path(__file__).resolve().parents[1] / "qml" / name).read_text(encoding="utf-8")
        assert "SharingSettings.js" in text, name
