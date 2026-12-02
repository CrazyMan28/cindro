import QtQuick
import QtQuick.Layouts
import QtQuick.Dialogs

// M4 / E21.09: one bot's folder on THIS laptop, synced both ways with its
// workspace on the server (Bridge.setBotFolder / syncBotFolder / syncStatus).
Rectangle {
    id: fold
    property string botId: ""
    property string botName: "Bot"
    readonly property string path: bridge.botFolders[botId] || ""
    readonly property var st: bridge.syncStatus[botId] || ({})
    implicitHeight: row.implicitHeight + 24
    radius: 14; color: Tokens.s1; border.width: 1; border.color: Tokens.line
    FolderDialog {
        id: pick
        title: "Pick " + fold.botName + "’s folder on this laptop"
        currentFolder: bridge.folderUrl(fold.path || bridge.defaultBotFolder(fold.botName))
        onAccepted: bridge.setBotFolder(fold.botId, selectedFolder.toString())
    }
    RowLayout {
        id: row
        anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; leftMargin: 14; rightMargin: 12 }
        spacing: 12
        Rectangle {
            width: 30; height: 30; radius: 8; color: Tokens.s3
            // a tiny folder glyph (no emoji font needed)
            Rectangle { x: 7; y: 9; width: 7; height: 4; radius: 1.5; color: fold.path ? Tokens.fg : Tokens.faint }
            Rectangle { x: 7; y: 11; width: 16; height: 11; radius: 2.5; color: fold.path ? Tokens.fg : Tokens.faint }
        }
        ColumnLayout {
            Layout.fillWidth: true; spacing: 2
            Text { Layout.fillWidth: true; color: fold.path ? Tokens.fg : Tokens.mut; font.pixelSize: 13
                   font.family: fold.path ? Theme.fontMono : Theme.fontSans
                   elide: fold.path ? Text.ElideMiddle : Text.ElideNone; wrapMode: fold.path ? Text.NoWrap : Text.Wrap
                   text: fold.path || "No folder yet. Pick one and it syncs both ways with " + fold.botName + "’s workspace on cindro-core." }
            Text { visible: fold.path.length > 0; color: fold.st.ok === false ? Tokens.red : Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11
                   text: fold.st.text || "Waiting for the first sync…" }
        }
        Btn { small: true; visible: fold.path.length > 0; text: "Sync now"; onClicked: bridge.syncBotFolder(fold.botId) }
        Btn { small: true; variant: fold.path ? "" : "pri"; text: fold.path ? "Change" : "Pick a folder"; onClicked: pick.open() }
        Btn { small: true; visible: !fold.path; variant: "ghost"; text: "Use ~/Cindro/" + fold.botName
              onClicked: bridge.setBotFolder(fold.botId, bridge.defaultBotFolder(fold.botName)) }
    }
}
