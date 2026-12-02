pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import CindroSidebar

// E17.04: the active personal mode on every page — label, why, when it changes
// next, and a one-click override (focus / sleep / ... / back to normal).
Rectangle {
    id: chip
    property var active: ({})
    property var modes: []
    readonly property string mode: active.mode || "normal"
    visible: bridge.connected
    implicitWidth: chipTxt.implicitWidth + 18
    implicitHeight: 22
    radius: Theme.radiusXs
    color: mode === "normal" ? "transparent" : Theme.accentDim
    border.width: 1
    border.color: mode === "normal" ? Theme.hairlineSoft : Theme.accent

    function load() {
        if (!bridge.connected) return
        bridge.intelCall("mode.get_active", {})
        bridge.intelCall("mode.list", {})
    }
    Component.onCompleted: load()
    Timer { interval: 60000; running: true; repeat: true; onTriggered: chip.load() }
    Connections {
        target: bridge
        function onConnectedChanged() { chip.load() }
        function onIntelChanged() { chip.load() }
        function onIntelResult(method, result, error) {
            if (error.length) return
            if (method === "mode.get_active" || method === "mode.set_override" || method === "mode.clear_override") chip.active = result
            else if (method === "mode.list") chip.modes = result.modes || []
        }
    }
    function nextText() {
        var t = chip.active.next_transition || 0
        if (!t) return ""
        var d = new Date(t)
        return " · " + (chip.active.next_mode || "normal") + " at " + d.toLocaleTimeString(Qt.locale(), "HH:mm")
    }
    Text {
        id: chipTxt
        anchors.centerIn: parent
        text: (chip.active.label || chip.mode).toUpperCase()
        color: chip.mode === "normal" ? Theme.textFaint : Theme.accentBright
        font.family: Theme.fontDisplay; font.pixelSize: 9; font.letterSpacing: 1.0
    }
    ToolTip.visible: ma.containsMouse
    ToolTip.text: (chip.mode === "normal" ? "Normal" : (chip.active.label || chip.mode) + " — " + (chip.active.reason || ""))
                  + chip.nextText()
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: menu.popup()
    }
    CindroMenu {
        id: menu
        Repeater {
            model: chip.modes
            delegate: CindroMenuItem {
                required property var modelData
                text: modelData.name === "normal" ? "Back to normal" : modelData.label + " (1 h)"
                onTriggered: modelData.name === "normal"
                             ? bridge.intelCall("mode.clear_override", {})
                             : bridge.intelCall("mode.set_override", { "mode": modelData.name, "minutes": 60 })
            }
        }
    }
}
