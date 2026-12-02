import QtQuick
import QtQuick.Controls.Basic as Basic

Basic.Slider {
    id: control
    hoverEnabled: true
    padding: 4
    implicitWidth: horizontal ? 150 : 30
    implicitHeight: horizontal ? 30 : 150

    background: Rectangle {
        id: track
        readonly property real handleRadius: control.handle.width / 2
        x: control.horizontal ? control.leftPadding + handleRadius : (control.width - width) / 2
        y: control.horizontal ? (control.height - height) / 2 : control.topPadding + handleRadius
        width: control.horizontal ? Math.max(0, control.availableWidth - control.handle.width) : 5
        height: control.horizontal ? 5 : Math.max(0, control.availableHeight - control.handle.height)
        radius: 3
        color: Tokens.s4
        opacity: control.enabled ? 1 : 0.45

        Rectangle {
            y: control.horizontal ? 0 : track.height * control.visualPosition
            x: control.horizontal && control.mirrored ? track.width - width : 0
            width: control.horizontal ? track.width * control.position : track.width
            height: control.horizontal ? track.height : track.height * control.position
            radius: 3
            color: Theme.lowContrastAccent ? Tokens.fg : Tokens.accent
        }
    }

    handle: Rectangle {
        x: control.horizontal
            ? control.leftPadding + control.visualPosition * Math.max(0, control.availableWidth - width)
            : (control.width - width) / 2
        y: control.horizontal ? (control.height - height) / 2
            : control.topPadding + control.visualPosition * Math.max(0, control.availableHeight - height)
        implicitWidth: 18; implicitHeight: 18; radius: 9
        color: control.hovered || control.pressed ? Tokens.accent : Tokens.fg
        border.color: control.activeFocus ? Tokens.blue : Tokens.line2
        border.width: control.activeFocus ? 2 : 1
        opacity: control.enabled ? 1 : 0.45
        scale: control.pressed ? 1.14 : 1
        Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(110); easing.type: Easing.OutCubic } }
    }
}
