import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import "ModelSettings.js" as Models

// M4 / E18.07: the prototype BotPanel — one simple place for a bot: its face
// (96, tracks the pointer), name, "role · state", Pin, and Activity / Tasks /
// Library. Everything comes from bots.panel (E13: the server, never invented).
// M4 (8j): #050506 surface, padding 18/14/22, s2 r14 cards with hairline rows.
// Tasks shows this chat's talker/worker jobs live (jobs.list + job.changed)
// with state chips and an m:ss timer; Now adds the current job's status and
// its last 3 steps (jobs.get). `overlay` (narrow windows) adds the left-edge
// shadow and a close button. "Coding on your laptop" lists the chat's CLI
// coding jobs (job.agent set, docs/CODING_WORKERS.md) as CodingJobCards; a card
// asks the host for the big view (openCodingJob).
Rectangle {
    id: bp
    property string botId: "exec"
    property var panel: ({})
    property string tab: "activity"
    property bool hideSugg: false
    property bool choosingVoice: false
    property var voiceOptions: []
    property string voiceError: ""
    signal openComputer(string sessionId)
    signal say(string text)
    signal closeRequested()
    signal openCodingJob(string jobId)
    property bool overlay: false
    property var jobsFeed: null
    property string sessionId: ""          // this bot's standing chat
    property var fetchedJobs: []           // jobs.list for sessionId (active + recent)
    property var nowJob: null              // jobs.get of the job "Now" follows
    // this chat's jobs: the live feed wins over the fetched list; newest first
    readonly property var allJobs: {
        var byId = {}, out = []
        var live = jobsFeed ? jobsFeed.forSession(sessionId) : []
        for (var i = 0; i < live.length; i++) { byId[live[i].id] = true; out.push(live[i]) }
        for (var j = 0; j < fetchedJobs.length; j++) if (!byId[fetchedJobs[j].id]) out.push(fetchedJobs[j])
        var rank = function (x) { return x.state === "needs_input" ? 0 : x.active ? 1 : 2 }
        out.sort(function (a, b) { return rank(a) - rank(b) || (b.started || b.created || 0) - (a.started || a.created || 0) })
        return out
    }
    readonly property var jobs: allJobs.slice(0, 12)
    // the CLI coding jobs (Claude Code / Codex / Cursor on the laptop), active first
    readonly property var cliJobs: allJobs.filter(function (j) { return !!j.agent }).slice(0, 8)
    readonly property int cliRunning: cliJobs.filter(function (j) { return j.active }).length
    readonly property string cliFooter: {
        var labels = []
        for (var i = 0; i < cliJobs.length; i++) {
            var l = cliJobs[i].agent_label || ""
            if (l.length && labels.indexOf(l) < 0) labels.push(l)
        }
        return labels.length === 1 ? labels[0] + " never runs on the server." : "Coding agents never run on the server."
    }
    readonly property var focusJob: jobs.length && jobs[0].active ? jobs[0] : null
    readonly property var nowSteps: nowJob && focusJob && nowJob.id === focusJob.id ? (nowJob.steps || []).slice(-3) : []
    function loadJobs() {
        if (bridge.connected && sessionId.length)
            bridge.jobsCall("jobs.list", { "session_id": sessionId, "_tag": "panel" })
    }
    function loadNow() {
        if (bridge.connected && focusJob && String(focusJob.id).indexOf("demo-") !== 0)
            bridge.jobsCall("jobs.get", { "id": focusJob.id, "last": 3, "_tag": "panel-now" })
    }
    onSessionIdChanged: { fetchedJobs = []; nowJob = null; loadJobs() }
    onFocusJobChanged: {
        if (!focusJob) { nowJob = null; return }
        if (String(focusJob.id).indexOf("demo-") === 0 && !bridge.connected)
            nowJob = { id: focusJob.id, steps: [{ tool: "shell", status: "Read the failing job's log", ok: true },
                                                 { tool: "edit", status: "Pinned the flaky fixture's seed", ok: true },
                                                 { tool: "shell", status: "Running the test suite again" }] }
        else loadNow()
    }
    Timer { interval: 5000; repeat: true; running: bp.visible && bridge.connected && bp.focusJob !== null; onTriggered: bp.loadNow() }

    color: Tokens.light ? Tokens.bg : "#050506"
    readonly property var bot: panel.bot || ({})
    readonly property var ident: bot.identity || ({})
    readonly property var face: panel.face || ({})
    readonly property bool pinned: ((bridge.uiPrefs || {}).pins || []).indexOf(botId) >= 0
    readonly property var stateWord: ({ idle: "Idle", thinking: "Thinking", working: "Working", using_tool: "Using a tool", approval: "Waiting for approval", talking: "Talking", blocked: "Needs you",
                                       happy: "Done", sleeping: "Paused", alert: "Urgent", listening: "Listening", offline: "Offline" })
    function roleOf(k) { return k === "executive" ? "Executive" : k === "worker" ? "Worker" : "Specialist" }

    function load() { if (bridge.connected && botId.length) bridge.teamCall("bots.panel", { "id": botId }) }
    onBotIdChanged: { panel = ({}); choosingVoice = false; voiceError = ""; load() }
    Component.onCompleted: { load(); loadJobs() }
    Timer { interval: 8000; running: bp.visible && bridge.connected; repeat: true; onTriggered: bp.load() }
    Connections {
        target: bridge
        function onJobsResult(method, result, error) {
            if (error || !result) return
            if (method === "jobs.list" && result._tag === "panel")
                bp.fetchedJobs = (result.jobs || []).filter(function (j) { return j.session_id === bp.sessionId })
            else if (method === "jobs.get" && result._tag === "panel-now" && result.job && bp.focusJob && result.job.id === bp.focusJob.id)
                bp.nowJob = result.job
        }
        function onJobChanged(job) {
            if (!job || job.session_id !== bp.sessionId) return
            bp.fetchedJobs = bp.fetchedJobs.filter(function (j) { return j.id !== job.id }).concat([job])
            if (bp.focusJob && job.id === bp.focusJob.id) bp.loadNow()
        }
        function onConnectedChanged() { if (bridge.connected) bp.loadJobs() }
        function onTeamResult(method, result, error) {
            if (method === "bots.panel" && !error && result.bot && result.bot.id === bp.botId) bp.panel = result
            if (method === "bots.voice.set" && bp.choosingVoice) {
                bp.voiceError = error
                if (!error && result.id === bp.botId) { bp.choosingVoice = false; bp.load() }
            }
        }
        function onVoicesListed(rows) {
            bp.voiceOptions = [{ id: "", label: "Server default" }].concat(rows)
        }
        function onVoiceCloneResult(ok, error) {
            if (!ok && bp.choosingVoice) bp.voiceError = error
        }
        function onTeamChanged() { bp.load() }
        function onIntelChanged() { if (bp.visible) bp.load() }
    }
    function togglePin() {
        var pins = (((bridge.uiPrefs || {}).pins) || []).slice()
        var i = pins.indexOf(botId)
        if (i >= 0) pins.splice(i, 1); else pins.push(botId)
        bridge.setUiPrefs({ "pins": pins })
    }

    ModelProfileSheet { id: brainEditor }

    Rectangle { anchors.left: parent.left; width: 1; height: parent.height; color: Tokens.line }
    // overlay: the `-30px 0 60px -20px` shadow along the left edge
    Rectangle {
        visible: bp.overlay
        anchors.right: parent.left
        anchors.rightMargin: -10
        width: 50
        height: parent.height
        z: -1
        gradient: Gradient {
            orientation: Gradient.Horizontal
            GradientStop { position: 0; color: Qt.rgba(0, 0, 0, 0) }
            GradientStop { position: 1; color: Qt.rgba(0, 0, 0, Tokens.light ? 0.16 : 0.6) }
        }
    }
    Btn {
        visible: bp.overlay
        z: 2
        anchors.top: parent.top; anchors.right: parent.right; anchors.margins: 10
        small: true; variant: "ghost"; icon: "x"
        Accessible.name: qsTr("Close panel")
        onClicked: bp.closeRequested()
    }

    Flickable {
        anchors.fill: parent
        anchors.leftMargin: 1
        contentHeight: col.implicitHeight + 18 + 22
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ColumnLayout {
            id: col
            x: 14; y: 18
            width: parent.width - 28
            spacing: 14

            // ---- head ----
            ColumnLayout {
                Layout.fillWidth: true
                // the Seg's fixed width would otherwise cap the column and pull
                // the head off-centre
                Layout.maximumWidth: Number.POSITIVE_INFINITY
                spacing: 6
                BotFace {
                    Layout.alignment: Qt.AlignHCenter
                    size: 96
                    track: true
                    bodyName: bp.face.body || bp.ident.body || "blob"
                    color: bp.face.colour || bp.ident.colour || "#f4f4f5"
                    state: !bridge.connected ? "offline" : bp.face.state || "idle"
                    personality: bp.ident.personality || bp.bot.personality || ""
                }
                Text { Layout.alignment: Qt.AlignHCenter; text: bp.ident.name || bp.bot.name || ""; color: Tokens.fg
                       font.family: Theme.fontSans; font.pixelSize: 17; font.weight: Font.DemiBold }
                Text { Layout.alignment: Qt.AlignHCenter; text: bp.roleOf(bp.bot.kind) + " · " + (bp.stateWord[bp.face.state] || "Idle")
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                Btn { Layout.alignment: Qt.AlignHCenter; small: true; variant: "ghost"; icon: "pin"; text: bp.pinned ? "Unpin" : "Pin"
                      onClicked: bp.togglePin() }
                Seg {
                    Layout.alignment: Qt.AlignHCenter
                    small: true
                    options: [["activity", "Activity"], ["tasks", "Tasks"], ["library", "Library"]]
                    value: bp.tab
                    onPicked: function (v) { bp.tab = v }
                }
            }

            // ---- tab body (pgIn on switch) ----
            ColumnLayout {
                id: body
                Layout.fillWidth: true
                spacing: 14
                property real t: 1
                opacity: t
                transform: Translate { y: (1 - body.t) * 10 }
                Connections { target: bp; function onTabChanged() { body.t = 0; tabIn.restart() } }
                NumberAnimation { id: tabIn; target: body; property: "t"; to: 1; duration: Theme.reducedMotion ? 0 : 420
                                  easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }

                // Activity
                Section {
                    visible: bp.tab === "activity" && !bp.hideSugg && (bp.panel.suggestions || []).length > 0
                    label: "Suggested"; linkText: "Hide"; onLink: bp.hideSugg = true
                    Repeater {
                        model: bp.panel.suggestions || []
                        delegate: PRow {
                            required property var modelData
                            icon: "spark"; text: modelData.text; chevron: true
                            onClicked: bp.say(modelData.text)
                        }
                    }
                }
                Section {
                    visible: bp.tab === "activity"
                    label: "Computer"
                    // .bp-comp: name + state, and the live thumbnail (E18.04)
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: 92
                        radius: 12
                        color: compMa.containsMouse ? Tokens.s2 : "transparent"
                        Behavior on color { ColorAnimation { duration: 150 } }
                        RowLayout {
                            anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 10; spacing: 10
                            ColumnLayout {
                                Layout.fillWidth: true; spacing: 2
                                Text { Layout.fillWidth: true; text: (bp.ident.name || "Its") + "’s computer"; color: Tokens.fg; elide: Text.ElideRight
                                       font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold }
                                Text { Layout.fillWidth: true; elide: Text.ElideRight
                                       text: deskThumb.asleep ? "Asleep" : !bridge.connected ? "Offline" : deskThumb.live ? "Live · Cindro Core"
                                             : bp.panel.computer && bp.panel.computer.state ? bp.panel.computer.state.replace("_", " ") : "No live preview"
                                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                            }
                            BotDeskThumb { id: deskThumb; botId: bp.botId; active: bp.visible && bp.tab === "activity"
                                           Layout.preferredWidth: 112; Layout.preferredHeight: 70 }
                        }
                        MouseArea { id: compMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                    onClicked: bp.openComputer((bp.panel.computer || {}).session_id || "") }
                    }
                }
                Section {
                    visible: bp.tab === "activity"
                    label: "Now"
                    PRow {
                        text: bp.focusJob ? (bp.focusJob.status || bp.focusJob.title || "Working") : ((bp.panel.activity || {}).label || "Idle")
                        sub: bp.focusJob && bp.focusJob.status ? bp.focusJob.title : ""
                        value: bp.focusJob && bp.jobsFeed ? bp.jobsFeed.elapsed(bp.focusJob) : ""
                        clickable: false
                    }
                    Repeater {
                        model: bp.nowSteps
                        delegate: PRow {
                            required property var modelData
                            icon: modelData.ok === false ? "alert" : modelData.ok === true ? "check" : "more"
                            iconColor: modelData.ok === false ? Tokens.red : modelData.ok === true ? Tokens.green : Tokens.blue
                            text: modelData.status || String(modelData.tool || "").replace(/__/g, ".").replace(/_/g, " ")
                            small: true
                            clickable: false
                        }
                    }
                }
                // CLI coding jobs on the laptop (the prototype's CCSection)
                ColumnLayout {
                    visible: bp.tab === "activity" && bp.cliJobs.length > 0
                    Layout.fillWidth: true
                    spacing: 6
                    RowLayout {
                        Layout.fillWidth: true
                        Text { text: "Coding on your laptop"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                        Item { Layout.fillWidth: true }
                        Text { text: bp.cliRunning + " running"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11 }
                    }
                    Repeater {
                        model: bp.cliJobs
                        delegate: CodingJobCard {
                            required property var modelData
                            Layout.fillWidth: true
                            job: modelData
                            onOpenRequested: function (id) { bp.openCodingJob(id) }
                            onStopRequested: function (id) { if (String(id).indexOf("demo-") !== 0) bridge.jobsCall("jobs.cancel", { "id": id }) }
                        }
                    }
                    Text { Layout.fillWidth: true; text: bp.cliFooter; wrapMode: Text.Wrap
                           color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11 }
                }
                Section {
                    visible: bp.tab === "activity"
                    label: "Voice & brain"
                    PRow {
                        text: "Voice"
                        value: (bp.panel.voice_brain || {}).voice || "Server default"
                        clickable: !!bp.bot.id && bp.bot.kind !== "worker" && bp.bot.archived !== true
                        chevron: clickable
                        onClicked: { bp.choosingVoice = !bp.choosingVoice; bp.voiceError = ""; if (bp.choosingVoice) bridge.listVoices() }
                    }
                    ColumnLayout {
                        visible: bp.choosingVoice
                        Layout.fillWidth: true
                        CindroComboBox {
                            id: botVoice
                            Layout.fillWidth: true
                            model: bp.voiceOptions
                            textRole: "label"
                            valueRole: "id"
                            onModelChanged: currentIndex = Math.max(0, indexOfValue(bp.bot.voice_id || ""))
                        }
                        RowLayout {
                            Btn {
                                small: true; text: "Preview"
                                enabledBtn: botVoice.currentIndex > 0
                                onClicked: { bp.voiceError = ""; bridge.previewVoice(botVoice.currentValue) }
                            }
                            Btn {
                                small: true; text: "Save voice"
                                enabledBtn: botVoice.currentIndex >= 0
                                onClicked: bridge.teamCall("bots.voice.set", { id: bp.botId, voice_id: botVoice.currentValue })
                            }
                        }
                        Text {
                            Layout.fillWidth: true; visible: bp.voiceError.length > 0
                            text: bp.voiceError; color: Theme.danger; wrapMode: Text.WordWrap
                        }
                    }
                    PRow {
                        readonly property var settings: bp.panel.voice_brain || ({})
                        text: "Configure model"
                        sub: Models.name(settings.provider) + " · " + Models.modelLabel(settings.model)
                        chevron: true
                        clickable: !!bp.bot.id && bp.bot.kind !== "worker" && bp.bot.archived !== true
                        onClicked: brainEditor.openFor("agent:" + bp.botId, bp.bot.name, {}, bp.face, false, false)
                    }
                    PRow { text: "Personality"; value: bp.ident.personality || bp.bot.personality || "—"; clickable: false }
                }
                // Tasks
                Section {
                    visible: bp.tab === "tasks"
                    label: "Tasks"
                    Repeater {
                        model: bp.jobs
                        delegate: JobRow { required property var modelData; job: modelData; feed: bp.jobsFeed }
                    }
                    Repeater {
                        model: bp.panel.tasks || []
                        delegate: PRow { required property var modelData; text: modelData.title; value: modelData.status; clickable: false }
                    }
                    PRow { visible: bp.jobs.length === 0 && (bp.panel.tasks || []).length === 0; text: "No tasks right now."; faint: true; clickable: false }
                }
                // Library
                Section {
                    visible: bp.tab === "library"
                    label: "Files"
                    Repeater {
                        model: ((bp.panel.library || {}).files || []).slice(0, 12)
                        delegate: PRow { required property var modelData; icon: "folder"; text: modelData.name; clickable: false }
                    }
                    PRow { visible: ((bp.panel.library || {}).files || []).length === 0; text: "No folder of its own yet."; faint: true; clickable: false }
                }
                Section {
                    visible: bp.tab === "library"
                    label: "Remembers"
                    PRow { text: ((bp.panel.library || {}).memories || 0) > 0
                                 ? ((bp.panel.library || {}).memories + " private memories") : "Nothing private yet; it uses shared memory."
                           faint: ((bp.panel.library || {}).memories || 0) === 0; clickable: false }
                }
                Section {
                    visible: bp.tab === "library"
                    label: "Skills"
                    Repeater {
                        model: ((bp.panel.library || {}).skills || []).slice(0, 6)
                        delegate: PRow { required property var modelData; icon: "spark"; text: modelData; clickable: false }
                    }
                }
            }
        }
    }

    // the prototype .bp-sec / .bp-lbl / .bp-card
    component Section: ColumnLayout {
        default property alias rows: card.data
        property string label: ""
        property string linkText: ""
        signal link()
        Layout.fillWidth: true
        spacing: 6
        RowLayout {
            Layout.fillWidth: true
            Text { text: label; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
            Item { Layout.fillWidth: true }
            Text { visible: linkText.length > 0; text: linkText; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
                   MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: link() } }
        }
        Rectangle {
            Layout.fillWidth: true
            implicitHeight: card.implicitHeight
            radius: 14
            color: Tokens.s2
            border.width: 1
            border.color: Tokens.line
            ColumnLayout { id: card; width: parent.width; spacing: 0 }
        }
    }
    component PRow: Rectangle {
        id: pr
        property string icon: ""
        property string text: ""
        property string sub: ""
        property string value: ""
        property bool chevron: false
        property bool clickable: true
        property bool faint: false
        property bool small: false
        property color iconColor: Tokens.fg
        signal clicked()
        Layout.fillWidth: true
        implicitHeight: Math.max(pr.small ? 34 : 40, prCol.implicitHeight + 18, prValue.visible ? prValue.implicitHeight + 18 : 0)
        color: "transparent"
        // hairline between rows (the first visible row sits at y 0)
        Rectangle { visible: pr.y > 0; anchors.top: parent.top; anchors.left: parent.left; anchors.right: parent.right
                    anchors.leftMargin: 12; anchors.rightMargin: 12; height: 1; color: Tokens.line }
        Rectangle { anchors.fill: parent; anchors.margins: 3; radius: 10
                    color: prMa.containsMouse && pr.clickable ? Tokens.s3 : "transparent" }
        RowLayout {
            anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 12; spacing: 10
            Icon { visible: pr.icon.length > 0; name: pr.icon; size: pr.small ? 13 : 15; color: pr.iconColor }
            ColumnLayout {
                id: prCol
                Layout.fillWidth: true; spacing: 1
                Text { Layout.fillWidth: true; text: pr.text; color: pr.faint ? Tokens.faint : pr.small ? Tokens.mut : Tokens.fg; font.family: Theme.fontSans
                       font.pixelSize: pr.faint || pr.small ? 12 : 13; wrapMode: Text.WordWrap; maximumLineCount: 3; elide: Text.ElideRight }
                Text {
                    Layout.fillWidth: true
                    visible: pr.sub.length > 0
                    text: pr.sub
                    color: Tokens.faint
                    font.family: Theme.fontSans
                    font.pixelSize: 12
                    wrapMode: Text.Wrap
                }
            }
            Text {
                id: prValue
                Layout.maximumWidth: Math.max(0, pr.width * 0.54)
                visible: pr.value.length > 0
                text: pr.value
                textFormat: Text.PlainText
                color: Tokens.mut
                font.family: Theme.fontSans
                font.pixelSize: 12
                wrapMode: Text.Wrap
            }
            Icon { visible: pr.chevron; name: "right"; size: 14; color: Tokens.faint }
        }
        MouseArea { id: prMa; anchors.fill: parent; hoverEnabled: true; enabled: pr.clickable; cursorShape: Qt.PointingHandCursor; onClicked: pr.clicked() }
    }
    // one talker/worker job: title + state chip, then status · m:ss
    component JobRow: Rectangle {
        id: jr
        property var job: ({})
        property var feed: null
        readonly property bool needsYou: job.state === "needs_input"
        Layout.fillWidth: true
        implicitHeight: jrCol.implicitHeight + 20
        color: "transparent"
        Rectangle { visible: jr.y > 0; anchors.top: parent.top; anchors.left: parent.left; anchors.right: parent.right
                    anchors.leftMargin: 12; anchors.rightMargin: 12; height: 1; color: Tokens.line }
        // amber wash + glow while it waits for you
        Rectangle {
            anchors.fill: parent; anchors.margins: 3; radius: 10
            visible: jr.needsYou
            color: Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.06)
            border.width: 1
            border.color: Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.28)
            NeedGlow { radius: parent.radius }
        }
        ColumnLayout {
            id: jrCol
            anchors.left: parent.left; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            anchors.leftMargin: 12; anchors.rightMargin: 12
            spacing: 4
            RowLayout {
                Layout.fillWidth: true; spacing: 8
                Text { Layout.fillWidth: true; text: jr.job.title || "Job"; color: jr.job.state === "cancelled" ? Tokens.faint : Tokens.fg
                       font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium; elide: Text.ElideRight }
                Chip { kind: jr.feed ? jr.feed.kindOf(jr.job.state) : ""; text: jr.feed ? jr.feed.labelOf(jr.job.state) : (jr.job.state || "") }
            }
            RowLayout {
                Layout.fillWidth: true; spacing: 8
                Text { Layout.fillWidth: true; elide: Text.ElideRight
                       text: jr.needsYou && jr.job.question ? jr.job.question
                             : jr.job.status || (jr.job.state === "failed" ? (jr.job.error || "") : jr.job.state === "done" ? "Finished" : "")
                       color: jr.needsYou ? Tokens.amber : Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                Text { visible: text.length > 0; text: jr.feed ? jr.feed.elapsed(jr.job) : ""
                       color: Tokens.faint; font.family: Theme.fontMono; font.pixelSize: 11 }
            }
        }
    }
}
