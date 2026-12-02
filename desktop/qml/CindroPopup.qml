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

    background: Rectangle {
        radius: Theme.radius
        color: Theme.panel
        border.width: 1
        border.color: Theme.hairline
    }
    Basic.Overlay.modal: Rectangle { color: Qt.rgba(0, 0, 0, 0.46) }
    Basic.Overlay.modeless: Rectangle { color: Qt.rgba(0, 0, 0, 0.12) }

    enter: Transition {
        NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.animatedDuration(120) }
        NumberAnimation {
            property: "scale"; from: 0.98; to: 1
            duration: Theme.animatedDuration(150)
            easing.type: Easing.OutCubic
        }
    }
    exit: Transition {
        NumberAnimation { property: "opacity"; from: 1; to: 0; duration: Theme.animatedDuration(100) }
    }
}
