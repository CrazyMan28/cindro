pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic as Basic
import CindroSidebar

Basic.ScrollBar {
    id: bar
    padding: 1
    hoverEnabled: interactive
    minimumSize: orientation === Qt.Horizontal
        ? Math.min(1, height / Math.max(width, 1)) : Math.min(1, width / Math.max(height, 1))

    contentItem: Rectangle {
        implicitWidth: bar.interactive ? 6 : 3
        implicitHeight: implicitWidth
        radius: Math.min(width, height) / 2
        color: bar.pressed || bar.hovered ? Theme.text : Theme.textMuted
        opacity: bar.policy === Basic.ScrollBar.AlwaysOff || (bar.size >= 1 && bar.policy !== Basic.ScrollBar.AlwaysOn)
            ? 0 : bar.active || bar.hovered || bar.policy === Basic.ScrollBar.AlwaysOn ? 1 : 0.72
        Behavior on color { ColorAnimation { duration: Theme.animatedDuration(120) } }
        Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(145) } }
    }
    background: Rectangle {
        radius: Math.min(width, height) / 2
        color: Theme.surface
        opacity: bar.hovered && bar.size < 1 ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(145) } }
    }
}
