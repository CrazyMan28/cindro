pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Dialogs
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
    property url githubKeyFile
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
            if (method === "connector.github.app.manifest" && !error && result.create_url)
                Qt.openUrlExternally(result.create_url)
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
                Text { text: modelData.provider + " — " + (modelData.account || "") + "  [" + (modelData.scopes || []).join(", ") + "]  " + modelData.status; color: modelData.status === "connected" ? Theme.text : Theme.textFaint; font.pixelSize: 12; Layout.fillWidth: true; wrapMode: Text.Wrap }
                Button { visible: modelData.status === "connected"; text: "REVOKE"; onClicked: bridge.intelCall("connector.revoke", { "id": modelData.id }) }
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            CheckBox { id: gCal; text: "Google Calendar"; checked: true }
            CheckBox { id: gMail; text: "Gmail" }
            CheckBox { id: gDrive; text: "Google Drive" }
            TextField { id: gId; placeholderText: "Google OAuth client ID (first time)"; Layout.fillWidth: true }
            TextField {
                id: gSecret
                placeholderText: "OAuth client secret"
                Accessible.name: placeholderText
                echoMode: TextInput.Password
                Layout.fillWidth: true
            }
            Button {
                text: "Connect Google"
                enabled: gCal.checked || gMail.checked || gDrive.checked
                onClicked: {
                    var services = []
                    if (gCal.checked) services.push("calendar")
                    if (gMail.checked) services.push("gmail")
                    if (gDrive.checked) services.push("drive")
                    bridge.connectGoogle(services, gId.text, gSecret.text)
                    gSecret.clear()
                }
            }
        }
        Button { text: "Set up the Cindro GitHub App"; checkable: true; id: ghSetup }
        ColumnLayout {
            visible: ghSetup.checked
            Layout.fillWidth: true
            Text {
                text: "Create and install a GitHub App. Enter its App ID, installation IDs, and generated private key here."
                color: Theme.textMuted
                wrapMode: Text.Wrap
                Layout.fillWidth: true
            }
            Button { text: "Open GitHub App settings"; onClicked: bridge.intelCall("connector.github.app.manifest", {}) }
            TextField { id: appId; placeholderText: "App ID"; Layout.fillWidth: true; Accessible.name: placeholderText }
            TextField { id: installations; placeholderText: "Installation IDs, comma separated"; Layout.fillWidth: true; Accessible.name: placeholderText }
            FileDialog {
                id: githubKeyPicker
                title: "Choose the GitHub App PEM private key"
                nameFilters: ["PEM private keys (*.pem)"]
                onAccepted: cc.githubKeyFile = selectedFile
            }
            Button { text: cc.githubKeyFile.toString() ? "Key selected" : "Choose private key"; onClicked: githubKeyPicker.open() }
            TextField { id: ghRepos; placeholderText: "Repositories to watch, owner/name"; Layout.fillWidth: true; Accessible.name: placeholderText }
            Button {
                text: "Save GitHub App"
                enabled: /^\d+$/.test(appId.text.trim()) && !!cc.githubKeyFile.toString()
                onClicked: {
                    var ids = installations.text.split(",").map(x => x.trim()).filter(x => /^\d+$/.test(x))
                    bridge.connectGithubApp(cc.githubKeyFile, appId.text.trim(), ids,
                        ghRepos.text.split(",").map(x => x.trim()).filter(Boolean))
                    cc.githubKeyFile = ""
                }
            }
        }
        Button { text: "Use a GitHub token"; checkable: true; id: tokenSetup }
        ColumnLayout {
            visible: tokenSetup.checked
            Layout.fillWidth: true
            TextField { id: ghTok; placeholderText: "GitHub token"; echoMode: TextInput.Password; Layout.fillWidth: true }
            Button {
                text: "Connect with token"
                enabled: ghTok.text.length > 0
                onClicked: {
                    bridge.intelCall("connector.github.token.set", { token: ghTok.text,
                        watch_repos: ghRepos.text.split(",").map(x => x.trim()).filter(Boolean) })
                    ghTok.clear()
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
