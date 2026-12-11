import QtQuick
import QtQuick.Layouts

// M4 prototype `.chip`: kind "" | ok | warn | bad | info, optional icon / dot.
// Tinted kinds use the shared tint tokens: 12% fill, 30% border (35% for bad).
Rectangle {
    id: c
    property string text: ""
    property string kind: ""
    property string icon: ""
    property bool clickable: false
    signal clicked()

    readonly property color ink: kind === "ok" ? Tokens.green : kind === "warn" ? Tokens.amber
                               : kind === "bad" ? Tokens.red : kind === "info" ? Tokens.blue : Tokens.mut
    implicitWidth: row.implicitWidth + 16
    implicitHeight: 20
    radius: height / 2
    color: kind === "" ? Tokens.s1 : Qt.rgba(ink.r, ink.g, ink.b, Tokens.tintFill)
    border.width: 1
    border.color: kind === "" ? Tokens.line2
                : Qt.rgba(ink.r, ink.g, ink.b, kind === "bad" ? Tokens.tintDangerBorder : Tokens.tintBorder)
    RowLayout {
        id: row
        anchors.centerIn: parent
        spacing: 5
        Icon { visible: c.icon.length > 0; name: c.icon; size: 12; color: c.ink }
        Text { text: c.text; color: c.ink; font.family: Theme.fontSans; font.pixelSize: Tokens.typeChipSize }
    }
    MouseArea {
        anchors.fill: parent
        enabled: c.clickable
        cursorShape: Qt.PointingHandCursor
        onClicked: c.clicked()
    }
}
