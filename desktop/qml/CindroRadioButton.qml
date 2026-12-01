import QtQuick
import QtQuick.Controls.Basic as Basic

Basic.RadioButton {
    id: control
    padding: 5
    spacing: 9
    font.family: Theme.fontSans
    font.pixelSize: 13
    hoverEnabled: true

    indicator: Rectangle {
        implicitWidth: 21
        implicitHeight: 21
        x: control.mirrored ? control.width - width - control.rightPadding : control.leftPadding
        y: (control.height - height) / 2
        radius: width / 2
        color: control.hovered ? Tokens.s3 : Tokens.s2
        border.width: control.checked ? 2 : 1
        border.color: control.activeFocus ? Tokens.blue
            : control.checked && !Theme.lowContrastAccent ? Tokens.accent : Tokens.mut
        opacity: control.enabled ? 1 : 0.48

        Rectangle {
            anchors.centerIn: parent
            width: 10; height: 10; radius: 5
            scale: control.checked ? (control.down ? 0.78 : 1) : 0
            color: Theme.lowContrastAccent ? Tokens.fg : Tokens.accent
            Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(125); easing.type: Easing.OutCubic } }
        }
    }

    contentItem: Text {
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
