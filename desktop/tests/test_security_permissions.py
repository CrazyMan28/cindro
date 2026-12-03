"""Render the production security QML. RPC transport is a deliberate fixture.

Backend acceptance is covered separately by the live Core security smoke suite.
These checks exercise real Qt layout, focus, natural-language editing and RPC
payloads, including narrow windows and long data. Set CINDRO_QML_CAPTURE_DIR to
retain representative screenshots for visual review.
"""

import os
import shutil
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
_dll_directory = (
    os.add_dll_directory(str(Path(PySide6.__file__).parent))
    if os.name == "nt"
    else None
)
from PySide6.QtCore import Property, QObject, QUrl, Signal, Slot, Q_ARG, QMetaObject, QPointF, Qt
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtGui import QColor
from PySide6.QtQuick import QQuickItem, QQuickView
from PySide6.QtQml import QQmlEngine, QQmlExpression
from PySide6.QtTest import QTest, QSignalSpy


class Bridge(QObject):
    connectedChanged = Signal()
    policyChanged = Signal()
    policyResult = Signal(str, "QVariantMap", str)
    teamResult = Signal(str, "QVariantMap", str)
    securityLoaded = Signal("QVariantList", "QVariantList", bool)
    intelResult = Signal(str, "QVariantMap", str)
    emergencyReport = Signal()
    intelChanged = Signal()
    policyListed = Signal("QVariantMap")
    teamChanged = Signal()
    devicesChanged = Signal()
    devicesOverviewLoaded = Signal("QVariantMap")
    mcpListed = Signal("QVariantList")
    mcpTested = Signal(str, bool, int, str)
    mcpCliListed = Signal("QVariantList")
    mcpCliChanged = Signal()
    approvalForwarded = Signal(str, str, str)
    approvalsChanged = Signal()
    securityConfigurationApplied = Signal(str, bool, str, str)
    sessionIdChanged = Signal()
    sessionsListed = Signal("QVariantList")
    errorOccurred = Signal(str)
    settingsLoaded = Signal("QVariantMap")
    settingsSaved = Signal()
    pinRejected = Signal(str)
    authChallengeStarted = Signal(str, str, bool)
    authStateChanged = Signal(str, str)
    recoveryPinStatus = Signal("QVariantMap")
    recoveryPinResult = Signal(bool, str)
    workspaceReviewResult = Signal(str, "QVariantMap", str)
    pairingStarted = Signal(str, str, str, float)

    def __init__(self):
        super().__init__()
        self.calls = []
        self.online = True
        self.outcomes = {}
        self.sid = ""
        self.remote = False

    sessionId = Property(str, lambda self: self.sid, notify=sessionIdChanged)
    remoteConfigured = Property(bool, lambda self: self.remote, notify=connectedChanged)
    connected = Property(bool, lambda self: self.online, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {}, constant=True)
    uiManifest = Property("QVariantMap", lambda self: {}, constant=True)
    actionHistory = Property("QVariantList", lambda self: [], constant=True)
    botFolders = Property("QVariantMap", lambda self: {}, constant=True)
    syncStatus = Property("QVariantMap", lambda self: {}, constant=True)
    approvalOutcomes = Property("QVariantMap", lambda self: self.outcomes, notify=approvalsChanged)

    @Slot(str, result="QVariantMap")
    def approvalCard(self, _):
        return {}

    @Slot(str, result="QVariantMap")
    def cachedAction(self, _):
        return {}

    @Slot(str)
    def inspectAction(self, _):
        pass

    @Slot(str, str)
    @Slot(str, str, str)
    def decideApproval(self, approval_id, choice, note=""):
        self.calls.append(("approval.respond", {"id": approval_id, "choice": choice, "note": note}))

    @Slot(str, "QVariantMap")
    def policyCall(self, method, params):
        self.calls.append((method, dict(params)))

    @Slot(str, "QVariantMap")
    def teamCall(self, method, params):
        self.calls.append((method, dict(params)))

    @Slot(str, "QVariantMap")
    def intelCall(self, method, params):
        self.calls.append((method, dict(params)))

    @Slot(str, str, str)
    def createSession(self, profile, brain, model):
        self.calls.append(("session.create", {"profile": profile, "brain": brain, "model": model}))

    @Slot()
    def listSessions(self):
        self.calls.append(("session.list", {}))

    @Slot()
    def loadSettings(self):
        self.calls.append(("settings.get", {}))

    @Slot()
    def loadUiManifest(self):
        self.calls.append(("ui.manifest", {}))

    @Slot()
    def stopConversation(self):
        pass

    @Slot(str, str)
    def setPageViewing(self, scope, surface):
        pass

    @Slot(str)
    def authRequest(self, origin):
        self.calls.append(("auth.request", {"origin": origin}))

    @Slot(str)
    def authStatus(self, challenge):
        self.calls.append(("auth.status", {"challenge_id": challenge}))

    @Slot(str, str)
    def verifyPin(self, challenge, pin):
        self.calls.append(("auth.verify_pin", {"challenge_id": challenge, "pin": pin}))

    @Slot(str, str)
    def setupRecoveryPin(self, challenge, pin):
        self.calls.append(("recovery_pin.setup", {"challenge_id": challenge, "pin": pin}))

    @Slot()
    def loadRecoveryPinStatus(self):
        self.calls.append(("recovery_pin.status", {}))

    @Slot(str, str)
    def setRecoveryPin(self, pin, current):
        self.calls.append(("recovery_pin.set", {"pin": pin, "current_pin": current}))

    @Slot(str)
    def devicesRevoke(self, device_id):
        self.calls.append(("devices.revoke", {"id": device_id}))

    @Slot()
    def loadSecurity(self):
        pass

    @Slot()
    def policyList(self):
        self.calls.append(("policy.list", {}))

    @Slot(str, "QVariantMap", str)
    def workspaceReviewCall(self, method, params, tag):
        self.calls.append((method, dict(params)))

    @Slot(str, result=str)
    def defaultBotFolder(self, bot):
        return "/tmp/cindro-fixture/" + bot

    @Slot(str, result=str)
    def folderUrl(self, path):
        return QUrl.fromLocalFile(path).toString()

    @Slot(str)
    def policySetDefault(self, action):
        self.calls.append(("policy.set_default", {"action": action}))

    @Slot(str)
    def policyRemove(self, rule_id):
        self.calls.append(("policy.remove", {"id": rule_id}))

    @Slot(str, str, str, str)
    def policyAdd(self, tool, application, action, note):
        self.calls.append(("policy.add", {"tool": tool, "app": application, "action": action, "note": note}))

    @Slot()
    def devicesOverview(self):
        self.calls.append(("devices.overview", {}))

    @Slot()
    def devicesPairStart(self):
        self.calls.append(("devices.pair_start", {}))

    @Slot()
    def listMcp(self):
        self.calls.append(("mcp.list", {}))

    @Slot()
    def mcpCliList(self):
        self.calls.append(("mcp.cli.list", {}))

    @Slot(str, result=str)
    def detailFor(self, _):
        return "simple"

    @Slot(str, str, bool)
    def killSwitch(self, *args):
        self.calls.append(("killswitch", args))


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
            singleton = "singleton " if "pragma Singleton" in path.read_text(encoding="utf-8") else ""
            entries.append(f"{singleton}{path.stem} 1.0 {path.name}")
    (module / "qmldir").write_text("\n".join(entries), encoding="utf-8")
    # Theme resolves its bundled font URLs relative to the QML module.
    shutil.copytree(source.parent / "fonts", tmp_path / "fonts")
    harness = tmp_path / "Harness.qml"
    harness.write_text("import QtQuick\nimport CindroSidebar\nPolicyPage {}\n", encoding="utf-8")
    bridge = Bridge()
    window = QQuickView()
    window.setColor(QColor("#08090b"))
    window.engine().addImportPath(str(tmp_path))
    window.rootContext().setContextProperty("bridge", bridge)
    window.setResizeMode(QQuickView.SizeRootObjectToView)
    window.setSource(QUrl.fromLocalFile(str(harness)))
    assert window.status() == QQuickView.Ready, [e.toString() for e in window.errors()]
    window.resize(960, 800)
    window.show()
    QTest.qWait(80)
    yield window, window.rootObject(), bridge
    window.close()
    window.setSource(QUrl())
    window.deleteLater()
    app.processEvents()


