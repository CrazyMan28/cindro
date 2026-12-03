import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import QtQuick.Dialogs

// This computer's existing two-way mapping; the Core workspace ACL is separate.
Rectangle {
    id: fold
    property string botId: ""
    property string botName: "Bot"
    readonly property string path: bridge.botFolders[botId] || ""
    readonly property var st: bridge.syncStatus[botId] || ({})
    implicitHeight: body.implicitHeight + 24
    radius: 14; color: Tokens.s1; border.width: 1; border.color: Tokens.line
    FolderDialog {
        id: pick
        title: qsTr("Pick %1's folder on this computer").arg(fold.botName)
        currentFolder: bridge.folderUrl(fold.path || bridge.defaultBotFolder(fold.botName))
        onAccepted: bridge.setBotFolder(fold.botId, selectedFolder.toString())
    }
    ColumnLayout {
        id: body
        x: 12; y: 12; width: parent.width - 24; spacing: 10
        Text {
            Layout.fillWidth: true
            text: fold.path || qsTr("Pick a folder to sync with %1's workspace on Core.").arg(fold.botName)
            textFormat: Text.PlainText; wrapMode: Text.WrapAnywhere
            color: fold.path ? Tokens.fg : Tokens.mut
            font.family: fold.path ? Theme.fontMono : Theme.fontSans
            font.pixelSize: fold.path ? 12 : 13
        }
        Text {
            Layout.fillWidth: true; visible: !!fold.path
            text: fold.st.text || qsTr("Waiting for the first sync…")
            textFormat: Text.PlainText; wrapMode: Text.WordWrap
            color: fold.st.ok === false ? Tokens.red : Tokens.faint
            font.family: Theme.fontSans; font.pixelSize: 11
        }
        Flow {
            Layout.fillWidth: true; spacing: 8
            Btn { small: true; visible: !!fold.path; text: qsTr("Sync now"); enabledBtn: bridge.connected; onClicked: bridge.syncBotFolder(fold.botId) }
            Btn { small: true; variant: fold.path ? "" : "pri"; text: fold.path ? qsTr("Change folder") : qsTr("Pick a folder"); enabledBtn: bridge.connected; onClicked: pick.open() }
            Btn { small: true; visible: !fold.path; variant: "ghost"; text: qsTr("Use default folder"); enabledBtn: bridge.connected; onClicked: bridge.setBotFolder(fold.botId, bridge.defaultBotFolder(fold.botName)) }
            Btn { small: true; visible: !!fold.path; variant: "ghost"; text: qsTr("Stop syncing"); enabledBtn: bridge.connected; onClicked: bridge.setBotFolder(fold.botId, "") }
        }
    }
}
