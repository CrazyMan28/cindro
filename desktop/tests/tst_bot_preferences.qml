import QtQuick
import QtTest
import CindroSidebar
TestCase {
    name: "BotPreferences"
    QtObject {
        id: bridge
        property bool connected: true
        property var uiPrefs: ({pins: []})
        property var lastCall: ({})
        signal teamResult(string method, var result, string error)
        signal teamChanged()
        signal intelChanged()
        signal voicesListed(var rows)
        signal voiceCloneResult(bool ok, string error)
        signal botFrameReady(string id)
        signal botDesktopChanged(string id)
        signal intelResult(string method, var result, string error)
        function teamCall(method, params) { lastCall = {method: method, params: params} }
        function watchBotDesktop() {}
        function botDesktopUp() { return false }
    }
    Component { id: factory; BotPanel { width: 400; height: 800; visible: false } }
    function test_saveAndRefresh() {
        let p = createTemporaryObject(factory, this)
        verify(p !== null)
        bridge.teamResult("bots.preferences.get", {id:"exec", preferences:{progress:"milestones", style:"natural"}}, "")
        compare(p.communication.progress, "milestones")
        let progress = findChild(p, "companionProgress")
        verify(progress !== null)
        progress.currentIndex = 0
        progress.activated(0)
        compare(bridge.lastCall.method, "bots.preferences.set")
        compare(bridge.lastCall.params.preferences.progress, "minimal")
        bridge.teamResult("bots.preferences.set", {id:"exec", preferences:{progress:"minimal", style:"natural"}}, "")
        compare(p.communication.progress, "minimal")
        compare(p.savingCommunication, false)
        p.setCommunication("style", "casual")
        bridge.teamResult("bots.preferences.set", {}, "Could not save")
        compare(p.communication.style, "natural")
        compare(p.communicationError, "Could not save")
    }
}
