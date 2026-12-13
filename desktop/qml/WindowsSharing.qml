import QtQuick
import QtQuick.Layouts
import QtQuick.Dialogs
import "SharingSettings.js" as Sharing

// Used by both pairing and Settings so upgrades get the same sharing controls.
ColumnLayout {
    id: sharing
    objectName: "windowsSharing"
    signal saved()
    property bool busy: false
    property bool loaded: false
    property bool edited: false
    property bool applyingState: false
    property var local: ({})
    property var core: ({})
    property var selectedBots: []
    property var folders: []
    // The engine's `coding` environment (Claude Code / Codex / Cursor, see
    // docs/CODING_WORKERS.md). Older engines don't report coding_available:
    // missing = unavailable, and then `coding` is never sent (they'd reject it).
    property bool codingAvailable: false
    property string message: ""
    readonly property var device: (core.devices || []).filter(row => row.device_id === local.device_id)[0] || ({})
    readonly property var authorizedBots: Object.keys(device.grants || {}).filter(id => device.grants[id] === "a" || device.grants[id] === "y")
    readonly property bool online: bridge.connected && device.online === true
    // Three separate Chrome facts: the extension's verified local connection,
    // Core availability to bots, and why it is not available.
    property string chromeAccess: "sites"
    readonly property bool chromeExtensionConnected: chromeCard.polled ? chromeCard.connected : local.chrome_connected === true
    readonly property bool chromeAvailableToBots: online && (device.environments || []).some(env => env.id === "windows_chrome" && env.ready_tools > 0)
    readonly property string chromeUnavailableReason: {
        if (chromeAvailableToBots) return ""
        if (!chromeExtensionConnected) return qsTr("Connect the extension below.")
        if (!online) return qsTr("This computer is offline from Core.")
        if (device.stopped) return qsTr("Core security controls stopped this computer.")
        if (local.pending) return qsTr("Sharing changes are still saving.")
        if (!device.pinned) return qsTr("Needs approval: the Chrome tools changed. Choose Retry connection, then approve them in Core.")
        if (!authorizedBots.length) return qsTr("No bot is granted this computer yet.")
        if (chromeCard.status.desktop_unlocked === false) return qsTr("This PC is locked.")
        return qsTr("Core has not made Chrome available yet.")
    }
    spacing: 8
    Layout.minimumWidth: 0
    readonly property string validationError: {
        if (!enabledSharing.checked) return ""
        if ((uploads.checked || downloads.checked) && chromeAccess === "read")
            return qsTr("Read-only Chrome access cannot upload or download files.")
        if ((uploads.checked || downloads.checked) && chromeAccess === "sites" && !origins.text.trim().length)
            return qsTr("Add at least one allowed Chrome origin before enabling uploads or downloads.")
        if ((files.checked || office.checked || uploads.checked) && !folders.length)
            return qsTr("Choose a folder before enabling files, Office or Chrome uploads.")
        return ""
    }
    function refresh() {
        if (busy) return
        busy = true
        bridge.windowsProviderSetup({})
    }
    function save(rotateKey) {
        if (validationError.length) { message = validationError; return }
        busy = true
        message = ""
        const urls = origins.text.trim()
        // Every switch comes from this panel; SharingSettings.js keeps the
        // shape and the rules the same as the other sharing saves.
        const settings = Sharing.sharingSettings(local, {enabled: enabledSharing.checked, inventory: inventory.checked,
            real: real.checked, origins: urls.length ? urls.split(/\s+/) : [],
            files: files.checked, office: office.checked, uploads: uploads.checked,
            downloads: downloads.checked, terminal: terminal.checked, terminal_elevation: terminalElevation.checked,
            directories: folders, bots: selectedBots, rotate_key: rotateKey === true,
            chrome_access: chromeAccess, coding: coding.checked})
        bridge.windowsProviderSetup(settings)
    }
    Component.onCompleted: if (bridge.connected) refresh()
    Connections {
        target: bridge
        function onConnectedChanged() { if (bridge.connected && !sharing.loaded) sharing.refresh() }
        function onWindowsProviderSetupResult(status, error) {
            const preserveEdits = sharing.edited && (!sharing.busy || !!error)
            sharing.busy = false
            sharing.message = error
            if (error && !Object.keys(status).length) return
            sharing.local = status
            sharing.core = status.core || sharing.core
            sharing.codingAvailable = Sharing.codingAvailable(status)
            if (preserveEdits) return
            sharing.applyingState = true
            enabledSharing.checked = status.enabled === true
            inventory.checked = status.inventory === true
            real.checked = status.real === true
            origins.text = (status.origins || []).join(" ")
            sharing.chromeAccess = status.chrome_access || "sites"
            files.checked = status.files === true
            office.checked = status.office === true
            uploads.checked = status.uploads === true
            downloads.checked = status.downloads === true
            terminal.checked = status.terminal === true
            terminalElevation.checked = status.terminal_elevation === true
            coding.checked = sharing.codingAvailable && status.coding === true
            sharing.folders = status.directories || []
            // Current Core grants are authoritative after a remote revocation.
            const device = sharing.device
            sharing.selectedBots = Sharing.selectedBots(status)
            sharing.loaded = true
            sharing.edited = false
            sharing.applyingState = false
            if (!error && status.enrolled && !status.pending) sharing.saved()
        }
        function onPolicyResult(method, result, error) {
            if (method === "mcp.provider.self.status" && !error) {
                sharing.core = result
                if (!sharing.edited && !sharing.local.pending && sharing.device.grants) sharing.selectedBots = sharing.authorizedBots
            }
        }
    }
    Timer {
        interval: 5000; repeat: true; running: sharing.visible && bridge.connected && !sharing.busy
        onTriggered: bridge.policyCall("mcp.provider.self.status", {})
    }
    Text { Layout.fillWidth: true; text: qsTr("Share this computer"); color: Tokens.fg; font.pixelSize: 16; font.bold: true }
    Text {
        Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.mut
        text: sharing.busy ? qsTr("Saving and connecting…")
            : sharing.local.damaged ? qsTr("Saved sharing setup is damaged. Reset sharing to reconnect safely.")
            : sharing.local.other_core ? qsTr("Sharing belongs to another Core. Reset sharing to disconnect it and choose access for this Core.")
            : !bridge.connected ? qsTr("Core is offline. Local changes still stop sharing immediately; reconnect and retry to finish saving.")
            : !sharing.local.enrolled ? qsTr("Choose what to share and which bots may use it. Your existing Core pairing is all you need.")
            : sharing.device.stopped ? qsTr("Core security controls have stopped this computer. Review its device stop in Security.")
            : sharing.local.pending ? qsTr("Sharing changes are pending. Reconnect to Core or choose Retry connection to finish saving.")
            : !sharing.local.enabled ? qsTr("Sharing is off. Your saved capabilities are available to choose again.")
            : sharing.online && !sharing.device.pinned ? qsTr("The installed tools need to be synchronized. Choose Retry connection.")
            : sharing.online && !sharing.authorizedBots.length ? qsTr("Connected. Select the bots allowed to use this computer, then save sharing.")
            : sharing.online ? qsTr("Connected · %1 tools ready. Selected bots can discover them in existing conversations; their security policy still applies.").arg(sharing.device.ready_tools || 0)
            : qsTr("Computer is offline or reconnecting. Retry to check sharing; your conversations are preserved.")
    }
    // Connecting Chrome's extension is local and independent of what is shared,
    // so it stays usable while sharing is off: connect, then choose access below.
    ChromeConnectCard {
        id: chromeCard
        Layout.fillWidth: true
        visible: !!sharing.local.extension_path
        extensionPath: sharing.local.extension_path || ""
    }
    CindroCheckBox { id: enabledSharing; objectName: "sharing_enabledSharing"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; enabled: !sharing.busy && !sharing.local.other_core && !sharing.local.damaged; text: qsTr("Share with the bots I select below"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
    ColumnLayout {
        Layout.fillWidth: true; enabled: enabledSharing.checked && !sharing.busy && !sharing.local.other_core
        CindroCheckBox { id: inventory; objectName: "sharing_inventory"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Installed applications and Office availability"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        CindroCheckBox { id: real; objectName: "sharing_real"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Desktop, screenshots, keyboard, mouse and UI Automation (ask me locally)"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        CindroCheckBox { id: terminal; objectName: "sharing_terminal"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Terminal — PowerShell, CMD and installed shells"); onCheckedChanged: { if (!sharing.applyingState) { sharing.edited = true; if (!checked) terminalElevation.checked = false } } }
        CindroCheckBox { id: terminalElevation; objectName: "sharing_terminal_elevation"; Layout.fillWidth: true; Layout.minimumWidth: 0; Layout.leftMargin: 24; wrapText: true; enabled: terminal.checked; text: qsTr("Allow administrator (UAC) requests"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        Text { Layout.fillWidth: true; Layout.leftMargin: 24; wrapMode: Text.WordWrap; color: Tokens.mut; visible: terminal.checked
            text: qsTr("Commands run with your Windows account’s rights. Administrator commands still show a Windows UAC prompt here that you must approve.") }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; text: qsTr("Chrome access"); color: Tokens.fg; font.bold: true }
        Flow {
            objectName: "sharingChromeAccess"; Layout.fillWidth: true; spacing: 6
            Repeater {
                model: [["sites", qsTr("Specific sites")], ["full", qsTr("Full browser access")], ["read", qsTr("Read-only")]]
                delegate: Btn {
                    required property var modelData
                    objectName: "chromeAccess_" + modelData[0]
                    small: true; text: modelData[1]
                    variant: sharing.chromeAccess === modelData[0] ? "pri" : ""
                    onClicked: if (sharing.chromeAccess !== modelData[0]) { sharing.chromeAccess = modelData[0]; sharing.edited = true }
                }
            }
        }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.amber; visible: sharing.chromeAccess === "full"
            text: qsTr("Full access lets approved bots use any website in that Chrome profile, including signed-in accounts.") }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.mut; visible: sharing.chromeAccess === "read"
            text: qsTr("Read-only: bots can open pages, read and capture them, but cannot click, type, run scripts or transfer files.") }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; text: qsTr("Allowed Chrome origins"); color: Tokens.fg; font.bold: true; visible: sharing.chromeAccess === "sites" }
        CindroTextArea { id: origins; objectName: "sharingOrigins"; Layout.fillWidth: true; Layout.minimumWidth: 0; visible: sharing.chromeAccess === "sites"
            Layout.preferredHeight: Math.max(90, implicitHeight); wrapMode: TextEdit.Wrap
            placeholderText: qsTr("https://example.com\nhttps://another.example.com")
            onTextChanged: if (!sharing.applyingState) sharing.edited = true }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.mut; visible: sharing.chromeAccess === "sites"
            text: qsTr("One HTTP(S) origin per line or separated by spaces. Include only scheme, host and optional port, without paths or wildcards. These restrictions apply to Chrome control, uploads and downloads. Leave the list empty to keep Chrome off.") }
        Text {
            objectName: "chromeFacts"
            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.mut
            text: (sharing.chromeExtensionConnected ? qsTr("Extension connected: yes") : qsTr("Extension connected: no"))
                + " · " + (sharing.chromeAvailableToBots ? qsTr("Available to bots: yes") : qsTr("Available to bots: no"))
                + (sharing.chromeUnavailableReason.length ? " · " + sharing.chromeUnavailableReason : "")
        }
        CindroCheckBox { id: files; objectName: "sharing_files"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Read files in the folders below"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        CindroCheckBox { id: office; objectName: "sharing_office"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Use installed Excel, Word and PowerPoint in the folders below (desktop consent required)"); onCheckedChanged: { if (!sharing.applyingState) { sharing.edited = true; if (checked) real.checked = true } } }
        CindroCheckBox { id: uploads; objectName: "sharing_uploads"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Upload files from these folders in the shared Chrome profile"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        CindroCheckBox { id: downloads; objectName: "sharing_downloads"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Download bounded files into Chrome’s Cindro Downloads folder"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        CindroCheckBox { id: coding; objectName: "sharing_coding"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true
                         visible: sharing.codingAvailable; enabled: sharing.codingAvailable
                         text: qsTr("Coding agents (Claude Code, Codex, Cursor) in the folders below")
                         onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        Text { Layout.fillWidth: true; Layout.leftMargin: 24; wrapMode: Text.WordWrap; visible: sharing.codingAvailable; color: Tokens.faint
               text: qsTr("Needs at least one shared folder: the agents only work inside the folders you choose.") }
        RowLayout {
            Layout.fillWidth: true
            Btn { text: qsTr("Choose folder"); onClicked: folderPicker.open() }
            Text { text: qsTr("Only the folders you select are shared."); color: Tokens.faint; wrapMode: Text.WordWrap; Layout.fillWidth: true }
        }
        Repeater {
            model: sharing.folders
            delegate: RowLayout {
                Layout.fillWidth: true
                required property string modelData
                Text { text: modelData; textFormat: Text.PlainText; color: Tokens.mut; Layout.fillWidth: true; elide: Text.ElideMiddle }
                Btn { small: true; text: qsTr("Remove"); onClicked: { sharing.edited = true; sharing.folders = sharing.folders.filter(path => path !== modelData) } }
            }
        }
        Text { text: qsTr("Authorized bots"); color: Tokens.fg; font.bold: true }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; visible: !(sharing.core.bots || []).length; text: qsTr("Create a bot on Core before granting access."); color: Tokens.mut }
        Repeater {
            model: sharing.core.bots || []
            delegate: CindroCheckBox {
                Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true
                required property var modelData
                text: modelData.name || modelData.id
                checked: sharing.selectedBots.indexOf(modelData.id) >= 0
                onCheckedChanged: {
                    if (!sharing.applyingState && checked !== (sharing.selectedBots.indexOf(modelData.id) >= 0)) {
                        sharing.edited = true
                        sharing.selectedBots = checked ? sharing.selectedBots.concat([modelData.id]) : sharing.selectedBots.filter(id => id !== modelData.id)
                    }
                }
            }
        }
    }
    FolderDialog {
        id: folderPicker; title: qsTr("Choose a folder to share with your selected bots")
        onAccepted: {
            const path = bridge.localPath(selectedFolder.toString())
            sharing.edited = true
            if (sharing.folders.indexOf(path) < 0) sharing.folders = sharing.folders.concat([path])
        }
    }
    Flow {
        Layout.fillWidth: true; spacing: 8
        Btn { objectName: "saveSharing"; text: qsTr("Save sharing"); enabled: !sharing.busy && sharing.loaded && !sharing.local.other_core && !sharing.local.damaged; onClicked: sharing.save() }
        Btn { text: qsTr("Stop sharing"); visible: sharing.local.enrolled === true; enabled: !sharing.busy
              onClicked: { enabledSharing.checked = false; sharing.save() } }
        Btn { text: qsTr("Rotate sharing key"); visible: sharing.local.enrolled === true; enabled: !sharing.busy && bridge.connected; onClicked: sharing.save(true) }
        Btn { text: qsTr("Retry connection"); enabled: !sharing.busy; onClicked: sharing.refresh() }
        Btn { text: qsTr("Reset sharing"); visible: !!sharing.local.device_id || sharing.local.damaged === true; enabled: !sharing.busy && bridge.connected
              onClicked: { sharing.busy = true; bridge.windowsProviderSetup({reset: true}) } }
    }
    Text { visible: sharing.message.length > 0; Layout.fillWidth: true; text: sharing.message; textFormat: Text.PlainText; wrapMode: Text.WordWrap; color: Tokens.mut }
    Text { visible: sharing.validationError.length > 0; Layout.fillWidth: true; text: sharing.validationError; wrapMode: Text.Wrap; color: Tokens.amber }
    Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.faint
           text: qsTr("Changing capabilities or bots ends active control sessions. Desktop and Chrome control still require local consent and Cindro’s action approvals. Start Cindro at sign-in using your existing startup preference.") }
}
