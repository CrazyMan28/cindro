import QtQuick
import QtQuick.Controls.Basic as Basic

Basic.Switch {
    id: control
    padding: 5
    spacing: 9
    font.family: Theme.fontSans
    font.pixelSize: 13
    hoverEnabled: true

    indicator: Rectangle {
        implicitWidth: 42
        implicitHeight: 24
        x: control.mirrored ? control.width - width - control.rightPadding : control.leftPadding
        y: (control.height - height) / 2
        radius: 12
        color: control.checked ? Tokens.accent : control.hovered ? Tokens.s4 : Tokens.s3
        border.color: control.activeFocus ? Tokens.blue
            : control.checked && !Theme.lowContrastAccent ? Tokens.accent : Tokens.mut
        opacity: control.enabled ? 1 : 0.48
        Behavior on color { ColorAnimation { duration: Theme.animatedDuration(125) } }

        Rectangle {
            width: 16; height: 16; radius: 8
            x: 4 + control.visualPosition * (parent.width - width - 8)
            y: 4
            color: control.checked ? Theme.inkOnAccent : Tokens.mut
            Behavior on x { NumberAnimation { duration: control.pressed ? 0 : Theme.animatedDuration(170); easing.type: Easing.OutCubic } }
        }
    }

    contentItem: Text {
        visible: control.text.length > 0
        text: control.text
        textFormat: Text.PlainText
        font: control.font
        color: control.enabled ? Tokens.fg : Tokens.mut
        elide: Text.ElideRight
        verticalAlignment: Text.AlignVCenter
        leftPadding: control.mirrored ? 0 : control.indicator.implicitWidth + control.spacing
        rightPadding: control.mirrored ? control.indicator.implicitWidth + control.spacing : 0
    }
}
