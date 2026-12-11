import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import CindroSidebar

// One CLI coding job full size over the page (the prototype's CCBig,
// docs/CODING_WORKERS.md › Contract for the apps): tab chips for the bot's CLI
// sessions, "<agent> CLI · repo · worktree · laptop · started by <bot> ·
// streamed into Cindro", Stop, the terminal log built from jobs.get steps
// (Simple: status lines + the agent's messages; Detailed: args and output too),
// refreshed on job.changed, the permission prompt, and a mono composer that
// sends jobs.message {id, text}. Esc closes.
Rectangle {
    id: cv
    property var jobs: []              // the bot's CLI jobs (tab chips), active first
    property string botName: ""
    property string jobId: ""
    property bool open: false
    property var fetched: null         // jobs.get result for jobId
    property bool loading: false
    property string error: ""
    property string sendError: ""
    property var echoes: ({})          // jobId -> [{text, at}] lines you sent, until the log has them
    readonly property bool detailed: Theme.detailedChat
    readonly property bool demoJob: jobId.indexOf("demo-") === 0

    // the job: live row from `jobs` (job.changed) over the fetched one
    readonly property var job: {
        for (var i = 0; i < jobs.length; i++) if (jobs[i].id === jobId) return jobs[i]
        return fetched && fetched.id === jobId ? fetched : ({})
    }
    readonly property var tabs: {
        var out = jobs.slice()
        if (job.id && !out.some(function (j) { return j.id === job.id })) out.unshift(job)
        return out
    }
    readonly property bool active: job.active === true
    readonly property bool online: job.device_online !== false
    readonly property string agentLabel: job.agent_label || qsTr("Coding agent")
    readonly property string subLine: [agentLabel + " CLI", job.repo, job.worktree, job.device_name,
                                       botName.length ? qsTr("started by %1").arg(botName) : "", qsTr("streamed into Cindro")]
        .filter(function (x) { return x && String(x).length }).join(" · ")

    signal closed()

    function show(id) {
        if (!id) return
        if (id !== jobId) { fetched = null; error = "" }
        jobId = id
        sendError = ""
        open = true
        fade.stop()
        t = 0; inAnim.restart()
        fetch()
        composer.text = ""
        forceActiveFocus()
    }
    function close() {
        if (!open) return
        open = false
        fade.restart()
        closed()
    }
    function fetch() {
        if (!open || !jobId.length) return
        if (demoJob) { fetched = demoSteps(); return }
        if (!bridge.connected) return
        loading = !fetched || fetched.id !== jobId
        bridge.jobsCall("jobs.get", { "id": jobId, "last": 500, "_tag": "coding-big" })
    }
    Timer { id: refetch; interval: 400; onTriggered: cv.fetch() }

    function send() {
        var text = composer.text.trim()
        if (!text.length || !job.id) return
        sendError = ""
        var e = Object.assign({}, echoes)
        e[job.id] = (e[job.id] || []).concat([{ text: text, at: Date.now() }])
        echoes = e
        composer.text = ""
        if (demoJob) return
        if (!bridge.connected) { sendError = qsTr("Cindro Core isn't reachable right now."); return }
        bridge.jobsCall("jobs.message", { "id": job.id, "text": text, "_tag": "coding-big:" + job.id })
    }

    Connections {
        target: bridge
        function onJobsResult(method, result, error) {
            if (!result) return
            if (method === "jobs.get" && result._tag === "coding-big") {
                cv.loading = false
                if (error) { cv.error = "" + error; return }
                if (result.job && result.job.id === cv.jobId) { cv.fetched = result.job; cv.error = "" }
            } else if (method === "jobs.message" && result._tag === "coding-big:" + cv.jobId) {
                if (error) cv.sendError = qsTr("Couldn't send: %1").arg(error)
                else refetch.restart()
            }
        }
        function onJobChanged(job) {
            if (cv.open && job && job.id === cv.jobId) refetch.restart()
        }
        function onConnectedChanged() { if (bridge.connected) cv.fetch() }
    }

    // ---- the terminal log ----------------------------------------------------
    // Each entry: {text, kind}; kind: msg | cmd | you | arg | out | bad | done | stop.
    function clip(v, max) {
        if (v === undefined || v === null) return ""
        var s = typeof v === "string" ? v : JSON.stringify(v, null, 1)
        return s.length > max ? s.substring(0, max) + "\n…" : s
    }
    readonly property var lines: {
        var steps = (fetched && fetched.id === jobId ? fetched.steps : null) || []
        var rows = []   // [at, seq, entries]
        var said = {}
        for (var i = 0; i < steps.length; i++) {
            var st = steps[i], out = []
            var tool = String(st.tool || "")
            var at = st.started || st.ended || 0
            if (tool === "message") {
                var text = clip(st.output, 20000)
                if (text.length) out.push({ text: text, kind: "msg" })
            } else if (tool === "user" || tool === "you") {
                // a line you sent (if the daemon records them as steps)
                var said1 = clip(st.output || st.args, 4000)
                said[said1] = true
                out.push({ text: "> " + said1, kind: "you" })
            } else {
                out.push({ text: "$ " + (st.status || tool), kind: st.ok === false ? "bad" : "cmd" })
                if (detailed) {
                    var a = clip(st.args, 1500)
                    if (a.length) out.push({ text: a, kind: "arg" })
                    var o = clip(st.output, 3000)
                    if (o.length) out.push({ text: o, kind: st.ok === false ? "bad" : "out" })
                }
            }
            rows.push([at, i, out])
        }
        var mine = echoes[jobId] || []
        for (var k = 0; k < mine.length; k++)
            if (!said[mine[k].text]) rows.push([mine[k].at, 1e9 + k, [{ text: "> " + mine[k].text, kind: "you" }]])
        rows.sort(function (x, y) { return (x[0] && y[0] ? x[0] - y[0] : 0) || x[1] - y[1] })
        var flat = []
        for (var r = 0; r < rows.length; r++) flat = flat.concat(rows[r][2])
        if (job.id && !active) {
            var st2 = job.state
            flat.push({ text: "■ " + (st2 === "done" ? qsTr("Done") : st2 === "failed" ? (qsTr("Failed") + (job.error ? ": " + job.error : ""))
                                      : st2 === "cancelled" ? qsTr("Stopped") : (st2 || qsTr("Ended"))),
                        kind: st2 === "done" ? "done" : "stop" })
        }
        // nothing fetched yet: the card's tail keeps the view from looking empty
        if (!flat.length && (job.tail || []).length)
            flat = job.tail.map(function (l) { return { text: String(l), kind: "out" } })
        return flat
    }
    // Synced into a ListModel in place, so a refresh doesn't reset the view's
    // scroll position (a fresh JS array model would jump back to the top).
    ListModel { id: termModel }
    onLinesChanged: {
        var n = lines.length
        for (var i = 0; i < Math.min(n, termModel.count); i++) {
            var row = termModel.get(i)
            if (row.text !== lines[i].text || row.kind !== lines[i].kind) termModel.set(i, lines[i])
        }
        if (termModel.count > n) termModel.remove(n, termModel.count - n)
        for (var k = termModel.count; k < n; k++) termModel.append(lines[k])
    }
    function inkOf(kind) {
        return kind === "cmd" ? "#e8a26a" : kind === "you" ? "#7dd3fc" : kind === "bad" || kind === "stop" ? Tokens.red
             : kind === "done" ? Tokens.green : kind === "arg" ? "#777780" : kind === "out" ? "#a9a9b0" : "#e6e6ea"
    }

    // --demo (offline): a sample log so the view renders
    function demoSteps() {
        var t0 = Date.now() - 300000
        return { id: jobId, steps: [
            { seq: 1, tool: "message", output: "I'll look at why the checkout test is flaky first.", started: t0 },
            { seq: 2, tool: "Bash", status: "Bash: npm test -- checkout", args: { command: "npm test -- checkout" },
              output: "FAIL tests/checkout.spec.ts\n  ✕ applies the coupon (412 ms)", ok: false, started: t0 + 20000 },
            { seq: 3, tool: "Read", status: "Read: src/cart/coupon.ts", args: { file_path: "src/cart/coupon.ts" }, output: "export function applyCoupon(…)", ok: true, started: t0 + 60000 },
            { seq: 4, tool: "Edit", status: "Edit: src/cart/coupon.ts", args: { old_string: "Date.now()", new_string: "clock.now()" }, output: "Applied 1 edit.", ok: true, started: t0 + 120000 },
            { seq: 5, tool: "message", output: "The coupon expiry read the wall clock; the test froze a fake clock. Using the injected clock now.", started: t0 + 150000 },
            { seq: 6, tool: "Bash", status: "Bash: npm test", args: { command: "npm test" }, started: t0 + 200000 }] }
    }

    color: "#000000"
    visible: open || fade.running
    z: 31
    focus: open
    Keys.onEscapePressed: close()

    property real t: 1
    opacity: t
    scale: 0.97 + 0.03 * t
    NumberAnimation { id: inAnim; target: cv; property: "t"; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : 320
                      easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }
    NumberAnimation { id: fade; target: cv; property: "t"; to: 0; duration: Theme.reducedMotion ? 0 : 200; easing.type: Easing.OutCubic }

    MouseArea { anchors.fill: parent; hoverEnabled: true }   // swallow clicks to the page below

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        // ---- head ----
        Rectangle {
            Layout.fillWidth: true
            implicitHeight: 52
            color: "#000000"
            Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Tokens.line }
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 18
                anchors.rightMargin: 12
                spacing: 10
                Rectangle {
                    width: 26; height: 26; radius: 8
                    color: "#000000"; border.width: 1; border.color: Tokens.line2
                    Icon { anchors.centerIn: parent; name: "term"; size: 14; color: "#e8a26a" }
                }
                Text { text: qsTr("Coding on your laptop"); color: "#ededef"; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                Item { Layout.fillWidth: true }
                Seg {
                    small: true
                    options: [["simple", qsTr("Simple")], ["detailed", qsTr("Detailed")]]
                    value: cv.detailed ? "detailed" : "simple"
                    onPicked: function (v) { bridge.setUiPrefs({ "detail": v }) }
                }
                Btn { small: true; variant: "ghost"; icon: "x"; text: qsTr("Close"); onClicked: cv.close() }
            }
        }

        // ---- body ----
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.maximumWidth: 1100
            Layout.alignment: Qt.AlignHCenter
            Layout.margins: 18
            spacing: 10

            // tab chips: the bot's CLI sessions
            Flow {
                Layout.fillWidth: true
                spacing: 6
                visible: cv.tabs.length > 1
                Repeater {
                    model: cv.tabs
                    delegate: Chip {
                        required property var modelData
                        icon: "term"
                        kind: modelData.id === cv.jobId ? "ok" : ""
                        clickable: true
                        maxTextWidth: 260
                        text: (modelData.external_session || modelData.agent_label || "") + (modelData.title ? " · " + modelData.title : "")
                        onClicked: cv.show(modelData.id)
                    }
                }
            }

            // title line + Stop
            RowLayout {
                Layout.fillWidth: true
                spacing: 10
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 2
                    Text {
                        Layout.fillWidth: true
                        text: cv.job.title || cv.agentLabel
                        textFormat: Text.PlainText
                        color: "#ededef"
                        font.family: Theme.fontSans
                        font.pixelSize: 15
                        font.weight: Font.DemiBold
                        elide: Text.ElideRight
                    }
                    Text {
                        Layout.fillWidth: true
                        text: cv.subLine
                        textFormat: Text.PlainText
                        color: "#777780"
                        font.family: Theme.fontSans
                        font.pixelSize: 12
                        wrapMode: Text.Wrap
                    }
                }
                Chip { visible: !!cv.job.mode; text: qsTr("mode: %1").arg(cv.job.mode || ""); Layout.alignment: Qt.AlignTop }
                Chip {
                    Layout.alignment: Qt.AlignTop
                    visible: cv.active
                    text: cv.job.state === "needs_input" ? qsTr("Needs you") : cv.online ? qsTr("live") : qsTr("laptop off")
                    kind: cv.job.state === "needs_input" || !cv.online ? "warn" : "ok"
                }
                Btn {
                    Layout.alignment: Qt.AlignTop
                    visible: cv.active
                    small: true
                    icon: "stop"
                    text: qsTr("Stop")
                    onClicked: if (!cv.demoJob) bridge.jobsCall("jobs.cancel", { "id": cv.jobId })
                }
            }

            // .ccterm.big
            Rectangle {
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.minimumHeight: 200
                radius: 14
                color: "#050506"
                border.width: 1
                border.color: "#2a2a2f"
                clip: true
                ListView {
                    id: term
                    anchors.fill: parent
                    anchors.margins: 1
                    topMargin: 13
                    bottomMargin: 13
                    leftMargin: 15
                    rightMargin: 15
                    clip: true
                    model: termModel
                    spacing: 2
                    boundsBehavior: Flickable.StopAtBounds
                    ScrollBar.vertical: CindroScrollBar {}
                    property bool pinned: true
                    onMovementEnded: pinned = atYEnd
                    onCountChanged: if (pinned) repin.restart()
                    // variable-height lines: position again once the delegates have sized
                    Timer { id: repin; interval: 30; repeat: true; property int n: 0
                            onRunningChanged: if (running) n = 0
                            onTriggered: { term.positionViewAtEnd(); if (++n >= 3) stop() } }
                    delegate: Text {
                        required property var model
                        readonly property string kind: model.kind
                        text: model.text
                        width: term.width - term.leftMargin - term.rightMargin
                        leftPadding: kind === "arg" || kind === "out" ? 16 : 0
                        textFormat: Text.PlainText
                        color: cv.inkOf(kind)
                        font.family: Theme.fontMono
                        font.pixelSize: 13
                        font.weight: kind === "done" || kind === "stop" ? Font.DemiBold : Font.Normal
                        lineHeight: 1.35
                        wrapMode: Text.WrapAnywhere
                        maximumLineCount: kind === "arg" || kind === "out" ? 14 : 400
                        elide: Text.ElideRight
                    }
                    footer: Item {
                        width: term.width - term.leftMargin - term.rightMargin
                        height: 22
                        Rectangle {
                            id: caret
                            y: 4
                            width: 8; height: 15
                            color: "#ededef"
                            visible: cv.active && cv.online
                            SequentialAnimation on opacity {
                                running: caret.visible && cv.open && !Theme.reducedMotion
                                loops: Animation.Infinite
                                PropertyAction { value: 1 }
                                PauseAnimation { duration: 500 }
                                PropertyAction { value: 0 }
                                PauseAnimation { duration: 500 }
                            }
                        }
                    }
                }
                Text {
                    anchors.centerIn: parent
                    visible: term.count === 0
                    text: cv.loading ? qsTr("Loading the session…")
                        : cv.error.length ? qsTr("Couldn't load the session: %1").arg(cv.error)
                        : qsTr("Nothing on the terminal yet.")
                    color: "#777780"
                    font.family: Theme.fontMono
                    font.pixelSize: 13
                }
            }

            CodingPermission { Layout.fillWidth: true; job: cv.job }

            Text {
                Layout.fillWidth: true
                visible: cv.active && !cv.online
                text: qsTr("%1 is off. Stop and messages reach %2 when it's back.").arg(cv.job.device_name || qsTr("The laptop")).arg(cv.agentLabel)
                color: Tokens.amber
                font.family: Theme.fontSans
                font.pixelSize: 12
                wrapMode: Text.Wrap
            }

            // composer: "› Tell <agent> something…"  [Send]
            Rectangle {
                Layout.fillWidth: true
                visible: cv.active
                implicitHeight: 46
                radius: 14
                color: "#101012"
                border.width: 1
                border.color: composer.activeFocus ? "#3a3a40" : "#2a2a2f"
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 14
                    anchors.rightMargin: 7
                    spacing: 8
                    Text { text: "›"; color: "#777780"; font.family: Theme.fontMono; font.pixelSize: 14 }
                    TextField {
                        id: composer
                        Layout.fillWidth: true
                        placeholderText: qsTr("Tell %1 something…").arg(cv.agentLabel)
                        placeholderTextColor: "#777780"
                        color: "#ededef"
                        font.family: Theme.fontMono
                        font.pixelSize: 14
                        background: null
                        leftPadding: 0
                        selectByMouse: true
                        Keys.onReturnPressed: cv.send()
                        Keys.onEnterPressed: cv.send()
                        Keys.onEscapePressed: cv.close()
                    }
                    Btn { small: true; variant: "pri"; text: qsTr("Send"); enabledBtn: composer.text.trim().length > 0; onClicked: cv.send() }
                }
            }
            Text {
                Layout.fillWidth: true
                visible: cv.sendError.length > 0
                text: cv.sendError
                color: Tokens.red
                font.family: Theme.fontSans
                font.pixelSize: 12
                wrapMode: Text.Wrap
            }
        }
    }
}
