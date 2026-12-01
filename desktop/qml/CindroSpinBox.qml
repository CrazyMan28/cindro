import QtQuick
import QtQuick.Controls.Basic as Basic

Basic.SpinBox {
    id: control
    implicitWidth: 108
    implicitHeight: 36
    leftPadding: 9
    rightPadding: 29
    font.family: Theme.fontSans
    font.pixelSize: 13
    inputMethodHints: Qt.ImhFormattedNumbersOnly

    contentItem: TextInput {
        text: control.displayText
        font: control.font
        color: control.enabled ? Tokens.fg : Tokens.mut
        selectionColor: Tokens.blueDim
        selectedTextColor: Tokens.fg
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
        readOnly: !control.editable
        validator: control.validator
        inputMethodHints: control.inputMethodHints
        selectByMouse: true
    }

    background: Rectangle {
        radius: 8
        color: Tokens.s2
        border.color: control.activeFocus ? Tokens.blue : Tokens.line2
    }

    up.indicator: Rectangle {
        x: control.width - width - 3; y: 3
        width: 22; height: Math.max(12, (control.height - 8) / 2); radius: 4
        color: control.up.pressed ? Tokens.s4 : Tokens.s2
        Icon { anchors.centerIn: parent; name: "down"; rotation: 180; size: 11; color: Tokens.mut }
    }
    down.indicator: Rectangle {
        x: control.width - width - 3; y: control.height - height - 3
        width: control.up.indicator.width; height: control.up.indicator.height; radius: 4
        color: control.down.pressed ? Tokens.s4 : Tokens.s2
        Icon { anchors.centerIn: parent; name: "down"; size: 11; color: Tokens.mut }
    }
}
