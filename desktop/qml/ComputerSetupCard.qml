import QtQuick
import QtQuick.Layouts

// In-chat "set up this computer" card a bot raises when a Windows tool is not
// available yet (setup__computer_card). Built on the reusable SetupCard: each
// focus is a short list of steps that tick off from live status, with one-click
// actions — not the full Settings › This computer panel.
//
//   focus: "chrome"   share Chrome, load the extension, verified connection
//          "terminal" let bots run PowerShell / CMD
//          "sharing"  anything else: opens the full sharing controls in place
ColumnLayout {
    id: root
    property string setupFocus: "sharing"
    property string purpose: ""
    Layout.fillWidth: true
    spacing: 10

    property bool onWindows: Qt.platform.os === "windows"
    property var local: ({})          // provider status (enabled, terminal, chrome_access, origins, bots…)
    property bool loaded: false
    property bool busy: false
    property string error: ""
    property var chrome: ({})         // bridge.windowsChromeStatus()
    property bool chromeOpened: false
    property bool pathCopied: false
    property bool showAll: false

    readonly property bool enrolled: local.enrolled === true && local.enabled === true && !local.pending
    readonly property bool chromeShared: enrolled && ((local.origins || []).length > 0 || (local.chrome_access || "sites") !== "sites")
    readonly property string chromeState: chrome.chrome_state || ""
    readonly property bool chromeConnected: chrome.chrome_connected === true
    readonly property bool extensionSeen: chromeConnected || ["handshake", "profile_mismatch", "version_mismatch", "invalid_hello"].includes(chromeState)
    readonly property string extensionPath: chrome.extension_path || local.extension_path || ""
    readonly property bool terminalOn: enrolled && local.terminal === true
    readonly property bool hasBots: (local.bots || []).length > 0

    function refresh() {
        if (!onWindows || busy) return
        busy = true
        bridge.windowsProviderSetup({})
    }
    // Apply a change on top of the current saved sharing, keeping everything else.
    function apply(changes) {
        if (busy) return
        const l = local
        const settings = {
            enabled: true, inventory: l.inventory !== false, real: l.real === true,
            origins: l.origins || [], files: l.files === true, office: l.office === true,
            uploads: l.uploads === true, downloads: l.downloads === true,
            directories: l.directories || [], bots: l.bots || [],
            terminal: l.terminal === true, terminal_elevation: l.terminal_elevation === true,
            chrome_access: l.chrome_access || "sites"
        }
        for (const k in changes) settings[k] = changes[k]
        busy = true
        error = ""
        bridge.windowsProviderSetup(settings)
    }
    Component.onCompleted: if (onWindows) { refresh(); chrome = bridge.windowsChromeStatus() }
    Connections {
        target: bridge
        enabled: root.onWindows
        function onWindowsProviderSetupResult(status, error) {
            root.busy = false
            root.error = error || ""
            if (Object.keys(status || {}).length) { root.local = status; root.loaded = true }
        }
        function onConnectedChanged() { if (bridge.connected && !root.loaded) root.refresh() }
    }
    Timer {
        interval: 2000; repeat: true
        running: root.onWindows && root.visible && root.setupFocus === "chrome" && !root.chromeConnected
        onTriggered: root.chrome = bridge.windowsChromeStatus()
    }

    function step(key, title, detail, state, extra) {
        const s = {key: key, title: title, detail: detail, state: state}
        for (const k in (extra || {})) s[k] = extra[k]
        return s
    }
    // first not-done step becomes "active"
    function sequence(list) {
        let found = false
        return list.map(s => {
            if (s.state === "done" || s.state === "error") return s
            if (!found) { found = true; s.state = "active" } else s.state = "todo"
            return s
        })
    }

    readonly property var chromeSteps: sequence([
        step("share", qsTr("Let bots use your Chrome"),
             chromeShared ? (local.chrome_access === "read" ? qsTr("Read-only access") : local.chrome_access === "full" ? qsTr("Full browser access")
                                                             : qsTr("Specific sites only"))
                          : qsTr("Bots act in your own Chrome profile, with your sign-ins. You can revoke this any time."),
             chromeShared ? "done" : "",
             chromeShared ? {} : {action: qsTr("Allow full access"), actionName: "setupChromeFull",
                                  secondary: qsTr("Read-only"), secondaryName: "setupChromeRead"}),
        step("open", qsTr("Open Chrome's extensions page"),
             qsTr("Use the Chrome profile you want bots to work in. Turn on Developer mode (top right)."),
             extensionSeen ? "done" : "",
             extensionSeen ? {} : {action: chromeOpened ? qsTr("Open again") : qsTr("Open Chrome"), actionName: "setupOpenChrome"}),
        step("load", qsTr("Load the Cindro extension"),
             extensionSeen ? qsTr("Extension found") : qsTr("Click Load unpacked and paste this folder."),
             extensionSeen ? "done" : "",
             extensionSeen ? {} : {mono: extensionPath, action: pathCopied ? qsTr("Copied") : qsTr("Copy path"), actionName: "setupCopyPath"}),
        step("connect", qsTr("Connect this profile"),
             chromeConnected ? qsTr("Verified handshake with Cindro — Personal Browser")
             : chromeState === "profile_mismatch" ? qsTr("A different Chrome profile is connected.")
             : chromeState === "version_mismatch" ? qsTr("The extension is updating. If it doesn't reconnect, click Reload on it in chrome://extensions.")
             : chromeState === "handshake" ? qsTr("Finishing the connection…")
             : qsTr("Click the Cindro icon in Chrome's toolbar, then Connect this profile."),
             chromeConnected ? "done" : chromeState === "profile_mismatch" || chromeState === "version_mismatch" ? "error" : "",
             chromeState === "profile_mismatch" ? {action: qsTr("Use another profile"), actionName: "setupResetProfile"} : {})
    ])
    readonly property var terminalSteps: sequence([
        step("terminal", qsTr("Let bots run PowerShell and CMD on this PC"),
             terminalOn ? qsTr("On. Commands run as you; administrator commands still show a Windows UAC prompt.")
                        : qsTr("Commands run as you, with output, cancel and background jobs."),
             terminalOn ? "done" : "",
             terminalOn ? {} : {action: qsTr("Turn on"), actionName: "setupTerminalOn"}),
        step("ready", qsTr("Ready for your bots"),
             !hasBots ? qsTr("No bots are allowed to use this PC yet. Choose them in all options.") : qsTr("Ask the bot to try again."),
             terminalOn && hasBots ? "done" : "",
             !hasBots ? {action: qsTr("All options"), actionName: "setupShowAll"} : {})
    ])

    readonly property bool complete: setupFocus === "chrome" ? chromeConnected && chromeShared
                                   : setupFocus === "terminal" ? terminalOn && hasBots : enrolled
    readonly property string pillText: !onWindows ? qsTr("On your PC")
        : busy ? qsTr("Saving…") : complete ? qsTr("Connected")
        : setupFocus === "chrome" && chromeState === "handshake" ? qsTr("Connecting…")
        : setupFocus === "chrome" && extensionSeen ? qsTr("Almost there") : qsTr("Not set up")
    readonly property string pillTone: complete ? "ok" : busy || (setupFocus === "chrome" && extensionSeen) ? "busy"
                                     : chromeState === "profile_mismatch" ? "warn" : "pending"

    SetupCard {
        id: setup
        objectName: "computerSetupCard"
        icon: root.setupFocus === "chrome" ? "eye" : root.setupFocus === "terminal" ? "term" : "laptop"
        accent: root.setupFocus === "terminal" ? Tokens.green : Tokens.blue
        title: root.setupFocus === "chrome" ? qsTr("Connect your Chrome")
             : root.setupFocus === "terminal" ? qsTr("PowerShell on this PC") : qsTr("Share this PC")
        subtitle: root.purpose
        statusText: root.pillText
        statusTone: root.pillTone
        statusName: "computerSetupStatus"
        steps: !root.onWindows ? [root.step("elsewhere", qsTr("Open Cindro on your Windows PC"),
                                            qsTr("Finish this there: Settings › This computer."), "active")]
             : root.setupFocus === "chrome" ? root.chromeSteps
             : root.setupFocus === "terminal" ? root.terminalSteps
             : [root.step("all", qsTr("Choose what this PC shares"), qsTr("Desktop, files, Office, Chrome and terminal."),
                          root.enrolled ? "done" : "active",
                          {action: root.showAll ? qsTr("Hide options") : qsTr("Show options"), actionName: "setupShowAll"})]
        footnote: root.error
        onActionClicked: function(key, which) {
            if (key === "share") root.apply({chrome_access: which === "secondary" ? "read" : "full"})
            else if (key === "open") { bridge.openChromeExtensions(); root.chromeOpened = true }
            else if (key === "load") { bridge.copyToClipboard(root.extensionPath); root.pathCopied = true }
            else if (key === "connect") bridge.windowsProviderSetup({chrome_reset_profile: true})
            else if (key === "terminal") root.apply({terminal: true})
            else root.showAll = !root.showAll
        }
    }
    Loader {
        Layout.fillWidth: true
        Layout.preferredHeight: item ? item.implicitHeight : 0
        active: root.onWindows && root.showAll
        visible: active
        sourceComponent: WindowsSharing {}
    }
}
