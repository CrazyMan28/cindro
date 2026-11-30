pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// E45.05: connections — what is connected (never a token), each bot's scopes
// (grant / revoke one by one), revoke a whole connection; connect Google from
// this computer's browser (the server keeps the refresh token), GitHub (Cindro's
// own app or a token) and Canvas.
Rectangle {
    id: cc
    property var conns: []
    property var grants: ({})
    property var scopes: []
    property var bots: []
    property string msg: ""
    Layout.fillWidth: true
    radius: Theme.radiusSm
    color: Theme.surface
    border.width: 1
    border.color: Theme.hairlineSoft
    implicitHeight: col.implicitHeight + 24
    function load() {
        if (!bridge.connected) return
        bridge.intelCall("connector.list", {})
        bridge.teamCall("bots.list", {})
    }
    Component.onCompleted: load()
    Connections {
        target: bridge
        function onConnectedChanged() { cc.load() }
        function onTeamResult(method, result, error) { if (method === "bots.list" && !error) cc.bots = result.bots || [] }
        function onIntelResult(method, result, error) {
            if (method.indexOf("connector.") !== 0) return
            cc.msg = error.length ? error : (method === "connector.google.oauth.finish" ? "Google connected: " + (result.account || "") : cc.msg)
            if (method === "connector.list" && !error.length) { cc.conns = result.connections || []; cc.grants = result.grants || {}; cc.scopes = result.scopes || [] }
            else if (method !== "connector.list" && method !== "connector.google.oauth.begin") cc.load()
        }
    }
    function has(bot, scope) { return ((cc.grants[bot] || []).indexOf(scope) >= 0) }
    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: 14
        spacing: 8
        Text { text: "// CONNECTIONS"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid; font.weight: Font.DemiBold }
        Text { text: "First wave: Cindro's GitHub App + your personal Google. Tokens stay on the server; bots get data, never a token."; color: Theme.textFaint; font.pixelSize: 11; wrapMode: Text.Wrap; Layout.fillWidth: true }
        Text { visible: cc.msg.length > 0; text: cc.msg; color: Theme.textMuted; font.pixelSize: 11 }
        Repeater {
            model: cc.conns
            delegate: RowLayout {
                required property var modelData
                Text { text: modelData.provider + " — " + (modelData.account || "") + "  [" + (modelData.scopes || []).join(", ") + "]  " + modelData.status; color: modelData.status === "connected" ? Theme.text : Theme.textFaint; font.pixelSize: 12; Layout.fillWidth: true }
                Button { visible: modelData.status === "connected"; text: "REVOKE"; onClicked: bridge.intelCall("connector.revoke", { "id": modelData.id }) }
            }
        }
        RowLayout {
            CheckBox { id: gCal; text: "Calendar"; checked: true }
            CheckBox { id: gMail; text: "Gmail" }
            CheckBox { id: gDrive; text: "Drive" }
            TextField { id: gId; placeholderText: "Google OAuth client id (first time)"; Layout.fillWidth: true }
            TextField { id: gSecret; placeholderText: "client secret"; echoMode: TextInput.Password; Layout.preferredWidth: 140 }
            Button {
                text: "CONNECT GOOGLE"
                onClicked: {
                    var s = []
                    if (gCal.checked) s.push("calendar")
                    if (gMail.checked) s.push("gmail")
                    if (gDrive.checked) s.push("drive")
                    bridge.connectGoogle(s, gId.text, gSecret.text)
                    cc.msg = "Finish the consent in your browser…"
                }
            }
        }
        RowLayout {
            TextField { id: ghTok; placeholderText: "GitHub token (or set up the Cindro GitHub App)"; echoMode: TextInput.Password; Layout.fillWidth: true }
            TextField { id: ghRepos; placeholderText: "repos to watch: owner/name, ..."; Layout.fillWidth: true }
            Button {
                text: "CONNECT GITHUB"
                enabled: ghTok.text.length > 0
                onClicked: {
                    bridge.intelCall("connector.github.token.set", { "token": ghTok.text,
                        "watch_repos": ghRepos.text.split(",").map(function (x) { return x.trim() }).filter(function (x) { return x.length }) })
                    ghTok.text = ""
                }
            }
        }
        Text { text: "WHO MAY USE WHAT"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid }
        Repeater {
            model: cc.bots
            delegate: RowLayout {
                required property var modelData
                readonly property string bot: modelData.id
                Text { text: modelData.name; color: Theme.text; font.pixelSize: 12; Layout.preferredWidth: 110 }
                Flow {
                    Layout.fillWidth: true
                    spacing: 4
                    Repeater {
                        model: cc.scopes
                        delegate: CheckBox {
                            required property string modelData
                            text: modelData
                            checked: cc.has(parent.parent.parent.bot, modelData)
                            onToggled: bridge.intelCall(checked ? "connector.grant" : "connector.ungrant",
                                                        { "bot": parent.parent.parent.bot, "scope": modelData })
                        }
                    }
                }
            }
        }
    }
}
