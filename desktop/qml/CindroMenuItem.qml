pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic as Basic
import CindroSidebar

Basic.MenuItem {
    id: entry
    padding: 8
    leftPadding: 10
    rightPadding: 10
    spacing: 8
    hoverEnabled: true
    font.family: Theme.fontSans
    font.pixelSize: 13
    palette.windowText: enabled ? Theme.text : Theme.textMuted
    icon.width: 16
    icon.height: 16

    indicator: Icon {
        x: entry.mirrored ? entry.width - width - entry.rightPadding : entry.leftPadding
        y: (entry.height - height) / 2
        visible: entry.checkable && entry.checked
        name: "check"
        size: 14
        color: Theme.lowContrastAccent ? Theme.text : Theme.accent
    }
    arrow: Icon {
        x: entry.mirrored ? entry.leftPadding : entry.width - width - entry.rightPadding
        y: (entry.height - height) / 2
        visible: !!entry.subMenu
        name: entry.mirrored ? "left" : "right"
        size: 14
        color: Theme.textMuted
    }
    background: Rectangle {
        implicitWidth: 180
        implicitHeight: Math.round(33 * Theme.density)
        radius: Theme.radiusSm
        color: entry.down ? Theme.surfaceStrong
            : entry.highlighted || entry.hovered ? Theme.surface : "transparent"
        border.width: entry.highlighted ? 1 : 0
        border.color: Theme.hairline
        Behavior on color { ColorAnimation { duration: Theme.animatedDuration(105) } }
    }
}
