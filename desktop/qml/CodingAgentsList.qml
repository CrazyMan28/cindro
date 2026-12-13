import QtQuick
import QtQuick.Layouts
import QtQuick.Dialogs
import CindroSidebar

// Settings → Devices → Coding agents, the first-run setup's optional step and
// the in-chat coding card (CodingSetupCard): per computer, Claude Code / Codex
// / Cursor with installed + version, signed in, and Install / Sign in
// (docs/CODING_WORKERS.md › Installing a CLI from Settings). The rows come
// from coding.agents. No dead ends, every state has a button:
//  - an online computer no bot may code on yet: pick the bots right there;
//  - an online, shared computer: Install / Sign in through Core (coding.install
//    / coding.login; progress comes back as coding.install events, a needed
//    approval shows on the row). This Linux laptop with the local
//    `cindro-coding-provider` helper installs through it instead;
//  - Windows: this PC's coding lives in the Windows engine (WindowsCodingSetup);
//  - Linux: this laptop's own sharing, folders and pairing (the helper);
//  - offline: one line saying to turn Cindro on there;
//  - failures: plain words and Try again, the laptop's own text behind Details.
ColumnLayout {
    id: ca
    property bool demo: false
    // Tests set this to check the Windows layout on any machine.
    property string platformOs: Qt.platform.os
    readonly property bool windows: platformOs === "windows"
    // The in-chat card shows one computer only ("" = all of them).
    property string onlyDevice: ""
    property bool compact: false
    spacing: 10

    property var devices: []
    property var bots: []
    property bool loaded: false
    property string loadError: ""
    property string providerPath: ""
    // "action:agent" -> {state: running|done|failed, line}
    property var runs: ({})
    // "device:agent" -> coding.install event (an install started through Core)
    property var remoteInstalls: ({})
    // Rows whose raw failure text is open: "device:agent" -> true
    property var details: ({})
    // "Let bots code on <name>": the share in flight
    property string shareDevice: ""
    property int sharePending: 0
    property string shareError: ""

    readonly property var agentNames: [["claude_code", "Claude Code"], ["codex", "Codex"], ["cursor", "Cursor"]]
    readonly property string thisId: bridge.thisDeviceId()
    readonly property string thisHost: String(bridge.thisHostName() || "").toLowerCase()
    readonly property string winId: winLoader.item ? winLoader.item.deviceId : ""

    function isLocal(d) {
        if (ca.demo) return d.device_id === "d1"
        // On Windows the shared PC is the engine's provider, not this app's pairing.
        if (ca.windows) return ca.winId ? d.device_id === ca.winId : String(d.name || "").toLowerCase() === thisHost
        if (thisId.length) return d.device_id === thisId
        var laptops = ca.devices.filter(function (x) { return !x.placeholder })
        return laptops.length === 1 || String(d.name || "").toLowerCase() === thisHost
    }
    // coding.agents, or — when no laptop reports yet and the local Linux helper
    // is here — this laptop with all three agents unknown, so Install still
    // works before the provider registers.
    readonly property var shown: {
        var src = ca.demo ? [
            { device_id: "d1", name: "Victus laptop", online: true, shared: true, agents: [
                { agent: "claude_code", label: "Claude Code", installed: true, version: "2.1.4", signed_in: true },
                { agent: "codex", label: "Codex", installed: true, version: "0.48.0", signed_in: false },
                { agent: "cursor", label: "Cursor", installed: false, signed_in: false }] },
            { device_id: "d3", name: "Office PC", online: false, agents: [
                { agent: "claude_code", label: "Claude Code", installed: true, version: "2.0.9", signed_in: true }] }]
            : ca.devices
        if (ca.onlyDevice.length)
            src = src.filter(function (d) { return d.device_id === ca.onlyDevice })
        if (src.length || !ca.localHelper || ca.onlyDevice.length) return src
        return [{ device_id: "", name: qsTr("This laptop"), online: true, placeholder: true,
                  agents: ca.agentNames.map(function (a) { return { agent: a[0], label: a[1], unknown: true } }) }]
    }

    // The local Linux helper (`cindro-coding-provider`); never on Windows.
    readonly property bool localHelper: !ca.windows && (ca.demo || ca.providerPath.length > 0)
    function load() {
        ca.providerPath = ca.demo ? "/usr/bin/cindro-coding-provider" : ca.windows ? "" : bridge.codingProviderPath()
        if (!ca.demo && bridge.connected) bridge.jobsCall("coding.agents", { "_tag": "coding-agents" })
    }
    function agentLabel(agent) {
        var a = ca.agentNames.filter(function (x) { return x[0] === agent })[0]
        return a ? a[1] : agent
    }
    function openBots() {
        var p = ca.parent
        while (p && p.go === undefined) p = p.parent
        if (p) p.go("bots")
    }
    // Install / Sign in on any online laptop through Core. The row shows
    // "running" at once; coding.install events (or the RPC's error) follow.
    function remoteRun(action, deviceId, agent) {
        if (ca.demo) return
        ca.setRemote(deviceId, agent, { action: action, state: "running", message: "" })
        bridge.jobsCall(action === "login" ? "coding.login" : "coding.install",
                        { "device_id": deviceId, "agent": agent, "_tag": "coding-setup:" + deviceId + ":" + agent })
    }
    function setRemote(deviceId, agent, data) {
        var m = Object.assign({}, ca.remoteInstalls)
        var key = deviceId + ":" + agent
        // A failure keeps the action it belongs to (install or sign-in).
        m[key] = Object.assign({ action: (m[key] || {}).action || "install" }, data, { at: Date.now() })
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
    // Let the picked bots code on a computer: lend its coding environment,
    // then grant each bot the device. The list re-reads once Core answered.
    function share(deviceId, botIds) {
        if (ca.demo || !botIds.length) return
        ca.shareDevice = deviceId
        ca.shareError = ""
        ca.sharePending = botIds.length
        bridge.lendSet(deviceId, { provider_environments: { coding: "on" } })
        for (var i = 0; i < botIds.length; ++i)
            bridge.policyCall("grants.set_agent", { agent: botIds[i], group: "device." + deviceId, mode: "y" })
    }
    // ---- Linux: this laptop's own sharing (folders, on/off, pairing), through
    // the local `cindro-coding-provider`.
    readonly property bool localSharing: !ca.windows && (ca.demo || (bridge.codingLocalSharing() && ca.providerPath.length > 0))
    property var local: ca.demo ? ({ paired: true, name: "Victus laptop", enabled: true,
                                     folders: ["/home/me/src/cindro", "/home/me/src/voidcraft"] }) : null
    property string localError: ""
    property bool localBusy: false
    property bool pairing: false
    function loadLocal() {
        if (ca.demo || !ca.localSharing) return
        bridge.codingProviderCommand(["status", "--json"])
    }
    function localCmd(args) {
        if (ca.demo) return
        ca.localError = ""
        ca.localBusy = bridge.codingProviderCommand(args)
        if (!ca.localBusy) ca.localError = qsTr("That didn't work. Try again.")
    }
    // Connect this laptop to Cindro: a one-time pairing code from Core, handed
    // to the helper's own `pair` command (nothing to type).
    function connectLocal() {
        if (ca.demo) return
        ca.localError = ""
        ca.pairing = true
        bridge.policyCall("mcp.provider.pair_start", {})
    }
    Component.onCompleted: { load(); loadLocal() }
    Timer {
        // Core gives up on a laptop call after 10 minutes; so does the row.
        interval: 30000; repeat: true; running: Object.keys(ca.remoteInstalls).length > 0
        onTriggered: {
            var m = Object.assign({}, ca.remoteInstalls), changed = false
            for (var k in m)
                if (m[k].state === "running" && Date.now() - (m[k].at || 0) > 11 * 60 * 1000) {
                    m[k] = Object.assign({}, m[k], { state: "failed", message: qsTr("The computer didn't answer.") })
                    changed = true
                }
            if (changed) ca.remoteInstalls = m
        }
    }
    Connections {
        target: bridge
        function onConnectedChanged() {
            // Whatever was running belongs to the old connection.
            ca.remoteInstalls = ({})
            if (bridge.connected) ca.load()
        }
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
            if (!error) { ca.devices = result.devices || []; ca.bots = result.bots || [] }
        }
        function onPolicyResult(method, result, error) {
            if (method === "grants.set_agent" && ca.sharePending > 0) {
                if (error) ca.shareError = qsTr("Couldn't let bots code there. Try again.")
                if (--ca.sharePending === 0) ca.load()
                return
            }
            if (method === "mcp.provider.pair_start" && ca.pairing) {
                ca.pairing = false
                var host = (String(result.payload || "").match(/[?&]host=([^&]+)/) || [])[1] || ""
                if (error || !result.code || !host || !result.provider_fingerprint) {
                    ca.localError = qsTr("Couldn't connect this laptop. Try again.")
                    return
                }
                ca.localCmd(["pair", "--url", "ws://" + decodeURIComponent(host) + "/device/ws",
                             "--code", String(result.code), "--fingerprint", String(result.provider_fingerprint)])
            }
        }
        function onCodingChanged(deviceId) { ca.load() }
        function onCodingInstall(data) {
            var key = (data.device_id || "") + ":" + (data.agent || "")
            var m = Object.assign({}, ca.remoteInstalls)
            var before = m[key] || {}
            // The laptop's own install events carry no action: keep the row's.
            m[key] = Object.assign({ action: before.action || "install" }, data, { at: Date.now() })
            if (!data.approval_id && before.approval_id && data.state === "running")
                m[key].approval_id = before.approval_id
            ca.remoteInstalls = m
            if (data.state === "done" || data.state === "failed") ca.load()
        }
        function onCodingProviderLine(action, agent, line) { ca.setRun(action, agent, { line: line }) }
        function onCodingProviderResult(command, ok, output) {
            if (command === "status") {
                var i = output.indexOf("{")
                try { if (ok && i >= 0) { ca.local = JSON.parse(output.slice(i)); return } } catch (e) {}
                ca.localError = qsTr("Couldn't read this laptop's coding sharing. Try again.")
                return
            }
            ca.localBusy = false
            if (!ok) ca.localError = command === "pair" ? qsTr("Couldn't connect this laptop. Try again.")
                                                        : qsTr("That didn't work. Try again.")
            ca.loadLocal()
            if (command === "pair" && ok) ca.load()
        }
        function onCodingProviderFinished(action, agent, ok, message) {
            ca.setRun(action, agent, { state: ok ? "done" : "failed", line: ok ? "" : message })
        }
    }

    Text {
        Layout.fillWidth: true
        visible: !ca.compact
        wrapMode: Text.Wrap
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
        text: qsTr("Bots can start Claude Code, Codex or Cursor on your computer as a job and stream it into Cindro. They never run on the server.")
    }
    // Windows: this PC.
    Loader {
        id: winLoader
        Layout.fillWidth: true
        Layout.preferredHeight: item && item.visible ? item.implicitHeight : 0
        active: ca.windows && !ca.demo
        visible: active && (!ca.onlyDevice.length || ca.onlyDevice === ca.winId)
        sourceComponent: WindowsCodingSetup { objectName: "codingWin"; onChanged: ca.load() }
    }
    // Nothing to show: say what to do, and a way to look again.
    Text {
        Layout.fillWidth: true
        visible: ca.loaded && !ca.windows && ca.shown.length === 0 && ca.loadError.length === 0
        wrapMode: Text.Wrap
        color: Tokens.fg
        font.family: Theme.fontSans
        font.pixelSize: 12
        text: qsTr("No computer shares coding agents yet.")
    }
    Text {
        Layout.fillWidth: true
        visible: ca.loaded && !ca.windows && ca.shown.length === 0 && ca.loadError.length === 0
        wrapMode: Text.Wrap
        color: Tokens.faint
        font.family: Theme.fontSans
        font.pixelSize: 12
        text: qsTr("Open Cindro on the computer bots should code on and turn on coding there, then check again.")
    }
    Text {
        Layout.fillWidth: true
        visible: ca.loadError.length > 0
        wrapMode: Text.Wrap
        color: Tokens.faint
        font.family: Theme.fontSans
        font.pixelSize: 12
        text: qsTr("Couldn't check the coding agents.")
    }
    Btn {
        objectName: "codingRecheck"
        visible: ca.loadError.length > 0 || (ca.loaded && !ca.windows && ca.shown.length === 0)
        small: true
        text: qsTr("Check again")
        onClicked: ca.load()
    }

    // Coding on this laptop (Linux helper): connected, on/off and the folders.
    Rectangle {
        Layout.fillWidth: true
        visible: ca.localSharing && (!ca.onlyDevice.length || ca.shown.some(function (d) { return ca.isLocal(d) }))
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
                        textFormat: Text.PlainText
                        color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                        text: !ca.local ? qsTr("Checking…")
                            : ca.local.paired ? qsTr("Paired with Cindro as %1").arg(ca.local.name || qsTr("this laptop"))
                            : qsTr("Not connected to Cindro yet.")
                    }
                }
                Btn {
                    objectName: "codingConnect"
                    visible: !!ca.local && ca.local.paired !== true
                    small: true
                    variant: "pri"
                    text: ca.pairing || ca.localBusy ? qsTr("Connecting…") : qsTr("Connect")
                    enabledBtn: !ca.pairing && !ca.localBusy
                    onClicked: ca.connectLocal()
                }
                CindroSwitch {
                    objectName: "codingSharingSwitch"
                    visible: !ca.local || ca.local.paired === true
                    enabled: !!ca.local && !ca.localBusy
                    checked: !!ca.local && ca.local.enabled !== false
                    onToggled: ca.localCmd(["sharing", checked ? "on" : "off"])
                }
            }
            Text {
                Layout.fillWidth: true
                wrapMode: Text.Wrap
                color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
                text: qsTr("Agents only work inside these folders.")
            }
            Repeater {
                model: ca.local ? (ca.local.folders || []) : []
                delegate: RowLayout {
                    required property string modelData
                    Layout.fillWidth: true
                    spacing: 8
                    Text { Layout.fillWidth: true; text: modelData; elide: Text.ElideMiddle; textFormat: Text.PlainText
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
                textFormat: Text.PlainText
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
        title: qsTr("Choose a folder bots may code in")
        onAccepted: ca.localCmd(["folders", "add", bridge.localPath(selectedFolder.toString())])
    }

    Repeater {
        model: ca.shown
        delegate: Rectangle {
            id: dev
            required property var modelData
            readonly property bool local: ca.isLocal(modelData)
            readonly property string deviceId: modelData.device_id || ""
            readonly property string name: modelData.name || qsTr("that computer")
            // Online, but no bot may code there yet (this PC on Windows is
            // shared through WindowsCodingSetup above instead).
            readonly property bool unshared: modelData.shared === false && modelData.online === true &&
                                             !modelData.placeholder && !(ca.windows && dev.local)
            property var picks: []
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
                    Text { text: dev.modelData.name || qsTr("Laptop"); textFormat: Text.PlainText; color: Tokens.fg
                           font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                    Text { visible: dev.local; text: ca.windows ? qsTr("this PC") : qsTr("this laptop"); color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                    Item { Layout.fillWidth: true }
                    LiveDot { visible: !dev.modelData.placeholder && !!dev.modelData.online; live: true; color: Tokens.green }
                    Text { visible: !dev.modelData.placeholder && !!dev.modelData.online; text: qsTr("Online")
                           color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                }
                Text {
                    Layout.fillWidth: true
                    Layout.leftMargin: 14; Layout.rightMargin: 14; Layout.bottomMargin: 12
                    visible: !dev.modelData.placeholder && !dev.modelData.online
                    wrapMode: Text.Wrap
                    textFormat: Text.PlainText
                    text: qsTr("Offline — turn on Cindro on %1").arg(dev.name)
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
                }
                // Let bots code on <name>: pick them here, nothing pre-ticked.
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 14; Layout.rightMargin: 14; Layout.bottomMargin: 12
                    visible: dev.unshared
                    spacing: 6
                    Text { Layout.fillWidth: true; wrapMode: Text.Wrap; textFormat: Text.PlainText
                           text: qsTr("Let bots code on %1").arg(dev.name)
                           color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13 }
                    Text { Layout.fillWidth: true; wrapMode: Text.Wrap; visible: ca.bots.length > 0
                           text: qsTr("Pick the bots that may start Claude Code, Codex or Cursor there.")
                           color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12 }
                    Repeater {
                        model: ca.bots
                        delegate: CindroCheckBox {
                            required property var modelData
                            objectName: "codingShareBot_" + dev.deviceId + "_" + modelData.id
                            Layout.fillWidth: true; wrapText: true
                            text: modelData.name || modelData.id
                            checked: dev.picks.indexOf(modelData.id) >= 0
                            onToggled: {
                                var rest = dev.picks.filter(function (b) { return b !== modelData.id })
                                dev.picks = checked ? rest.concat([modelData.id]) : rest
                            }
                        }
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        visible: ca.bots.length === 0
                        spacing: 8
                        Text { Layout.fillWidth: true; wrapMode: Text.Wrap; text: qsTr("You don't have a bot yet.")
                               color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12 }
                        Btn { objectName: "codingCreateBot"; small: true; icon: "plus"; text: qsTr("Create a bot")
                              onClicked: ca.openBots() }
                    }
                    Btn {
                        objectName: "codingShare_" + dev.deviceId
                        visible: ca.bots.length > 0
                        small: true
                        variant: "pri"
                        text: ca.sharePending > 0 && ca.shareDevice === dev.deviceId ? qsTr("Saving…") : qsTr("Let bots code")
                        enabledBtn: dev.picks.length > 0 && ca.sharePending === 0
                        onClicked: ca.share(dev.deviceId, dev.picks)
                    }
                    Text { Layout.fillWidth: true; wrapMode: Text.Wrap
                           visible: ca.shareError.length > 0 && ca.shareDevice === dev.deviceId; text: ca.shareError
                           color: Tokens.red; font.family: Theme.fontSans; font.pixelSize: 12 }
                }
                Repeater {
                    model: dev.modelData.agents || []
                    delegate: Item {
                        id: ag
                        required property var modelData
                        readonly property string name: modelData.agent || ""
                        readonly property string key: dev.deviceId + ":" + name
                        readonly property var installRun: ca.runs["install:" + name] || null
                        readonly property var loginRun: ca.runs["login:" + name] || null
                        readonly property var liveRun: installRun && installRun.state !== "done" ? installRun
                                                     : loginRun && loginRun.state !== "done" ? loginRun : null
                        readonly property var remote: ca.remoteInstalls[key] || null
                        readonly property bool installed: modelData.installed === true || (installRun && installRun.state === "done")
                        readonly property bool running: (liveRun && liveRun.state === "running") || (remote && remote.state === "running")
                        // This Linux laptop with the local helper installs itself; any
                        // other online, shared computer (and this PC on Windows) goes through Core.
                        readonly property bool viaHelper: dev.local && ca.localHelper
                        readonly property bool viaCore: !viaHelper && !dev.modelData.placeholder && dev.modelData.online === true
                                                        && dev.deviceId.length > 0 && dev.modelData.shared !== false
                        readonly property bool canAct: viaHelper || viaCore
                        readonly property string lastAction: liveRun ? (liveRun === loginRun ? "login" : "install")
                                                           : remote ? (remote.action || "install") : "install"
                        readonly property bool failed: (liveRun && liveRun.state === "failed") || (!liveRun && !!remote && remote.state === "failed")
                        readonly property string rawError: !failed ? "" : liveRun ? (liveRun.line || "") : (remote.message || "")
                        readonly property string where: dev.local ? (ca.windows ? qsTr("this PC") : qsTr("this laptop")) : dev.name
                        readonly property string progress: failed
                            ? (lastAction === "login" ? qsTr("Couldn't open %1's sign-in on %2. Try again.")
                                                      : qsTr("Couldn't install %1 on %2. Try again.")).arg(modelData.label || ca.agentLabel(name)).arg(where)
                            : liveRun ? (liveRun.line || (liveRun.state === "running"
                                         ? (liveRun === installRun ? qsTr("Installing…") : qsTr("Opening sign-in…")) : ""))
                            : !remote ? ""
                            : remote.state === "running" ? (remote.message || (remote.action === "login" ? qsTr("Opening sign-in…") : qsTr("Installing…")))
                            : remote.action === "login" && modelData.signed_in !== true
                              ? (dev.local ? qsTr("Finish signing in in the window that opened.")
                                           : qsTr("Finish signing in on %1.").arg(dev.name))
                            : ""
                        // Policy wants the user's OK first: that card, right here.
                        readonly property var approval: remote && remote.state === "running" && remote.approval_id
                            ? ((bridge.pendingApprovals || []).filter(function (a) { return a.id === remote.approval_id })[0] || null)
                            : null
                        function act(action) {
                            var m = Object.assign({}, ca.details); delete m[key]; ca.details = m
                            if (viaHelper) ca.run(action, name)
                            else ca.remoteRun(action, dev.deviceId, name)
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
                                    Text { text: ag.modelData.label || ag.name; textFormat: Text.PlainText; color: Tokens.fg
                                           font.family: Theme.fontSans; font.pixelSize: 13 }
                                    Text {
                                        Layout.fillWidth: true
                                        textFormat: Text.PlainText
                                        text: ag.modelData.unknown && !ag.installed ? qsTr("Install it here, or check this laptop's sharing above.")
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
                                    objectName: "codingInstall_" + dev.deviceId + "_" + ag.name
                                    visible: ag.canAct && !ag.installed && !ag.failed
                                    small: true
                                    icon: "plus"
                                    text: ag.running && ag.lastAction === "install" ? qsTr("Installing…") : qsTr("Install")
                                    enabledBtn: !ag.running
                                    onClicked: ag.act("install")
                                }
                                Btn {
                                    objectName: "codingLogin_" + dev.deviceId + "_" + ag.name
                                    visible: ag.canAct && ag.installed && ag.modelData.signed_in !== true && !ag.failed
                                    small: true
                                    icon: "key"
                                    text: qsTr("Sign in")
                                    enabledBtn: !ag.running
                                    onClicked: ag.act("login")
                                }
                                Btn {
                                    objectName: "codingRetry_" + dev.deviceId + "_" + ag.name
                                    visible: ag.canAct && ag.failed
                                    small: true
                                    text: qsTr("Try again")
                                    onClicked: ag.act(ag.lastAction)
                                }
                            }
                            RowLayout {
                                Layout.fillWidth: true
                                Layout.leftMargin: 34
                                visible: ag.progress.length > 0
                                spacing: 6
                                Text {
                                    Layout.fillWidth: true
                                    text: ag.progress
                                    textFormat: Text.PlainText
                                    wrapMode: ag.failed ? Text.Wrap : Text.NoWrap
                                    color: ag.failed ? Tokens.red : Tokens.mut
                                    font.family: ag.failed ? Theme.fontSans : Theme.fontMono
                                    font.pixelSize: ag.failed ? 12 : 11
                                    elide: ag.failed ? Text.ElideNone : Text.ElideRight
                                }
                                Btn {
                                    objectName: "codingDetails_" + dev.deviceId + "_" + ag.name
                                    visible: ag.failed && ag.rawError.length > 0
                                    small: true
                                    variant: "ghost"
                                    text: ca.details[ag.key] ? qsTr("Hide details") : qsTr("Details")
                                    onClicked: { var m = Object.assign({}, ca.details); m[ag.key] = !m[ag.key]; ca.details = m }
                                }
                            }
                            // What the laptop (or Core) said, word for word, only on request.
                            Text {
                                Layout.fillWidth: true
                                Layout.leftMargin: 34
                                visible: ag.failed && !!ca.details[ag.key] && ag.rawError.length > 0
                                text: ag.rawError
                                textFormat: Text.PlainText
                                wrapMode: Text.WrapAnywhere
                                color: Tokens.faint
                                font.family: Theme.fontMono
                                font.pixelSize: 11
                            }
                            Loader {
                                Layout.fillWidth: true
                                Layout.leftMargin: 34
                                active: !!ag.approval
                                visible: active
                                sourceComponent: ApprovalCard {
                                    objectName: "codingApproval_" + dev.deviceId + "_" + ag.name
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
