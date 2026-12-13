import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import CindroSidebar

// M4 / E18.06: Home, exactly the prototype's LHome —
//   the executive's face (96) · "Wed, Apr 14 · 7:02am · School mode" ·
//   "Good morning, Name." · "3 things need you. The rest is handled on
//   cindro-core." · Talk to Cindro
//   NEEDS YOU      approvals (E18.02: bridge.pendingApprovals — the same asks
//                  the chat shows, no second listing) + decisions (review queue)
//   Handled just now (8l): jobs that finished in the last ~2 h (JobsFeed)
//   Morning briefing (latest briefing) | Bots (every bot, face + state + line)
//   Devices (E18.03: devices.overview) | More (Plans, Files)
//   Detailed: technical activity
// Sections rise in, staggered (prototype .stagger).
Item {
    id: home

    // kept for AppShell's routing
    signal openSession(string sid)
    signal newChat()
    signal goCanvas()
    signal goComputer()
    signal goVoice()
    signal talk()
    signal openBot(string botId)
    signal go(string key)

    property string userName: ""
    property var bots: []
    property var briefing: ({})
    property var proposals: []
    property var mode: ({})
    property var nowDate: new Date()
    // AppShell's JobsFeed (talker/worker jobs); null when hosted elsewhere
    property var jobsFeed: null
    readonly property var handled: jobsFeed ? jobsFeed.finished.filter(function (j) { return j.state === "done" || j.state === "failed" }).slice(0, 6) : []
    readonly property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected

    readonly property var execBot: {
        for (var i = 0; i < bots.length; i++) if (bots[i].kind === "executive") return bots[i]
        return { id: "exec", name: bridge.assistantName || "Cindro", body: "blob", colour: "#f4f4f5", face: { state: "idle" } }
    }
    readonly property var approvals: demo ? demoApprovals : bridge.pendingApprovals
    readonly property var decisions: demo ? demoDecisions : proposals
    readonly property int needsYou: approvals.length + decisions.length

    function botById(id) {
        for (var i = 0; i < bots.length; i++) if (bots[i].id === id) return faceOf(bots[i])
        return faceOf(execBot)
    }
    function faceOf(b) {
        var i = b.identity || {}
        return { id: b.id, name: i.name || b.name || "Cindro", body: i.body || b.body || "blob",
                 colour: i.colour || b.colour || "#f4f4f5", state: (b.face || {}).state || "idle", line: b.line || "" }
    }
    // the bot behind an ask: the card title starts "<Actor> wants to ..."
    function botForAsk(a) {
        if (a.demoBot) return a.demoBot
        var t = ((a.card || {}).title || "")
        for (var i = 0; i < bots.length; i++) {
            var n = (bots[i].identity || {}).name || bots[i].name
            if (n && t.indexOf(n + " ") === 0) return faceOf(bots[i])
        }
        return faceOf(execBot)
    }
    function greeting() {
        var h = nowDate.getHours()
        return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
    }
    function timeStr(d) {
        var h = d.getHours(), m = d.getMinutes()
        return ((h + 11) % 12 + 1) + ":" + (m < 10 ? "0" : "") + m + (h < 12 ? "am" : "pm")
    }
    readonly property var stateWord: ({ surprised: "Surprised", idle: "Idle", listening: "Listening", thinking: "Thinking",
                                       talking: "Talking", working: "Working", happy: "Done", blocked: "Needs you",
                                       alert: "Urgent", sleeping: "Paused", offline: "Offline" })

    function refresh() {
        if (!bridge.connected) return
        bridge.teamCall("bots.list", {})
        bridge.intelCall("briefing.list", { "limit": 1 })
        bridge.intelCall("review.list", {})
        bridge.intelCall("mode.get_active", {})
        bridge.loadSettings()
    }
    Component.onCompleted: refresh()
    onVisibleChanged: if (visible) refresh()
    Timer { interval: 30000; running: home.visible && bridge.connected; repeat: true; onTriggered: { home.nowDate = new Date(); home.refresh() } }
    Connections {
        target: bridge
        function onConnectedChanged() { home.refresh() }
        function onSettingsLoaded(s) { home.userName = (s.user_name !== undefined) ? ("" + s.user_name) : "" }
        function onTeamChanged() { bridge.teamCall("bots.list", {}) }
        function onIntelChanged() { bridge.intelCall("review.list", {}); bridge.intelCall("mode.get_active", {}) }
        function onTeamResult(method, result, error) { if (method === "bots.list" && !error) home.bots = result.bots || [] }
        function onIntelResult(method, result, error) {
            if (error) return
            if (method === "briefing.list") {
                var b = (result.briefings || [])[0]
                if (b) bridge.intelCall("briefing.get", { "id": b.id })
            } else if (method === "briefing.get") home.briefing = result
            else if (method === "review.list") home.proposals = (result.proposals || []).map(function (p) {
                var pl = p.payload || {}
                return { id: p.id, bot: p.by, title: pl.summary || pl.title || pl.text || pl.name || (p.kind + " proposal"),
                         note: p.kind === "calendar" ? "Suggestion only. Nothing on your calendar changes until you pick."
                                                     : "Saved for your review; nothing is written yet.",
                         options: p.kind === "calendar" ? ["Do it", "Not now"] : ["Approve", "Reject"] }
            })
            else if (method === "mode.get_active") home.mode = result || ({})
        }
    }

    // ---- --demo (design QA): the prototype's own sample morning ----------------
    readonly property var demoApprovals: [
        // A command on a shared Windows PC, with the plain words the daemon sends.
        { id: "demo-0", demoBot: { name: "Cindro", body: "blob", colour: "#f4f4f5" }, at: Date.now() - 2 * 60000, waiting: false, card: {
          title: "Cindro wants to run this on yourmom (PowerShell)", risk: "medium", what: "device.execute",
          why: "You set this bot to ask you before each use of this device.", target: "device:3709f1c2/windows_terminal",
          choices: ["once", "deny"], detail: { device: "3709f1c2", environment: "windows_terminal", tool: "shell_run",
            bot_name: "Cindro", device_name: "yourmom", place: "PowerShell",
            plain_title: "Cindro wants to run this on yourmom (PowerShell)",
            plain_action: "Run a command on yourmom (PowerShell)", plain_done: "Ran a command on yourmom (PowerShell)",
            command: "Get-ChildItem $env:TEMP -Filter *.log |\n  Where-Object LastWriteTime -lt (Get-Date).AddDays(-7) |\n  Remove-Item",
            arguments: { shell: "powershell", cwd: "C:\\Users\\me", elevated: false, timeout_s: 60,
              command: "Get-ChildItem $env:TEMP -Filter *.log |\n  Where-Object LastWriteTime -lt (Get-Date).AddDays(-7) |\n  Remove-Item" } } } },
        { id: "demo-1", demoBot: { name: "Rack", body: "star", colour: "#e8893c" }, at: Date.now() - 7 * 60000, waiting: false, card: { title: "Restart the Minecraft service on voidcraft",
          risk: "medium", why: "Players report lag; the service has been up 21 days.", what: "ssh.systemctl.restart",
          target: "voidcraft", choices: ["once", "task", "standing", "deny"], safer: ["Announce in-game and restart in 10 minutes"] } },
        { id: "demo-2", demoBot: { name: "Ledger", body: "drop", colour: "#3fd0c9" }, at: Date.now() - 42 * 60000, waiting: false, card: { title: "Send 6 spring invoices to customers",
          risk: "high", why: "Spring invoices are ready and checked.", what: "gmail.send", target: "6 customers",
          choices: ["once", "deny"], safer: ["Send one to yourself first"] } }
    ]
    readonly property var demoDecisions: [
        { id: "demo-d1", bot: "", demoBot: { name: "Brief", body: "star", colour: "#a06bff" }, title: "Move Calc study block from 3:30 to 7:00?",
          note: "Suggestion only. Nothing on your calendar changes until you pick.",
          options: ["Move to 7:00", "Keep 3:30, skip practice prep", "Ask me later"] }
    ]

    Flickable {
        id: flick
        anchors.fill: parent
        contentWidth: width
        contentHeight: page.implicitHeight + 76
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: CindroScrollBar { width: 8; contentItem: Rectangle { implicitWidth: 8; radius: 4; color: Tokens.s4 } }

        ColumnLayout {
            id: page
            x: Math.max(36, (flick.width - 1120) / 2)
            y: 28
            width: Math.min(1120, flick.width - 72)
            spacing: 22

            // ---- header -------------------------------------------------------
            Rise {
                order: 0
                Layout.fillWidth: true
                implicitHeight: hdr.implicitHeight
                RowLayout {
                    id: hdr
                    width: parent.width
                    spacing: 22
                    BotFace {
                        size: 96
                        track: true
                        bodyName: home.faceOf(home.execBot).body
                        color: home.faceOf(home.execBot).colour
                        state: !bridge.connected && !home.demo ? "offline" : home.needsYou > 0 ? "idle" : home.faceOf(home.execBot).state
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 2
                        Text {
                            text: home.nowDate.toLocaleDateString(Qt.locale(), "ddd, MMM d") + " · " + home.timeStr(home.nowDate)
                                  + ((home.mode.mode && home.mode.mode !== "normal") ? " · " + (home.mode.label || home.mode.mode) + " mode" : "")
                            color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13
                        }
                        Text {
                            text: home.greeting() + (home.userName.length ? ", " + home.userName : "") + "."
                            color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 30; font.weight: Font.DemiBold
                            font.letterSpacing: -0.75
                        }
                        Text {
                            Layout.topMargin: 4
                            text: home.needsYou > 0
                                  ? home.needsYou + " thing" + (home.needsYou > 1 ? "s need" : " needs") + " you. The rest is handled on cindro-core."
                                  : "Nothing needs you right now."
                            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 15
                        }
                    }
                    Btn { icon: "chat"; text: "Talk to " + home.faceOf(home.execBot).name; onClicked: home.talk() }
                }
            }

            // ---- needs you ------------------------------------------------------
            Rise {
                order: 1
                Layout.fillWidth: true
                visible: home.needsYou > 0
                implicitHeight: needCol.implicitHeight
                ColumnLayout {
                    id: needCol
                    width: parent.width
                    spacing: 10
                    RowLayout {
                        Layout.fillWidth: true
                        Text { text: "NEEDS YOU"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
                        Item { Layout.fillWidth: true }
                        Text { text: "Open Inbox"; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
                               MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: home.go("inbox") } }
                    }
                    GridLayout {
                        Layout.fillWidth: true
                        columns: 2
                        columnSpacing: 14
                        rowSpacing: 14
                        Repeater {
                            model: home.approvals
                            delegate: ApprovalCard {
                                required property var modelData
                                Layout.fillWidth: true
                                Layout.alignment: Qt.AlignTop
                                Layout.preferredWidth: 1
                                ask: modelData
                                bot: home.botForAsk(modelData)
                                compact: true
                                NeedGlow { radius: Tokens.radiusTile }
                            }
                        }
                        Repeater {
                            model: home.decisions
                            delegate: DecisionCard {
                                required property var modelData
                                Layout.fillWidth: true
                                Layout.alignment: Qt.AlignTop
                                Layout.preferredWidth: 1
                                title: modelData.title
                                note: modelData.note
                                options: modelData.options
                                bot: modelData.demoBot || home.botById(modelData.bot)
                                NeedGlow { radius: parent.radius }
                                onPicked: function (i, o) {
                                    if (home.demo) return
                                    bridge.intelCall(i === 0 ? "review.approve" : "review.reject", { "id": modelData.id })
                                }
                            }
                        }
                    }
                }
            }

            // ---- handled just now (8l) ------------------------------------------
            Rise {
                order: 2
                Layout.fillWidth: true
                visible: home.jobsFeed !== null
                implicitHeight: handledCard.implicitHeight
                Card {
                    id: handledCard
                    width: parent.width
                    title: "Handled just now"
                    note: home.handled.length ? "last 2 hours" : ""
                    Text {
                        Layout.fillWidth: true
                        visible: home.handled.length === 0
                        text: bridge.connected || home.demo ? "Nothing finished in the last two hours." : "Connect to Cindro Core to see finished work."
                        color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                        wrapMode: Text.WordWrap
                    }
                    Repeater {
                        model: home.handled
                        delegate: Item {
                            id: hrow
                            required property var modelData
                            required property int index
                            Layout.fillWidth: true
                            implicitHeight: 44
                            Rectangle { visible: hrow.index > 0; anchors.top: parent.top; width: parent.width; height: 1; color: Tokens.line }
                            RowLayout {
                                anchors.fill: parent; anchors.leftMargin: 4; anchors.rightMargin: 4; spacing: 12
                                Icon { name: hrow.modelData.state === "done" ? "check" : "alert"; size: 15
                                       color: hrow.modelData.state === "done" ? Tokens.green : Tokens.red }
                                ColumnLayout {
                                    Layout.fillWidth: true; spacing: 0
                                    Text { Layout.fillWidth: true; text: hrow.modelData.title || "Job"; color: Tokens.fg; elide: Text.ElideRight
                                           font.family: Theme.fontSans; font.pixelSize: 13 }
                                    Text { Layout.fillWidth: true; visible: text.length > 0; elide: Text.ElideRight
                                           text: hrow.modelData.state === "failed" ? (hrow.modelData.error || "") : ""
                                           color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                                }
                                Chip { kind: home.jobsFeed.kindOf(hrow.modelData.state); text: home.jobsFeed.labelOf(hrow.modelData.state) }
                                Text { Layout.preferredWidth: 86; horizontalAlignment: Text.AlignRight
                                       text: home.jobsFeed.ago(hrow.modelData.ended || hrow.modelData.status_at || 0)
                                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                            }
                        }
                    }
                }
            }

            // ---- briefing | bots -------------------------------------------------
            Rise {
                order: 3
                Layout.fillWidth: true
                implicitHeight: row2.implicitHeight
                GridLayout {
                    id: row2
                    width: parent.width
                    columns: width < 850 ? 1 : 2
                    columnSpacing: 14
                    rowSpacing: 14
                    Card {
                        Layout.fillWidth: true
                        Layout.preferredWidth: 125
                        Layout.alignment: Qt.AlignTop
                        title: "Morning briefing"
                        note: (home.briefing.created ? home.timeStr(new Date(home.briefing.created)) + " · " : "") + "also on your phone"
                        Text {
                            Layout.fillWidth: true
                            text: home.demo ? "Calc test Friday; your study block moved later would leave time for practice prep. Two PRs passed review overnight. Voidcraft lag reports since 6:40."
                                            : (home.briefing.text || "Your first briefing arrives at the time you set in Settings → Proactive.")
                            color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; lineHeight: 1.6; wrapMode: Text.WordWrap
                            maximumLineCount: 8; elide: Text.ElideRight
                        }
                        RowLayout {
                            spacing: 8
                            Btn { small: true; text: "Reply"; onClicked: home.talk() }
                            Btn { small: true; variant: "ghost"; text: "Open today’s plan"; onClicked: home.go("plans") }
                        }
                    }
                    Card {
                        Layout.fillWidth: true
                        Layout.preferredWidth: 100
                        Layout.alignment: Qt.AlignTop
                        title: "Bots"
                        actionText: "Chat"
                        onAction: home.go("bots")
                        Repeater {
                            model: home.demo ? [{ id: "rack", name: "Rack", body: "star", colour: "#e8893c", face: { state: "blocked" }, line: "voidcraft service waiting for you" },
                                                { id: "ledger", name: "Ledger", body: "drop", colour: "#3fd0c9", face: { state: "blocked" }, line: "6 invoices ready to send" },
                                                { id: "sage", name: "Sage", body: "flower", colour: "#a06bff", face: { state: "working" }, line: "Calc study plan for Friday" }]
                                             : home.bots.filter(function (b) { return b.kind !== "executive" && b.kind !== "worker" })
                            delegate: Rectangle {
                                required property var modelData
                                required property int index
                                readonly property var f: home.faceOf(modelData)
                                Layout.fillWidth: true
                                implicitHeight: 54
                                radius: 12
                                color: liMa.containsMouse ? Tokens.s2 : "transparent"
                                Behavior on color { ColorAnimation { duration: 180 } }
                                Rectangle { visible: index > 0; anchors.top: parent.top; width: parent.width; height: 1; color: Tokens.line }
                                RowLayout {
                                    anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 12; spacing: 12
                                    BotFace { size: 30; bodyName: f.body; color: f.colour; state: f.state }
                                    ColumnLayout {
                                        Layout.fillWidth: true; spacing: 1
                                        RowLayout {
                                            spacing: 6
                                            Text { text: f.name; color: Tokens.fg; font.pixelSize: 14; font.weight: Font.Medium; font.family: Theme.fontSans }
                                            Text { text: home.stateWord[f.state] || f.state; color: Tokens.faint; font.pixelSize: 12; font.family: Theme.fontSans }
                                        }
                                        Text { Layout.fillWidth: true; visible: text.length > 0; text: modelData.line || modelData.personality || ""
                                               color: Tokens.mut; font.pixelSize: 12; elide: Text.ElideRight; font.family: Theme.fontSans }
                                    }
                                }
                                MouseArea { id: liMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                            onClicked: home.openBot(modelData.id) }
                            }
                        }
                        Text {
                            Layout.fillWidth: true
                            visible: !home.demo && home.bots.length <= 1
                            text: qsTr("Just Cindro so far. Ask Cindro to suggest a specialist.")
                            color: Tokens.mut
                            font.pixelSize: 13
                            font.family: Theme.fontSans
                            wrapMode: Text.WordWrap
                        }
                    }
                }
            }

            // ---- devices | more ---------------------------------------------------
            Rise {
                order: 4
                Layout.fillWidth: true
                implicitHeight: row3.implicitHeight
                GridLayout {
                    id: row3
                    width: parent.width
                    columns: width < 650 ? 1 : 2
                    columnSpacing: 14
                    rowSpacing: 14
                    DevicesCard { Layout.fillWidth: true; Layout.preferredWidth: 125; Layout.alignment: Qt.AlignTop; demo: home.demo }
                    Card {
                        Layout.fillWidth: true
                        Layout.preferredWidth: 100
                        Layout.alignment: Qt.AlignTop
                        title: "More"
                        Repeater {
                            model: [["plans", "plans", "Plans", "Objectives, tasks and capacity"],
                                    ["files", "folder", "Files", "Bot folders and your laptop’s files"],
                                    ["sessions", "chat", "All chats", "Every conversation, searchable"]]
                            delegate: Rectangle {
                                required property var modelData
                                required property int index
                                Layout.fillWidth: true
                                implicitHeight: 50
                                radius: 12
                                color: moreMa.containsMouse ? Tokens.s2 : "transparent"
                                Rectangle { visible: index > 0; anchors.top: parent.top; width: parent.width; height: 1; color: Tokens.line }
                                RowLayout {
                                    anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 12; spacing: 12
                                    Icon { name: modelData[1]; size: 16; color: Tokens.fg }
                                    ColumnLayout {
                                        Layout.fillWidth: true; spacing: 0
                                        Text { text: modelData[2]; color: Tokens.fg; font.pixelSize: 13; font.family: Theme.fontSans }
                                        Text { Layout.fillWidth: true; text: modelData[3]; color: Tokens.faint; font.pixelSize: 12; font.family: Theme.fontSans; elide: Text.ElideRight }
                                    }
                                    Icon { name: "right"; size: 14; color: Tokens.faint }
                                }
                                MouseArea { id: moreMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                            onClicked: home.go(modelData[0]) }
                            }
                        }
                    }
                }
            }
        }
    }
}