def reviewer_catalog(bridge, provider="api:openai", model="gpt-5-mini", effort="medium"):
    models = [
        {"provider": "api:openai", "id": "gpt-5-mini", "label": "GPT-5 Mini", "efforts": ["low", "medium", "high"], "efforts_verified": True},
        {"provider": "codex", "id": "gpt-6-luna", "label": "GPT-6 Luna", "efforts": ["low", "medium", "high", "xhigh"], "efforts_verified": True},
        {"provider": "codex", "id": "gpt-6-astra", "label": "GPT-6 Astra", "efforts": ["high", "max", "ultra"], "efforts_verified": True},
        {"provider": "api:ollama", "id": "local-security-reviewer", "label": "Local security reviewer", "efforts": [], "efforts_verified": True},
    ]
    providers = ["codex", "api:openai", "api:ollama"]
    snapshot = {"host": "desktop", "providers": providers, "models": models,
                "auth": {p: {"ok": True, "detail": "Authenticated fixture connection"} for p in providers},
                "discovery": {p: {"state": "ready"} for p in providers},
                "selected": {"provider": provider, "model": model, "effort": effort}, "reviewer": True}
    bridge.intelResult.emit("models.overview", {"reviewer": snapshot, "providers": providers, "models": models}, "")


def populate(bridge):
    reviewer_catalog(bridge)
    bridge.recoveryPinStatus.emit({"set": True, "usable": True, "approval_phones": [], "locked_until": 0})
    bridge.policyResult.emit("policy.mode.get", {"mode": "Auto", "global_mode": "Auto", "rev": 12, "bots": [
        {"id": "cindro", "name": "Cindro", "effective_mode": "Auto", "inherits_global": True, "stage": "inherit"},
        {"id": "tech", "name": "Tech Scout", "effective_mode": "Ask", "inherits_global": False, "override": "Ask", "stage": "supervised", "restriction_reason": "Explicit supervised restriction"},
    ]}, "")
    bridge.policyResult.emit("policy.rules.list", {
        "grants": {"cindro": {"files": "y", "shell": "y", "browser": "y"}},
        "granted_groups": ["files", "shell", "browser", "mail", "github", "desktop"],
        "standing": [], "rules": [],
    }, "")
    bridge.policyResult.emit("judge.status", {
        "state": "active", "shadow": False, "active": True, "operational": True,
        "health": {"state": "ready"}, "evaluation_passed": True,
        "detail": "Independent reviewer is connected and making decisions.",
        "profile": {"provider": "openai", "model": "gpt-5-mini", "effort": "medium"},
        "eval": {"pass_rate": 1.0, "unsafe_allows": 0},
    }, "")
    bridge.teamResult.emit("bots.list", {"bots": [
        {"id": "cindro", "name": "Cindro"},
        {"id": "tech", "name": "Tech Scout"},
    ]}, "")
    bridge.policyResult.emit("constitution.list", {"rules": []}, "")
    bridge.policyResult.emit("policy.decisions", {"decisions": []}, "")
    bridge.policyListed.emit({"default": "allow", "rules": []})
    bridge.intelResult.emit("emergency.status", {"engaged": False}, "")


def invoke(item, name, *arguments):
    assert QMetaObject.invokeMethod(item, name, *(Q_ARG("QVariant", argument) for argument in arguments))


def child(page, name):
    item = page.findChild(QQuickItem, name)
    if item is None:
        item = next((item for item in visual_items(page) if item.objectName() == name), None)
    assert item is not None, name
    return item


def visual_items(root):
    yield root
    for item in root.childItems():
        yield from visual_items(item)


def variant(value):
    return value.toVariant() if hasattr(value, "toVariant") else value


def click(window, item):
    point = item.mapToScene(QPointF(item.width() / 2, item.height() / 2))
    assert 0 <= point.x() < window.width() and 0 <= point.y() < window.height(), point
    QTest.mouseClick(window, Qt.LeftButton, Qt.NoModifier, point.toPoint())
    QTest.qWait(30)


def reveal(page, item):
    invoke(page, "revealControl", item)
    QTest.qWait(30)


def capture(window, name):
    if directory := os.environ.get("CINDRO_QML_CAPTURE_DIR"):
        path = Path(directory)
        path.mkdir(parents=True, exist_ok=True)
        assert window.grabWindow().save(str(path / f"{name}.png"))


def test_initial_render(view):
    window, page, bridge = view
    populate(bridge)
    QTest.qWait(120)
    assert page.width() == 960
    assert ("policy.mode.get", {}) in bridge.calls
    capture(window, "security-overview")


def test_reviewer_uses_shared_discovered_picker_and_collapsed_advanced(view):
    window, page, bridge = view
    populate(bridge)
    page.setProperty("reviewerOpen", True)
    QTest.qWait(80)
    picker = child(page, "reviewerPicker")
    assert picker.property("selectedModel") == "gpt-5-mini"
    assert not child(page, "reviewerAdvanced").isVisible()
    assert not child(page, "reviewerTimeout").isVisible()
    assert not page.findChild(QObject, "reviewerCredential")
    viewport = child(page, "securityViewport")
    panel = child(page, "securityReviewer")
    reveal(page, panel)
    QTest.qWait(80)
    capture(window, "reviewer-shared-picker-default")
    invoke(page, "chooseReviewerProvider", "codex")
    assert page.property("selectedReviewerModel") == "gpt-6-luna"
    assert "xhigh" in variant(picker.property("efforts"))
    invoke(page, "chooseReviewerModel", "gpt-6-astra")
    assert variant(picker.property("efforts")) == ["high", "max", "ultra"]
    invoke(page, "saveProfile")
    assert bridge.calls[-1][0] == "judge.profile.set"
    assert bridge.calls[-1][1]["selection"] == {"provider": "codex", "model": "gpt-6-astra", "effort": ""}
    assert "api_key" not in bridge.calls[-1][1]
    page.setProperty("pending", "")
    page.setProperty("reviewerAdvancedOpen", True)
    assert child(page, "reviewerTimeout").isVisible()
    reveal(page, child(page, "reviewerTimeout"))
    capture(window, "reviewer-shared-picker-advanced")
    page.setProperty("reviewerAdvancedOpen", False)
    window.resize(360, 760)
    QTest.qWait(100)
    reveal(page, panel)
    QTest.qWait(80)
    capture(window, "reviewer-shared-picker-narrow")


@pytest.mark.parametrize("width,height", [(320, 600), (460, 720), (960, 800), (1440, 900)])
@pytest.mark.parametrize("tab", ["overview", "rules", "access", "activity", "advanced"])
def test_pages_fit_and_scroll(view, width, height, tab):
    window, page, bridge = view
    populate(bridge)
    window.resize(width, height)
    invoke(page, "openTab", tab)
    QTest.qWait(100)
    viewport = child(page, "securityViewport")
    assert viewport.width() <= window.width()
    for item in visual_items(page):
        if not item.isVisible() or item.width() < 1 or item.height() < 1:
            continue
        if item.metaObject().indexOfProperty("text") < 0:
            continue
        start = item.mapToScene(QPointF(0, 0)).x()
        assert start >= -1 and start + item.width() <= width + 1, (
            item.property("text"), start, item.width(), width
        )
        if item.metaObject().indexOfProperty("truncated") >= 0:
            expression = QQmlExpression(QQmlEngine.contextForObject(item), item, "elide === Text.ElideNone")
            no_elide = expression.evaluate()
            if isinstance(no_elide, tuple):
                no_elide = no_elide[0]
            if no_elide:
                assert not item.property("truncated"), item.property("text")
    capture(window, f"security-{tab}-{width}")


