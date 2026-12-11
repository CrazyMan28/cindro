pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// Calls setup + settings (docs/PHONE_CALLS_PLAN.md). One component for the
// Phone › Calls tab and the first-chat setup card ("calls"):
//
//   not set up → checklist from phone.setup{status} and "Set up calling"
//   set up     → Bots answer calls (on/off), a phone line per bot with its
//                extension and "Call me", and the voice calls speak in.
//
// Everything goes through bridge.phoneCalls (phone.setup, phone.calls.settings,
// phone.call.place); the voice is the app's default voice (voice.set_default).
ColumnLayout {
    id: cs
    spacing: 12

    property bool compact: false          // the setup card hides the long notes
    property var setup: ({})              // phone.setup{status}
    property var settings: ({})           // phone.calls.settings{get}
    property var voices: []
    property bool applying: false
    property string statusLine: ""
    property bool statusError: false
    property var _pending: ({})
    property int _seq: 0

    readonly property bool ready: !!setup.ready
    readonly property bool configured: !!setup.configured
    signal changed()

    function _call(method, params, cb) {
        var id = "callset_" + (++cs._seq)
        cs._pending[id] = cb || null
        bridge.phoneCalls(id, method, params || {})
    }
    function _status(text, isError) { cs.statusLine = text || ""; cs.statusError = !!isError }

    function refresh() {
        if (!bridge.connected) return
        _call("phone.setup", { action: "status" }, function(ok, r, err) {
            if (!ok) { cs._status(err, true); return }
            cs.setup = r
            cs.changed()
            if (r.configured) cs._loadSettings()
        })
    }
    function _loadSettings() {
        _call("phone.calls.settings", { action: "get" }, function(ok, r, err) {
            if (ok) cs.settings = r
        })
        bridge.listVoices()
    }
    function applySetup() {
        cs.applying = true
        cs._status(qsTr("Setting up calling…"), false)
        _call("phone.setup", { action: "apply" }, function(ok, r, err) {
            cs.applying = false
            if (!ok) { cs._status(err, true); return }
            cs.setup = r
            cs._status(r.note || qsTr("Saved."), false)
            cs.changed()
            recheck.restart()
        })
    }
    function setSetting(params) {
        _call("phone.calls.settings", Object.assign({ action: "set" }, params), function(ok, r, err) {
            if (!ok) { cs._status(err, true); return }
            cs.settings = r
            cs.changed()
        })
    }
    function callMe(botId) {
        cs._status(qsTr("Calling you…"), false)
        _call("phone.call.place", { bot_id: botId }, function(ok, r, err) {
            cs._status(ok ? qsTr("Your phone will ring. Answer it on your phone or in Phone › Calls.") : err, !ok)
        })
    }

    Component.onCompleted: refresh()
    // The phone service restarts after setup; look again as it comes back.
    Timer {
        id: recheck; interval: 3000; repeat: true
        property int left: 6
        onTriggered: { cs.refresh(); if (cs.ready || --left <= 0) { stop(); left = 6 } }
    }

    Connections {
        target: bridge
        function onPhoneCallsResult(callId, ok, result, error) {
            var cb = cs._pending[callId]
            if (cb) { delete cs._pending[callId]; cb(ok, result, error) }
        }
        function onVoicesListed(voices) { cs.voices = voices || [] }
    }

    Text {
        visible: cs.statusLine.length > 0
        text: cs.statusLine
        color: cs.statusError ? Theme.danger : Tokens.mut
        font.family: Theme.fontSans; font.pixelSize: 12
        wrapMode: Text.Wrap; Layout.fillWidth: true
    }

    // ---- Checklist (until everything is green) ---------------------------
    ColumnLayout {
        visible: !cs.ready && !!cs.setup.steps
        Layout.fillWidth: true; spacing: 10
        Text {
            Layout.fillWidth: true; wrapMode: Text.Wrap
            text: qsTr("Call your bots from your phone, and let them call you. Speech uses your Mistral key. A phone number (Twilio) is optional.")
            color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13
        }
        Repeater {
            model: cs.setup.steps || []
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
                text: cs.applying ? qsTr("Setting up…") : cs.configured ? qsTr("Set up again") : qsTr("Set up calling")
                variant: "pri"
                enabledBtn: !cs.applying
                onClicked: cs.applySetup()
            }
            Btn { text: qsTr("Check again"); variant: "ghost"; onClicked: cs.refresh() }
        }
        Text {
            visible: !cs.compact
            Layout.fillWidth: true; wrapMode: Text.Wrap
            text: qsTr("Writes phone.env in your Cindro config folder (private to you) with new access tokens and your Mistral key, then starts the phone server. Nothing is shared.")
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11
        }
    }

    // ---- Settings (once set up) ------------------------------------------
    ColumnLayout {
        visible: cs.configured
        Layout.fillWidth: true; spacing: 10

        RowLayout {
            Layout.fillWidth: true; spacing: 10
            ColumnLayout {
                Layout.fillWidth: true; spacing: 1
                Text {
                    text: qsTr("Bots answer calls")
                    color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13
                }
                Text {
                    Layout.fillWidth: true; wrapMode: Text.Wrap
                    text: cs.settings.answer_calls === false
                          ? qsTr("Off: calls to your bots show up as missed.")
                          : qsTr("Your phone is extension %1. Dial a bot's extension to talk to it.").arg(cs.settings.user_extension || "100")
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11
                }
            }
            CindroSwitch {
                checked: cs.settings.answer_calls !== false
                onToggled: cs.setSetting({ answer_calls: checked })
                Accessible.name: qsTr("Bots answer calls")
            }
        }

        Text {
            text: qsTr("Phone lines")
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11
            font.capitalization: Font.AllUppercase; font.letterSpacing: 0.6
        }
        Repeater {
            model: cs.settings.bots || []
            delegate: RowLayout {
                id: lineRow
                required property var modelData
                Layout.fillWidth: true; spacing: 10
                LiveDot { visible: lineRow.modelData.enabled; color: lineRow.modelData.online ? Tokens.green : Tokens.amber }
                ColumnLayout {
                    Layout.fillWidth: true; spacing: 1
                    Text {
                        text: lineRow.modelData.name
                        color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13
                        elide: Text.ElideRight; Layout.fillWidth: true
                    }
                    Text {
                        text: !lineRow.modelData.enabled ? qsTr("No phone line")
                              : lineRow.modelData.extension ? qsTr("Ext %1 · %2").arg(lineRow.modelData.extension)
                                    .arg(lineRow.modelData.online ? qsTr("answering") : qsTr("connecting"))
                              : qsTr("Getting an extension…")
                        color: Tokens.mut; font.family: Theme.fontMono; font.pixelSize: 11
                    }
                }
                Btn {
                    visible: lineRow.modelData.enabled
                    text: qsTr("Call me"); small: true; variant: "ghost"
                    enabledBtn: lineRow.modelData.online
                    onClicked: cs.callMe(lineRow.modelData.bot_id)
                }
                CindroSwitch {
                    checked: lineRow.modelData.enabled
                    onToggled: cs.setSetting({ bot_id: lineRow.modelData.bot_id, enabled: checked })
                    Accessible.name: qsTr("Phone line for %1").arg(lineRow.modelData.name)
                }
            }
        }

        RowLayout {
            Layout.fillWidth: true; spacing: 10
            ColumnLayout {
                Layout.fillWidth: true; spacing: 1
                Text {
                    text: qsTr("Call voice")
                    color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13
                }
                Text {
                    Layout.fillWidth: true; wrapMode: Text.Wrap
                    text: qsTr("Mistral text-to-speech. This is also Cindro's default voice.")
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11
                }
            }
            CindroComboBox {
                id: voicePick
                Layout.preferredWidth: 180
                model: cs.voices
                textRole: "label"
                currentIndex: cs.voices.findIndex(function(v) { return !!v.is_default })
                displayText: currentIndex >= 0 ? currentText : qsTr("Default voice")
                onActivated: function(i) {
                    bridge.setDefaultVoice(cs.voices[i].id)
                    cs._status(qsTr("Calls now use %1.").arg(cs.voices[i].label || cs.voices[i].id), false)
                    voiceReload.restart()
                }
                Accessible.name: qsTr("Call voice")
            }
            Btn {
                text: qsTr("Play"); small: true; variant: "ghost"
                enabledBtn: voicePick.currentIndex >= 0
                onClicked: bridge.previewVoice(cs.voices[voicePick.currentIndex].id)
            }
        }
        Timer { id: voiceReload; interval: 600; onTriggered: bridge.listVoices() }
    }
}
