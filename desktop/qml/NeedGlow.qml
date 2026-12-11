import QtQuick
import CindroSidebar

// M4 `needGlow`: a soft amber halo (`0 0 30px -8px rgba(245,165,36,.25)`)
// breathing over 3.2s around whatever needs the user: open approvals,
// needs_input jobs, an amber status line. Put it as the first child of the
// target with `anchors.fill: parent`; it draws outside the target's edges.
Item {
    id: glow
    property bool active: true
    property real radius: Tokens.radiusTile
    property color color: Tokens.amber
    anchors.fill: parent
    z: -1
    visible: active
    Repeater {
        model: 4
        Rectangle {
            required property int index
            anchors.fill: parent
            anchors.margins: -(index + 1) * 3
            radius: glow.radius + (index + 1) * 3
            color: "transparent"
            border.width: 3
            border.color: Qt.rgba(glow.color.r, glow.color.g, glow.color.b, 0.07 - index * 0.015)
        }
    }
    SequentialAnimation on opacity {
        running: glow.active && glow.visible && !Motion.reduced
        loops: Animation.Infinite
        NumberAnimation { from: 1; to: 0.45; duration: Motion.glow / 2; easing.type: Easing.InOutSine }
        NumberAnimation { from: 0.45; to: 1; duration: Motion.glow / 2; easing.type: Easing.InOutSine }
    }
}
