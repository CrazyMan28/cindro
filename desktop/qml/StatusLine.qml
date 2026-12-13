import QtQuick
import QtQuick.Layouts
import CindroSidebar

// One live status row above the composer (docs/TALKER_WORKER.md › UI):
//   20px working face · status text (13px, cross-fades) · m:ss timer (mono, tabular)
// Sources, in order:
//   - jobs: the chat's active talker jobs ({id, title, status, state, question, started})
//   - otherwise running helpers (child sessions that are not jobs, {id, title, agent,
//     updated}): "1 helper working · <latest status>"; Simple mode lists them nowhere else
//   - otherwise the classic turn: `busy` with `label` (latest tool status) since `since`
// 2+ jobs read "2 tasks · <latest>". A job in needs_input turns the row amber with
// the needGlow and "Needs you · <question>". Clicking asks the host to open the
// job (Detailed mode at that job).
Item {
    id: line
    property var jobs: []
    property var helpers: []
    property bool busy: false
    property string label: ""
    property double since: 0
    property string botBody: "blob"
    property color botColour: "#f4f4f5"
    signal opened(string jobId)

    readonly property var running: (jobs || []).filter(j => j && j.active !== false)
    // A job waits on the user: a question, or an approval card (waiting_for_approval).
    readonly property var waiting: running.filter(j => j.state === "needs_input" || !!j.waiting_for_approval)
    readonly property var current: waiting.length ? waiting[0]
                                : running.length ? running.slice().sort((a, b) => (b.status_at || 0) - (a.status_at || 0))[0]
                                : null
    readonly property bool needsYou: waiting.length > 0
    readonly property var helping: (helpers || []).filter(h => !!h)
    readonly property bool shown: running.length > 0 || busy || helping.length > 0
    readonly property double startedMs: current ? (current.started || current.created || 0) : since

    readonly property string text: {
        if (current) {
            // The same words as Android (ChatStatus.kt jobPhrase) and the job cards.
            const ask = current.question || current.title || ""
            const ok = current.waiting_for_approval ? ("" + (current.waiting_for_approval.label || current.title || "")) : ""
            const what = needsYou && current.waiting_for_approval
                                  ? (ok.length ? qsTr("Waiting for your OK · %1").arg(ok) : qsTr("Waiting for your OK"))
                       : needsYou ? (ask.length ? qsTr("Needs you · %1").arg(ask) : qsTr("Needs you"))
                                  : (current.status || current.title
                                     || (current.state === "queued" ? qsTr("Waiting to start") : qsTr("Working")))
            return running.length > 1 ? qsTr("%1 tasks · %2").arg(running.length).arg(what) : what
        }
        if (helping.length) {
            const count = helping.length === 1 ? qsTr("1 helper working") : qsTr("%1 helpers working").arg(helping.length)
            const latest = helping.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0))[0]
            const what = busy && label.length ? label : (latest.title || latest.agent || "")
            return what.length ? count + " · " + what : count
        }
        return label.length ? label : qsTr("Thinking")
    }

    // m:ss (h:mm:ss past an hour); exposed for tests.
    function clock(ms) {
        const s = Math.max(0, Math.floor(ms / 1000))
        const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
        const pad = n => (n < 10 ? "0" : "") + n
        return h > 0 ? h + ":" + pad(m) + ":" + pad(r) : m + ":" + pad(r)
    }
    property double now: Date.now()
    Timer { interval: 1000; repeat: true; running: line.shown && line.visible; triggeredOnStart: true
            onTriggered: line.now = Date.now() }

    implicitHeight: shown ? 40 : 0
    height: implicitHeight
    opacity: shown ? 1 : 0
    // Clip only while the row grows or collapses, so the NeedGlow can bleed out.
    clip: height < 40
    Behavior on implicitHeight { NumberAnimation { duration: line.shown ? Motion.message : Motion.fast
                                                   easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease } }
    Behavior on opacity { NumberAnimation { duration: line.shown ? Motion.base : Motion.fast } }
    Accessible.role: current ? Accessible.Button : Accessible.StatusBar
    Accessible.name: text
    Accessible.onPressAction: if (line.current) line.opened(line.current.id)
    activeFocusOnTab: current !== null
    Keys.onReturnPressed: if (line.current) line.opened(line.current.id)
    Keys.onSpacePressed: if (line.current) line.opened(line.current.id)

    Rectangle {
        id: pill
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        height: 32
        width: Math.min(parent.width, row.implicitWidth + 24)
        radius: height / 2
        color: line.needsYou ? Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, Tokens.tintFill) : Tokens.s1
        border.width: 1
        border.color: line.needsYou ? Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, Tokens.tintBorder) : Tokens.line
        NeedGlow { active: line.needsYou; radius: pill.radius }
        Shimmer { running: line.shown && !line.needsYou; anchors.margins: 1 }

        RowLayout {
            id: row
            anchors.verticalCenter: parent.verticalCenter
            anchors.left: parent.left
            anchors.leftMargin: 8
            width: pill.width - 20
            spacing: 8
            BotFace {
                Layout.preferredWidth: 20; Layout.preferredHeight: 20
                size: 20
                bodyName: line.botBody
                color: line.botColour
                state: line.needsYou ? "approval" : "working"
                still: true
            }
            Item {
                Layout.fillWidth: true
                Layout.preferredWidth: Math.min(420, Math.max(a.implicitWidth, b.implicitWidth))
                implicitHeight: 18
                // Two labels cross-fade when the status changes.
                property bool flip: false
                property string shownText: ""
                Component.onCompleted: { shownText = line.text; a.text = line.text }
                Connections {
                    target: line
                    function onTextChanged() {
                        const host = a.parent
                        if (line.text === host.shownText) return
                        host.shownText = line.text
                        host.flip = !host.flip
                        if (host.flip) b.text = line.text; else a.text = line.text
                    }
                }
                Text {
                    id: a
                    anchors.fill: parent
                    verticalAlignment: Text.AlignVCenter
                    elide: Text.ElideRight
                    textFormat: Text.PlainText
                    color: line.needsYou ? Tokens.amber : Tokens.fg
                    font.family: Theme.fontSans
                    font.pixelSize: Tokens.typeStatusSize
                    opacity: parent.flip ? 0 : 1
                    Behavior on opacity { NumberAnimation { duration: Motion.crossfade } }
                }
                Text {
                    id: b
                    anchors.fill: parent
                    verticalAlignment: Text.AlignVCenter
                    elide: Text.ElideRight
                    textFormat: Text.PlainText
                    color: a.color
                    font: a.font
                    opacity: parent.flip ? 1 : 0
                    Behavior on opacity { NumberAnimation { duration: Motion.crossfade } }
                }
            }
            Text {
                objectName: "statusTimer"
                visible: line.startedMs > 0
                text: line.clock(line.now - line.startedMs)
                color: Tokens.faint
                font.family: Theme.fontMono
                font.pixelSize: Tokens.typeTimerSize
                font.features: { "tnum": 1 }
            }
        }
        HoverHandler { cursorShape: line.current ? Qt.PointingHandCursor : Qt.ArrowCursor }
        TapHandler { enabled: line.current !== null; onTapped: line.opened(line.current.id) }
    }
}
