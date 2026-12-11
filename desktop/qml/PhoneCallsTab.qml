pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// CALLS tab — phone calls with your bots (custom path, docs/PHONE_CALLS_PLAN.md).
//
//   CallsSetup  → the checklist and "Set up calling" until ready, then the call
//                 settings: answering, a phone line per bot (+ "Call me"), voice.
//   set up      → Live calls (answer / end) and Recent calls. Live state follows the phone.call.changed
//                 admin event; phone.calls.list is the snapshot on open.
//
// A call to you rings here too: Answer accepts it as your extension (100) and
// you can follow the transcript; your Android phone gives you the audio.
Item {
    id: tab
    property var phonePage

    property var  _pending: ({})
    property int  _seq: 0
    property bool loading: false
    property bool applying: false
    property string statusLine: ""
    property bool statusError: false
    property var setup: ({})          // phone.setup{status}
    property var live: []             // live calls
    property var recent: []           // recent calls, newest first
    property var bots: []             // bots with an extension
    property int _tick: 0             // drives call timers

    readonly property bool ready: !!setup.ready

    function _call(method, params, cb) {
        var id = "calls_" + (++tab._seq)
        tab._pending[id] = cb || null
        bridge.phoneCalls(id, method, params || {})
    }

    Connections {
        target: bridge
        function onPhoneCallsResult(callId, ok, result, error) {
            var cb = tab._pending[callId]
            if (cb) { delete tab._pending[callId]; cb(ok, result, error) }
        }
        function onPhoneCallChanged(call) { tab._mergeCall(call) }
    }

    Timer {
        interval: 1000; repeat: true
        running: tab.visible && tab.live.length > 0
        onTriggered: tab._tick++
    }

    function refresh() {
        if (!bridge.connected) return
        callsSetup.refresh()
    }

    function _loadCalls() {
        _call("phone.calls.list", {}, function(ok, r, err) {
            if (!ok) { tab._status(err, true); return }
            tab.live = r.live || []
            tab.recent = r.recent || []
            tab.bots = r.bots || []
        })
    }

    function _status(text, isError) { tab.statusLine = text || ""; tab.statusError = !!isError }

    function endCall(callId) {
        _call("phone.call.end", { call_id: callId }, function(ok, r, err) {
            if (!ok) tab._status(err, true)
        })
    }

    // Answer a call ringing for you (bot → you): accept as your extension.
    function answer(callId) {
        bridge.phoneHttp("calls_ans_" + (++tab._seq), "POST",
                         "/api/calls/" + encodeURIComponent(callId) + "/accept", { extension: "100" })
    }

    function _mergeCall(call) {
        if (!call || !call.call_id) return
        var l = tab.live.filter(function(c) { return c.call_id !== call.call_id })
        if (call.state === "ended") {
            var r = [call].concat(tab.recent.filter(function(c) { return c.call_id !== call.call_id }))
            tab.recent = r.slice(0, 20)
        } else {
            l.unshift(call)
        }
        tab.live = l
    }

    function _duration(c) {
        void tab._tick
        var from = c.answered_at > 0 ? c.answered_at : c.started_at
        var end = c.ended_at > 0 ? c.ended_at : Date.now()
        var s = Math.max(0, Math.floor((end - from) / 1000))
        return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2)
    }

    function _outcomeLabel(o) {
        return ({ completed: "Completed", missed: "Missed", declined: "Declined",
                  cancelled: "Cancelled", failed: "Failed", screened: "Message taken",
                  disconnected: "Dropped" })[o] || o || ""
    }

    // ---- UI -------------------------------------------------------------------
    Flickable {
        anchors.fill: parent
        contentWidth: width; contentHeight: _col.implicitHeight + 24; clip: true
        ScrollBar.vertical: CindroScrollBar { policy: ScrollBar.AsNeeded }

        ColumnLayout {
            id: _col
            width: parent.width; spacing: 14

            Text {
                visible: tab.statusLine.length > 0
                text: tab.statusLine
                color: tab.statusError ? Theme.danger : Tokens.mut
                font.family: Theme.fontSans; font.pixelSize: 12
                wrapMode: Text.Wrap; Layout.fillWidth: true
            }

            // ---- Setup / call settings -------------------------------------
            Card {
                Layout.fillWidth: true
                title: tab.ready ? qsTr("Call settings") : qsTr("Set up calling")
                note: tab.ready ? qsTr("Phone lines, answering, voice")
                      : tab.setup.configured ? qsTr("Almost there") : qsTr("Not set up")
                CallsSetup {
                    id: callsSetup
                    Layout.fillWidth: true
                    onChanged: { tab.setup = callsSetup.setup; if (callsSetup.ready) tab._loadCalls() }
                }
            }

            // ---- Live calls ------------------------------------------------
            Card {
                Layout.fillWidth: true
                visible: tab.ready
                title: qsTr("Live")
                note: tab.live.length === 1 ? qsTr("1 call") : tab.live.length > 1 ? qsTr("%1 calls").arg(tab.live.length) : qsTr("No calls right now")

                ColumnLayout {
                    Layout.fillWidth: true; spacing: 10
                    Repeater {
                        model: tab.live
                        delegate: ColumnLayout {
                            id: liveRow
                            required property var modelData
                            Layout.fillWidth: true; Layout.preferredWidth: parent ? parent.width : 0; spacing: 6
                            RowLayout {
                                Layout.fillWidth: true; spacing: 10
                                BotFace { size: 26; state: "talking" }
                                ColumnLayout {
                                    spacing: 1
                                    Text {
                                        text: liveRow.modelData.direction === "inbound"
                                              ? qsTr("%1 · %2 called").arg(liveRow.modelData.bot_name).arg(liveRow.modelData.peer_label)
                                              : qsTr("%1 is calling you").arg(liveRow.modelData.bot_name)
                                        color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13
                                        font.weight: Font.DemiBold
                                    }
                                    Text {
                                        text: liveRow.modelData.state === "ringing" ? qsTr("Ringing")
                                              : (liveRow.modelData.screening ? qsTr("Screening · ") : qsTr("On call · "))
                                                + tab._duration(liveRow.modelData)
                                        color: liveRow.modelData.state === "ringing" ? Tokens.amber : Tokens.green
                                        font.family: Theme.fontMono; font.pixelSize: 11
                                    }
                                }
                                Item { Layout.fillWidth: true }
                                Btn {
                                    visible: liveRow.modelData.state === "ringing" && liveRow.modelData.direction === "outbound"
                                    text: qsTr("Answer"); variant: "pri"; small: true
                                    onClicked: tab.answer(liveRow.modelData.call_id)
                                }
                                Btn {
                                    text: qsTr("End"); variant: "danger"; small: true
                                    onClicked: tab.endCall(liveRow.modelData.call_id)
                                }
                            }
                            Text {
                                visible: (liveRow.modelData.transcript || []).length > 0
                                Layout.fillWidth: true; wrapMode: Text.Wrap
                                text: (liveRow.modelData.transcript || []).slice(-4).join("\n")
                                color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
                                lineHeight: 1.3
                            }
                        }
                    }
                }
            }

            // ---- Recent ----------------------------------------------------
            Card {
                Layout.fillWidth: true
                visible: tab.ready
                title: qsTr("Recent")
                note: tab.recent.length ? "" : qsTr("No calls yet")

                ColumnLayout {
                    Layout.fillWidth: true; spacing: 8
                    Repeater {
                        model: tab.recent
                        delegate: RowLayout {
                            id: recentRow
                            required property var modelData
                            Layout.fillWidth: true; spacing: 10
                            Text {
                                text: recentRow.modelData.direction === "inbound" ? "↙" : "↗"
                                color: recentRow.modelData.outcome === "completed" ? Tokens.green : Tokens.amber
                                font.pixelSize: 14
                            }
                            Text {
                                Layout.fillWidth: true; elide: Text.ElideRight
                                text: recentRow.modelData.bot_name + " · " + recentRow.modelData.peer_label
                                color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 12
                            }
                            Chip {
                                text: tab._outcomeLabel(recentRow.modelData.outcome)
                                kind: recentRow.modelData.outcome === "completed" ? "ok" : "warn"
                            }
                            Text {
                                text: recentRow.modelData.duration_s > 0 ? tab._duration(recentRow.modelData) : ""
                                color: Tokens.mut; font.family: Theme.fontMono; font.pixelSize: 11
                            }
                        }
                    }
                }
            }
        }
    }
}
