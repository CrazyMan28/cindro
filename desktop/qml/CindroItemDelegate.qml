import QtQuick
import QtQuick.Controls.Basic as Basic
import QtQuick.Controls.impl as Impl

Basic.ItemDelegate {
    id: control
    padding: 8
    leftPadding: 11
    rightPadding: 11
    spacing: 7
    font.family: Theme.fontSans
    font.pixelSize: 13
    hoverEnabled: true

    contentItem: Impl.IconLabel {
        spacing: control.spacing
        mirrored: control.mirrored
        display: control.display
        alignment: control.mirrored ? Qt.AlignRight : Qt.AlignLeft
        icon: control.icon
        text: control.text
        font: control.font
        color: control.enabled ? Tokens.fg : Tokens.mut
    }
    background: Rectangle {
        implicitHeight: 36
        radius: 7
        color: control.down ? Tokens.s4
            : control.highlighted || control.hovered ? Tokens.s3 : "transparent"
        border.color: control.activeFocus ? Tokens.blue : "transparent"
        Behavior on color { ColorAnimation { duration: Theme.animatedDuration(125) } }
    }
}
