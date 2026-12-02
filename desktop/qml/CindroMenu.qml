pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic as Basic
import CindroSidebar

Basic.Menu {
    id: menu
    padding: 5
    delegate: CindroMenuItem { }
    font.family: Theme.fontSans
    palette.window: Theme.panel
    palette.windowText: Theme.text
    palette.text: Theme.text
    palette.dark: Theme.hairline
    palette.mid: Theme.textMuted

    background: Rectangle {
        implicitWidth: 190
        implicitHeight: 38
        radius: Theme.radius
        color: Theme.panel
        border.width: 1
        border.color: Theme.hairline
    }
    enter: Transition {
        NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.animatedDuration(115) }
    }
    exit: Transition {
        NumberAnimation { property: "opacity"; from: 1; to: 0; duration: Theme.animatedDuration(90) }
    }
}
