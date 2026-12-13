import QtQuick
import QtQuick.Layouts
import QtQuick.Dialogs
import CindroSidebar

// Settings → Devices → Coding agents (and the first-run setup's optional step):
// per laptop, Claude Code / Codex / Cursor with installed + version, signed in,
// and Install / Sign in (docs/CODING_WORKERS.md › Installing a CLI from
// Settings). The rows come from coding.agents. No dead ends: every ONLINE
// laptop's rows get working buttons. On a Linux laptop with the local
// `cindro-coding-provider` helper, this laptop installs through it
// (Bridge.runCodingProvider, progress lines stream into the row); everything
// else goes through Core (coding.install / coding.login), whose progress comes
// back as coding.install events. On Windows, this PC's coding sharing lives in
// the Windows engine (WindowsSharing's bridge call), so when it is off the
// page offers "Let bots code on this PC" with the folders and bots inline.
ColumnLayout {
    id: ca
    property bool demo: false
    // Tests set this to check the Windows layout on any machine.
    property string platformOs: Qt.platform.os
    readonly property bool windows: platformOs === "windows"
    spacing: 10

    property var devices: []
    property bool loaded: false
    property string loadError: ""
    property string providerPath: ""
    // "action:agent" -> {state: running|done|failed, line}
    property var runs: ({})
    // "device:agent" -> coding.install event (an install started through Core)
    property var remoteInstalls: ({})

    readonly property var agentNames: [["claude_code", "Claude Code"], ["codex", "Codex"], ["cursor", "Cursor"]]
    readonly property string thisId: bridge.thisDeviceId()
    readonly property string thisHost: String(bridge.thisHostName() || "").toLowerCase()

    function isLocal(d) {
        if (ca.demo) return d.device_id === "d1"
        // On Windows the shared PC is the engine's provider, not this app's pairing.
        if (ca.windows) return ca.win.device_id ? d.device_id === ca.win.device_id : String(d.name || "").toLowerCase() === thisHost
        if (thisId.length) return d.device_id === thisId
        var laptops = shown.filter(function (x) { return !x.placeholder })
        return laptops.length === 1 || String(d.name || "").toLowerCase() === thisHost
    }
    // coding.agents, or — when no laptop reports yet and the local Linux helper
    // is here — this laptop with all three agents unknown, so Install still
    // works before the provider registers.
    readonly property var shown: {
        var src = ca.demo ? [
            { device_id: "d1", name: "Victus laptop", online: true, agents: [
                { agent: "claude_code", label: "Claude Code", installed: true, version: "2.1.4", signed_in: true },
                { agent: "codex", label: "Codex", installed: true, version: "0.48.0", signed_in: false },
                { agent: "cursor", label: "Cursor", installed: false, signed_in: false }] },
            { device_id: "d3", name: "Office PC", online: false, agents: [
                { agent: "claude_code", label: "Claude Code", installed: true, version: "2.0.9", signed_in: true }] }]
            : ca.devices
        if (src.length || !ca.localHelper) return src
        return [{ device_id: "", name: qsTr("This laptop"), online: true, placeholder: true,
                  agents: ca.agentNames.map(function (a) { return { agent: a[0], label: a[1], unknown: true } }) }]
    }

    // The local Linux helper (`cindro-coding-provider`); never on Windows.
    readonly property bool localHelper: !ca.windows && (ca.demo || ca.providerPath.length > 0)
    function load() {
        ca.providerPath = ca.demo ? "/usr/bin/cindro-coding-provider" : ca.windows ? "" : bridge.codingProviderPath()
        if (!ca.demo && bridge.connected) bridge.jobsCall("coding.agents", { "_tag": "coding-agents" })
    }
    // Install / Sign in on any online laptop through Core. The row shows
    // "running" at once; coding.install events (or the RPC's error) follow.
    function remoteRun(action, deviceId, agent) {
        if (ca.demo) return
        ca.setRemote(deviceId, agent, { action: action, state: "running" })
        bridge.jobsCall(action === "login" ? "coding.login" : "coding.install",
                        { "device_id": deviceId, "agent": agent, "_tag": "coding-setup:" + deviceId + ":" + agent })
    }
    function setRemote(deviceId, agent, data) {
        var m = Object.assign({}, ca.remoteInstalls)
        var key = deviceId + ":" + agent
        // A failure keeps the action it belongs to (install or sign-in).
        m[key] = Object.assign({ action: (m[key] || {}).action || "install" }, data)
        ca.remoteInstalls = m
    }
    function run(action, agent) {
        if (ca.demo) return
        var key = action + ":" + agent
        var m = Object.assign({}, ca.runs)
        m[key] = { state: "running", line: "" }
        ca.runs = m
        if (!bridge.runCodingProvider(action, agent) && !bridge.codingProviderRunning(action, agent)) {
            // codingProviderFinished already said why (no provider); keep its message
            if (ca.runs[key] && ca.runs[key].state === "running") {
                var m2 = Object.assign({}, ca.runs)
                m2[key] = { state: "failed", line: qsTr("Couldn't start cindro-coding-provider.") }
                ca.runs = m2
            }
        }
    }
    function setRun(action, agent, patch) {
        var key = action + ":" + agent
        var m = Object.assign({}, ca.runs)
        m[key] = Object.assign({}, m[key] || { state: "running", line: "" }, patch)
        ca.runs = m
    }
    // ---- Linux: this laptop's own sharing (folders + on/off), through the
    // local `cindro-coding-provider` (the Windows edition uses WindowsSharing).
    readonly property bool localSharing: !ca.windows && (ca.demo || (bridge.codingLocalSharing() && ca.providerPath.length > 0))
    property var local: ca.demo ? ({ paired: true, name: "Victus laptop", enabled: true,
                                     folders: ["/home/me/src/cindro", "/home/me/src/voidcraft"] }) : null
    property string localError: ""
    property bool localBusy: false
    function loadLocal() {
        if (ca.demo || !ca.localSharing) return
        bridge.codingProviderCommand(["status", "--json"])
    }
    function localCmd(args) {
        if (ca.demo) return
        ca.localError = ""
        ca.localBusy = bridge.codingProviderCommand(args)
        if (!ca.localBusy) ca.localError = qsTr("Couldn't run cindro-coding-provider.")
    }
    // ---- Windows: this PC's coding sharing, through the same Windows engine
    // setup call as WindowsSharing (Settings → Share this computer).
    property var win: ({})
    property bool winBusy: false
    property bool winOpen: false
    property bool winEdited: false
    property string winMessage: ""
    property var winFolders: []
    property var winBots: []
    readonly property bool winLent: ca.win.coding === true
    readonly property var winCoreBots: (ca.win.core || {}).bots || []
    function loadWin() {
        if (ca.demo || !ca.windows) return
        bridge.windowsProviderSetup({})
    }
    function winAddFolder(path) {
        if (!path || ca.winFolders.indexOf(path) >= 0) return
        ca.winFolders = ca.winFolders.concat([path])
        ca.winEdited = true
    }
    function winSetBot(id, on) {
        var rest = ca.winBots.filter(function (b) { return b !== id })
        ca.winBots = on ? rest.concat([id]) : rest
        ca.winEdited = true
    }
    // The engine wants the whole sharing choice: keep what this PC already
    // shares, and when sharing was off, share only coding.
    function winSave(coding) {
        if (ca.demo) return
        var s = ca.win, keep = s.enabled === true
        ca.winBusy = true
        ca.winMessage = ""
        bridge.windowsProviderSetup({
            enabled: coding || keep,
            inventory: keep && s.inventory === true, real: keep && s.real === true,
            origins: keep ? (s.origins || []) : [], chrome_access: keep ? (s.chrome_access || "sites") : "sites",
            files: keep && s.files === true, office: keep && s.office === true,
            uploads: keep && s.uploads === true, downloads: keep && s.downloads === true,
            terminal: keep && s.terminal === true, terminal_elevation: keep && s.terminal_elevation === true,
            directories: ca.winFolders, bots: ca.winBots, coding: coding })
    }
    Component.onCompleted: { load(); loadLocal(); loadWin() }
    Connections {
        target: bridge
        function onConnectedChanged() { if (bridge.connected) ca.load() }
        function onJobsResult(method, result, error) {
            var tag = result ? String(result._tag || "") : ""
            if ((method === "coding.install" || method === "coding.login") && tag.indexOf("coding-setup:") === 0) {
                // A refusal shows on the row; so does an approval Core waits for
                // (in case its event raced this reply). Progress comes as events.
                var parts = tag.split(":")
                var act = method === "coding.login" ? "login" : "install"
                if (error) ca.setRemote(parts[1], parts[2], { action: act, state: "failed", message: "" + error })
                else if (result.approval_id) ca.setRemote(parts[1], parts[2], { action: act, state: "running",
                    approval_id: result.approval_id, message: qsTr("Waiting for your OK.") })
                return
            }
            if (method !== "coding.agents" || !result || result._tag !== "coding-agents") return
            ca.loaded = true
            ca.loadError = error ? "" + error : ""
            if (!error) ca.devices = result.devices || []
        }
        function onCodingChanged(deviceId) { ca.load() }
        function onCodingInstall(data) {
            var m = Object.assign({}, ca.remoteInstalls)
            m[(data.device_id || "") + ":" + (data.agent || "")] = data
            ca.remoteInstalls = m
            if (data.state === "done" || data.state === "failed") ca.load()
        }
        function onWindowsProviderSetupResult(status, error) {
            if (!ca.windows) return
            var saving = ca.winBusy
            ca.winBusy = false
            ca.winMessage = error ? "" + error : ""
            if (!status || !Object.keys(status).length) return
            ca.win = status
            if (saving && !error) { ca.winOpen = false; ca.winEdited = false }
            if (!ca.winEdited) {
                ca.winFolders = status.directories || []
                // Default to the bots this PC is already shared with, else the first bot.
                var bots = status.bots || []
                var core = (status.core || {}).bots || []
                ca.winBots = bots.length ? bots : core.length ? [core[0].id] : []
            }
            if (saving) ca.load()
        }
        function onCodingProviderLine(action, agent, line) { ca.setRun(action, agent, { line: line }) }
        function onCodingProviderResult(command, ok, output) {
            if (command === "status") {
                var i = output.indexOf("{")
                try { if (ok && i >= 0) { ca.local = JSON.parse(output.slice(i)); return } } catch (e) {}
                ca.localError = output.split("\n").pop() || qsTr("Couldn't read this laptop's coding sharing.")
                return
            }
            ca.localBusy = false
            if (!ok) ca.localError = output.split("\n").pop() || qsTr("That didn't work.")
            ca.loadLocal()
        }
        function onCodingProviderFinished(action, agent, ok, message) {
            ca.setRun(action, agent, { state: ok ? "done" : "failed", line: ok ? "" : message })
        }
    }

    Text {
        Layout.fillWidth: true
        wrapMode: Text.Wrap
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
        text: qsTr("Bots can start Claude Code, Codex or Cursor on your computer as a job and stream it into Cindro. They never run on the server.")
    }
    // Windows: this PC. Off → one row with one button; the folders and bots
    // open right here. On → where the agents may work, and a way to change it.
    Rectangle {
        Layout.fillWidth: true
        visible: ca.windows && !ca.demo
        implicitHeight: winCol.implicitHeight + 28
        radius: 14
        color: Tokens.s1
        border.width: 1
        border.color: Tokens.line
        ColumnLayout {
            id: winCol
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
                    Text { text: ca.winLent ? qsTr("Bots can code on this PC") : qsTr("Let bots code on this PC")
                           color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                    Text {
                        Layout.fillWidth: true
                        wrapMode: Text.Wrap
                        color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                        text: !Object.keys(ca.win).length ? qsTr("Checking…")
                            : ca.win.coding_available === false ? qsTr("This Cindro has no coding agents yet. Update Cindro to get them.")
                            : ca.win.other_core || ca.win.damaged ? qsTr("This PC's sharing needs a reset first: Settings → Share this computer → Reset sharing.")
                            : ca.winLent ? qsTr("In %1").arg((ca.win.directories || []).join(", "))
                            : qsTr("Claude Code, Codex and Cursor run here, only in folders you choose.")
                    }
                }
                Btn {
                    objectName: "codingWinSetup"
                    visible: !ca.winOpen && ca.win.coding_available === true && !ca.win.other_core && !ca.win.damaged
                    small: true
                    variant: ca.winLent ? "" : "pri"
                    icon: ca.winLent ? "" : "plus"
                    text: ca.winLent ? qsTr("Change") : qsTr("Set up")
                    enabledBtn: !ca.winBusy
                    onClicked: { ca.winOpen = true; ca.winEdited = false; ca.winFolders = ca.win.directories || [] }
                }
            }
            ColumnLayout {
                objectName: "codingWinPanel"
                Layout.fillWidth: true
                visible: ca.winOpen
                spacing: 8
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap
                       text: qsTr("Folders the agents may work in (any repo inside one is fine)")
                       color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12 }
                Repeater {
                    model: ca.winFolders
                    delegate: RowLayout {
                        required property string modelData
                        Layout.fillWidth: true
                        spacing: 8
                        Text { Layout.fillWidth: true; text: modelData; elide: Text.ElideMiddle; textFormat: Text.PlainText
                               color: Tokens.fg; font.family: Theme.fontMono; font.pixelSize: 12 }
                        Btn { small: true; icon: "x"; text: qsTr("Remove"); enabledBtn: !ca.winBusy
                              onClicked: { ca.winFolders = ca.winFolders.filter(function (f) { return f !== modelData }); ca.winEdited = true } }
                    }
                }
                Btn { small: true; icon: "plus"; text: qsTr("Add a folder"); enabledBtn: !ca.winBusy
                      onClicked: winFolderPicker.open() }
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; visible: ca.winCoreBots.length > 0
                       text: qsTr("Bots that may use them"); color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12 }
                Repeater {
                    model: ca.winCoreBots
                    delegate: CindroCheckBox {
                        required property var modelData
                        Layout.fillWidth: true; wrapText: true
                        text: modelData.name || modelData.id
                        checked: ca.winBots.indexOf(modelData.id) >= 0
                        onToggled: ca.winSetBot(modelData.id, checked)
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    Btn {
                        objectName: "codingWinTurnOn"
                        small: true
                        variant: "pri"
                        text: ca.winBusy ? qsTr("Saving…") : ca.winLent ? qsTr("Save") : qsTr("Turn on")
                        enabledBtn: !ca.winBusy && ca.winFolders.length > 0 && ca.winBots.length > 0
                        onClicked: ca.winSave(true)
                    }
                    Btn { small: true; visible: ca.winLent; text: qsTr("Turn off"); enabledBtn: !ca.winBusy
                          onClicked: ca.winSave(false) }
                    Btn { small: true; variant: "ghost"; text: qsTr("Cancel"); enabledBtn: !ca.winBusy
                          onClicked: { ca.winOpen = false; ca.winEdited = false; ca.winFolders = ca.win.directories || [] } }
                    Item { Layout.fillWidth: true }
                }
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap
                       visible: ca.winFolders.length === 0 || (ca.winCoreBots.length > 0 && ca.winBots.length === 0)
                       text: ca.winFolders.length === 0 ? qsTr("Add a folder first.") : qsTr("Pick at least one bot.")
                       color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12 }
            }
            Text { Layout.fillWidth: true; wrapMode: Text.Wrap; visible: ca.winMessage.length > 0; text: ca.winMessage
                   textFormat: Text.PlainText; color: Tokens.red; font.family: Theme.fontSans; font.pixelSize: 12 }
        }
    }
    FolderDialog {
        id: winFolderPicker
        title: qsTr("Choose a folder coding agents may work in")
        onAccepted: ca.winAddFolder(bridge.localPath(selectedFolder.toString()))
    }
    Text {
        Layout.fillWidth: true
        visible: ca.loaded && !ca.windows && ca.shown.length === 0 && ca.loadError.length === 0
        wrapMode: Text.Wrap
        color: Tokens.faint
        font.family: Theme.fontSans
        font.pixelSize: 12
        text: qsTr("No computer shares coding agents yet.")
    }
    Text {
        Layout.fillWidth: true
        visible: ca.loadError.length > 0
        wrapMode: Text.Wrap
        color: Tokens.faint
        font.family: Theme.fontSans
        font.pixelSize: 12
        text: qsTr("Couldn't read the laptops' coding agents: %1").arg(ca.loadError)
    }

    // Coding on this laptop: on/off and the folders agents may work in.
    Rectangle {
        Layout.fillWidth: true
        visible: ca.localSharing
        implicitHeight: shareCol.implicitHeight + 28
        radius: 14
        color: Tokens.s1
        border.width: 1
        border.color: Tokens.line
        ColumnLayout {
            id: shareCol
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
                    Text { text: qsTr("Coding on this laptop"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                    Text {
                        Layout.fillWidth: true
                        wrapMode: Text.Wrap
                        color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                        text: !ca.local ? qsTr("Checking…")
                            : ca.local.paired ? qsTr("Paired with Cindro as %1").arg(ca.local.name || qsTr("this laptop"))
                            : qsTr("Not connected to Cindro yet.")
                    }
                }
                CindroSwitch {
                    objectName: "codingSharingSwitch"
                    enabled: !!ca.local && !ca.localBusy
                    checked: !!ca.local && ca.local.enabled !== false
                    onToggled: ca.localCmd(["sharing", checked ? "on" : "off"])
                }
            }
            Text {
                Layout.fillWidth: true
                wrapMode: Text.Wrap
                color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
                text: qsTr("Agents only work inside these folders (any repo inside one is fine).")
            }
            Repeater {
                model: ca.local ? (ca.local.folders || []) : []
                delegate: RowLayout {
                    required property string modelData
                    Layout.fillWidth: true
                    spacing: 8
                    Text { Layout.fillWidth: true; text: modelData; elide: Text.ElideMiddle
                           color: Tokens.fg; font.family: Theme.fontMono; font.pixelSize: 12 }
                    Btn { small: true; icon: "x"; text: qsTr("Remove"); enabledBtn: !ca.localBusy
                          onClicked: ca.localCmd(["folders", "remove", modelData]) }
                }
            }
            Text {
                visible: !!ca.local && (ca.local.folders || []).length === 0
                text: qsTr("No folders shared yet, so bots can't code here.")
                color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12
            }
            Text {
                Layout.fillWidth: true
                visible: ca.localError.length > 0
                wrapMode: Text.Wrap
                text: ca.localError
                color: Tokens.red; font.family: Theme.fontSans; font.pixelSize: 12
            }
            Btn {
                small: true
                icon: "plus"
                text: qsTr("Share a folder")
                enabledBtn: !!ca.local && !ca.localBusy
                onClicked: codingFolderPicker.open()
            }
        }
    }
    FolderDialog {
        id: codingFolderPicker
        title: qsTr("Choose a folder coding agents may work in")
        onAccepted: ca.localCmd(["folders", "add", bridge.localPath(selectedFolder.toString())])
    }

    Repeater {
        model: ca.shown
        delegate: Rectangle {
            id: dev
            required property var modelData
            readonly property bool local: ca.isLocal(modelData)
            Layout.fillWidth: true
            implicitHeight: devCol.implicitHeight
            radius: 14
            color: Tokens.s1
            border.width: 1
            border.color: Tokens.line
            ColumnLayout {
                id: devCol
                width: parent.width
                spacing: 0
                RowLayout {
                    Layout.fillWidth: true
                    Layout.margins: 14
                    Layout.bottomMargin: 8
                    spacing: 8
                    Icon { name: "laptop"; size: 15; color: dev.modelData.online ? Tokens.fg : Tokens.faint }
                    Text { text: dev.modelData.name || qsTr("Laptop"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                    Text { visible: dev.local; text: ca.windows ? qsTr("this PC") : qsTr("this laptop"); color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                    Item { Layout.fillWidth: true }
                    LiveDot { visible: !dev.modelData.placeholder; live: !!dev.modelData.online; color: Tokens.green }
                    Text { visible: !dev.modelData.placeholder; text: dev.modelData.online ? qsTr("Online") : qsTr("Offline")
                           color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                }
                Text {
                    Layout.fillWidth: true
                    Layout.leftMargin: 14; Layout.rightMargin: 14; Layout.bottomMargin: 8
                    visible: !dev.modelData.placeholder && !dev.modelData.online
                    wrapMode: Text.Wrap
                    text: qsTr("Offline — turn on Cindro on %1").arg(dev.modelData.name || qsTr("that computer"))
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
                }
                Repeater {
                    model: dev.modelData.agents || []
                    delegate: Item {
                        id: ag
                        required property var modelData
                        readonly property string name: modelData.agent || ""
                        readonly property var installRun: ca.runs["install:" + name] || null
                        readonly property var loginRun: ca.runs["login:" + name] || null
                        readonly property var liveRun: installRun && installRun.state !== "done" ? installRun
                                                     : loginRun && loginRun.state !== "done" ? loginRun : null
                        readonly property var remote: ca.remoteInstalls[(dev.modelData.device_id || "") + ":" + name] || null
                        readonly property bool installed: modelData.installed === true || (installRun && installRun.state === "done")
                        readonly property bool running: (liveRun && liveRun.state === "running") || (remote && remote.state === "running")
                        // This Linux laptop with the local helper installs itself; any
                        // other online laptop (and this PC on Windows) goes through Core.
                        readonly property bool viaHelper: dev.local && ca.localHelper
                        readonly property string deviceId: dev.modelData.device_id || ""
                        readonly property bool viaCore: !viaHelper && !dev.modelData.placeholder && dev.modelData.online === true
                                                        && deviceId.length > 0
                        readonly property bool canAct: viaHelper || viaCore
                        readonly property bool remoteLogin: !!remote && remote.action === "login"
                        readonly property string progress: liveRun ? (liveRun.line || (liveRun.state === "running"
                                                                     ? (liveRun === installRun ? qsTr("Installing…") : qsTr("Opening sign-in…")) : ""))
                                                         : !remote ? ""
                                                         : remote.state === "running" ? (remote.message || (remoteLogin ? qsTr("Opening sign-in…") : qsTr("Installing…")))
                                                         : remote.state === "failed" ? (remote.message || qsTr("That didn't work. Try again."))
                                                         : remoteLogin ? (dev.local ? qsTr("Finish signing in in the window that opened.")
                                                                                    : qsTr("Finish signing in on %1.").arg(dev.modelData.name || qsTr("that computer")))
                                                         : ""
                        // Policy wants the user's OK first: that card, right here.
                        readonly property var approval: remote && remote.state === "running" && remote.approval_id
                            ? ((bridge.pendingApprovals || []).filter(function (a) { return a.id === remote.approval_id })[0] || null)
                            : null
                        function act(action) {
                            if (viaHelper) ca.run(action, name)
                            else ca.remoteRun(action, deviceId, name)
                        }
                        Layout.fillWidth: true
                        implicitHeight: agCol.implicitHeight + 18
                        Rectangle { anchors.top: parent.top; anchors.left: parent.left; anchors.right: parent.right
                                    anchors.leftMargin: 14; anchors.rightMargin: 14; height: 1; color: Tokens.line }
                        ColumnLayout {
                            id: agCol
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.leftMargin: 14
                            anchors.rightMargin: 14
                            spacing: 4
                            RowLayout {
                                Layout.fillWidth: true
                                spacing: 10
                                Rectangle {
                                    width: 24; height: 24; radius: 7; color: "#000000"
                                    border.width: Tokens.light ? 1 : 0; border.color: Tokens.line
                                    Icon { anchors.centerIn: parent; name: "term"; size: 13; color: "#e8a26a" }
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 1
                                    Text { text: ag.modelData.label || ag.name; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13 }
                                    Text {
                                        Layout.fillWidth: true
                                        text: ag.modelData.unknown && !ag.installed ? qsTr("Not checked yet")
                                            : ag.installed ? (ag.modelData.version ? qsTr("Installed · %1").arg(ag.modelData.version) : qsTr("Installed"))
                                            : qsTr("Not installed")
                                        color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; elide: Text.ElideRight
                                    }
                                }
                                Chip {
                                    visible: ag.installed && !ag.modelData.unknown
                                    text: ag.modelData.signed_in ? qsTr("Signed in") : qsTr("Not signed in")
                                    kind: ag.modelData.signed_in ? "ok" : "warn"
                                }
                                Btn {
                                    objectName: "codingInstall_" + ag.deviceId + "_" + ag.name
                                    visible: ag.canAct && !ag.installed
                                    small: true
                                    icon: "plus"
                                    text: ag.running && !ag.remoteLogin && !(ag.liveRun && ag.liveRun === ag.loginRun) ? qsTr("Installing…") : qsTr("Install")
                                    enabledBtn: !ag.running
                                    onClicked: ag.act("install")
                                }
                                Btn {
                                    objectName: "codingLogin_" + ag.deviceId + "_" + ag.name
                                    visible: ag.canAct && ag.installed && ag.modelData.signed_in !== true
                                    small: true
                                    icon: "key"
                                    text: qsTr("Sign in")
                                    enabledBtn: !ag.running
                                    onClicked: ag.act("login")
                                }
                            }
                            Text {
                                Layout.fillWidth: true
                                Layout.leftMargin: 34
                                visible: text.length > 0
                                text: ag.progress
                                color: (ag.liveRun && ag.liveRun.state === "failed") || (ag.remote && ag.remote.state === "failed") ? Tokens.red : Tokens.mut
                                font.family: Theme.fontMono
                                font.pixelSize: 11
                                elide: Text.ElideRight
                            }
                            Loader {
                                Layout.fillWidth: true
                                Layout.leftMargin: 34
                                active: !!ag.approval
                                visible: active
                                sourceComponent: ApprovalCard {
                                    objectName: "codingApproval_" + ag.deviceId + "_" + ag.name
                                    ask: ag.approval || ({})
                                    compact: true
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