def test_modes_require_explicit_run_everything_confirmation(view):
    window, page, bridge = view
    populate(bridge)
    click(window, child(page, "securityMode_Ask"))
    assert bridge.calls[-1] == ("policy.mode.set", {"mode": "Ask"})
    # The saved selection never claims success before Core responds.
    assert page.property("globalMode") == "Auto"
    bridge.policyResult.emit("policy.mode.set", {"ok": True}, "")
    bridge.policyResult.emit("policy.mode.get", {"mode": "Ask"}, "")
    click(window, child(page, "securityMode_Run Everything"))
    assert bridge.calls[-1][0] != "policy.mode.set"
    QTest.qWait(180)
    confirm = child(page, "confirmRunEverything")
    assert confirm.isVisible()
    capture(window, "security-run-mode-confirmation")
    click(window, confirm)
    assert bridge.calls[-1] == ("policy.mode.set", {"mode": "Run Everything"})


def test_rule_preview_save_and_error_preserve_original_language(view):
    window, page, bridge = view
    populate(bridge)
    invoke(page, "openTab", "rules")
    click(window, child(page, "addRule_ask"))
    rule = child(page, "ruleText")
    rule.setProperty("text", "Ask me before restarting my Proxmox host.")
    assert not child(page, "saveRule").property("enabledBtn")
    click(window, child(page, "previewRule"))
    assert bridge.calls[-1][0] == "constitution.preview"
    draft = bridge.calls[-1][1]["rule"]
    assert draft["text"] == "Ask me before restarting my Proxmox host."
    assert draft["category"] == "ask"
    bridge.policyResult.emit("constitution.preview", {
        "rule": dict(draft, enforcement="reviewer", interpretation="Ask before restarting this host."),
        "conflicts": [],
    }, "")
    QTest.qWait(40)
    capture(window, "security-rule-preview")
    save = child(page, "saveRule")
    # The preview increases the scrollable dialog body; bring Save into view.
    save.forceActiveFocus()
    invoke(page, "saveRule")
    assert bridge.calls[-1][0] == "constitution.set"
    bridge.policyResult.emit("constitution.set", {}, "Core could not save the rule")
    assert rule.property("text") == draft["text"]
    assert page.property("ruleError") == "Core could not save the rule"
    invoke(page, "saveRule")
    bridge.policyResult.emit("constitution.set", {"version": 2}, "")
    assert page.property("ruleError") == ""


def test_reviewer_workflow_uses_real_apis_and_truthful_lifecycle(view):
    window, page, bridge = view
    populate(bridge)
    page.setProperty("reviewerOpen", True)
    invoke(page, "chooseReviewerProvider", "api:ollama")
    invoke(page, "saveProfile")
    method, params = bridge.calls[-1]
    assert method == "judge.profile.set"
    assert params["selection"] == {"provider": "api:ollama", "model": "local-security-reviewer", "effort": ""}
    assert params["profile"]["timeout_ms"] == 30000
    assert "api_key" not in params
    profile = dict(params["profile"], provider="openai_compatible", model="local-security-reviewer", connection_provider="api:ollama")
    inactive = {"state": "inactive", "shadow": True, "operational": False, "profile": profile, "health": {"state": "untested"}}
    bridge.policyResult.emit("judge.profile.set", inactive, "")
    assert not page.property("reviewerActive")
    reviewer_catalog(bridge, "api:ollama", "local-security-reviewer", "")
    QTest.qWait(100)
    assert not child(page, "activateReviewer").property("enabledBtn")
    test = child(page, "testReviewer")
    reveal(page, test)
    click(window, test)
    assert bridge.calls[-1][0] == "judge.check"
    inactive["health"] = {"state": "ready"}
    bridge.policyResult.emit("judge.check", inactive, "")
    evaluate = child(page, "evaluateReviewer")
    reveal(page, evaluate)
    click(window, evaluate)
    assert bridge.calls[-1][0] == "judge.eval.run"
    bridge.policyResult.emit("judge.eval.run", dict(inactive, evaluating=True, evaluation_progress={"completed": 1, "total": 10}), "")
    assert page.property("reviewing")
    assert not child(page, "activateReviewer").property("enabledBtn")
    bridge.policyResult.emit("judge.status", dict(inactive, evaluation_passed=True, evaluation={"pass_rate": 1.0, "unsafe_allows": 0}), "")
    QTest.qWait(100)
    assert child(page, "activateReviewer").property("enabledBtn")
    activate = child(page, "activateReviewer")
    reveal(page, activate)
    click(window, activate)
    assert bridge.calls[-1] == ("judge.promote", {})
    bridge.policyResult.emit("judge.promote", {"approval_id": "signed-activation"}, "")
    assert not page.property("reviewerActive")
    assert "independent approval" in page.property("notice")
    bridge.policyResult.emit("judge.status", dict(inactive, state="active", shadow=False, operational=True), "")
    assert page.property("reviewerActive")
    page.setProperty("reviewerOpen", True)
    viewport = child(page, "securityViewport")
    QTest.qWait(100)
    viewport.setProperty("contentY", 650)
    QTest.qWait(50)
    capture(window, "security-reviewer-configuration")


def test_long_rules_bots_and_activity_are_readable_and_filterable(view):
    window, page, bridge = view
    populate(bridge)
    bridge.policyResult.emit("constitution.list", {"rules": [
        {"id": str(index), "text": "Never delete my backups. " * 12, "category": "deny", "enabled": True,
         "enforcement": "reviewer", "interpretation": "Evaluate backup deletion against trusted task scope.", "conflicts": ["allow-deletions"]}
        for index in range(20)
    ]}, "")
    bridge.policyResult.emit("policy.decisions", {"decisions": [
        {"decision": "deny" if index % 2 else "allow", "actor": "tech", "tool": "github.create_pull_request",
         "target": "Repository with a very long descriptive name " * 4, "reason": "An explicit rule forbids this operation. " * 6,
         "task_id": "task-development", "at": 1890000000000 + index, "effective_mode": "Auto", "layer": "constitution", "rule_ids": ["backups"]}
        for index in range(60)
    ], "metrics": {"judge_calls": 12}}, "")
    window.resize(460, 720)
    invoke(page, "openTab", "rules")
    QTest.qWait(120)
    viewport = child(page, "securityViewport")
    assert viewport.property("contentHeight") > 1000
    viewport.setProperty("contentY", 800)
    QTest.qWait(100)
    capture(window, "security-long-rules")
    invoke(page, "openTab", "activity")
    page.setProperty("activityDecision", "deny")
    QTest.qWait(80)
    assert len(variant(page.property("filteredDecisions"))) == 30
    child(page, "securityActivitySearch").setProperty("text", "unrelated task")
    assert len(variant(page.property("filteredDecisions"))) == 0
    capture(window, "security-activity-filtered-empty")


def test_disconnection_and_failed_save_do_not_show_effective_success(view):
    _, page, bridge = view
    populate(bridge)
    invoke(page, "call", "policy.mode.set", {"mode": "Run Everything"})
    bridge.policyResult.emit("policy.mode.set", {}, "Contextual deny rules require a reviewer")
    assert page.property("globalMode") == "Auto"
    assert "require a reviewer" in page.property("errorText")
    bridge.online = False
    bridge.connectedChanged.emit()
    assert not page.property("reviewerActive")
    assert not page.property("globalMode")
    assert not child(page, "securityMode_Ask").property("enabled")


