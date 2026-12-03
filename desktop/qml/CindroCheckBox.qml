import QtQuick
import QtQuick.Controls.Basic as Basic

Basic.CheckBox {
    id: control
    padding: 5
    spacing: 9
    font.family: Theme.fontSans
    font.pixelSize: 13
    hoverEnabled: true
    property bool wrapText: false

    indicator: Rectangle {
        implicitWidth: 21
        implicitHeight: 21
        x: control.mirrored ? control.width - width - control.rightPadding : control.leftPadding
        y: (control.height - height) / 2
        radius: 6
        color: control.checkState !== Qt.Unchecked ? Tokens.accent : control.hovered ? Tokens.s3 : Tokens.s2
        border.color: control.activeFocus ? Tokens.blue
            : control.checkState !== Qt.Unchecked && !Theme.lowContrastAccent ? Tokens.accent : Tokens.mut
        opacity: control.enabled ? 1 : 0.48
        scale: control.down ? 0.9 : 1
        Behavior on color { ColorAnimation { duration: Theme.animatedDuration(125) } }
        Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(100); easing.type: Easing.OutCubic } }

        Icon {
            anchors.centerIn: parent
            visible: control.checkState === Qt.Checked
            name: "check"
            size: 15
            color: Theme.inkOnAccent
        }
        Rectangle {
            anchors.centerIn: parent
            visible: control.checkState === Qt.PartiallyChecked
            width: 8; height: 2; radius: 1
            color: Theme.inkOnAccent
        }
    }

    contentItem: Text {
        text: control.text
        textFormat: Text.PlainText
        font: control.font
        color: control.enabled ? Tokens.fg : Tokens.mut
        wrapMode: control.wrapText ? Text.Wrap : Text.NoWrap
        elide: control.wrapText ? Text.ElideNone : Text.ElideRight
        verticalAlignment: Text.AlignVCenter
        leftPadding: control.mirrored ? 0 : control.indicator.implicitWidth + control.spacing
        rightPadding: control.mirrored ? control.indicator.implicitWidth + control.spacing : 0
    }
}
