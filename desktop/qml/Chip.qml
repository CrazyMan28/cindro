import QtQuick
import QtQuick.Layouts

// M4 prototype `.chip`: kind "" | ok | warn | bad | info, optional icon / dot.
// Tinted kinds use the shared tint tokens: 12% fill, 30% border (35% for bad).
// "faint" is the quiet neutral (cancelled / inactive). `maxTextWidth` > 0
// elides the label instead of letting the chip grow.
Rectangle {
    id: c
    property string text: ""
    property string kind: ""
    property string icon: ""
    property bool clickable: false
    property real maxTextWidth: 0
    signal clicked()

    readonly property color ink: kind === "ok" ? Tokens.green : kind === "warn" ? Tokens.amber
                               : kind === "bad" ? Tokens.red : kind === "info" ? Tokens.blue
                               : kind === "faint" ? Tokens.faint : Tokens.mut
    implicitWidth: row.implicitWidth + 16
    implicitHeight: 20
    radius: height / 2
    readonly property bool neutral: kind === "" || kind === "faint"
    color: neutral ? Tokens.s1 : Qt.rgba(ink.r, ink.g, ink.b, Tokens.tintFill)
    border.width: 1
    border.color: kind === "faint" ? Tokens.line : kind === "" ? Tokens.line2
                : Qt.rgba(ink.r, ink.g, ink.b, kind === "bad" ? Tokens.tintDangerBorder : Tokens.tintBorder)
    RowLayout {
        id: row
        anchors.centerIn: parent
        spacing: 5
        Icon { visible: c.icon.length > 0; name: c.icon; size: 12; color: c.ink }
        Text {
            visible: c.text.length > 0
            text: c.text; color: c.ink; font.family: Theme.fontSans; font.pixelSize: Tokens.typeChipSize
            elide: Text.ElideRight
            Layout.maximumWidth: c.maxTextWidth > 0 ? c.maxTextWidth : Number.POSITIVE_INFINITY
        }
    }
    MouseArea {
        anchors.fill: parent
        enabled: c.clickable
        cursorShape: Qt.PointingHandCursor
        onClicked: c.clicked()
    }
}