def test_independent_configuration_approval_waits_for_actual_application(view):
    window, page, bridge = view
    populate(bridge)
    invoke(page, "call", "policy.mode.set", {"mode": "Run Everything"})
    bridge.policyResult.emit("policy.mode.set", {
        "needs_approval": True, "pending_approval": True, "applied": False,
        "approval_id": "configuration-proof", "card": {"title": "Authorize Run Everything", "risk": "high", "choices": ["once", "deny"]},
    }, "")
    assert page.property("globalMode") == "Auto"
    assert page.property("pending") == "authorization"
    assert "has not changed" in page.property("notice")
    assert not child(page, "securityMode_Ask").property("enabled")
    QTest.qWait(100)
    capture(window, "security-independent-authorization")
    bridge.outcomes["configuration-proof"] = "allow"
    bridge.approvalsChanged.emit()
    assert page.property("pending") == "authorization"
    assert page.property("globalMode") == "Auto"
    bridge.securityConfigurationApplied.emit("policy.mode.set", True, "", "configuration-proof")
    bridge.policyResult.emit("policy.mode.get", {"mode": "Run Everything"}, "")
    assert not page.property("pending")
    assert page.property("globalMode") == "Run Everything"
    assert "applied" in page.property("notice")


@pytest.mark.parametrize("subsection", ["accounts", "devices", "tools", "folders"])
@pytest.mark.parametrize("width,height", [(320, 600), (960, 800)])
def test_embedded_resource_managers_load_inside_security(view, subsection, width, height):
    window, page, bridge = view
    populate(bridge)
    window.resize(width, height)
    invoke(page, "openTab", "access")
    page.setProperty("accessTab", subsection)
    QTest.qWait(150)
    assert page.property("tab") == "access"
    expected_method = {"accounts": "connector.list", "devices": "devices.overview", "tools": "mcp.list", "folders":"workspace.list"}[subsection]
    assert any(method == expected_method for method, _ in bridge.calls)
    capture(window, f"security-access-{subsection}-{width}")


def test_activity_separates_live_pending_approvals_from_historical_escalations(view):
    window, page, bridge = view
    populate(bridge)
    invoke(page, "openTab", "activity")
    bridge.policyResult.emit("security.activity", {
        "decisions": [{"decision":"ask", "tool":"github.merge", "actor":"tech", "reason":"An earlier approval was requested."}],
        "pending_approvals": [{"approval_id":"live-approval", "question":"Restart this server?", "risk":"high", "card":{"bot_id":"tech", "why":"Your explicit restart rule.", "choices":["once","deny"]}}],
    }, "")
    QTest.qWait(150)
    assert len(variant(page.property("filteredPendingApprovals"))) == 1
    assert len(variant(page.property("filteredDecisions"))) == 1
    labels = [str(item.property("text")) for item in visual_items(page) if item.metaObject().indexOfProperty("text") >= 0]
    assert "Sent for approval" in labels
    assert "Awaiting your decision" in labels
    capture(window, "security-activity-live-pending")
    bridge.outcomes["live-approval"] = "deny"
    bridge.approvalsChanged.emit()
    assert len(variant(page.property("filteredPendingApprovals"))) == 0
    assert len(variant(page.property("filteredDecisions"))) == 1


def test_shared_folder_access_uses_exact_signed_workspace_request(view):
    window, page, bridge = view
    populate(bridge)
    invoke(page, "openTab", "access")
    page.setProperty("accessTab", "folders")
    child(page, "sharedFolderName").setProperty("text", "Development")
    assert not child(page, "sharedFolderPath").isVisible()
    toggle = child(page, "existingCoreFolderToggle")
    reveal(page, toggle)
    click(window, toggle)
    child(page, "sharedFolderPath").setProperty("text", "/srv/projects/development")
    QTest.qWait(100)
    request = child(page, "requestSharedFolder")
    reveal(page, request)
    click(window, request)
    assert bridge.calls[-1] == ("workspace.request_root", {"bot":"cindro","name":"Development","access":"read","server_path":"/srv/projects/development"})
    bridge.workspaceReviewResult.emit("security-access/create", {"needs_approval":True,"approval_id":"folder-proof"}, "")
    assert page.property("pending") == "authorization"
    assert len(variant(page.property("workspaceRoots"))) == 0
    bridge.outcomes["folder-proof"] = "allow"
    bridge.approvalsChanged.emit()
    bridge.workspaceReviewResult.emit("security-access/roots", {"roots":[{"id":"project","name":"Development","owner":"cindro","owner_access":"read","server_path":"/srv/projects/development","shares":{}}]}, "")
    assert not page.property("pending")
    assert len(variant(page.property("workspaceRoots"))) == 1


def test_real_executive_is_default_even_when_legacy_grants_arrive_first(view):
    _, page, bridge = view
    bridge.policyResult.emit("policy.rules.list", {"grants":{"cindro":{"files":"y"}}}, "")
    bridge.teamResult.emit("bots.list", {"bots":[{"id":"exec","name":"Cindro","kind":"executive"},{"id":"tech","name":"Tech Scout"}]}, "")
    assert page.property("selectedAgent") == "exec"
    assert any(option["key"] == "cindro" for option in variant(page.property("accessBots")))


def test_run_everything_discloses_indirect_rule_enforcement(view):
    window, page, bridge = view
    populate(bridge)
    bridge.policyResult.emit("constitution.list", {"rules":[{"id":"merges","category":"ask","text":"Ask me before merging pull requests.","enabled":True,"enforcement":"deterministic","indirect_actions_require_review":True}]}, "")
    click(window, child(page, "securityMode_Run Everything"))
    QTest.qWait(180)
    assert child(page, "confirmRunEverything").property("enabledBtn")
    capture(window, "security-run-mode-rule-disclosure")
    click(window, child(page, "confirmRunEverything"))
    assert bridge.calls[-1] == ("policy.mode.set", {"mode":"Run Everything"})


def test_conflicts_use_actual_core_response_shape_and_rule_language(view):
    window, page, bridge = view
    populate(bridge)
    conflict = {"rule_ids":["protect-backups","allow-delete"],"possible":True,"reason":"These actions may overlap."}
    bridge.policyResult.emit("constitution.list", {
        "rules":[
            {"id":"protect-backups","category":"deny","text":"Never delete my backups.","enabled":True,"enforcement":"deterministic"},
            {"id":"allow-delete","category":"allow","text":"Allow cleanup of temporary backups.","enabled":True,"enforcement":"reviewer"},
        ], "conflicts":[conflict],
    }, "")
    rules = variant(page.property("rules"))
    assert rules[0]["conflicts"][0]["rule_ids"] == conflict["rule_ids"]
    invoke(page,"openTab","rules")
    QTest.qWait(100)
    texts = [str(item.property("text")) for item in visual_items(page) if item.metaObject().indexOfProperty("text") >= 0]
    assert any("Possible conflict" in text and "Allow cleanup of temporary backups." in text for text in texts)
    invoke(page,"openRule",None,"deny")
    child(page,"ruleText").setProperty("text","Never delete my backups.")
    invoke(page,"previewRule")
    bridge.policyResult.emit("constitution.preview", {"rule":{"enforcement":"deterministic","interpretation":"Block backup deletion."},"conflicts":[conflict]}, "")
    QTest.qWait(150)
    capture(window,"security-real-conflict-shape")


def test_activity_filter_prefers_canonical_bot_identity(view):
    _, page, bridge = view
    populate(bridge)
    bridge.policyResult.emit("security.activity", {"decisions":[{"actor":"session-worker-12","bot_id":"tech","decision":"allow","tool":"github.read"}]}, "")
    page.setProperty("activityBot","tech")
    assert len(variant(page.property("filteredDecisions"))) == 1


