import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 / E21.06: setting up a laptop or PC (the prototype Setup tab, SetupLaptop /
// SetupWindows): find your server on the tailnet → pick cindro-core → enter the
// pairing code → "What can bots use on this computer?" → connected → the chat
// setup starts (OnboardingChat, on the server's state). Shared by the Linux and
// Windows builds; the Windows installer pre-answers the lend question.
Rectangle {
    id: cs
    signal finished()
    color: Tokens.bg
    property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    // Windows starts with the choice between running locally and a Core.
    property string step: Qt.platform.os === "windows" && !bridge.setupModeChosen() ? "mode" : "search"   // mode | search | found | pair | lend | connected
    property bool standalone: false
    property var servers: []
    property string err: ""
    property var pick: ({})
    property string busyMsg: ""
    property var lend: bridge.lendDefaults()
    readonly property var steps: cs.standalone
        ? [["mode", "Choose where Cindro runs"], ["lend", "Choose what bots may use here"], ["connected", "Ready · chat setup starts"]]
        : (Qt.platform.os === "windows" ? [["mode", "Choose where Cindro runs"]] : []).concat(
          [["search", "Find your server on Tailscale"], ["found", "Pick cindro-core"],
           ["pair", "Enter the pairing code"], ["lend", "Choose what bots may use here"],
           ["connected", "Connected · chat setup starts"]])
    function chooseLocal() {
        cs.err = ""; cs.standalone = true
        if (cs.demo) { cs.step = "lend"; return }
        bridge.markSetupModeChosen()
        if (bridge.installMode() === "standalone" && bridge.connected && !bridge.remoteConfigured) { cs.step = "lend"; return }
        var e = bridge.switchInstallMode("standalone")   // restarts Cindro with its local services
        if (e) cs.err = e
    }
    function chooseCore() {
        cs.standalone = false
        if (!cs.demo) bridge.markSetupModeChosen()
        cs.search()
    }
    function stepIndex() { for (var i = 0; i < steps.length; ++i) if (steps[i][0] === step) return i; return 0 }
    function search() {
        err = ""; servers = []; step = "search"
        if (demo) { searchTimer.start(); return }
        bridge.discoverServers()
    }
    Timer { id: searchTimer; interval: 900
            onTriggered: { cs.servers = [{ name: "cindro-core", dns: "cindro-core.tail1234.ts.net", ip: "100.86.12.4", os: "linux", online: true, reachable: true, url: "cindro-core.tail1234.ts.net:8796" },
                                         { name: "galaxy-s25", dns: "", ip: "100.86.12.9", os: "android", online: true, reachable: false, url: "" }]; cs.step = "found" } }
    Component.onCompleted: {
        var a = Qt.application.arguments, k = a.indexOf("--onb-stage")
        if (demo && k >= 0 && k + 1 < a.length && ["found", "pair", "lend", "connected"].indexOf(a[k + 1]) >= 0) {
            servers = [{ name: "cindro-core", dns: "cindro-core.tail1234.ts.net", ip: "100.86.12.4", os: "linux", online: true, reachable: true, url: "cindro-core.tail1234.ts.net:8796" }]
            pick = servers[0]; step = a[k + 1]; return
        }
        if (step !== "mode") search()
    }
    Connections {
        target: bridge
        function onServersFound(rows, error) { cs.servers = rows; cs.err = error; cs.step = "found" }
        function onPairingResult(ok, message) {
            cs.busyMsg = ""
            if (ok) { cs.lend = bridge.lendDefaults(); cs.step = "lend" } else cs.err = message
        }
        function onLendSaved(ok, error) { cs.busyMsg = ""; if (ok) cs.step = "connected"; else cs.err = error }
    }
    Timer { running: cs.step === "connected"; interval: 2200; onTriggered: cs.finished() }

    RowLayout {
        anchors.fill: parent
        anchors.margins: cs.width < 850 ? 16 : 40
        spacing: cs.width < 850 ? 16 : 48

        // the screen
        Item {
            Layout.fillWidth: true; Layout.fillHeight: true
            ColumnLayout {
                id: screen
                anchors.centerIn: parent
                width: Math.min(460, parent.width)
                height: Math.min(implicitHeight, parent.height)
                spacing: 14
                opacity: 0; property real dy: 12
                transform: Translate { y: screen.dy }
                Connections { target: cs; function onStepChanged() { inAnim.restart() } }
                ParallelAnimation {
                    id: inAnim; running: true
                    NumberAnimation { target: screen; property: "opacity"; from: 0; to: 1; duration: 320; easing.type: Easing.OutCubic }
                    NumberAnimation { target: screen; property: "dy"; from: 12; to: 0; duration: 420; easing.type: Easing.OutCubic }
                }

                BotFace {
                    Layout.alignment: Qt.AlignHCenter
                    visible: cs.step === "mode" || cs.step === "search" || cs.step === "connected"
                    size: cs.step === "connected" ? 84 : 76
                    state: cs.step === "connected" ? "happy" : "listening"
                }
                Text { Layout.alignment: Qt.AlignHCenter; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 22; font.weight: Font.DemiBold
                       horizontalAlignment: Text.AlignHCenter; Layout.fillWidth: true; wrapMode: Text.Wrap
                       text: ({ mode: "Where should Cindro run?", search: "Looking for your Cindro server…", found: cs.servers.length ? "Found it" : "Pick your server",
                                pair: "Enter the code from the server", lend: "What can bots use on this computer?",
                                connected: "Connected to " + (cs.pick.name || "cindro-core") })[cs.step] }
                Text { Layout.alignment: Qt.AlignHCenter; Layout.fillWidth: true; wrapMode: Text.Wrap; horizontalAlignment: Text.AlignHCenter
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13
                       text: ({ mode: "You can change this later in Settings › This computer. Your conversations and pairing are kept when you switch.",
                                search: "Searching your tailnet",
                                found: "Bots always run on your server. This computer connects to it.",
                                pair: "On the server: Settings › Devices › Pair a desktop app shows a 6-digit code. This computer lends files and Claude Code to bots only while it’s connected.",
                                lend: cs.standalone ? "Cindro runs on this computer. Choose what your bots may use here — you can change it any time."
                                                    : "Bots run on " + (cs.pick.name || "cindro-core") + ". When this computer is on, the server can borrow these, only as you allow. When it’s off, bots keep working.",
                                connected: "Next: the setup chat with your bot." })[cs.step] }

                // mode: run here, or connect to a Core
                ColumnLayout {
                    visible: cs.step === "mode"
                    Layout.fillWidth: true; spacing: 10
                    Repeater {
                        model: [["local", "Run Cindro on this computer", "Bots, conversations and models run here. Uses this PC's desktop, Chrome and PowerShell as you allow. No server needed."],
                                ["core", "Connect to my Cindro Core", "Bots run on your Core server. This PC lends its desktop, Chrome and PowerShell while it's on."]]
                        delegate: Rectangle {
                            required property var modelData
                            Layout.fillWidth: true; implicitHeight: modeCol.implicitHeight + 28; radius: 14
                            color: modeHov.hovered ? Tokens.s2 : Tokens.s1; border.width: 1; border.color: Tokens.line
                            HoverHandler { id: modeHov; cursorShape: Qt.PointingHandCursor }
                            TapHandler { onTapped: modelData[0] === "local" ? cs.chooseLocal() : cs.chooseCore() }
                            Accessible.role: Accessible.Button
                            Accessible.name: modelData[1]
                            ColumnLayout {
                                id: modeCol
                                anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: 16 }
                                spacing: 3
                                Text { Layout.fillWidth: true; text: modelData[1]; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; font.weight: Font.DemiBold }
                                Text { Layout.fillWidth: true; text: modelData[2]; wrapMode: Text.Wrap; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                            }
                        }
                    }
                }

                // found: the servers on your tailnet
                ColumnLayout {
                    visible: cs.step === "found"
                    Layout.fillWidth: true; spacing: 8
                    Repeater {
                        model: cs.servers
                        delegate: Rectangle {
                            required property var modelData
                            Layout.fillWidth: true; implicitHeight: 58; radius: 14
                            color: hov.hovered && modelData.reachable ? Tokens.s2 : Tokens.s1; border.width: 1; border.color: Tokens.line
                            opacity: modelData.reachable ? 1 : 0.5
                            HoverHandler { id: hov; cursorShape: modelData.reachable ? Qt.PointingHandCursor : Qt.ArrowCursor }
                            TapHandler { enabled: modelData.reachable; onTapped: { cs.pick = modelData; cs.err = ""; cs.step = "pair" } }
                            RowLayout {
                                anchors.fill: parent; anchors.leftMargin: 14; anchors.rightMargin: 14; spacing: 12
                                Rectangle { Layout.preferredWidth: 30; Layout.preferredHeight: 30; radius: 8; color: Tokens.s3
                                    Column { anchors.centerIn: parent; spacing: 3
                                        Repeater { model: 3; Rectangle { width: 16; height: 3; radius: 1.5; color: Tokens.mut } } } }
                                ColumnLayout { Layout.fillWidth: true; spacing: 1
                                    Text { Layout.fillWidth: true; text: modelData.name; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                                    Text { Layout.fillWidth: true; text: modelData.ip + (modelData.os ? " · " + modelData.os : ""); color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 } }
                                Chip { text: modelData.reachable ? "online" : (modelData.online ? "no Cindro here" : "offline"); kind: modelData.reachable ? "ok" : "" }
                            }
                        }
                    }
                    RowLayout {
                        Layout.fillWidth: true; spacing: 6
                        CindroTextField { id: manual; Layout.fillWidth: true; color: Tokens.fg; font.pixelSize: 13; placeholderText: "Or type its address: cindro-core.tailnet:8796"
                            background: Rectangle { radius: 10; color: Tokens.s2; border.width: 1; border.color: Tokens.line }
                            onAccepted: if (text.trim().length) { cs.pick = { name: text.trim().split(":")[0], url: text.trim() }; cs.step = "pair" } }
                        Btn { small: true; text: "Search again"; onClicked: cs.search() }
                    }
                }

                // pair: the 6-digit code
                ColumnLayout {
                    visible: cs.step === "pair"
                    Layout.fillWidth: true; spacing: 10
                    CindroTextField {
                        id: code
                        Layout.alignment: Qt.AlignHCenter; Layout.preferredWidth: 220
                        horizontalAlignment: Text.AlignHCenter; color: Tokens.fg; font.family: Theme.fontMono; font.pixelSize: 28; font.letterSpacing: 6
                        maximumLength: 6; inputMethodHints: Qt.ImhDigitsOnly; placeholderText: "······"
                        validator: RegularExpressionValidator { regularExpression: /[0-9]{0,6}/ }
                        background: Rectangle { radius: 14; color: Tokens.s1; border.width: 1; border.color: code.activeFocus ? Tokens.faint : Tokens.line2 }
                        onAccepted: pairBtn.clicked()
                    }
                    Btn { id: pairBtn; Layout.alignment: Qt.AlignHCenter; variant: "pri"; enabled: code.text.length === 6 && !cs.busyMsg.length
                          text: cs.busyMsg.length ? cs.busyMsg : "Pair with " + (cs.pick.name || "server")
                          onClicked: { cs.err = ""; if (cs.demo) { cs.step = "lend"; return } cs.busyMsg = "Pairing…"; bridge.pairWithServer(cs.pick.url, code.text) } }
                    Text { Layout.alignment: Qt.AlignHCenter; text: "Back"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                           MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: cs.step = "found" } }
                }

                // The same controls used by existing paired installations.
                ScrollView {
                    id: sharingScroll
                    visible: cs.step === "lend" && Qt.platform.os === "windows"
                    Layout.fillWidth: true; Layout.fillHeight: true
                    Layout.minimumWidth: 0; Layout.minimumHeight: 0; Layout.preferredHeight: 520
                    Layout.maximumWidth: screen.width
                    contentWidth: availableWidth
                    ScrollBar.horizontal.policy: ScrollBar.AlwaysOff
                    clip: true
                    Loader {
                        width: sharingScroll.availableWidth
                        height: item ? item.implicitHeight : 0
                        active: cs.step === "lend" && Qt.platform.os === "windows" && !cs.demo
                        sourceComponent: Component { WindowsSharing { onSaved: cs.step = "connected" } }
                    }
                }
                Btn { visible: cs.step === "lend" && Qt.platform.os === "windows"; text: qsTr("Continue without sharing")
                      onClicked: cs.step = "connected" }
                // lend: what this computer lends while it's on
                ColumnLayout {
                    visible: cs.step === "lend" && Qt.platform.os !== "windows"
                    Layout.fillWidth: true; spacing: 10
                    Rectangle {
                        Layout.fillWidth: true; implicitHeight: lendCol.implicitHeight + 12; radius: 16; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                        ColumnLayout {
                            id: lendCol
                            anchors { left: parent.left; right: parent.right; top: parent.top; margins: 6 }
                            spacing: 0
                            Repeater {
                                model: [["files", "Your files", "Folders you pick, synced both ways"],
                                        ["desktop", "Apps on this computer", "In an isolated desktop, not your screen"],
                                        ["claude", "Claude Code", "Runs here only, never on the server"],
                                        ["real", "Your real screen", "Only if you ask in words, then you approve"]]
                                delegate: RowLayout {
                                    required property var modelData
                                    readonly property bool isReal: modelData[0] === "real"
                                    readonly property bool on: isReal ? cs.lend.real !== "never" : cs.lend[modelData[0]] === true
                                    Layout.fillWidth: true; Layout.margins: 8; spacing: 10
                                    ColumnLayout { Layout.fillWidth: true; spacing: 1
                                        Text { Layout.fillWidth: true; text: modelData[1]; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14 }
                                        Text { Layout.fillWidth: true; text: modelData[2]; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 } }
                                    Btn { small: true; variant: parent.on ? "pri" : ""
                                          text: parent.isReal ? (parent.on ? "Ask" : "Never") : (parent.on ? "On" : "Off")
                                          onClicked: { var l = Object.assign({}, cs.lend)
                                                       if (parent.isReal) l.real = l.real === "never" ? "ask" : "never"; else l[modelData[0]] = !l[modelData[0]]
                                                       cs.lend = l } }
                                }
                            }
                        }
                    }
                    Btn { Layout.alignment: Qt.AlignHCenter; variant: "pri"; enabled: !cs.busyMsg.length
                          text: cs.busyMsg.length ? cs.busyMsg : "Continue"
                          onClicked: { cs.err = ""; if (cs.demo) { cs.step = "connected"; return } cs.busyMsg = "Saving…"
                                       bridge.setThisLend({ "files": cs.lend.files === true, "desktop": cs.lend.desktop === true,
                                                            "claude": cs.lend.claude === true, "real": cs.lend.real === "never" ? "never" : "ask" }) } }
                }

                Text { visible: cs.err.length > 0; text: cs.err; color: Tokens.red; font.family: Theme.fontSans; font.pixelSize: 12
                       Layout.fillWidth: true; wrapMode: Text.Wrap; horizontalAlignment: Text.AlignHCenter }
                Text { visible: cs.step === "search" || cs.step === "found"; Layout.alignment: Qt.AlignHCenter
                       text: Qt.platform.os === "windows" ? "Back" : "This computer is the server"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; font.underline: true
                       MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                   onClicked: Qt.platform.os === "windows" ? cs.step = "mode" : cs.finished() } }
            }
        }

        // the steps (the prototype's setup-side list)
        ColumnLayout {
            visible: cs.width >= 850
            Layout.preferredWidth: 260; Layout.alignment: Qt.AlignVCenter
            spacing: 12
            Repeater {
                model: cs.steps
                delegate: RowLayout {
                    required property var modelData
                    required property int index
                    readonly property int cur: cs.stepIndex()
                    spacing: 10
                    Rectangle { width: 20; height: 20; radius: 10
                        color: index < cur ? Tokens.green : index === cur ? Tokens.fg : "transparent"
                        border.width: index > cur ? 1 : 0; border.color: Tokens.line2
                        Behavior on color { ColorAnimation { duration: 240 } }
                        Text { anchors.centerIn: parent; text: index < cur ? "✓" : String(index + 1); font.pixelSize: 11; font.weight: Font.Bold
                               color: index <= cur ? "#000" : Tokens.faint } }
                    Text { text: modelData[1]; color: index === cur ? Tokens.fg : index < cur ? Tokens.mut : Tokens.faint
                           font.family: Theme.fontSans; font.pixelSize: 13; font.weight: index === cur ? Font.DemiBold : Font.Normal }
                }
            }
        }
    }
}
