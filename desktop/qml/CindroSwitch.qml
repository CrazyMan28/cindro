import QtQuick
import QtQuick.Controls.Basic as Basic

// The one toggle (M4 prototype `.tog`): 36×20 track, 14px knob, .2s ease.
// Settings rows, cards and widgets all use this; do not restyle it locally.
Basic.Switch {
    id: control
    padding: 5
    spacing: 9
    font.family: Theme.fontSans
    font.pixelSize: 13
    hoverEnabled: true

    indicator: Rectangle {
        implicitWidth: 36
        implicitHeight: 20
        x: control.mirrored ? control.width - width - control.rightPadding : control.leftPadding
        y: (control.height - height) / 2
        radius: 10
        color: control.checked ? Tokens.accent : control.hovered ? Tokens.s4 : Tokens.s3
        border.color: control.activeFocus ? Tokens.blue
            : control.checked && !Theme.lowContrastAccent ? Tokens.accent : Tokens.line2
        opacity: control.enabled ? 1 : 0.48
        Behavior on color { ColorAnimation { duration: Theme.animatedDuration(200) } }

        Rectangle {
            width: 14; height: 14; radius: 7
            x: 3 + control.visualPosition * (parent.width - width - 6)
            y: 3
            color: control.checked ? Theme.inkOnAccent : Tokens.mut
            Behavior on x { NumberAnimation { duration: control.pressed ? 0 : Theme.animatedDuration(200); easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease } }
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
