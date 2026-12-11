import QtQuick
import QtQuick.Layouts

// A page's title block. Inside Settings the shell draws one header for every
// pane (8k), so a hosted page's own header hides itself there.
ColumnLayout {
    id: header
    property string title: ""
    property string subtitle: ""
    property bool inSettings: false
    function hostedInSettings() {
        for (var p = header.parent; p; p = p.parent)
            if (p.settingsPaneHost === true) return true
        return false
    }
    Component.onCompleted: { inSettings = hostedInSettings(); if (!inSettings) Qt.callLater(function () { header.inSettings = header.hostedInSettings() }) }
    visible: !inSettings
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
