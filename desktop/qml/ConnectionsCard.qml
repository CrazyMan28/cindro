pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Dialogs
import QtQuick.Layouts
import "Configuration.js" as Copy

Rectangle {
    id: card
    property var requestContext: ({})
    property var connections: []
    property var grants: ({})
    property var scopes: []
    property var bots: []
    property string notice: ""
    property bool failed: false
    property bool loaded: false
    property bool googleReady: false
    property var googleDraft: null
    readonly property var googleConnection: connections.find(entry => entry.provider === "google") || ({})
    readonly property var activeGoogleServices: (googleConnection.scopes || []).filter(service =>
        ["calendar", "gmail", "drive"].includes(service))
    readonly property var googleServices: googleDraft ?? (activeGoogleServices.length ? activeGoogleServices : ["calendar"])

    function selectGoogleService(service, enabled) {
        googleDraft = googleServices.filter(value => value !== service)
        if (enabled) googleDraft = googleDraft.concat([service])
    }

    readonly property string requestedService: requestContext.service || ""
    readonly property string requestedProvider: ["calendar", "gmail", "drive"].includes(requestedService)
        ? "google" : requestedService
    readonly property var providers: [
        {key: "google", name: qsTr("Google"), letter: "G", color: "#4285f4", summary: qsTr("Calendar, Gmail and Drive")},
        {key: "github", name: qsTr("GitHub"), letter: "GH", color: Tokens.fg, summary: qsTr("Repositories, pull requests and checks")},
        {key: "canvas", name: qsTr("Canvas"), letter: "C", color: "#e24844", summary: qsTr("Courses and assignments")}
    ]
    property string selectedProvider: requestedProvider || "google"
    readonly property string specialistName: (bots.find(bot => bot.id === requestContext.bot_id) || {}).name || ""
    readonly property var current: connections.find(entry => entry.provider === selectedProvider) || ({})
    readonly property bool linked: current.status === "connected"
    readonly property var relevantScopes: scopes.filter(scope => {
        const key = scope.split(".")[0]
        return requestedService ? key === requestedService
            : selectedProvider === "google" ? ["calendar", "gmail", "drive"].includes(key) : key === selectedProvider
    })

    Layout.fillWidth: true
    radius: 16
    color: Tokens.s1
    border.color: Tokens.line2
    implicitHeight: content.implicitHeight + 32

    function load() {
        if (!bridge.connected) return
        bridge.intelCall("connector.list", {})
        bridge.teamCall("bots.list", {})
    }

    Component.onCompleted: load()
    Connections {
        target: bridge
        function onConnectedChanged() { card.load() }
        function onPolicyResult(method, result, error) {
            if (!method.startsWith("connector.") || result.pending_approval !== true || result.applied !== false) return
            card.failed = false
            card.notice = qsTr("Waiting for independent authorization. Account permissions have not changed.")
        }
        function onSecurityConfigurationApplied(method, ok, error) {
            if (!method.startsWith("connector.")) return
            card.failed = !ok
            card.notice = error || (ok ? qsTr("Authorized account settings applied.") : qsTr("Account settings were not changed."))
            card.load()
        }
        function onTeamResult(method, result, error) {
            if (method === "bots.list" && !error)
                card.bots = (result.bots || []).filter(bot => !bot.archived && bot.kind !== "worker")
        }
        function onIntelResult(method, result, error) {
            if (!method.startsWith("connector.")) return
            if (method === "connector.list" && !error) {
                card.connections = result.connections || []
                card.grants = result.grants || {}
                card.scopes = result.scopes || []
                card.googleReady = result.google_oauth_configured === true
                card.loaded = true
                return
            }
            card.failed = !!error
            if (error) {
                card.notice = error
                return
            }
            if (method === "connector.github.app.manifest" && result.create_url)
                Qt.openUrlExternally(result.create_url)
            else if (method !== "connector.google.oauth.begin") {
                if (method === "connector.google.oauth.finish" || method === "connector.revoke") card.googleDraft = null
                card.notice = method === "connector.revoke" ? qsTr("Account disconnected.") : qsTr("Connection settings updated.")
                card.load()
            }
        }
    }

    component Label: Text {
        Layout.fillWidth: true
        wrapMode: Text.WordWrap
        textFormat: Text.PlainText
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
    }
    component Field: CindroTextField {
        id: entry
        Layout.fillWidth: true
        color: Tokens.fg
        placeholderTextColor: Tokens.mut
        selectByMouse: true
        Accessible.name: placeholderText
        background: Rectangle {
            color: Tokens.s2
            radius: 8
            border.color: entry.activeFocus ? Tokens.blue : Tokens.line2
        }
    }

    ColumnLayout {
        id: content
        x: 16; y: 16
        width: Math.max(0, parent.width - 32)
        spacing: 12

        Label {
            text: Copy.serviceName(card.requestedService) || qsTr("Connected accounts")
            color: Tokens.fg
            font.pixelSize: 20
            font.weight: Font.DemiBold
        }
        Label {
            readonly property string purpose: card.requestContext.purpose || ""
            text: purpose || qsTr("Connect an account, then choose what your companions can access.")
        }
        Label {
            visible: !!card.specialistName
            text: qsTr("Requested for %1").arg(card.specialistName)
            color: Tokens.blue
        }
        Flow {
            Layout.fillWidth: true
            visible: !card.requestedProvider
            spacing: 6
            Repeater {
                model: card.providers
                delegate: Btn {
                    required property var modelData
                    text: modelData.name
                    variant: card.selectedProvider === modelData.key ? "pri" : ""
                    onClicked: {
                        card.selectedProvider = modelData.key
                        card.notice = ""
                        access.expanded = false
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 10
            readonly property var provider: card.providers.find(entry => entry.key === card.selectedProvider) || ({})
            Rectangle {
                Layout.preferredWidth: 40
                Layout.preferredHeight: 40
                radius: 11
                color: Tokens.s3
                Text {
                    anchors.centerIn: parent
                    text: parent.parent.provider.letter || ""
                    color: parent.parent.provider.color || Tokens.fg
                    font.family: Theme.fontSans
                    font.weight: Font.Bold
                    font.pixelSize: 15
                }
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 2
                Label {
                    text: card.linked && card.current.account ? card.current.account : parent.parent.provider.name || ""
                    color: Tokens.fg
                    font.weight: Font.DemiBold
                }
                Label {
                    text: !bridge.connected ? qsTr("Cindro is offline")
                        : !card.loaded ? qsTr("Checking connection…")
                        : card.linked ? qsTr("Connected")
                        : card.selectedProvider === "google" && !card.googleReady ? qsTr("Sign-in setup required")
                        : card.current.status === "revoked" ? qsTr("Access revoked") : qsTr("Ready to connect")
                    color: card.linked ? Tokens.green : Tokens.mut
                    Behavior on color { ColorAnimation { duration: Theme.animatedDuration(170) } }
                }
            }
        }

        Label { visible: !!card.notice; text: card.notice; color: card.failed ? Tokens.red : Tokens.green }

        ColumnLayout {
            visible: card.selectedProvider === "google"
            Layout.fillWidth: true
            spacing: 5
            Flow {
                Layout.fillWidth: true
                visible: !card.requestedService
                spacing: 5
                CindroCheckBox {
                    text: qsTr("Calendar")
                    checked: card.googleServices.includes("calendar")
                    onToggled: card.selectGoogleService("calendar", checked)
                }
                CindroCheckBox {
                    text: qsTr("Gmail")
                    checked: card.googleServices.includes("gmail")
                    onToggled: card.selectGoogleService("gmail", checked)
                }
                CindroCheckBox {
                    text: qsTr("Drive")
                    checked: card.googleServices.includes("drive")
                    onToggled: card.selectGoogleService("drive", checked)
                }
            }
            Label {
                visible: !!card.current.scopes?.length
                text: (card.current.scopes || []).map(Copy.serviceName).filter(Boolean).join(" · ")
            }
            Label {
                visible: !card.googleReady && card.loaded
                text: qsTr("This server needs a Google sign-in client before you can connect your account.")
            }
            Btn {
                id: googleOptions
                visible: card.loaded
                property bool expanded: false
                text: expanded ? qsTr("Hide sign-in setup") : card.googleReady ? qsTr("Change sign-in client") : qsTr("Set up Google sign-in")
                variant: "ghost"
                onClicked: expanded = !expanded
            }
            Field { id: googleId; visible: googleOptions.expanded; placeholderText: qsTr("Google sign-in client ID") }
            Field {
                id: googleSecret
                visible: googleOptions.expanded
                placeholderText: qsTr("Google sign-in client secret")
                echoMode: TextInput.Password
            }
            // E46: two opt-in extras for Gmail, each its own Google permission.
            CindroSwitch {
                id: gmailPush
                visible: card.loaded
                text: qsTr("Tell me about new mail as it arrives (uses Google Cloud Pub/Sub in your own project)")
                checked: (card.googleConnection.scopes || []).includes("gmail_push")
            }
            CindroSwitch {
                id: gmailCompose
                visible: card.loaded
                text: qsTr("Let Cindro save reply drafts (sending always asks you)")
                checked: (card.googleConnection.scopes || []).includes("gmail_compose")
            }
            Btn {
                text: card.linked ? qsTr("Update Google access") : qsTr("Continue with Google")
                variant: "pri"
                enabledBtn: bridge.connected && (card.googleReady || (googleOptions.expanded && !!googleId.text.trim()))
                    && (!!card.requestedService || card.googleServices.length > 0)
                onClicked: {
                    let services = (card.requestedService
                        ? [...new Set(card.activeGoogleServices.concat([card.requestedService]))] : card.googleServices)
                        .filter(s => s !== "gmail_push" && s !== "gmail_compose")
                    if (services.includes("gmail")) {
                        if (gmailPush.checked) services.push("gmail_push")
                        if (gmailCompose.checked) services.push("gmail_compose")
                    }
                    card.notice = qsTr("Continue in your browser.")
                    card.failed = false
                    bridge.connectGoogle(services, googleOptions.expanded ? googleId.text.trim() : "",
                        googleOptions.expanded ? googleSecret.text : "")
                    googleSecret.clear()
                }
            }
        }

        ColumnLayout {
            visible: card.selectedProvider === "github"
            Layout.fillWidth: true
            Btn {
                id: githubOptions
                property bool expanded: false
                text: expanded ? qsTr("Hide GitHub setup") : qsTr("Set up GitHub")
                variant: card.linked ? "ghost" : "pri"
                onClicked: expanded = !expanded
            }
            ColumnLayout {
                visible: githubOptions.expanded
                Layout.fillWidth: true
                Label { text: qsTr("Use a dedicated GitHub App or a personal access token.") }
                Seg {
                    id: githubMethod
                    options: [["app", qsTr("GitHub App")], ["token", qsTr("Access token")]]
                    value: "app"
                    onPicked: choice => githubMethod.value = choice
                }
                Btn {
                    visible: githubMethod.value === "app"
                    text: qsTr("Open GitHub’s app settings")
                    onClicked: bridge.intelCall("connector.github.app.manifest", {})
                }
                Field { id: appId; visible: githubMethod.value === "app"; placeholderText: qsTr("App ID from GitHub") }
                Field { id: installations; visible: appId.visible; placeholderText: qsTr("Installation IDs, separated by commas") }
                FileDialog {
                    id: keyFile
                    title: qsTr("Choose the GitHub App private key")
                    nameFilters: ["PEM private keys (*.pem)"]
                }
                Btn {
                    visible: appId.visible
                    text: keyFile.selectedFile.toString() ? qsTr("Key selected") : qsTr("Choose private key")
                    onClicked: keyFile.open()
                }
                Field {
                    id: githubToken
                    visible: githubMethod.value === "token"
                    placeholderText: qsTr("GitHub access token")
                    echoMode: TextInput.Password
                }
                Field { id: repositories; placeholderText: qsTr("Repositories to watch (optional)") }
                Btn {
                    text: qsTr("Save GitHub connection")
                    variant: "pri"
                    enabledBtn: bridge.connected && (appId.visible
                        ? /^\d+$/.test(appId.text.trim()) && !!keyFile.selectedFile.toString() : !!githubToken.text)
                    onClicked: {
                        const repos = repositories.text.split(",").map(value => value.trim()).filter(Boolean)
                        if (appId.visible) {
                            const ids = installations.text.split(",").map(value => value.trim()).filter(value => /^\d+$/.test(value))
                            bridge.connectGithubApp(keyFile.selectedFile, appId.text.trim(), ids, repos)
                            keyFile.selectedFile = ""
                        } else {
                            bridge.intelCall("connector.github.token.set", {token: githubToken.text, watch_repos: repos})
                            githubToken.clear()
                        }
                    }
                }
            }
        }

        ColumnLayout {
            visible: card.selectedProvider === "canvas"
            Layout.fillWidth: true
            Btn {
                id: canvasOptions
                property bool expanded: false
                text: expanded ? qsTr("Hide Canvas setup") : qsTr("Set up Canvas")
                onClicked: expanded = !expanded
            }
            Field { id: school; visible: canvasOptions.expanded; placeholderText: qsTr("School’s Canvas website") }
            Field {
                id: canvasToken
                visible: canvasOptions.expanded
                placeholderText: qsTr("Canvas access token")
                echoMode: TextInput.Password
            }
            Btn {
                visible: canvasOptions.expanded
                text: qsTr("Connect Canvas")
                variant: "pri"
                enabledBtn: bridge.connected && !!school.text.trim() && !!canvasToken.text
                onClicked: {
                    const address = school.text.trim()
                    bridge.intelCall("connector.canvas.set", {base_url: address.includes("://") ? address : "https://" + address, token: canvasToken.text})
                    canvasToken.clear()
                }
            }
        }

        Repeater {
            model: card.specialistName ? card.relevantScopes : []
            delegate: Label {
                required property string modelData
                readonly property bool allowed: (card.grants[card.requestContext.bot_id] || []).includes(modelData)
                text: (allowed ? qsTr("Allowed: %1") : qsTr("Available with separate approval: %1")).arg(Copy.scopeLabel(modelData))
            }
        }

        Flow {
            Layout.fillWidth: true
            spacing: 6
            Btn {
                id: access
                property bool expanded: false
                visible: !card.requestedProvider && card.loaded && card.bots.length > 0
                text: expanded ? qsTr("Hide companion access") : qsTr("Manage companion access")
                variant: "ghost"
                onClicked: expanded = !expanded
            }
            Btn {
                visible: card.linked
                text: qsTr("Disconnect account")
                variant: "ghost"
                onClicked: confirm.open()
            }
        }
        ColumnLayout {
            visible: access.expanded && access.visible
            Layout.fillWidth: true
            CindroComboBox {
                id: accessBot
                Layout.fillWidth: true
                model: card.bots
                textRole: "name"
                valueRole: "id"
                Accessible.name: qsTr("Companion")
            }
            Repeater {
                model: access.expanded ? card.relevantScopes : []
                delegate: CindroSwitch {
                    id: scopeSwitch
                    required property string modelData
                    text: Copy.scopeLabel(modelData)
                    checked: (card.grants[accessBot.currentValue] || []).includes(modelData)
                    enabled: card.linked && !!accessBot.currentValue
                    onToggled: bridge.intelCall(checked ? "connector.grant" : "connector.ungrant",
                        {bot: accessBot.currentValue, scope: modelData})
                }
            }
        }
    }

    MessageDialog {
        id: confirm
        title: qsTr("Disconnect account?")
        text: qsTr("Companions will lose access to this account until you reconnect it.")
        buttons: MessageDialog.Yes | MessageDialog.Cancel
        onAccepted: bridge.intelCall("connector.revoke", {id: card.current.id})
    }
}
