import QtQuick
import QtQuick.Controls.Basic as Basic
import QtQuick.Controls.impl as Impl

Basic.Button {
    id: control
    spacing: 7
    horizontalPadding: 13
    verticalPadding: 8
    font.family: Theme.fontSans
    font.pixelSize: 13
    font.weight: Font.Medium
    hoverEnabled: true

    readonly property color ink: highlighted ? Theme.inkOnAccent : enabled ? Tokens.fg : Tokens.mut

    contentItem: Impl.IconLabel {
        spacing: control.spacing
        mirrored: control.mirrored
        display: control.display
        alignment: Qt.AlignCenter
        icon: control.icon
        text: control.text
        font: control.font
        color: control.ink
    }
    background: Rectangle {
        implicitWidth: 38; implicitHeight: 34
        radius: 9
        color: control.highlighted ? Tokens.accent
            : control.down || control.checked ? Tokens.s4
            : control.hovered ? Tokens.s3
            : control.flat ? "transparent" : Tokens.s2
        border.color: control.activeFocus ? Tokens.blue
            : control.flat && !control.hovered ? "transparent"
            : control.highlighted && Theme.lowContrastAccent ? Tokens.mut : Tokens.line2
        opacity: control.enabled ? 1 : 0.48
        scale: control.down ? 0.96 : 1
        Behavior on color { ColorAnimation { duration: Theme.animatedDuration(130) } }
        Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(100) } }
    }
}