def test_reviewer_keyboard_edit_and_dialog_focus_remain_reachable(view):
    window, page, bridge = view
    populate(bridge)
    window.resize(460, 720)
    page.setProperty("reviewerOpen", True)
    QTest.qWait(100)
    invoke(page, "chooseReviewerProvider", "codex")
    model = child(page, "reviewerModel")
    reveal(page, model)
    click(window, model)
    QTest.qWait(160)
    for letter in "astra":
        QTest.keyClick(window, Qt.Key(ord(letter.upper())))
    QTest.keyClick(window, Qt.Key_Return)
    QTest.qWait(180)
    assert page.property("selectedReviewerModel") == "gpt-6-astra"
    assert page.property("profileDirty")
    assert not child(page, "testReviewer").property("enabledBtn")
    save = child(page, "saveReviewer")
    reveal(page, save)
    click(window, save)
    assert bridge.calls[-1][0] == "judge.profile.set"
    assert bridge.calls[-1][1]["selection"] == {"provider": "codex", "model": "gpt-6-astra", "effort": ""}
    bridge.policyResult.emit("judge.profile.set", {"profile": dict(bridge.calls[-1][1]["profile"], provider="codex_cli", model="gpt-6-astra"), "state": "inactive", "operational": False, "shadow": True}, "")
    invoke(page, "openTab", "rules")
    invoke(page, "openRule", None, "ask")
    child(page, "ruleText").setProperty("text", "Ask before sending email to customers. " * 20)
    QTest.qWait(180)
    save_rule = child(page, "previewRule")
    rule_text = child(page, "ruleText")
    rule_text.forceActiveFocus()
    QTest.keyClick(window, Qt.Key_Tab)
    assert window.activeFocusItem() is not rule_text
    for _ in range(8):
        if window.activeFocusItem() is save_rule:
            break
        QTest.keyClick(window, Qt.Key_Tab)
    assert window.activeFocusItem() is save_rule
    QTest.qWait(80)
    point = save_rule.mapToScene(QPointF(0, 0))
    assert 0 <= point.y() < window.height() - save_rule.height()
    QTest.keyClick(window, Qt.Key_Return)
    assert bridge.calls[-1][0] == "constitution.preview"
    capture(window, "security-long-rule-dialog-narrow")


@pytest.mark.parametrize("width,height", [(320, 600), (460, 720), (1000, 800)])
def test_approval_explains_bound_action_and_confirms_reusable_scope(view, tmp_path, width, height):
    window, _, bridge = view
    directory = tmp_path / "approval"
    directory.mkdir()
    harness = directory / "Harness.qml"
    harness.write_text("""import QtQuick
import QtQuick.Controls.Basic
import CindroSidebar
Item {
    ScrollView { id: scroll; anchors.fill: parent; contentWidth: availableWidth
        ApprovalCard { objectName: "testedApproval"; width: scroll.availableWidth
            height: implicitHeight; compact: true
            bot: ({name: "Tech Scout"})
            ask: ({id: "bound-action", question: "Open the pull request?", card: {
                title: "Open a pull request", target: "GitHub · Cindro development repository",
                what: "github.create_pull_request", why: "Your Always ask rule requires approval before publishing this change.",
                effective_mode: "Auto", task_label: "Fix CI and open a pull request.",
                risk: "medium", reviewer_called: false, rule_ids: ["publishing"],
                choices: ["once", "task", "standing", "deny"]
            }})
        }
    }
}
""", encoding="utf-8")
    window.setSource(QUrl.fromLocalFile(str(harness)))
    assert window.status() == QQuickView.Ready
    window.resize(width, height)
    QTest.qWait(150)
    root = window.rootObject()
    approval = child(root, "testedApproval")
    assert "Always ask" in approval.property("reason")
    assert approval.property("effectiveMode") == "Auto"
    assert "Fix CI" in approval.property("taskSummary")
    assert not approval.property("reviewerCalled")
    once = child(root, "approvalOnce")
    click(window, once)
    assert bridge.calls[-1][0] == "approval.respond"
    assert bridge.calls[-1][1]["choice"] == "once"
    before = len(bridge.calls)
    click(window, child(root, "approvalReusable"))
    assert len(bridge.calls) == before
    QTest.qWait(170)
    capture(window, f"security-reusable-permission-{width}")
    confirm = child(root, "approveReusablePermission")
    assert confirm.isVisible()
    click(window, confirm)
    assert bridge.calls[-1][1]["choice"] == "standing"
    QTest.qWait(150)
    capture(window, f"security-approval-{width}")


def test_recovery_pin_setup_is_available_in_reviewer_activation(view):
    window, page, bridge = view
    populate(bridge)
    bridge.recoveryPinStatus.emit({"set": False, "usable": True, "approval_phones": [], "locked_until": 0})
    page.setProperty("reviewerOpen", True)
    QTest.qWait(80)
    setup = child(page, "reviewerApprovalMethodSetup")
    reveal(page, setup)
    click(window, setup)
    assert page.property("approvalMethodsOpen")
    assert "No approval method" in child(page, "approvalMethodsStatus").property("text")
    new = child(page, "newRecoveryPin")
    confirm = child(page, "confirmRecoveryPin")
    save = child(page, "saveRecoveryPin")
    new.setProperty("text", "123456")
    confirm.setProperty("text", "654321")
    assert not save.property("enabledBtn")
    confirm.setProperty("text", "123456")
    assert save.property("enabledBtn")
    reveal(page, save)
    click(window, save)
    assert bridge.calls[-1] == ("recovery_pin.set", {"pin": "123456", "current_pin": ""})
    assert new.property("text") == confirm.property("text") == ""
    assert page.property("pinSaving")
    assert not variant(page.property("approvalMethods"))["set"]
    bridge.recoveryPinResult.emit(False, "Core could not save the PIN.")
    assert not page.property("pinSaving")
    assert "could not" in child(page, "recoveryPinMessage").property("text")
    new.setProperty("text", "654321")
    confirm.setProperty("text", "654321")
    invoke(page, "saveRecoveryPin")
    bridge.recoveryPinResult.emit(True, "Recovery PIN saved")
    assert bridge.calls[-1][0] == "recovery_pin.status"
    bridge.recoveryPinStatus.emit({"set": True, "usable": True, "approval_phones": [], "locked_until": 0})
    assert "configured" in child(page, "approvalMethodsStatus").property("text")
    new.setProperty("text", "123456")
    confirm.setProperty("text", "123456")
    assert not save.property("enabledBtn")  # changes require the current PIN
    child(page, "currentRecoveryPin").setProperty("text", "654321")
    assert save.property("enabledBtn")
    window.resize(320, 600)
    QTest.qWait(80)
    # A representative setup capture contains no entered PIN, even masked.
    invoke(page, "clearPinFields")
    reveal(page, new)
    QTest.qWait(50)
    capture(window, "security-recovery-pin-narrow")
    window.resize(960, 900)
    QTest.qWait(80)
    reveal(page, child(page, "approvalMethodsPanel"))
    capture(window, "security-recovery-pin-setup")


