import QtQuick
import QtQuick.Layouts
import CindroSidebar

// Detailed-mode job card (docs/TALKER_WORKER.md › UI). Header: title, state chip,
// m:ss timer, device chip. Expanding fetches jobs.get and lists the job's steps
// as .tool cards: the step's status phrase + the raw tool name, then args/result
// in mono. Steps carry over between refreshes; job.changed re-fetches when open.
// A CLI coding job (job.agent set, docs/CODING_WORKERS.md) renders as the
// CodingJobCard variant instead; clicking it asks the host to open its big view.
Rectangle {
    id: card
    property var job: ({})
    property bool expanded: false
    property var steps: []
    property bool loading: false
    property string loadError: ""
    property int fetchedSteps: -1
    // The bot this job works for; the card says "Worker for <bot>" so a job never
    // looks like a separate chat or a separate bot.
    property string botName: ""
    signal stopRequested(string jobId)
    signal toggleRequested()
    signal openRequested(string jobId)
    readonly property bool cli: !!job.agent

    readonly property string state_: "" + (job.state || "")
    readonly property bool active: job.active === true
    // The worker waits on an approval card (waiting_for_approval: what it
    // wants to do). Said in plain words on the card, like a question.
    readonly property bool waitingForOk: active && !!job.waiting_for_approval
    readonly property string waitingLabel: waitingForOk ? "" + (job.waiting_for_approval.label || "") : ""
    readonly property bool needsYou: state_ === "needs_input" || waitingForOk
    // The same words as the status line and Android (ChatStatus.kt jobPhrase).
    readonly property string stateText: waitingForOk ? qsTr("Waiting for your OK") : needsYou ? qsTr("Needs you")
        : state_ === "running" ? qsTr("Working") : state_ === "queued" ? qsTr("Waiting to start")
        : state_ === "done" ? qsTr("Done") : state_ === "failed" ? qsTr("Failed")
        : state_ === "cancelled" ? qsTr("Cancelled") : state_
    readonly property string stateKind: needsYou ? "warn" : state_ === "done" ? "ok"
        : state_ === "failed" ? "bad" : (state_ === "running" || state_ === "queued") ? "info" : ""

    property double now: Date.now()
    Timer { interval: 1000; repeat: true; running: card.active && card.visible; onTriggered: card.now = Date.now() }
    function clock() {
        var t0 = card.job.started || card.job.created || 0
        if (!t0) return ""
        var t1 = card.active ? card.now : (card.job.ended || card.now)
        var s = Math.max(0, Math.floor((t1 - t0) / 1000))
        return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2)
    }
    function fetch() {
        if (!card.job.id || !bridge.connected) return
        card.loading = card.steps.length === 0
        card.loadError = ""
        card.fetchedSteps = card.job.step_count || 0
        bridge.jobsCall("jobs.get", { "id": card.job.id, "last": 40 })
    }
    function full(v) {
        if (v === undefined || v === null) return ""
        return typeof v === "string" ? v : JSON.stringify(v, null, 1)
    }
    function shown(v) {
        var s = full(v)
        return s.length > 1500 ? s.substring(0, 1500) + "\n…" : s
    }
    onExpandedChanged: if (expanded && !cli) fetch()
    // Re-fetch only when the job gained steps, not on every status tick.
    onJobChanged: if (expanded && !cli && (job.step_count || 0) !== fetchedSteps) fetch()

    Connections {
        target: bridge
        function onJobsResult(method, result, error) {
            if (method !== "jobs.get") return
            if (error) {
                // Errors carry no job id: only the card still waiting takes it.
                if (card.loading) { card.loading = false; card.loadError = "" + error }
                return
            }
            if (!result || !result.job || result.job.id !== card.job.id) return
            card.steps = result.job.steps || []
            card.loading = false
        }
    }

    implicitHeight: cli ? cliCard.implicitHeight : col.implicitHeight + 2
    radius: Tokens.radiusTile - 4
    color: cli ? "transparent" : Tokens.s1
    border.width: cli ? 0 : 1
    border.color: activeFocus ? Theme.accent : needsYou ? Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, Tokens.tintBorder) : Tokens.line
    Behavior on implicitHeight {
        NumberAnimation { duration: Theme.animatedDuration(Tokens.motionCollapse); easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease }
    }
    NeedGlow { anchors.fill: parent; active: card.needsYou && !card.cli; radius: card.radius; z: -1 }

    readonly property string workerFor: botName.length ? qsTr("Worker for %1").arg(botName) : ""
    readonly property string accessibleName: [job.title || qsTr("Job"), workerFor, stateText]
        .filter(function (x) { return x.length > 0 }).join(", ")
    Accessible.role: Accessible.Button
    Accessible.name: accessibleName
    Accessible.description: expanded ? qsTr("Hide steps") : qsTr("Show steps")
    Accessible.onPressAction: card.cli ? card.openRequested(card.job.id) : card.toggleRequested()
    activeFocusOnTab: !cli          // the CLI card takes focus itself
    Keys.onReturnPressed: card.toggleRequested()
    Keys.onSpacePressed: card.toggleRequested()

    CodingJobCard {
        id: cliCard
        visible: card.cli
        width: parent.width
        job: card.cli ? card.job : ({})
        botName: card.botName
        onOpenRequested: function (id) { card.openRequested(id) }
        onStopRequested: function (id) { card.stopRequested(id) }
    }

    // Content clips (the height animates); the NeedGlow above stays outside it.
    Item {
    anchors.fill: parent
    clip: true
    visible: !card.cli
    ColumnLayout {
        id: col
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        spacing: 0

        // ---- header -------------------------------------------------------
        Item {
            Layout.fillWidth: true
            implicitHeight: 36
            MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: card.toggleRequested()
            }
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 12
                anchors.rightMargin: 8
                spacing: 8
                Icon { name: "right"; size: 12; color: Tokens.faint; rotation: card.expanded ? 90 : 0
                       Behavior on rotation { NumberAnimation { duration: Theme.animatedDuration(Tokens.motionCollapse) } } }
                // Only the title elides; "Worker for <bot>" always shows in full.
                Text {
                    objectName: "jobCardTitle"
                    Layout.fillWidth: true
                    Layout.minimumWidth: 24
                    textFormat: Text.PlainText
                    text: card.job.title || qsTr("Job")
                    color: Tokens.fg
                    font.family: Theme.fontSans
                    font.pixelSize: 13
                    font.weight: Font.Medium
                    elide: Text.ElideRight
                }
                Text {
                    objectName: "jobCardBot"
                    visible: card.workerFor.length > 0
                    textFormat: Text.PlainText
                    text: card.workerFor
                    color: Tokens.mut
                    font.family: Theme.fontSans
                    font.pixelSize: 12
                }
                Chip { objectName: "jobStateChip"; text: card.stateText; kind: card.stateKind; visible: card.stateText.length > 0 }
                Chip { visible: ("" + (card.job.device_hint || "")).length > 0; text: card.job.device_hint || ""; icon: "laptop" }
                Text {
                    text: card.clock()
                    visible: text.length > 0
                    color: Tokens.faint
                    font.family: Theme.fontMono
                    font.pixelSize: 12
                    font.features: { "tnum": 1 }
                }
                Btn {
                    visible: card.active
                    small: true
                    variant: "ghost"
                    icon: "stop"
                    text: qsTr("Stop")
                    onClicked: card.stopRequested(card.job.id)
                }
            }
        }

        // status / question line under the header
        Text {
            objectName: "jobCardDetail"
            Layout.fillWidth: true
            Layout.leftMargin: 32
            Layout.rightMargin: 12
            Layout.bottomMargin: 8
            visible: text.length > 0
            textFormat: Text.PlainText
            text: card.waitingForOk ? (card.waitingLabel.length ? qsTr("Waiting for your OK: %1").arg(card.waitingLabel)
                                                                : qsTr("Waiting for your OK"))
                : card.needsYou && card.job.question ? qsTr("Needs you · %1").arg(card.job.question)
                : card.active ? (card.job.status || "") : (card.job.error || card.job.result || "")
            color: card.needsYou ? Tokens.amber : Tokens.mut
            font.family: Theme.fontSans
            font.pixelSize: 13
            wrapMode: Text.Wrap
            maximumLineCount: card.expanded ? 6 : 2
            elide: Text.ElideRight
        }
        // The finished job's answer (or error), whole, even past the lines shown.
        CopyButton {
            Layout.leftMargin: 26
            Layout.bottomMargin: 6
            visible: card.expanded && !card.active && !card.needsYou && text.length > 0
            text: card.job.error || card.job.result || ""
            label: qsTr("Copy result")
        }

        // ---- steps ----------------------------------------------------------
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Tokens.line; visible: card.expanded }
        Rectangle {
            Layout.fillWidth: true
            Layout.margins: 10
            implicitHeight: 28
            radius: 8
            color: Tokens.s2
            clip: true
            visible: card.expanded && card.loading
            Shimmer {}
        }
        Text {
            Layout.margins: 12
            visible: card.expanded && !card.loading && card.steps.length === 0
            text: card.loadError.length ? qsTr("Couldn't load the steps: %1").arg(card.loadError) : qsTr("No steps yet.")
            color: Tokens.faint
            font.family: Theme.fontSans
            font.pixelSize: 13
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.margins: card.expanded && card.steps.length ? 10 : 0
            spacing: 6
            visible: card.expanded
            Repeater {
                model: card.expanded ? card.steps : []
                delegate: Rectangle {
                    id: step
                    required property var modelData
                    required property int index
                    property bool open: false
                    readonly property bool done: modelData.ok !== undefined
                    readonly property bool failed: modelData.ok === false
                    Layout.fillWidth: true
                    implicitHeight: stepCol.implicitHeight
                    radius: 12
                    color: Tokens.s1
                    border.width: 1
                    border.color: failed ? Qt.rgba(Tokens.red.r, Tokens.red.g, Tokens.red.b, Tokens.tintDangerBorder) : Tokens.line
                    clip: true
                    opacity: 0
                    transform: Translate { id: rise; y: Tokens.motionRiseShift }
                    Component.onCompleted: enter.start()
                    ParallelAnimation {
                        id: enter
                        NumberAnimation { target: step; property: "opacity"; to: 1; duration: Theme.animatedDuration(Tokens.motionBase) }
                        NumberAnimation { target: rise; property: "y"; to: 0; duration: Theme.animatedDuration(Tokens.motionBase)
                                          easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease }
                    }
                    ColumnLayout {
                        id: stepCol
                        anchors.left: parent.left
                        anchors.right: parent.right
                        spacing: 0
                        Item {
                            Layout.fillWidth: true
                            implicitHeight: 30
                            MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: step.open = !step.open }
                            activeFocusOnTab: card.expanded
                            Keys.onReturnPressed: step.open = !step.open
                            Keys.onSpacePressed: step.open = !step.open
                            Accessible.role: Accessible.Button
                            Accessible.name: (step.modelData.status || step.modelData.tool || "") + (step.failed ? qsTr(", failed") : step.done ? qsTr(", done") : "")
                            Accessible.onPressAction: step.open = !step.open
                            RowLayout {
                                anchors.fill: parent
                                anchors.leftMargin: 10
                                anchors.rightMargin: 10
                                spacing: 7
                                Icon {
                                    name: step.failed ? "x" : step.done ? "check" : "dot3"
                                    size: 12
                                    color: step.failed ? Tokens.red : step.done ? Tokens.green : Tokens.mut
                                }
                                Text {
                                    text: step.modelData.status || step.modelData.tool || ""
                                    color: Tokens.fg
                                    font.family: Theme.fontSans
                                    font.pixelSize: 13
                                    elide: Text.ElideRight
                                    Layout.maximumWidth: parent.width * 0.55
                                }
                                Text {
                                    Layout.fillWidth: true
                                    text: ("" + (step.modelData.tool || "")).replace(/^([A-Za-z0-9-]+)__/, "$1.")
                                    color: Tokens.faint
                                    font.family: Theme.fontMono
                                    font.pixelSize: Tokens.typeMonoSize
                                    elide: Text.ElideMiddle
                                }
                            }
                        }
                        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Tokens.line; visible: step.open }
                        Repeater {
                            model: step.open ? [["args", step.modelData.args], ["result", step.modelData.output]] : []
                            delegate: ColumnLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                Layout.leftMargin: 10
                                Layout.rightMargin: 10
                                Layout.topMargin: 6
                                Layout.bottomMargin: 4
                                spacing: 2
                                visible: card.shown(modelData[1]).length > 0
                                RowLayout {
                                    Layout.fillWidth: true
                                    Text { text: modelData[0]; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11 }
                                    Item { Layout.fillWidth: true }
                                    CopyButton { implicitHeight: 18; text: card.full(modelData[1]); label: modelData[0] === "args" ? qsTr("Copy input") : qsTr("Copy output") }
                                }
                                Text {
                                    Layout.fillWidth: true
                                    text: card.shown(modelData[1])
                                    color: Tokens.light ? Tokens.fg : "#c9c9cf"
                                    font.family: Theme.fontMono
                                    font.pixelSize: Tokens.typeMonoSize
                                    wrapMode: Text.WrapAnywhere
                                    maximumLineCount: 12
                                    elide: Text.ElideRight
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    }
}
