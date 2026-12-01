import QtQuick
import QtQuick.Controls.Basic as Basic

Basic.TextField {
    id: control
    implicitHeight: Math.max(34, font.pixelSize + topPadding + bottomPadding)
    leftPadding: 11
    rightPadding: 11
    topPadding: 8
    bottomPadding: 8
    font.family: Theme.fontSans
    font.pixelSize: 13
    color: Tokens.fg
    placeholderTextColor: Tokens.mut
    selectionColor: Tokens.blueDim
    selectedTextColor: Tokens.fg

    background: Rectangle {
        radius: 8
        color: Tokens.s2
        border.color: control.activeFocus ? Tokens.blue : Tokens.line2
        opacity: control.enabled ? 1 : 0.55
        Behavior on border.color { ColorAnimation { duration: Theme.animatedDuration(130) } }
    }
}
