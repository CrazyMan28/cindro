pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// CALLS tab — phone calls with your bots (custom path, docs/PHONE_CALLS_PLAN.md).
//
//   not set up  → a checklist card from phone.setup{status} with one primary
//                 action, "Set up calling" (phone.setup{apply}).
//   set up      → Live calls (answer / end), "Call me" per bot (phone.call.place),
//                 and Recent calls. Live state follows the phone.call.changed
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
        tab.loading = true
        _call("phone.setup", { action: "status" }, function(ok, r, err) {
            tab.loading = false
            if (!ok) { tab._status(err, true); return }
            tab.setup = r
            if (r.ready) tab._loadCalls()
        })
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

    function applySetup() {
        tab.applying = true
        _status("Setting up calling…", false)
        _call("phone.setup", { action: "apply" }, function(ok, r, err) {
            tab.applying = false
            if (!ok) { tab._status(err, true); return }
            tab.setup = r
            tab._status(r.note || "Saved.", false)
            recheck.restart()
        })
    }

    // The phone service restarts after setup; look again once it is back.
    Timer { id: recheck; interval: 4000; onTriggered: tab.refresh() }

    function callMe(botId) {
        _status("Calling you…", false)
        _call("phone.call.place", { bot_id: botId }, function(ok, r, err) {
            tab._status(ok ? "Your phone will ring. Answer it there or here." : err, !ok)
        })
    }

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

            // ---- Not set up: checklist + one action -------------------------
            Card {
                Layout.fillWidth: true
                visible: !tab.ready && !!tab.setup.steps
                title: qsTr("Set up calling")
                note: tab.setup.configured ? qsTr("Almost there") : qsTr("Not set up")

                ColumnLayout {
                    Layout.fillWidth: true; spacing: 10
                    Text {
                        Layout.fillWidth: true; wrapMode: Text.Wrap
                        text: qsTr("Call your bots from your phone, and let them call you. Speech uses your Mistral key. A phone number (Twilio) is optional.")
                        color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13
                    }
                    Repeater {
                        model: tab.setup.steps || []
                        delegate: RowLayout {
                            id: stepRow
                            required property var modelData
                            Layout.fillWidth: true; spacing: 10
                            Rectangle {
                                width: 18; height: 18; radius: 9
                                color: stepRow.modelData.ok ? Tokens.green : "transparent"
                                border.width: stepRow.modelData.ok ? 0 : 1
                                border.color: Tokens.line2
                                Text {
                                    anchors.centerIn: parent; visible: stepRow.modelData.ok
                                    text: "✓"; color: Theme.inkFor(Tokens.green); font.pixelSize: 11
                                }
                            }
                            ColumnLayout {
                                Layout.fillWidth: true; spacing: 1
                                Text {
                                    text: stepRow.modelData.label
                                    color: stepRow.modelData.ok ? Tokens.mut : Tokens.fg
                                    font.family: Theme.fontSans; font.pixelSize: 13
                                }
                                Text {
                                    visible: !stepRow.modelData.ok && !!stepRow.modelData.fix
                                    text: stepRow.modelData.fix || ""
                                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11
                                    wrapMode: Text.Wrap; Layout.fillWidth: true
                                }
                            }
                        }
                    }
                    RowLayout {
                        spacing: 8
                        Btn {
                            text: tab.applying ? qsTr("Setting up…") : qsTr("Set up calling")
                            variant: "pri"
                            enabledBtn: !tab.applying
                            onClicked: tab.applySetup()
                        }
                        Btn {
                            text: qsTr("Check again"); variant: "ghost"
                            onClicked: tab.refresh()
                        }
                    }
                    Text {
                        Layout.fillWidth: true; wrapMode: Text.Wrap
                        text: qsTr("Writes ~/.config/jarvis/phone.env (private to you) with new access tokens and your Mistral key, then restarts the phone service. Nothing is shared.")
                        color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11
                    }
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

            // ---- Call me ---------------------------------------------------
            Card {
                Layout.fillWidth: true
                visible: tab.ready
                title: qsTr("Have a bot call you")
                note: qsTr("Rings your phone")

                Flow {
                    Layout.fillWidth: true; spacing: 8
                    Repeater {
                        model: tab.bots
                        delegate: Btn {
                            required property var modelData
                            text: qsTr("%1 · ext %2").arg(modelData.name).arg(modelData.extension)
                            variant: modelData.online ? "" : "ghost"
                            enabledBtn: modelData.online
                            onClicked: tab.callMe(modelData.bot_id)
                        }
                    }
                    Text {
                        visible: tab.bots.length === 0
                        text: qsTr("No bot has a phone extension yet.")
                        color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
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