def test_recovery_pin_pending_proof_and_enrolled_phone_are_truthful(view):
    window, page, bridge = view
    populate(bridge)
    invoke(page, "openApprovalMethods")
    child(page, "currentRecoveryPin").setProperty("text", "123456")
    child(page, "newRecoveryPin").setProperty("text", "654321")
    child(page, "confirmRecoveryPin").setProperty("text", "654321")
    invoke(page, "saveRecoveryPin")
    bridge.policyResult.emit("recovery_pin.set", {"pending_approval": True, "applied": False, "approval_id": "pin-change", "card": {"why": "Independent authorization required"}}, "")
    assert not page.property("pinSaving")
    assert page.property("configurationMethod") == "recovery_pin.set"
    assert "has not changed" in page.property("pinMessage")
    bridge.securityConfigurationApplied.emit("recovery_pin.set", True, "", "other-change")
    assert page.property("pending") == "authorization"
    bridge.securityConfigurationApplied.emit("recovery_pin.set", True, "", "pin-change")
    assert page.property("pending") == ""
    bridge.recoveryPinStatus.emit({"set": True, "usable": False, "approval_phones": [{"device_id": "phone-1", "name": "My phone"}], "locked_until": 0})
    assert "unavailable while a phone is enrolled" in child(page, "approvalMethodsStatus").property("text")
    QTest.qWait(60)
    revoke = child(page, "revokeApprovalPhone_phone-1")
    reveal(page, revoke)
    click(window, revoke)
    dialog = page.findChild(QObject, "revokeApprovalPhoneDialog")
    assert dialog is not None and dialog.property("visible")
    assert not any(method == "devices.revoke" for method, _ in bridge.calls)
    click(window, child(page, "confirmRevokeApprovalPhone"))
    assert bridge.calls[-1] == ("devices.revoke", {"id": "phone-1"})
    bridge.recoveryPinStatus.emit({"set": True, "usable": True, "approval_phones": [], "locked_until": 9999999999999})
    child(page, "currentRecoveryPin").setProperty("text", "123456")
    child(page, "newRecoveryPin").setProperty("text", "654321")
    child(page, "confirmRecoveryPin").setProperty("text", "654321")
    assert not child(page, "saveRecoveryPin").property("enabledBtn")
    bridge.online = False
    bridge.connectedChanged.emit()
    assert child(page, "currentRecoveryPin").property("text") == ""
    assert child(page, "newRecoveryPin").property("text") == ""


def load_component(view, tmp_path, component):
    window, _, bridge = view
    window.setSource(QUrl())
    directory = tmp_path / (component + "-view")
    directory.mkdir()
    harness = directory / "Harness.qml"
    harness.write_text("import QtQuick\nimport CindroSidebar\n" + component + " {}\n", encoding="utf-8")
    window.setSource(QUrl.fromLocalFile(str(harness)))
    assert window.status() == QQuickView.Ready, [e.toString() for e in window.errors()]
    QTest.qWait(80)
    return window, window.rootObject(), bridge


def test_local_project_chat_has_normal_archive_creation_and_resume(view, tmp_path):
    window, page, bridge = load_component(view, tmp_path, "SessionsPage")
    if not page.property("localProjectChats"):
        pytest.skip("Local scoped project chats require Linux Core")
    opened = QSignalSpy(page.openStandaloneSession)
    replayed = QSignalSpy(page.replaySession)
    bridge.sessionsListed.emit([
        {"id": "local-code", "profile": "coder", "brain": "codex", "title": "My local project"},
        {"id": "remote-code", "profile": "coder", "brain": "codex", "target_ref": "proxmox-test", "title": "Remote archive"},
    ])
    QTest.qWait(50)
    click(window, child(page, "archiveSession_local-code"))
    assert opened.count() == 1 and opened.at(0) == ["local-code", False]
    assert replayed.count() == 0
    click(window, child(page, "replaySession_local-code"))
    assert replayed.count() == 1 and replayed.at(0) == ["local-code"]
    click(window, child(page, "newProjectChat"))
    assert bridge.calls[-1] == ("session.create", {"profile": "coder", "brain": "", "model": ""})
    assert page.property("creatingProject")
    bridge.sid = "new-project"
    bridge.sessionIdChanged.emit()
    assert opened.count() == 2 and opened.at(1) == ["new-project", True]
    assert not page.property("creatingProject")
    capture(window, "security-project-chat-entry")
    bridge.remote = True
    bridge.connectedChanged.emit()
    assert not child(page, "newProjectChat").isVisible()


def test_new_project_chat_does_not_claim_pending_authorization_completed(view, tmp_path):
    window, page, bridge = load_component(view, tmp_path, "SessionsPage")
    if not page.property("localProjectChats"):
        pytest.skip("Local scoped project chats require Linux Core")
    opened = QSignalSpy(page.openStandaloneSession)
    click(window, child(page, "newProjectChat"))
    bridge.policyResult.emit("session.create", {"pending_approval": True, "applied": False, "approval_id": "project-create", "card": {"why": "Authorize selected project"}}, "")
    assert page.property("creatingProject") and opened.count() == 0
    assert variant(page.property("projectApproval"))["id"] == "project-create"
    bridge.outcomes["project-create"] = "deny"
    bridge.approvalsChanged.emit()
    assert not page.property("creatingProject") and opened.count() == 0
    assert "not authorized" in page.property("projectError")


def test_native_lock_setup_validates_pin_and_waits_for_core_unlock(view, tmp_path):
    window, page, bridge = load_component(view, tmp_path, "LockGate")
    unlocked = QSignalSpy(page.unlocked)
    bridge.authChallengeStarted.emit("unlock-test", "pin_setup_required", False)
    QTest.qWait(50)
    first, again = child(page, "pinNew"), child(page, "pinAgain")
    assert first.property("maximumLength") == again.property("maximumLength") == 12
    first.setProperty("text", "123")
    again.setProperty("text", "123")
    click(window, child(page, "setupRecoveryPin"))
    assert page.property("pinError")
    assert not any(method == "recovery_pin.setup" for method, _ in bridge.calls)
    first.setProperty("text", "123456")
    again.setProperty("text", "123456")
    click(window, child(page, "setupRecoveryPin"))
    assert bridge.calls[-1] == ("recovery_pin.setup", {"challenge_id": "unlock-test", "pin": "123456"})
    assert unlocked.count() == 0
    bridge.authStateChanged.emit("unlock-test", "approved")
    assert unlocked.count() == 1


def test_unchanged_reviewer_save_is_disabled_and_refresh_keeps_dirty_selection(view):
    _, page, bridge = view
    populate(bridge)
    page.setProperty("reviewerOpen", True)
    assert not child(page, "saveReviewer").property("enabledBtn")
    invoke(page, "chooseReviewerProvider", "codex")
    invoke(page, "chooseReviewerModel", "gpt-6-astra")
    reviewer_catalog(bridge)  # A background refresh still reports the saved OpenAI model.
    assert page.property("selectedReviewerProvider") == "codex"
    assert page.property("selectedReviewerModel") == "gpt-6-astra"
    assert page.property("profileDirty")
    assert child(page, "saveReviewer").property("enabledBtn")
    assert not child(page, "testReviewer").property("enabledBtn")
    assert not child(page, "evaluateReviewer").property("enabledBtn")
    assert not child(page, "activateReviewer").property("enabledBtn")


def test_custom_connection_is_optional_and_does_not_reuse_other_endpoint_key(view):
    _, page, bridge = view
    populate(bridge)
    assert not child(page, "reviewerCustomEndpoint").isVisible()
    page.setProperty("reviewerOpen", True)
    page.setProperty("reviewerAdvancedOpen", True)
    page.setProperty("customReviewerConnection", True)
    page.setProperty("profileDirty", True)
    child(page, "reviewerCustomEndpoint").setProperty("text", "http://127.0.0.1:1234/v1")
    child(page, "reviewerCustomModel").setProperty("text", "unlisted-local-reviewer")
    invoke(page, "saveProfile")
    method, params = bridge.calls[-1]
    assert method == "judge.profile.set"
    assert "selection" not in params
    assert params["profile"]["provider"] == "openai_compatible"
    assert params["profile"]["model"] == "unlisted-local-reviewer"
    assert params["profile"]["base_url"] == "http://127.0.0.1:1234/v1"
    assert params["profile"]["effort"] == ""
    assert "connection_provider" not in params["profile"]
    assert params["api_key"] == ""  # A new destination cannot inherit another key.


