import QtQuick
import QtQuick.Layouts

// M4 prototype `.chip`: kind "" | ok | warn | bad | info, optional icon / dot.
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
    color: kind === "ok" ? Qt.rgba(0.239, 0.863, 0.592, 0.12) : kind === "warn" ? Qt.rgba(0.961, 0.647, 0.141, 0.12)
         : kind === "bad" ? Qt.rgba(1, 0.353, 0.373, 0.12) : kind === "info" ? Qt.rgba(0.416, 0.659, 1, 0.12) : Tokens.s1
    border.width: 1
    border.color: kind === "" ? Tokens.line2 : Qt.rgba(ink.r, ink.g, ink.b, 0.3)
    RowLayout {
        id: row
        anchors.centerIn: parent
        spacing: 5
        Icon { visible: c.icon.length > 0; name: c.icon; size: 12; color: c.ink }
        Text { text: c.text; color: c.ink; font.family: Theme.fontSans; font.pixelSize: 11 }
    }
    MouseArea {
        anchors.fill: parent
        enabled: c.clickable
        cursorShape: Qt.PointingHandCursor
        onClicked: c.clicked()
    }
}
