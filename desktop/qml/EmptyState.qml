import QtQuick
import QtQuick.Layouts

Item {
    id: empty
    property string icon: "spark"
    property string title: ""
    property string message: ""
    property string action: ""
    property bool actionEnabled: true
    signal activated()

    Layout.fillWidth: true
    Layout.fillHeight: true

    ColumnLayout {
        anchors.centerIn: parent
        width: Math.max(0, Math.min(parent.width - 24, 380))
        spacing: Theme.gapMd

        Rectangle {
            Layout.alignment: Qt.AlignHCenter
            Layout.preferredWidth: 52
            Layout.preferredHeight: 52
            radius: 16
            color: Tokens.s2
            border.color: Tokens.line2
            Icon { anchors.centerIn: parent; name: empty.icon; color: Tokens.blue; size: 24 }
        }
        Text {
            Layout.fillWidth: true
            text: empty.title
            color: Tokens.fg
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            font.family: Theme.fontSans
            font.pixelSize: 18
            font.weight: Font.DemiBold
        }
        Text {
            Layout.fillWidth: true
            visible: text.length > 0
            text: empty.message
            color: Tokens.mut
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            font.family: Theme.fontSans
            font.pixelSize: 13
        }
        Btn {
            Layout.alignment: Qt.AlignHCenter
            visible: empty.action.length > 0
            text: empty.action
            enabledBtn: empty.actionEnabled
            onClicked: empty.activated()
        }
    }
}
