pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import CindroSidebar

// E17.04: the active personal mode on every page — label, why, when it changes
// next, and a one-click override (focus / sleep / ... / back to normal).
// M4 (8h): a standard pill chip (Chip, 11.5px, moon icon): neutral while
// "Normal", the info tint while another mode is on.
Chip {
    id: chip
    property var active: ({})
    property var modes: []
    readonly property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    readonly property string mode: active.mode || "normal"
    readonly property string label: chip.mode === "normal" ? "Normal" : (chip.active.label || chip.mode)
    visible: bridge.connected || demo
    icon: "moon"
    text: label.length ? label.charAt(0).toUpperCase() + label.slice(1) : ""
    kind: chip.mode === "normal" ? "" : "info"
    clickable: true
    border.color: chip.kind === "" ? (hover.hovered ? Tokens.s4 : Tokens.line2)
                                   : Qt.rgba(chip.ink.r, chip.ink.g, chip.ink.b, hover.hovered ? 0.5 : Tokens.tintBorder)
    Accessible.role: Accessible.Button
    Accessible.name: "Mode: " + chip.label

    function load() {
        if (!bridge.connected) return
        bridge.intelCall("mode.get_active", {})
        bridge.intelCall("mode.list", {})
    }
    Component.onCompleted: load()
    Timer { interval: 60000; running: bridge.connected; repeat: true; onTriggered: chip.load() }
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
    HoverHandler { id: hover; cursorShape: Qt.PointingHandCursor }
    ToolTip.visible: hover.hovered
    ToolTip.text: (chip.mode === "normal" ? "Normal" : chip.label + " — " + (chip.active.reason || ""))
                  + chip.nextText()
    onClicked: if (chip.modes.length) menu.popup()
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
