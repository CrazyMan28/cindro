import QtQuick
import QtQuick.Controls.Basic
import CindroSidebar

// A small copy icon for a message or tool output. Click (or Enter/Space) copies
// `text` to the clipboard through Bridge; the icon pops to a check and says
// "Copied" for a moment. Hosts show it on hover and keep it reachable by Tab.
Rectangle {
    id: cb
    property string text: ""
    property string label: qsTr("Copy")
    property bool copied: false

    implicitWidth: row.implicitWidth + 12
    implicitHeight: 24
    radius: 8
    color: ma.containsMouse || activeFocus ? Tokens.s3 : "transparent"
    border.width: activeFocus ? 1 : 0
    border.color: Tokens.blue
    activeFocusOnTab: true
    Accessible.role: Accessible.Button
    Accessible.name: copied ? qsTr("Copied") : label
    Accessible.onPressAction: cb.copy()
    Keys.onReturnPressed: cb.copy()
    Keys.onSpacePressed: cb.copy()
    Behavior on color { ColorAnimation { duration: Motion.fast } }

    // Tool output can carry hidden terminal control codes (e.g. an "end of
    // paste" escape plus a newline) that would run a command the moment it is
    // pasted into a terminal. Keep tabs and newlines; drop every other control.
    function clean(value) {
        return String(value).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    }
    function copy() {
        if (!cb.text.length) return
        bridge.copyToClipboard(cb.clean(cb.text))
        cb.copied = true
        pop.restart()
        reset.restart()
    }

    Row {
        id: row
        anchors.centerIn: parent
        spacing: 5
        Icon {
            id: glyph
            anchors.verticalCenter: parent.verticalCenter
            name: cb.copied ? "check" : "copy"
            size: 14
            color: cb.copied ? Tokens.green : (ma.containsMouse || cb.activeFocus ? Tokens.fg : Tokens.mut)
        }
        Text {
            anchors.verticalCenter: parent.verticalCenter
            visible: cb.copied
            text: qsTr("Copied")
            color: Tokens.green
            font.family: Theme.fontSans
            font.pixelSize: 12
        }
    }
    SequentialAnimation {
        id: pop
        NumberAnimation { target: glyph; property: "scale"; to: 0.7; duration: Motion.fast / 2 }
        NumberAnimation { target: glyph; property: "scale"; to: 1; duration: Motion.base; easing.type: Easing.OutBack; easing.overshoot: 3 }
    }
    Timer { id: reset; interval: 1400; onTriggered: cb.copied = false }
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: cb.copy()
    }
    ToolTip.visible: ma.containsMouse && !cb.copied
    ToolTip.delay: 500
    ToolTip.text: cb.label
}
