import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 / E18.07: Bots — the prototype LChat: left, PINNED bots as a face grid
// (ui.prefs pins, synced across devices) and CHATS (every other bot, with a
// pin button); centre, the chat with the bot's header (face, name, "role ·
// thinks on cindro-core", panel toggle); right, the BotPanel. Picking a bot
// opens its ONE standing session (E13).
// M4 (8i): columns 240 / flex / 320. Under 1100px the panel is an overlay that
// slides in from the right. Detailed mode adds Workers: every active
// talker/worker job (JobsFeed) with its state chip and status, then the
// helpers bots started (HelpersList) that are not a job's worker. Simple
// mode lists no workers at all (one chat per bot).
Item {
    id: page
    property alias chat: chatPanel
    property var bots: []
    property string botId: "exec"
    property string resolvedSession: ""
    property string resolvedBotId: ""
    property bool active: false
    property string pendingMessage: ""
    property string openError: ""
    property bool resolving: false
    readonly property bool hasStandingChat: resolvedBotId === botId && resolvedSession.length > 0
                                            && resolvedSession === bridge.sessionId
    readonly property bool viewingTask: !resolving && !hasStandingChat && bridge.sessionId.length > 0
    onActiveChanged: {
        if (active && resolvedSession.length === 0 && bridge.sessionId.length === 0 && bridge.connected)
            pick(botId)
    }
    property bool showPanel: true
    // under 1100px the panel overlays the chat; it starts closed there
    readonly property bool overlayPanel: width < 1100
    property bool overlayOpen: false
    readonly property bool panelShown: overlayPanel ? overlayOpen : showPanel
    function togglePanel() { if (overlayPanel) overlayOpen = !overlayOpen; else showPanel = !showPanel }
    property var jobsFeed: null
    property bool botsLoaded: false
    property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    signal requestComputerPage()
    signal requestVoice()
    signal requestAgents()
    signal requestSkills()

    readonly property var pins: (bridge.uiPrefs || {}).pins || []
    readonly property var allBots: demo ? [
        { id: "exec", kind: "executive", identity: { name: "Cindro", body: "blob", colour: "#f4f4f5" }, face: { state: "idle" } },
        { id: "forge", kind: "specialist", identity: { name: "Forge", body: "cloud", colour: "#f5a524" }, face: { state: "working" }, personality: "CI failed overnight on #212 — on it" },
        { id: "sage", kind: "specialist", identity: { name: "Sage", body: "circle", colour: "#6aa8ff" }, face: { state: "idle" }, personality: "Calc study plan for Friday" },
        { id: "brief", kind: "specialist", identity: { name: "Brief", body: "star", colour: "#a06bff" }, face: { state: "idle" }, personality: "Practice moved to 4:00" },
        { id: "ledger", kind: "specialist", identity: { name: "Ledger", body: "drop", colour: "#3fd0c9" }, face: { state: "blocked" }, personality: "Six spring invoices are ready" },
        { id: "rack", kind: "specialist", identity: { name: "Rack", body: "star", colour: "#e8893c" }, face: { state: "blocked" }, personality: "Voidcraft is lagging: the service has been up 21 days" }]
        : bots.filter(function (b) { return b.kind !== "worker" })
    function f(b) {
        var i = b.identity || {}
        return { id: b.id, name: i.name || b.name || "Cindro", body: i.body || b.body || "blob", colour: i.colour || b.colour || "#f4f4f5",
                 state: !bridge.connected && !page.demo ? "offline" : (b.face || {}).state || "idle",
                 personality: i.personality || b.personality || "", line: b.personality || "" }
    }
    function botOf(id) { for (var i = 0; i < allBots.length; i++) if (allBots[i].id === id) return f(allBots[i]); return f({ id: id }) }
    readonly property var pinnedBots: demo ? [allBots[0], allBots[1], allBots[2]]
                                           : allBots.filter(function (b) { return pins.indexOf(b.id) >= 0 })
    readonly property var chatBots: demo ? allBots.slice(3)
                                         : allBots.filter(function (b) { return pins.indexOf(b.id) < 0 })

    function pick(id, message) {
        botId = id
        pendingMessage = message || ""
        openError = ""
        resolving = bridge.connected
        if (resolving)
            bridge.teamCall("bots.standing", { "id": id })
        else
            openError = "Connect to cindro-core to open this conversation."
    }
    // Session tree for the Workers list; refreshed while this page is open in
    // Detailed mode (Simple shows no workers, so it never polls).
    property var helperRows: []
    Timer {
        interval: 3000; repeat: true; triggeredOnStart: true
        running: page.active && bridge.connected && !page.demo && Theme.detailedChat
        onTriggered: bridge.loadSubAgentTree()
    }
    function togglePin(id) {
        var p = pins.slice(); var i = p.indexOf(id)
        if (i >= 0) p.splice(i, 1); else p.push(id)
        bridge.setUiPrefs({ "pins": p })
    }
    function openBig(kind) {
        var b = botOf(botId)
        bigView.show(b.id, b.name, b.body, b.colour, b.state, kind)
    }
    Component.onCompleted: {
        if (bridge.connected) bridge.teamCall("bots.list", {})
        var args = Qt.application.arguments
        if (args.indexOf("--bigview") >= 0) openBig("desk")
        // design QA: --bot-panel opens the overlay panel, --bot-tab <tab> picks its tab
        if (args.indexOf("--bot-panel") >= 0) overlayOpen = true
        // design QA: --coding-big opens the bot's first CLI coding job full size
        if (args.indexOf("--coding-big") >= 0)
            Qt.callLater(function () { if (botPanel.cliJobs.length) codingView.show(botPanel.cliJobs[0].id) })
        var t = args.indexOf("--bot-tab")
        if (t >= 0 && t + 1 < args.length) botPanel.tab = args[t + 1]
    }
    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) {
                bridge.teamCall("bots.list", {})
                if (page.active && bridge.sessionId.length === 0)
                    page.pick(page.botId, page.pendingMessage)
            }
        }
        function onTeamChanged() { bridge.teamCall("bots.list", {}) }
        function onSubAgentTree(rows) { page.helperRows = rows }
        function onTeamResult(method, result, error) {
            if (method === "bots.list") page.botsLoaded = true
            if (method === "bots.list" && !error) {
                page.bots = result.bots || []
            } else if (method === "bots.standing" && !error && result.bot_id === page.botId) {
                page.resolving = false
                page.resolvedBotId = result.bot_id
                page.resolvedSession = result.session_id
                if (result.session_id !== bridge.sessionId)
                    bridge.openSession(result.session_id)
                var message = page.pendingMessage
                page.pendingMessage = ""
                if (message.length)
                    chatPanel.injectUser(message)
            } else if (method === "bots.standing" && error) {
                page.resolving = false
                page.openError = error
            }
        }
    }

    RowLayout {
        anchors.fill: parent
        spacing: 0

        // ---- left: pinned + chats ----
        Rectangle {
            Layout.preferredWidth: page.width < 760 ? 168 : 240
            Layout.fillHeight: true
            color: Tokens.bg
            Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Tokens.line }
            Flickable {
                anchors.fill: parent
                anchors.rightMargin: 1
                contentHeight: side.implicitHeight + 28
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                ColumnLayout {
                    id: side
                    x: 10; y: 16
                    width: parent.width - 20
                    spacing: 6
                    // loading: shimmer rows shaped like chat rows
                    Repeater {
                        model: !page.demo && bridge.connected && !page.botsLoaded ? 4 : 0
                        delegate: RowLayout {
                            required property int index
                            Layout.fillWidth: true
                            Layout.leftMargin: 10
                            Layout.topMargin: 8
                            spacing: 10
                            Rectangle { width: 26; height: 26; radius: 13; color: Tokens.s2; clip: true; Shimmer {} }
                            ColumnLayout {
                                Layout.fillWidth: true; spacing: 6
                                Rectangle { Layout.preferredWidth: 70 + (index % 2) * 30; height: 10; radius: 5; color: Tokens.s2; clip: true; Shimmer {} }
                                Rectangle { Layout.fillWidth: true; Layout.rightMargin: 20 + index * 8; height: 8; radius: 4; color: Tokens.s2; clip: true; Shimmer {} }
                            }
                        }
                    }
                    Text { visible: page.pinnedBots.length > 0; Layout.leftMargin: 8; text: "PINNED"; color: Tokens.faint
                           font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
                    GridLayout {
                        visible: page.pinnedBots.length > 0
                        Layout.fillWidth: true
                        columns: 3
                        columnSpacing: 4
                        rowSpacing: 4
                        Repeater {
                            model: page.pinnedBots
                            delegate: Rectangle {
                                required property var modelData
                                readonly property var fb: page.f(modelData)
                                readonly property bool on: page.botId === modelData.id
                                Layout.fillWidth: true
                                implicitHeight: 80
                                radius: 14
                                color: on ? Tokens.s3 : (pinMa.containsMouse ? Tokens.s2 : "transparent")
                                Behavior on color { ColorAnimation { duration: Theme.animatedDuration(150) } }
                                ColumnLayout {
                                    anchors.centerIn: parent
                                    spacing: 6
                                    BotFace { Layout.alignment: Qt.AlignHCenter; size: 44; bodyName: fb.body; color: fb.colour; personality: fb.personality; state: fb.state }
                                    Text { Layout.alignment: Qt.AlignHCenter; text: fb.name; color: on ? Tokens.fg : Tokens.mut
                                           font.family: Theme.fontSans; font.pixelSize: 12; elide: Text.ElideRight }
                                }
                                MouseArea { id: pinMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                            onClicked: page.pick(modelData.id) }
                            }
                        }
                    }
                    Text { visible: page.chatBots.length > 0; Layout.leftMargin: 8; Layout.topMargin: 12; text: "CHATS"; color: Tokens.faint
                           font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
                    Repeater {
                        model: page.chatBots
                        delegate: Rectangle {
                            required property var modelData
                            readonly property var fb: page.f(modelData)
                            readonly property bool on: page.botId === modelData.id
                            Layout.fillWidth: true
                            implicitHeight: 60
                            radius: 12
                            color: on ? Tokens.s3 : (rowMa.containsMouse ? Tokens.s2 : "transparent")
                            Behavior on color { ColorAnimation { duration: Theme.animatedDuration(150) } }
                            RowLayout {
                                anchors.fill: parent; anchors.leftMargin: 10; anchors.rightMargin: 6; spacing: 10
                                BotFace { size: 26; bodyName: fb.body; color: fb.colour; personality: fb.personality; state: fb.state }
                                ColumnLayout {
                                    Layout.fillWidth: true; spacing: 1
                                    Text { text: fb.name; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                                    Text { Layout.fillWidth: true; text: fb.line; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; elide: Text.ElideRight }
                                }
                                Item {
                                    width: 24; height: 24
                                    opacity: rowMa.containsMouse ? 1 : 0
                                    Behavior on opacity { NumberAnimation { duration: 150 } }
                                    Icon { anchors.centerIn: parent; name: "pin"; size: 14; color: Tokens.mut }
                                    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: page.togglePin(modelData.id) }
                                }
                            }
                            MouseArea { id: rowMa; anchors.fill: parent; anchors.rightMargin: 30; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                        onClicked: page.pick(modelData.id) }
                        }
                    }
                    // Detailed: one "Workers" list. Every active talker/worker job
                    // (jobs.list), then the helpers bots started that are not a job's
                    // worker session (those are already listed as their job).
                    ColumnLayout {
                        id: workers
                        objectName: "botsWorkers"
                        readonly property var jobs: page.jobsFeed ? page.jobsFeed.active : []
                        visible: Theme.detailedChat
                        Layout.fillWidth: true
                        spacing: 2
                        Text { Layout.leftMargin: 8; Layout.topMargin: 12; Layout.bottomMargin: 4; text: qsTr("Workers"); color: Tokens.faint
                               font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
                        Text { visible: workers.jobs.length === 0 && !helpersList.visible; Layout.leftMargin: 8; Layout.fillWidth: true
                               wrapMode: Text.WordWrap; text: qsTr("No workers running."); color: Tokens.faint
                               font.family: Theme.fontSans; font.pixelSize: 12 }
                        Repeater {
                            model: workers.jobs
                            delegate: Rectangle {
                                id: wrow
                                required property var modelData
                                Layout.fillWidth: true
                                implicitHeight: wcol.implicitHeight + 16
                                radius: 10
                                color: wma.containsMouse ? Tokens.s2 : "transparent"
                                Behavior on color { ColorAnimation { duration: Theme.animatedDuration(150) } }
                                NeedGlow { active: wrow.modelData.state === "needs_input"; radius: wrow.radius }
                                ColumnLayout {
                                    id: wcol
                                    anchors.left: parent.left; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                    anchors.leftMargin: 8; anchors.rightMargin: 6
                                    spacing: 3
                                    RowLayout {
                                        Layout.fillWidth: true; spacing: 6
                                        Text { Layout.fillWidth: true; text: wrow.modelData.title || "Job"; textFormat: Text.PlainText
                                               color: Tokens.fg; elide: Text.ElideRight
                                               font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                                        Chip { kind: page.jobsFeed.kindOf(wrow.modelData.state); text: page.jobsFeed.labelOf(wrow.modelData.state) }
                                    }
                                    Text { Layout.fillWidth: true; visible: text.length > 0; elide: Text.ElideRight; textFormat: Text.PlainText
                                           text: (wrow.modelData.status || "") + (wrow.modelData.state === "running" ? "  " + page.jobsFeed.elapsed(wrow.modelData) : "")
                                           color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                                }
                                MouseArea { id: wma; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                            onClicked: if (wrow.modelData.session_id && !page.demo) bridge.openSession(wrow.modelData.session_id) }
                            }
                        }
                        HelpersList {
                            id: helpersList
                            Layout.fillWidth: true
                            showHeader: false
                            bots: page.bots
                            rows: page.helperRows
                            hideIds: workers.jobs.map(function (j) { return "" + (j.worker_session_id || "") })
                            onOpenHelper: function (sid) { bridge.openSession(sid) }
                        }
                    }
                }
            }
        }

        // ---- centre: the chat ----
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.preferredWidth: 0
            Layout.minimumWidth: 0
            clip: true
            spacing: 0
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: 62
                color: Tokens.bg
                Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Tokens.line }
                RowLayout {
                    anchors.fill: parent; anchors.leftMargin: 24; anchors.rightMargin: 24; spacing: 10
                    BotFace { size: 30; bodyName: page.botOf(page.botId).body; color: page.botOf(page.botId).colour; personality: page.botOf(page.botId).personality; state: page.botOf(page.botId).state }
                    ColumnLayout {
                        Layout.fillWidth: true; spacing: 0
                        Text { text: page.viewingTask ? "Task session" : page.botOf(page.botId).name; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                        Text { text: page.viewingTask ? "" : (page.botId === "exec" ? "Executive" : "Specialist") + " · thinks on cindro-core"
                               color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                    }
                    Btn { small: true; variant: "ghost"; icon: "panel"; text: page.width >= 790 ? qsTr("Companion details") : ""
                          Accessible.name: qsTr("Companion details")
                          onClicked: page.togglePanel() }
                }
            }
            Text {
                visible: page.openError.length > 0
                Layout.fillWidth: true
                Layout.leftMargin: 16
                Layout.rightMargin: 16
                text: page.openError
                wrapMode: Text.WordWrap
                color: Tokens.mut
            }
            Item {
                id: loadingConversation
                visible: page.resolving
                Layout.fillWidth: true
                Layout.fillHeight: true
                Column {
                    x: 22; y: 26
                    spacing: 12
                    Repeater {
                        model: [0.44, 0.65, 0.33]
                        delegate: Rectangle {
                            required property real modelData
                            width: Math.max(0, (loadingConversation.width - 44) * modelData)
                            height: 18
                            radius: 9
                            color: Tokens.s2
                        }
                    }
                }
                Accessible.name: qsTr("Opening conversation")
            }
            JarvisPanel {
                id: chatPanel
                property real reveal: conversationReady ? 1 : 0
                opacity: reveal
                transform: Translate { x: (1 - chatPanel.reveal) * 8 }
                Behavior on reveal { NumberAnimation { duration: Theme.animatedDuration(175); easing.type: Easing.OutCubic } }
                compact: true
                conversationReady: page.demo || page.hasStandingChat || page.viewingTask
                serverEcho: page.hasStandingChat
                visible: conversationReady
                onRequestBotConversation: function(id) { page.pick(id) }
                onOpenCodingJob: function(id) { codingView.show(id) }
                onReturnToBotConversation: page.pick(page.botId)
                botName: page.botOf(page.botId).name
                botBody: page.botOf(page.botId).body
                botColour: page.botOf(page.botId).colour
                Layout.fillWidth: true
                Layout.preferredWidth: 0
                Layout.minimumWidth: 0
                Layout.fillHeight: true
                onRequestComputerPage: page.requestComputerPage()
                onRequestVoice: page.requestVoice()
                onRequestAgents: page.requestAgents()
                onRequestSkills: page.requestSkills()
            }
        }

        // ---- right: room for the docked bot panel (wide windows) ----
        Item {
            Layout.preferredWidth: !page.overlayPanel && page.showPanel ? 320 : 0
            Layout.fillHeight: true
            Behavior on Layout.preferredWidth { NumberAnimation { duration: Motion.d(225); easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease } }
        }
    }

    // under 1100px: a scrim behind the overlay panel; a click outside closes it
    Rectangle {
        anchors.fill: parent
        visible: page.overlayPanel && opacity > 0
        color: Qt.rgba(0, 0, 0, Tokens.light ? 0.12 : 0.35)
        opacity: page.overlayPanel && page.overlayOpen ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Motion.d(350); easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease } }
        MouseArea { anchors.fill: parent; enabled: parent.visible; onClicked: page.overlayOpen = false }
    }

    // ---- right: the bot panel (docked, or an overlay sliding in from the right) ----
    BotPanel {
        id: botPanel
        width: 320
        height: parent.height
        x: page.width - (page.panelShown ? width : (page.overlayPanel ? -24 : 0))
        Behavior on x { enabled: page.overlayPanel; NumberAnimation { duration: Motion.d(350); easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease } }
        visible: x < page.width
        overlay: page.overlayPanel
        clip: false
        jobsFeed: page.jobsFeed
        sessionId: page.hasStandingChat ? page.resolvedSession : (page.demo ? "demo-" + page.botId : "")
        onCloseRequested: page.overlayOpen = false
        botId: page.botId
        // --demo: no server, so show the picked bot from the sample team
        panel: page.demo ? ({ bot: { id: page.botId, kind: page.botId === "exec" ? "executive" : "specialist",
                                      identity: page.allBots.filter(function (b) { return b.id === page.botId })[0].identity },
                              face: { body: page.botOf(page.botId).body, colour: page.botOf(page.botId).colour, state: page.botOf(page.botId).state },
                              suggestions: [{ text: "Create a routine" }, { text: "Plan my evening" }],
                              activity: { label: "Watching today. Two things need you." },
                              voice_brain: { voice: "Default 1.0×", brain: "claude" } }) : ({})
        onOpenComputer: function (sid) { page.openBig("desk") }
        onSay: function (text) { page.pick(page.botId, text) }
        onOpenCodingJob: function (id) { codingView.show(id) }
    }

    // E18.08: the bot's computer / app, full size over the page; Esc closes.
    BigView { id: bigView; anchors.fill: parent }
    // A CLI coding job (Claude Code / Codex / Cursor on the laptop), full size.
    CodingBigView {
        id: codingView
        anchors.fill: parent
        jobs: botPanel.cliJobs
        botName: page.botOf(page.botId).name
    }
}
