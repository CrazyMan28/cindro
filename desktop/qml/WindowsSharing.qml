import QtQuick
import QtQuick.Layouts
import QtQuick.Dialogs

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
    property string message: ""
    readonly property var device: (core.devices || []).filter(row => row.device_id === local.device_id)[0] || ({})
    readonly property var authorizedBots: Object.keys(device.grants || {}).filter(id => device.grants[id] === "a" || device.grants[id] === "y")
    readonly property bool chromeConnected: online && (device.environments || []).some(env => env.id === "windows_chrome" && env.ready_tools > 0)
    readonly property bool online: bridge.connected && device.online === true
    spacing: 8
    Layout.minimumWidth: 0
    readonly property string validationError: {
        if (!enabledSharing.checked) return ""
        if ((uploads.checked || downloads.checked) && !origins.text.trim().length)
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
        bridge.windowsProviderSetup({enabled: enabledSharing.checked, inventory: inventory.checked,
            real: real.checked, origins: urls.length ? urls.split(/\s+/) : [],
            files: files.checked, office: office.checked, uploads: uploads.checked,
            downloads: downloads.checked, directories: folders, bots: selectedBots, rotate_key: rotateKey === true})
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
            if (preserveEdits) return
            sharing.applyingState = true
            enabledSharing.checked = status.enabled === true
            inventory.checked = status.inventory === true
            real.checked = status.real === true
            origins.text = (status.origins || []).join(" ")
            files.checked = status.files === true
            office.checked = status.office === true
            uploads.checked = status.uploads === true
            downloads.checked = status.downloads === true
            sharing.folders = status.directories || []
            // Current Core grants are authoritative after a remote revocation.
            const device = sharing.device
            sharing.selectedBots = status.pending ? status.bots || [] : device.grants ? sharing.authorizedBots : status.bots || []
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
    CindroCheckBox { id: enabledSharing; objectName: "sharing_enabledSharing"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; enabled: !sharing.busy && !sharing.local.other_core && !sharing.local.damaged; text: qsTr("Share with the bots I select below"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
    ColumnLayout {
        Layout.fillWidth: true; enabled: enabledSharing.checked && !sharing.busy && !sharing.local.other_core
        CindroCheckBox { id: inventory; objectName: "sharing_inventory"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Installed applications and Office availability"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        CindroCheckBox { id: real; objectName: "sharing_real"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Desktop, screenshots, keyboard, mouse and UI Automation (ask me locally)"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; text: qsTr("Allowed Chrome origins"); color: Tokens.fg; font.bold: true }
        CindroTextArea { id: origins; objectName: "sharingOrigins"; Layout.fillWidth: true; Layout.minimumWidth: 0
            Layout.preferredHeight: Math.max(90, implicitHeight); wrapMode: TextEdit.Wrap
            placeholderText: qsTr("https://example.com\nhttps://another.example.com")
            onTextChanged: if (!sharing.applyingState) sharing.edited = true }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.mut
            text: qsTr("One HTTP(S) origin per line or separated by spaces. Include only scheme, host and optional port, without paths or wildcards. These restrictions apply to Chrome control, uploads and downloads. Chrome’s own extension permissions are also required.") }
        Text {
            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.mut
            text: sharing.chromeConnected ? qsTr("Chrome profile connected")
                : qsTr("Chrome needs its extension and permission in the profile you choose. Save, then follow Connect Chrome below.")
        }
        CindroCheckBox { id: files; objectName: "sharing_files"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Read files in the folders below"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        CindroCheckBox { id: office; objectName: "sharing_office"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Use installed Excel, Word and PowerPoint in the folders below (desktop consent required)"); onCheckedChanged: { if (!sharing.applyingState) { sharing.edited = true; if (checked) real.checked = true } } }
        CindroCheckBox { id: uploads; objectName: "sharing_uploads"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Upload files from these folders in the shared Chrome profile"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
        CindroCheckBox { id: downloads; objectName: "sharing_downloads"; Layout.fillWidth: true; Layout.minimumWidth: 0; wrapText: true; text: qsTr("Download bounded files into Chrome’s Cindro Downloads folder"); onCheckedChanged: if (!sharing.applyingState) sharing.edited = true }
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
        Btn { text: qsTr("Connect Chrome"); visible: !!sharing.local.extension_path
              onClicked: { bridge.copyToClipboard(sharing.local.extension_path); Qt.openUrlExternally("https://support.google.com/chrome_webstore/answer/2664769") } }
        Btn { text: qsTr("Open extension folder"); visible: !!sharing.local.extension_path
              onClicked: Qt.openUrlExternally(bridge.folderUrl(sharing.local.extension_path)) }
    }
    Text {
        visible: !!sharing.local.extension_path
        Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.mut
        text: qsTr("In your chosen Chrome profile, open chrome://extensions, enable Developer mode, choose Load unpacked and paste the copied extension folder. Open Cindro Paired Chrome from the toolbar and choose Connect this profile. Reload the extension there after an upgrade. Chrome requires you to confirm its permissions.")
    }
    Text { visible: sharing.message.length > 0; Layout.fillWidth: true; text: sharing.message; textFormat: Text.PlainText; wrapMode: Text.WordWrap; color: Tokens.mut }
    Text { visible: sharing.validationError.length > 0; Layout.fillWidth: true; text: sharing.validationError; wrapMode: Text.Wrap; color: Tokens.amber }
    Text { Layout.fillWidth: true; wrapMode: Text.WordWrap; color: Tokens.faint
           text: qsTr("Changing capabilities or bots ends active control sessions. Desktop and Chrome control still require local consent and Cindro’s action approvals. Start Cindro at sign-in using your existing startup preference.") }
}
