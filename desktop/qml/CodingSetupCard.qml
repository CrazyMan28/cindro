import QtQuick
import QtQuick.Layouts
import CindroSidebar

// The in-chat card a bot gets when it can't code yet (Core publishes it from
// start_job / list_worker_sessions, card_type "coding_setup"):
//   {need: share | install | login, device_id, agent, device_name, purpose}
// It is the same Coding agents list as Settings, narrowed to that computer, so
// the buttons are the real ones: Let bots code / Install / Sign in.
Rectangle {
    id: cc
    property var card: ({})
    // Passed to the list (tests run the Linux card on any runner).
    property string platformOs: Qt.platform.os
    readonly property string need: cc.card.need || "share"
    readonly property string agentLabel: ({ claude_code: "Claude Code", codex: "Codex", cursor: "Cursor" })[cc.card.agent || ""] || ""
    readonly property string deviceName: cc.card.device_name || qsTr("your computer")
    Layout.fillWidth: true
    implicitHeight: col.implicitHeight + 28
    radius: 14
    color: Tokens.s1
    border.width: 1
    border.color: Tokens.line
    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: 14
        spacing: 8
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Icon { name: "term"; size: 15; color: Tokens.fg }
            Text {
                Layout.fillWidth: true
                wrapMode: Text.Wrap
                textFormat: Text.PlainText
                color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.Medium
                text: cc.need === "install" && cc.agentLabel ? qsTr("Install %1 on %2").arg(cc.agentLabel).arg(cc.deviceName)
                    : cc.need === "login" && cc.agentLabel ? qsTr("Sign in to %1 on %2").arg(cc.agentLabel).arg(cc.deviceName)
                    : qsTr("Let bots code on your computer")
            }
        }
        Text {
            Layout.fillWidth: true
            visible: text.length > 0
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
            text: cc.card.purpose || ""
        }
        CodingAgentsList {
            Layout.fillWidth: true
            platformOs: cc.platformOs
            compact: true
            onlyDevice: cc.card.device_id || ""
        }
    }
}
