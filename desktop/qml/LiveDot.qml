import QtQuick
import CindroSidebar

// One presence / live dot: 7px with an 8px glow in its colour while `live`.
// `pulse` adds the slow breathing ring used by the status line and mic.
Item {
    id: dot
    property color color: Tokens.green
    property bool live: true
    property bool pulse: false
    property int size: 7
    implicitWidth: size
    implicitHeight: size

    Rectangle {
        anchors.centerIn: parent
        width: dot.size + 8; height: width; radius: width / 2
        visible: dot.live
        color: Qt.rgba(dot.color.r, dot.color.g, dot.color.b, 0.18)
        opacity: 0.9
        SequentialAnimation on scale {
            running: dot.pulse && dot.live && !Motion.reduced && dot.visible
            loops: Animation.Infinite
            NumberAnimation { from: 0.7; to: 1.25; duration: 1300; easing.type: Easing.OutCubic }
            NumberAnimation { from: 1.25; to: 0.7; duration: 0 }
        }
    }
    Rectangle {
        anchors.centerIn: parent
        width: dot.size; height: width; radius: width / 2
        color: dot.live ? dot.color : Tokens.faint
    }
}
