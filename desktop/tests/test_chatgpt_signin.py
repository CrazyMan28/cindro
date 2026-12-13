"""F1: the ChatGPT device code in the onboarding chat. Real OnboardingChat.qml,
only the daemon bridge is a fixture.

Run with PySide6 + pytest (QT_QPA_PLATFORM=offscreen).
"""

import os
import shutil
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")

import pytest

PySide6 = pytest.importorskip("PySide6")
from PySide6.QtCore import Property, QMetaObject, QObject, QUrl, Signal, Slot
from PySide6.QtGui import QFontDatabase, QGuiApplication
from PySide6.QtQuick import QQuickView
from PySide6.QtTest import QTest

URL = "https://auth.openai.com/codex/device"
LIVE = {"loginId": "L2", "userCode": "AB12-CD345", "type": "chatgptDeviceCode", "verificationUrl": URL,
        "expiresAt": 4102444800000}
STOPPED = "Sign-in stopped. Press Get a new code."


class Bridge(QObject):
    connectedChanged = Signal()
    intelResult = Signal(str, "QVariantMap", str)

    def __init__(self):
        super().__init__()
        self.calls = []

    connected = Property(bool, lambda self: True, notify=connectedChanged)
    uiPrefs = Property("QVariantMap", lambda self: {}, constant=True)

    @Slot(str, "QVariantMap")
    def intelCall(self, method, params):
        self.calls.append((method, dict(params)))

    @Slot(str, "QVariantMap")
    def onboarding(self, *args):
        pass

    @Slot(str, "QVariantMap")
    def teamCall(self, *args):
        pass

    @Slot(str)
    def watchOnboarding(self, *args):
        pass

    @Slot(int)
    def onboardingHistory(self, *args):
        pass

    @Slot()
    def listVoices(self):
        pass

    pendingApprovals = Property("QVariantList", lambda self: [], constant=True)

    @Slot(str, result=str)
    def detailFor(self, _):
        return "simple"


@pytest.fixture(scope="module")
def app():
    instance = QGuiApplication.instance() or QGuiApplication([])
    for font in (Path(__file__).resolve().parents[1] / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return instance


def _load(tmp_path):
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
    harness.write_text("""import QtQuick
import CindroSidebar
Item { width: 620; height: 1200
  OnboardingChat { objectName: "setup"; anchors.fill: parent; modelOpen: true } }
""")
    bridge = Bridge()
    window = QQuickView()
    window.engine().addImportPath(str(tmp_path))
    window.rootContext().setContextProperty("bridge", bridge)
    window.setSource(QUrl.fromLocalFile(str(harness)))
    assert window.status() == QQuickView.Ready, [e.toString() for e in window.errors()]
    window.resize(620, 1200)
    window.show()
    QTest.qWait(60)
    return window, window.rootObject().findChild(QObject, "setup"), bridge


def _find(root, name):
    stack = [root]
    while stack:
        item = stack.pop()
        if item.objectName() == name:
            return item
        stack.extend(item.childItems())
    return None


def _shown(setup, name):
    item = _find(setup, name)
    return item is not None and bool(item.property("visible"))


def _click(setup, name):
    item = _find(setup, name)
    assert item is not None, name
    assert QMetaObject.invokeMethod(item, "clicked")
    QTest.qWait(20)


def _code(setup):
    login = setup.property("login")
    login = login.toVariant() if hasattr(login, "toVariant") else login
    return (login or {}).get("userCode")


def _say(bridge, result, error=""):
    bridge.intelResult.emit("auth.chatgpt.login", result, error)
    QTest.qWait(30)


def test_a_dead_code_is_dropped_and_get_a_new_code_retries_the_sign_in(app, tmp_path):
    window, setup, bridge = _load(tmp_path)
    _say(bridge, dict(LIVE))
    assert _code(setup) == "AB12-CD345"
    assert _shown(setup, "chatgptCode") and _shown(setup, "chatgptOpenSignIn") and _shown(setup, "chatgptNewCode")

    # Get a new code replaces the live one (fresh: true), not the chat Retry.
    _click(setup, "chatgptNewCode")
    assert bridge.calls[-1] == ("auth.chatgpt.login", {"device": True, "fresh": True})

    # An older sign-in ending leaves the shown code alone.
    _say(bridge, {"loginId": "L1", "success": False, "error": STOPPED})
    assert _code(setup) == "AB12-CD345"
    assert not setup.property("loginStatus")

    # The shown code stops: it disappears, the reason sits beside Get a new code,
    # and the chat's own error line (whose Retry re-runs the chat turn) stays empty.
    _say(bridge, {"loginId": "L2", "success": False, "error": STOPPED})
    assert not _code(setup)
    assert not _shown(setup, "chatgptCode")
    assert setup.property("loginStatus") == STOPPED and _shown(setup, "chatgptLoginStatus")
    assert _shown(setup, "chatgptNewCode") and not _shown(setup, "chatgptSignIn")
    assert setup.property("errorText") == ""
    _click(setup, "chatgptNewCode")
    assert bridge.calls[-1] == ("auth.chatgpt.login", {"device": True, "fresh": True})
    assert setup.property("loginStatus") == ""

    # A new code broadcast by the daemon (another client asked) is shown.
    _say(bridge, dict(LIVE, loginId="L3", userCode="ZZ99-YY888"))
    assert _code(setup) == "ZZ99-YY888" and not setup.property("loginFailed")
    _say(bridge, {"loginId": "L3", "success": True, "error": None})
    assert setup.property("loginStatus") == "Signed in to ChatGPT."
    assert not setup.property("loginFailed")
    window.close()


def test_only_an_https_sign_in_page_opens(app, tmp_path):
    window, setup, bridge = _load(tmp_path)
    _say(bridge, dict(LIVE, verificationUrl="file:///etc/passwd"))
    assert _find(setup, "chatgptOpenSignIn").property("enabled") is False
    _say(bridge, dict(LIVE))
    assert _find(setup, "chatgptOpenSignIn").property("enabled") is True
    window.close()


def test_a_failed_start_shows_beside_get_a_new_code(app, tmp_path):
    window, setup, bridge = _load(tmp_path)
    _say(bridge, {}, "ChatGPT did not answer. Check the internet connection and try again.")
    assert setup.property("loginStatus").startswith("ChatGPT did not answer")
    assert setup.property("loginFailed") and _shown(setup, "chatgptNewCode")
    assert setup.property("errorText") == ""
    window.close()
