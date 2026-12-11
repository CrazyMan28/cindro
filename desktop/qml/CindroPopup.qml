pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic as Basic
import CindroSidebar

Basic.Popup {
    id: popup
    padding: Math.round(12 * Theme.density)
    font.family: Theme.fontSans
    palette.window: Theme.panel
    palette.windowText: Theme.text
    palette.text: Theme.text

    // M4 `.modal`: r20, glass scrim .6, spring pop from .96 (.3s).
    background: Rectangle {
        radius: Tokens.radiusModal
        color: Theme.panel
        border.width: 1
        border.color: Theme.hairline
    }
    Basic.Overlay.modal: Rectangle { color: Qt.rgba(0, 0, 0, Tokens.tintScrim) }
    Basic.Overlay.modeless: Rectangle { color: Qt.rgba(0, 0, 0, 0.12) }

    enter: Transition {
        NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.animatedDuration(180) }
        NumberAnimation {
            property: "scale"; from: Motion.modalFrom; to: 1
            duration: Motion.base
            easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring
        }
    }
    exit: Transition {
        NumberAnimation { property: "opacity"; from: 1; to: 0; duration: Motion.fast }
    }
}
