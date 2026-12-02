import QtQuick
import QtQuick.Layouts

// M4 / E18.16: the one honest "not available yet" card. Used wherever a
// surface exists in the design but its feature hasn't landed: it says what's
// missing and what works instead — never a dead button or invented data.
Rectangle {
    id: ny
    property string title: "Not available yet"
    property string text: ""
    property string icon: ""
    Layout.fillWidth: true
    implicitHeight: nyCol.implicitHeight + 36
    radius: 18
    color: Tokens.s1
    border.width: 1
    border.color: Tokens.line
    ColumnLayout {
        id: nyCol
        x: 18; y: 18; width: parent.width - 36
        spacing: 6
        RowLayout {
            spacing: 10
            Icon { visible: ny.icon.length > 0; name: ny.icon; size: 18; color: Tokens.mut }
            Text { text: ny.title; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; font.weight: Font.Medium }
        }
        Text {
            Layout.fillWidth: true; wrapMode: Text.Wrap
            text: ny.text
            color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13; lineHeight: 1.4
        }
    }
}
