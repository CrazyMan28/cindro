import QtQuick
import QtQuick.Layouts
import QtQuick.Dialogs
import CindroSidebar
import "SharingSettings.js" as Sharing

// Windows: "Let bots code on this PC", inside Settings → Coding agents and the
// in-chat coding card. This PC's coding lives in the Windows engine, set
// through the same setup call as WindowsSharing, so it is one row here with
// the folders and bots right under it: no trip to another page. Every state
// has a button: an engine without coding agents offers the update, sharing
// that belongs to another Core (or is damaged) offers the reset, and no bot
// yet offers to create one.
Rectangle {
    id: ws
    signal changed()                 // saved: the list re-reads coding.agents
    property var status: ({})        // the engine's sharing status
    readonly property bool loaded: Object.keys(ws.status).length > 0
    readonly property string deviceId: ws.status.device_id || ""
    readonly property bool lent: ws.status.coding === true
    readonly property bool available: Sharing.codingAvailable(ws.status)
    readonly property bool broken: ws.status.other_core === true || ws.status.damaged === true
    readonly property var coreBots: (ws.status.core || {}).bots || []
    property bool open: false
    property bool busy: false
    property bool edited: false
    property string message: ""
    // The first status call failed (e.g. this Windows app isn't paired yet, in
    // the first-run setup): there is nothing to set up here, so the row hides.
    property bool loadFailed: false
    property bool showAll: false
    // Bots picked here get the whole PC as it is shared, not only coding.
    readonly property bool sharesMore: ws.status.enabled === true &&
        (ws.status.inventory === true || ws.status.real === true || ws.status.files === true || ws.status.office === true ||
         ws.status.uploads === true || ws.status.downloads === true || ws.status.terminal === true ||
         (ws.status.origins || []).length > 0 || (ws.status.chrome_access || "sites") !== "sites")
    property var folders: []
    property var bots: []
    // The save in flight, and whether it was sent again (see onWindowsProviderSetupResult).
    property var pending: null
    property bool resent: false
    // Update Cindro: "" | checking | behind | current | applying | failed
    property string update: ""

    Layout.fillWidth: true
    visible: ws.loaded || !ws.loadFailed
    implicitHeight: col.implicitHeight + 28
    radius: 14
    color: Tokens.s1
    border.width: 1
    border.color: Tokens.line

    function load() { bridge.windowsProviderSetup({}) }
    function addFolder(path) {
        if (!path || ws.folders.indexOf(path) >= 0) return
        ws.folders = ws.folders.concat([path])
        ws.edited = true
    }
    function setBot(id, on) {
        var rest = ws.bots.filter(function (b) { return b !== id })
        ws.bots = on ? rest.concat([id]) : rest
        ws.edited = true
    }
    function openPanel() {
        ws.open = true
        ws.edited = false
        ws.folders = (ws.status.directories || []).slice()
        // Only the bots Core says may use this PC now: none for a new PC.
        ws.bots = Sharing.selectedBots(ws.status)
    }
    function send(settings) {
        ws.pending = settings
        ws.busy = true
        ws.message = ""
        bridge.windowsProviderSetup(settings)
    }
    // Turn on keeps everything else this PC already shares. When sharing was
    // off, it shares only coding. Turn off keeps the rest, and stops sharing
    // altogether when coding was the only thing shared.
    function save(coding) {
        var keep = ws.status.enabled === true
        var o = { coding: coding, directories: ws.folders, bots: ws.bots }
        if (!keep) {
            o.inventory = false; o.real = false; o.files = false; o.office = false; o.uploads = false
            o.downloads = false; o.terminal = false; o.terminal_elevation = false
            o.origins = []; o.chrome_access = "sites"
        }
        var s = Sharing.sharingSettings(ws.status, o)
        var others = s.inventory || s.real || s.files || s.office || s.uploads || s.downloads || s.terminal ||
                     s.origins.length > 0 || s.chrome_access !== "sites"
        s.enabled = coding || (keep && others)
        ws.send(s)
    }
    function reset() { ws.busy = true; ws.message = ""; ws.pending = null; bridge.windowsProviderSetup({ reset: true }) }
    function openBots() {
        var p = ws.parent
        while (p && p.go === undefined) p = p.parent
        if (p) p.go("bots")
    }
    function updateCindro() {
        if (ws.update === "behind") { ws.update = "applying"; bridge.applyUpdate() }
        else { ws.update = "checking"; bridge.checkForUpdates() }
    }
    // Does this status show the save that is in flight?
    function saved(s) {
        var p = ws.pending
        return !!p && (s.coding === true) === (p.coding === true) && (s.enabled === true) === (p.enabled === true) &&
               (s.directories || []).length === p.directories.filter(function (d, i, a) { return a.indexOf(d) === i }).length
    }

    Component.onCompleted: load()
    Connections {
        target: bridge
        function onWindowsProviderSetupResult(status, error) {
            var mine = ws.busy
            if (mine && !error && status && Object.keys(status).length && ws.pending && !ws.saved(status) && !ws.resent) {
                // WindowsSharing's refresh finished first, and the bridge
                // dropped this save while that ran: send it again.
                ws.status = status
                ws.resent = true
                bridge.windowsProviderSetup(ws.pending)
                return
            }
            ws.busy = false
            ws.resent = false
            ws.message = error ? "" + error : ""
            if (!status || !Object.keys(status).length) {
                if (!mine && !ws.loaded && error) ws.loadFailed = true
                return
            }
            ws.loadFailed = false
            ws.status = status
            if (mine && !error) {
                ws.open = false
                ws.edited = false
                ws.pending = null
                ws.changed()
            }
            if (!ws.edited) { ws.folders = (status.directories || []).slice(); ws.bots = Sharing.selectedBots(status) }
        }
        function onUpdateChecked(current, latest, behind, version, reason) {
            if (ws.update === "checking") ws.update = behind ? "behind" : reason ? "failed" : "current"
        }
        function onUpdateApplied(updated, to, reason) {
            if (ws.update === "applying") ws.update = updated ? "current" : "failed"
        }
    }

    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: 14
        spacing: 8
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Icon { name: "laptop"; size: 15; color: Tokens.fg }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 1
                Text { text: ws.lent ? qsTr("Bots can code on this PC") : qsTr("Let bots code on this PC")
                       color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                Text {
                    Layout.fillWidth: true
                    wrapMode: Text.Wrap
                    textFormat: Text.PlainText
                    color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                    text: !ws.loaded ? qsTr("Checking…")
                        : !ws.available ? (ws.update === "current" ? qsTr("No update yet. Check again later.")
                                          : ws.update === "failed" ? qsTr("Couldn't update Cindro. Try again.")
                                          : qsTr("Coding agents need a newer Cindro on this PC."))
                        : ws.status.other_core === true ? qsTr("This PC is shared with another Cindro. Reset its sharing to use it here.")
                        : ws.status.damaged === true ? qsTr("This PC's sharing setup is broken. Reset it to start over.")
                        : ws.lent ? qsTr("In %1").arg((ws.status.directories || []).join(", "))
                        : qsTr("Claude Code, Codex and Cursor run here, only in folders you choose.")
                }
            }
            Btn {
                objectName: "codingWinSetup"
                visible: ws.loaded && !ws.open && ws.available && !ws.broken
                small: true
                variant: ws.lent ? "" : "pri"
                icon: ws.lent ? "" : "plus"
                text: ws.lent ? qsTr("Change") : qsTr("Set up")
                enabledBtn: !ws.busy
                onClicked: ws.openPanel()
            }
            Btn {
                objectName: "codingWinUpdate"
                visible: ws.loaded && !ws.available
                small: true
                variant: "pri"
                text: ws.update === "checking" ? qsTr("Checking…") : ws.update === "applying" ? qsTr("Updating…")
                    : ws.update === "behind" ? qsTr("Install update") : ws.update === "current" ? qsTr("Check again")
                    : qsTr("Update Cindro")
                enabledBtn: ws.update !== "checking" && ws.update !== "applying"
                onClicked: ws.updateCindro()
            }
            Btn {
                objectName: "codingWinReset"
                visible: ws.loaded && ws.available && ws.broken
                small: true
                text: ws.busy ? qsTr("Resetting…") : qsTr("Reset sharing")
                enabledBtn: !ws.busy
                onClicked: ws.reset()
            }
        }
        ColumnLayout {
            objectName: "codingWinPanel"
            Layout.fillWidth: true
            visible: ws.open
            spacing: 8
            Text { Layout.fillWidth: true; wrapMode: Text.Wrap; text: qsTr("Folders you share with bots")
                   color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12 }
            Repeater {
                model: ws.folders
                delegate: RowLayout {
                    required property string modelData
                    Layout.fillWidth: true
                    spacing: 8
                    Text { Layout.fillWidth: true; text: modelData; elide: Text.ElideMiddle; textFormat: Text.PlainText
                           color: Tokens.fg; font.family: Theme.fontMono; font.pixelSize: 12 }
                    Btn { small: true; icon: "x"; text: qsTr("Remove"); enabledBtn: !ws.busy
                          onClicked: { ws.folders = ws.folders.filter(function (f) { return f !== modelData }); ws.edited = true } }
                }
            }
            Btn { small: true; icon: "plus"; text: qsTr("Add a folder"); enabledBtn: !ws.busy
                  onClicked: folderPicker.open() }
            Text { Layout.fillWidth: true; wrapMode: Text.Wrap; text: qsTr("Bots that can use this PC")
                   color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12 }
            // Honest about the scope: Windows shares one set of bots and
            // folders for everything this PC shares.
            RowLayout {
                Layout.fillWidth: true
                visible: ws.sharesMore
                spacing: 8
                Text { objectName: "codingWinScope"; Layout.fillWidth: true; wrapMode: Text.Wrap
                       text: qsTr("These bots can use everything this PC shares, not only coding. These folders are shared for files and Office too.")
                       color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12 }
                Btn { objectName: "codingWinShareAll"; small: true; text: ws.showAll ? qsTr("Hide") : qsTr("See what's shared")
                      onClicked: ws.showAll = !ws.showAll }
            }
            Repeater {
                model: ws.coreBots
                delegate: CindroCheckBox {
                    required property var modelData
                    objectName: "codingWinBot_" + modelData.id
                    Layout.fillWidth: true; wrapText: true
                    text: modelData.name || modelData.id
                    checked: ws.bots.indexOf(modelData.id) >= 0
                    onToggled: ws.setBot(modelData.id, checked)
                }
            }
            RowLayout {
                Layout.fillWidth: true
                visible: ws.coreBots.length === 0
                spacing: 8
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; text: qsTr("You don't have a bot yet.")
                       color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12 }
                Btn { objectName: "codingWinCreateBot"; small: true; icon: "plus"; text: qsTr("Create a bot")
                      onClicked: ws.openBots() }
            }
            RowLayout {
                Layout.fillWidth: true
                spacing: 8
                Btn {
                    objectName: "codingWinTurnOn"
                    small: true
                    variant: "pri"
                    text: ws.busy ? qsTr("Saving…") : ws.lent ? qsTr("Save") : qsTr("Turn on")
                    enabledBtn: !ws.busy && ws.folders.length > 0 && ws.bots.length > 0
                    onClicked: ws.save(true)
                }
                Btn { objectName: "codingWinTurnOff"; small: true; visible: ws.lent; text: qsTr("Turn off")
                      enabledBtn: !ws.busy; onClicked: ws.save(false) }
                Btn { objectName: "codingWinCancel"; small: true; variant: "ghost"; text: qsTr("Cancel"); enabledBtn: !ws.busy
                      onClicked: { ws.open = false; ws.edited = false; ws.folders = (ws.status.directories || []).slice() } }
                Item { Layout.fillWidth: true }
            }
            Text { Layout.fillWidth: true; wrapMode: Text.Wrap
                   visible: ws.folders.length === 0 || (ws.coreBots.length > 0 && ws.bots.length === 0)
                   text: ws.folders.length === 0 ? qsTr("Add a folder first.") : qsTr("Pick at least one bot.")
                   color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12 }
        }
        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; visible: ws.message.length > 0; text: ws.message
               textFormat: Text.PlainText; color: Tokens.red; font.family: Theme.fontSans; font.pixelSize: 12 }
        // Everything this PC shares, right here (Settings → This computer's panel).
        Loader {
            Layout.fillWidth: true
            Layout.preferredHeight: item ? item.implicitHeight : 0
            active: ws.open && ws.showAll
            visible: active
            sourceComponent: WindowsSharing {}
        }
    }
    FolderDialog {
        id: folderPicker
        title: qsTr("Choose a folder bots may code in")
        onAccepted: ws.addFolder(bridge.localPath(selectedFolder.toString()))
    }
}
