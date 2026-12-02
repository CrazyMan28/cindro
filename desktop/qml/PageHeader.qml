import QtQuick
import QtQuick.Layouts

ColumnLayout {
    id: header
    property string title: ""
    property string subtitle: ""
    Layout.fillWidth: true
    spacing: Theme.gapSm

    Text {
        Layout.fillWidth: true
        text: header.title
        textFormat: Text.PlainText
        color: Tokens.fg
        font.family: Theme.fontSans
        font.pixelSize: 25
        font.weight: Font.DemiBold
        font.letterSpacing: -0.55
        wrapMode: Text.WordWrap
    }
    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        text: header.subtitle
        textFormat: Text.PlainText
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
        wrapMode: Text.WordWrap
    }
    Rectangle {
        Layout.fillWidth: true
        Layout.topMargin: 3
        implicitHeight: 1
        color: Tokens.line
    }
}