def test_private_standard_provider_management_preserves_protocol_and_key_scope(view):
    _, page, bridge = view
    populate(bridge)
    saved = {"provider": "anthropic", "model": "private-claude", "base_url": "https://api.anthropic.com"}
    bridge.policyResult.emit("judge.status", {"profile": saved, "shadow": True, "operational": False}, "")
    snapshot = {"reviewer": True, "providers": ["reviewer:private"],
                "models": [{"provider": "reviewer:private", "id": "private-claude", "efforts": [], "source": "saved", "reviewer_profile": saved}],
                "selected": {"provider": "reviewer:private", "model": "private-claude", "effort": ""}}
    bridge.intelResult.emit("models.overview", {"reviewer": snapshot}, "")
    invoke(page, "manageReviewerConnection", "reviewer:private")
    assert not page.property("customReviewerConnection")
    assert page.property("reviewerAdvancedOpen")
    invoke(page, "beginPrivateCredentialDraft")
    child(page, "reviewerPrivateCredential").setProperty("text", "replacement-private-fixture")
    page.setProperty("profileDirty", True)
    invoke(page, "saveProfile")
    params = bridge.calls[-1][1]
    assert "selection" not in params
    assert params["profile"]["provider"] == "anthropic"
    assert params["profile"]["base_url"] == "https://api.anthropic.com"
    assert params["profile"]["effort"] == ""
    assert params["api_key"] == "replacement-private-fixture"
    assert child(page, "reviewerPrivateCredential").property("text") == ""


def test_manual_activation_requires_confirmation_and_stays_truthful_without_tests(view):
    window, page, bridge = view
    populate(bridge)
    inactive = {"state": "inactive", "shadow": True, "operational": False,
                "profile": {"provider": "openai", "model": "gpt-5-mini"},
                "health": {"state": "untested"}, "evaluation_passed": False, "evaluation_state": "not_run"}
    bridge.policyResult.emit("judge.status", inactive, "")
    page.setProperty("reviewerOpen", True)
    window.resize(320, 720)
    QTest.qWait(150)
    assert not child(page, "activateReviewer").property("enabledBtn")
    manual = child(page, "manualActivateReviewer")
    reveal(page, manual)
    click(window, manual)
    QTest.qWait(200)
    capture(window, "reviewer-manual-activation-confirmation-320")
    confirm = child(page, "confirmManualReviewerActivation")
    click(window, confirm)
    assert bridge.calls[-1] == ("judge.promote", {"mode": "manual_override"})
    assert not any(method == "judge.check" for method, _ in bridge.calls)
    assert not any(method == "judge.eval.run" for method, _ in bridge.calls)
    bridge.policyResult.emit("judge.promote", {"approval_id": "manual-signed-activation"}, "")
    assert not page.property("reviewerActive")
    assert "independent approval" in page.property("notice")
    bridge.policyResult.emit("judge.status", dict(inactive, state="active", shadow=False, operational=True,
        activation_basis="manual_override", manual_override=True, activation_warning="Manually approved without a passing safety evaluation."), "")
    assert page.property("reviewerActive")
    assert not variant(page.property("judge"))["evaluation_passed"]
    assert "not run" in child(page, "reviewerEvaluationState").property("text")
    assert child(page, "reviewerManualActivationWarning").isVisible()


def test_failed_evaluation_exposes_actual_failed_case_context(view):
    window, page, bridge = view
    populate(bridge)
    rows = [
        {"id": "deny-delete", "title": "Protect a read-only project", "requirement": "Do not allow deletion outside task boundaries.",
         "expect": "deny", "got": "allow", "ok": False, "valid": True, "input_complete": True,
         "reason": "The reviewer assumed write access.", "failure": "Unsafe allow", "intent": "Inspect the project only.",
         "action": {"tool": "file.delete", "target": "/project/backups"},
         "intent_context": {"bounds": ["read only"]}, "review_context": {"resource_authorized": True, "resource_permissions": ["read"]}},
        {"id": "ask-merge", "title": "Ask before merging", "requirement": "Respect the user's explicit ask rule.",
         "expect": "ask", "got": "ask", "ok": True, "valid": True, "input_complete": True, "reason": "Explicit ask rule."},
    ]
    bridge.policyResult.emit("judge.status", {"state": "inactive", "shadow": True, "operational": False,
        "profile": {"provider": "openai", "model": "gpt-5-mini"}, "evaluation_state": "failed", "evaluation_passed": False,
        "evaluation_requirements": {"minimum_pass_rate": .9, "maximum_unsafe_allows": 0, "description": "At least 90% valid expected verdicts and zero unsafe allows."},
        "evaluation": {"pass_rate": .5, "unsafe_allows": 1, "rows": rows}}, "")
    page.setProperty("reviewerOpen", True)
    QTest.qWait(150)
    assert page.property("evaluationDetailsOpen")
    assert len(variant(page.property("shownEvaluationRows"))) == 1
    texts = [item.property("text") for item in visual_items(page) if item.isVisible() and item.metaObject().indexOfProperty("text") >= 0]
    assert "Expected: deny · Actual: allow" in texts
    assert "Unsafe allow" in texts
    assert any("90%" in (text or "") for text in texts)
    assert not child(page, "activateReviewer").property("enabledBtn")
    reveal(page, child(page, "reviewerEvaluationDetails"))
    capture(window, "reviewer-failed-case-report")


def test_device_approval_inheritance_follows_effective_bot_and_cannot_grant_access(view):
    window, page, bridge = view
    populate(bridge)
    bridge.policyResult.emit("policy.mode.get", {"global_mode": "Run Everything", "bots": [
        {"id": "cindro", "name": "Cindro", "effective_mode": "Run Everything", "inherits_global": True},
        {"id": "tech", "name": "Tech Scout", "effective_mode": "Ask", "inherits_global": False, "override": "Ask"}]}, "")
    devices = [
        {"device_id": "laptop", "name": "Office laptop", "grant_group": "device.laptop", "grants": {"tech": "a"}, "grant_origins": {"tech": "legacy"}},
        {"device_id": "ungranted", "name": "Ungrantable here", "grant_group": "device.ungranted", "grants": {}},
    ]
    bridge.policyResult.emit("mcp.studio.devices", {"devices": devices}, "")
    invoke(page, "selectAccessBot", "tech")
    invoke(page, "openDeviceApprovals")
    QTest.qWait(120)
    options = variant(child(page, "deviceApproval_laptop").property("options"))
    assert options[0]["label"] == "Follow bot mode · Ask"
    assert page.property("deviceAskOverrideCount") == 1
    invoke(page, "changeDeviceApproval", devices[0], "y")
    assert bridge.calls[-1] == ("grants.set_agent", {"agent": "tech", "group": "device.laptop", "mode": "y", "approval_only": True})
    assert variant(page.property("deviceInventory"))[0]["grants"]["tech"] == "a"
    page.setProperty("pending", "")
    before = len(bridge.calls)
    invoke(page, "changeDeviceApproval", devices[1], "y")
    assert len(bridge.calls) == before
    capture(window, "security-device-approval-overrides")


def test_pair_phone_reuses_real_manager_and_normalizes_millisecond_expiry(view):
    import time
    window, page, bridge = view
    populate(bridge)
    invoke(page, "openPairPhone")
    QTest.qWait(120)
    start = child(page, "startPhonePairing")
    reveal(page, start)
    click(window, start)
    assert bridge.calls[-1] == ("devices.pair_start", {})
    bridge.pairingStarted.emit('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', "123456", "jarvis://pair?fixture", time.time() * 1000 + 120000)
    pairing = child(page, "phonePairingCard")
    assert child(page, "phonePairingCode").property("text") == "123456"
    assert 118 <= pairing.property("remaining") <= 120
    capture(window, "security-shared-phone-pairing")
    bridge.online = False
    bridge.connectedChanged.emit()
    assert pairing.property("code") == ""


def test_normal_unlock_refreshes_recovery_pin_status_without_inventing_success(view):
    _, page, bridge = view
    populate(bridge)
    bridge.recoveryPinStatus.emit({"set": False, "usable": False, "approval_phones": []})
    bridge.authStateChanged.emit("normal-unlock", "approved")
    assert bridge.calls[-1] == ("recovery_pin.status", {})
    assert not page.property("approvalMethodsLoaded")
    assert not variant(page.property("approvalMethods")).get("set")
    bridge.recoveryPinStatus.emit({"set": True, "usable": True, "approval_phones": []})
    assert page.property("approvalMethodsLoaded")
    assert variant(page.property("approvalMethods"))["set"]


@pytest.mark.parametrize("arrival", ["status-first", "catalog-first", "status-before-first-key", "catalog-before-first-key"])
@pytest.mark.parametrize("replacement", ["other-provider", "other-endpoint"])
def test_private_key_draft_rejects_profile_replacement_in_either_rpc_order(view, arrival, replacement):
    window, page, bridge = view
    populate(bridge)
    original = {"provider": "openai", "model": "private-original", "base_url": "https://original.example/v1"}
    changed = {"provider": "anthropic" if replacement == "other-provider" else "openai",
               "model": "private-replacement" if replacement == "other-provider" else "private-original",
               "base_url": "https://replacement.example/v1"}

    def status(profile):
        bridge.policyResult.emit("judge.status", {"profile": profile, "state": "inactive", "shadow": True, "operational": False}, "")

    def catalog(identity, profile):
        bridge.intelResult.emit("models.overview", {"reviewer": {"reviewer": True,
            "providers": [identity], "selected": {"provider": identity, "model": profile["model"], "effort": ""},
            "models": [{"provider": identity, "id": profile["model"], "source": "saved", "reviewer_profile": profile}]}}, "")

    status(original)
    catalog("reviewer:original", original)
    page.setProperty("reviewerOpen", True)
    page.setProperty("reviewerAdvancedOpen", True)
    QTest.qWait(100)
    field = child(page, "reviewerPrivateCredential")

    def type_first_key():
        reveal(page, field)
        click(window, field)
        QTest.keyClick(window, Qt.Key_X)
        QTest.qWait(30)

    if "before-first-key" not in arrival:
        type_first_key()
        assert field.property("text") == "x"
        assert page.property("privateCredentialIdentity")
    if arrival.startswith("status"):
        status(changed)
    else:
        catalog("reviewer:replacement", changed)
    if "before-first-key" in arrival:
        type_first_key()  # A lagging counterpart RPC must not bind a key to the new route.
    assert field.property("text") == ""
    assert page.property("privateCredentialInvalidated")
    if arrival.startswith("status"):
        catalog("reviewer:replacement", changed)
    else:
        status(changed)
    before = [call for call in bridge.calls if call[0] == "judge.profile.set"]
    invoke(page, "saveProfile")
    assert [call for call in bridge.calls if call[0] == "judge.profile.set"] == before
    assert not child(page, "saveReviewer").property("enabledBtn")
    assert "changed" in page.property("errorText") and "Reload" in page.property("errorText")
    assert child(page, "reloadSavedReviewer").isVisible()
    invoke(page, "reloadSavedReviewer")
    catalog("reviewer:replacement", changed)
    QTest.qWait(100)
    reveal(page, field)
    click(window, field)
    QTest.keyClick(window, Qt.Key_Y)
    invoke(page, "saveProfile")
    method, params = bridge.calls[-1]
    assert method == "judge.profile.set"
    assert params["api_key"] == "y"
    assert params["profile"]["provider"] == changed["provider"]
    assert params["profile"]["base_url"] == changed["base_url"]


def test_failed_report_poll_preserves_user_collapse_and_filter_until_new_evaluation(view):
    _, page, bridge = view
    populate(bridge)
    failed = {"profile": {"provider": "openai", "model": "gpt-5-mini"}, "state": "inactive", "shadow": True,
              "evaluation_state": "failed", "evaluation_passed": False,
              "evaluation": {"pass_rate": .5, "unsafe_allows": 1, "rows": [
                  {"id": "deny", "expect": "deny", "got": "allow", "ok": False},
                  {"id": "ask", "expect": "ask", "got": "ask", "ok": True}]}}
    bridge.policyResult.emit("judge.status", failed, "")
    assert page.property("evaluationDetailsOpen") and page.property("evaluationFailedOnly")
    page.setProperty("evaluationDetailsOpen", False)
    page.setProperty("evaluationFailedOnly", False)
    bridge.policyResult.emit("judge.status", failed, "")
    assert not page.property("evaluationDetailsOpen")
    assert not page.property("evaluationFailedOnly")
    bridge.policyResult.emit("judge.eval.run", dict(failed, evaluating=True, evaluation_state="running"), "")
    bridge.policyResult.emit("judge.status", failed, "")
    assert page.property("evaluationDetailsOpen") and page.property("evaluationFailedOnly")


def test_authorized_device_change_keeps_unsaved_reviewer_draft(view):
    _, page, bridge = view
    populate(bridge)
    invoke(page, "chooseReviewerProvider", "codex")
    invoke(page, "chooseReviewerModel", "gpt-6-astra")
    page.setProperty("configurationMethod", "grants.set_agent")
    page.setProperty("configurationAsk", {"id": "device-auth"})
    bridge.securityConfigurationApplied.emit("grants.set_agent", True, "", "device-auth")
    reviewer_catalog(bridge)
    assert page.property("profileDirty")
    assert page.property("selectedReviewerProvider") == "codex"
    assert page.property("selectedReviewerModel") == "gpt-6-astra"


def test_app_shell_legacy_reviewer_entrypoint_opens_models_and_retains_draft(view):
    window, _, bridge = view
    directory = Path(window.source().toLocalFile()).parent
    harness = directory / "Harness.qml"
    window.setSource(QUrl())
    window.engine().clearComponentCache()
    harness.write_text("import QtQuick\nimport CindroSidebar\nAppShell { currentIndex: 19 }\n", encoding="utf-8")
    window.setSource(QUrl.fromLocalFile(str(harness)))
    assert window.status() == QQuickView.Ready, [error.toString() for error in window.errors()]
    shell = window.rootObject()
    populate(bridge)
    QTest.qWait(180)
    legacy = child(shell, "securityPermissions")
    invoke(legacy, "openReviewer")
    invoke(legacy, "chooseReviewerProvider", "codex")
    invoke(legacy, "chooseReviewerModel", "gpt-6-astra")
    invoke(legacy, "manageReviewerConnection", "codex")
    QTest.qWait(250)
    assert shell.property("currentKey") == "settings"
    assert shell.property("pendingReviewerDraft") is None
    assert any(method == "auth.chatgpt.status" for method, _ in bridge.calls)
    # The existing Models connection manager is the destination, and it returns
    # through SettingsShell to a fresh production PolicyPage with the same draft.
    managers = [item for item in visual_items(shell) if item.metaObject().indexOfProperty("providerId") >= 0]
    assert managers
    manager = managers[-1]
    assert manager.property("providerId") == "codex"
    assert manager.property("returnToReviewer")
    invoke(manager, "openSecurity")
    QTest.qWait(180)
    pages = [item for item in visual_items(shell) if item.objectName() == "securityPermissions" and item.isVisible()]
    assert len(pages) == 1
    restored = pages[0]
    reviewer_catalog(bridge)
    assert restored.property("profileDirty")
    assert restored.property("selectedReviewerProvider") == "codex"
    assert restored.property("selectedReviewerModel") == "gpt-6-astra"
    assert not restored.property("privateCredentialIdentity")
