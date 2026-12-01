pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import QtQuick.Effects
import CindroSidebar

// VoiceMode — the "spinny thing": a full-page voice UI built around a big glowing
// ORB (the bot face wrapped in a reactive concentric-ring Canvas). The orb's
// animation reflects bridge.voiceState:
//   idle      slow pulse / gentle spin
//   listening reactive ripple (audio-in)
//   thinking  fast spin + orbiting dots + a rotating whimsical status phrase
//   speaking  waveform-ish pulse
//
// Push-to-talk: press-and-hold the button (or hold Space) to startListening,
// release to stopListening. The transcript and Jarvis's reply render under the
// orb. Model-rendered widgets (bridge.widgetRendered) pop near the orb via the
// shared WidgetRenderer, so "show me a duck" appears right beside the reactor.
Item {
    id: page
    focus: true

    // ---- voice state (mirrors bridge.voiceState) ---------------------------
    readonly property string vstate: bridge.connected ? bridge.voiceState : "offline"
    property string heardText: ""        // last transcript (sttText)
    property string replyText: ""        // last assistant message
    property string voiceError: ""       // capture/playback failure surfaced to the user

    property string selectedBrain: ""
    property var providers: [{key: "", label: qsTr("Default provider")}]
    property var modelOptions: []
    property string selectedModel: ""
    property var speakers: []
    property var voices: []
    property string voice: ""
    property bool voiceSettings: false

    // Latest model-rendered widget node, shown beside the orb.
    property var widgetNode: undefined
    property string widgetTitle: ""

    // Ensure a dedicated voice session exists when the page first appears, so the
    // model can answer "what's on my screen" via the computer-use screenshot tool.
    Component.onCompleted: {
        if (bridge.connected) bridge.loadSettings()
        page.speakers = bridge.audioOutputs()
    }

    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) bridge.loadSettings()
        }
        function onSettingsLoaded(settings) {
            const available = settings.available_brains || {}
            page.providers = [{key: "", label: qsTr("Default provider")}].concat(
                [{key: "codex", label: "Codex"}, {key: "claude", label: "Claude"}]
                    .filter(option => available[option.key] === true))
            page.voice = settings.tts_voice || ""
        }
        function onVoicesListed(rows) { page.voices = rows || [] }
        function onModelsListed(brain, models) {
            if (brain === page.selectedBrain) page.modelOptions = models || []
        }
        // Push-to-talk transcript.
        function onSttText(text) { page.heardText = text; page.voiceError = "" }
        // Surface mic/capture failures so voice mode never just silently does nothing.
        function onErrorOccurred(message) {
            var m = ("" + message).toLowerCase()
            if (m.indexOf("audio") !== -1 || m.indexOf("capture") !== -1
                || m.indexOf("mic") !== -1)
                page.voiceError = "" + message
        }
        // Assistant reply: show it AND read it back via TTS (drives "speaking").
        function onSessionEvent(ev) {
            // ONLY react while actively in a hands-free voice conversation. VoiceMode
            // stays instantiated across the app, so without this guard a normal MAIN
            // CHAT reply would get spoken here — ignoring the chat's speaker toggle.
            if (!bridge.handsFree)
                return
            var kind = ev.kind !== undefined ? ev.kind : ""
            if (kind === "message"
                && (ev.role === undefined || ev.role === "assistant")
                && ev.text !== undefined && ("" + ev.text).trim().length > 0) {
                page.replyText = "" + ev.text
                bridge.speak(ev.text)
            }
        }
        // Model-rendered widgets are handled by the FloatingWidgetLayer below (they
        // pop up beside the orb and can be dragged anywhere).
    }

    // ---- Space-to-talk -----------------------------------------------------
    // Hold Space to listen, release to send. autoRepeat is ignored so a held key
    // doesn't re-trigger startListening.
    // Space toggles the hands-free conversation on/off (no holding).
    Keys.onPressed: function(e) {
        if (bridge.connected && e.key === Qt.Key_Space && !e.isAutoRepeat) {
            if (bridge.handsFree) bridge.stopConversation()
            else bridge.startConversation()
            e.accepted = true
        }
    }
    // Start listening hands-free as soon as the page is shown; stop when it leaves.
    onVisibleChanged: {
        if (visible) {
            page.forceActiveFocus()
            if (bridge.connected) bridge.startConversation()
        } else {
            bridge.stopConversation()
        }
    }

    // ---- background wash ---------------------------------------------------
    Rectangle {
        anchors.fill: parent
        gradient: Gradient {
            GradientStop { position: 0.0; color: Theme.bgTop }
            GradientStop { position: 1.0; color: Theme.bgBottom }
        }
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 18
        spacing: 14

        PageHeader {
            Layout.fillWidth: true
            title: "Voice Mode"
            subtitle: qsTr("Tap your companion or press Space to start or stop listening.")
        }

        Btn {
            Layout.alignment: Qt.AlignHCenter
            text: page.voiceSettings ? qsTr("Hide voice settings") : qsTr("Voice settings")
            variant: "ghost"
            onClicked: {
                page.voiceSettings = !page.voiceSettings
                if (page.voiceSettings && bridge.connected) bridge.listVoices()
            }
        }
        GridLayout {
            Layout.fillWidth: true
            visible: page.voiceSettings
            columns: width >= 550 ? 2 : 1
            columnSpacing: 8
            rowSpacing: 6
            ModelChoice {
                label: qsTr("Provider")
                key: page.selectedBrain
                options: page.providers
                onPicked: value => {
                    page.selectedBrain = value
                    page.selectedModel = ""
                    page.modelOptions = []
                    if (value) bridge.listModels(value)
                    bridge.setVoicePreferences(value, "")
                    bridge.resetVoiceSession()
                }
            }
            ModelChoice {
                label: qsTr("Model")
                key: page.selectedModel
                options: [{key: "", label: qsTr("Default model")}].concat(page.modelOptions.map(value => ({key: value, label: value})))
                onPicked: value => {
                    page.selectedModel = value
                    bridge.setVoicePreferences(page.selectedBrain, value)
                    bridge.resetVoiceSession()
                }
            }
            RowLayout {
                Layout.fillWidth: true
                ModelChoice {
                    label: qsTr("Speaking voice")
                    key: page.voice
                    options: [{key: "", label: qsTr("Default voice")}].concat(page.voices.map(row => ({key: row.id, label: row.label})))
                    onPicked: value => bridge.saveSettings({tts_voice: value})
                }
                Btn {
                    text: qsTr("Play")
                    Layout.alignment: Qt.AlignBottom
                    enabledBtn: bridge.connected
                    onClicked: bridge.previewVoice(page.voice)
                }
            }
            ModelChoice {
                label: qsTr("Audio output")
                key: "-1"
                options: [{key: "-1", label: qsTr("System default")}].concat(page.speakers.map((row, index) => ({key: String(index), label: row.name})))
                onPicked: value => {
                    key = value
                    bridge.setTtsOutput(Number(value))
                }
            }
        }
        // ---- center stage: orb + (optional) widget beside it ---------------
        Item {
            id: stage
            Layout.fillWidth: true
            Layout.fillHeight: true

            // The glowing orb cluster, centered.
            Item {
                id: orbCluster
                anchors.centerIn: parent
                width: Math.min(stage.width, stage.height) * 0.72
                height: width

                readonly property real microphone: page.vstate === "listening" ? bridge.voiceLevel : 0
                property real phase: 0
                NumberAnimation on phase {
                    from: 0; to: Math.PI * 2
                    duration: page.vstate === "speaking" ? 1450 : 1750
                    loops: Animation.Infinite
                    running: page.visible && page.enabled && !Theme.reducedMotion
                        && ["speaking", "thinking"].includes(page.vstate)
                }
                Repeater {
                    model: 3
                    delegate: Rectangle {
                        required property int index
                        readonly property bool responding: ["speaking", "thinking"].includes(page.vstate)
                        readonly property real pulse: responding && !Theme.reducedMotion ? Math.sin(orbCluster.phase - index * 0.65) : 0
                        anchors.centerIn: parent
                        width: orbCluster.width * (0.62 + index * 0.14 + 0.028 * pulse)
                        height: width
                        radius: width / 2
                        color: "transparent"
                        border.width: 1
                        border.color: page.vstate === "listening" ? Tokens.blue : Tokens.accent
                        opacity: page.vstate === "offline" ? 0.04 : page.vstate === "idle" ? 0.12 : 0.32 - index * 0.07
                        scale: Theme.reducedMotion ? 1 : 1 + orbCluster.microphone * (0.07 + index * 0.025)
                        Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(115) } }
                        Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(160) } }
                    }
                }

                // --- the bot face (brand centerpiece; state = the voice state) ---
                // thinking == orbiting dots; spinning always on so idle has motion.
                BotFace {
                    id: reactor
                    anchors.centerIn: parent
                    size: orbCluster.width * 0.66
                    state: page.vstate === "offline" ? "offline" : page.vstate === "listening" ? "listening" : page.vstate === "thinking" ? "thinking" : page.vstate === "speaking" ? "talking" : "idle"
                }

                // tap the orb to start/stop the hands-free conversation
                MouseArea {
                    anchors.fill: parent
                    enabled: bridge.connected
                    cursorShape: Qt.PointingHandCursor
                    onClicked: {
                        page.forceActiveFocus()
                        if (bridge.handsFree) bridge.stopConversation()
                        else bridge.startConversation()
                    }
                }
            }

            // --- draggable widgets the model pops up, floating over/beside the orb ---
            // Jarvis can "show me a duck" / pop up a calendar etc. right here in voice
            // mode; each card is draggable. The CANVAS tab keeps the full list.
            FloatingWidgetLayer {
                anchors.fill: parent
                maxCards: 4
            }
        }

        // ---- status line under the orb: state + rotating phrase ------------
        Text {
            Layout.alignment: Qt.AlignHCenter
            horizontalAlignment: Text.AlignHCenter
            color: Theme.accent
            opacity: 0.9
            font.family: Theme.fontDisplay
            font.pixelSize: 13
            font.letterSpacing: Theme.trackMid
            text: {
                switch (page.vstate) {
                case "offline": return qsTr("Offline")
                case "listening": return "LISTENING…"
                case "thinking":  return qsTr("Thinking…")
                case "speaking":  return qsTr("Speaking…")
                default:          return qsTr("Ready")
                }
            }
        }

        // Capture failure (e.g. no microphone) — so voice mode is never silently dead.
        Text {
            visible: page.voiceError.length > 0
            Layout.alignment: Qt.AlignHCenter
            Layout.maximumWidth: 520
            horizontalAlignment: Text.AlignHCenter
            text: "⚠ " + page.voiceError
            color: Theme.danger
            font.family: Theme.fontSans
            font.pixelSize: 12
            wrapMode: Text.WordWrap
        }

        // ---- transcript + reply --------------------------------------------
        ColumnLayout {
            Layout.fillWidth: true
            Layout.maximumWidth: 640
            Layout.alignment: Qt.AlignHCenter
            spacing: 6

            Text {
                visible: page.heardText.length > 0
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignHCenter
                text: "“" + page.heardText + "”"
                color: Theme.textMuted
                font.family: Theme.fontSans
                font.pixelSize: 14
                font.italic: true
                wrapMode: Text.WordWrap
            }
            Text {
                visible: page.replyText.length > 0
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignHCenter
                text: page.replyText
                color: Theme.text
                font.family: Theme.fontSans
                font.pixelSize: 15
                wrapMode: Text.WordWrap
                maximumLineCount: 6
                elide: Text.ElideRight
            }
        }

        // ---- conversation toggle (hands-free; no holding) ------------------
        Item {
            id: pttWrap
            Layout.alignment: Qt.AlignHCenter
            implicitWidth: 240
            implicitHeight: 56

            Rectangle {
                id: ptt
                anchors.fill: parent
                radius: height / 2
                color: bridge.handsFree ? Theme.accentDim : Theme.surface
                border.width: 1
                border.color: Theme.accentGlow
                layer.enabled: bridge.handsFree
                layer.effect: MultiEffect {
                    blurEnabled: true
                    blur: 0.6
                    blurMax: 24
                    brightness: 0.2
                }

                Text {
                    anchors.centerIn: parent
                    text: !bridge.connected ? qsTr("Offline") : bridge.handsFree ? qsTr("Stop") : qsTr("Start talking")
                    color: Theme.text
                    font.family: Theme.fontDisplay
                    font.pixelSize: 13
                    font.letterSpacing: Theme.trackMid
                    font.weight: Font.DemiBold
                }
            }

            MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                enabled: bridge.connected
                onClicked: {
                    page.forceActiveFocus()
                    if (bridge.handsFree) bridge.stopConversation()
                    else bridge.startConversation()
                }
            }
        }

        // ---- hint line ------------------------------------------------------
        Text {
            Layout.alignment: Qt.AlignHCenter
            Layout.bottomMargin: 4
            horizontalAlignment: Text.AlignHCenter
            text: "Just talk — Cindro listens and replies. Try: \"what's on my screen\" or \"show me a duck\"."
            color: Theme.textFaint
            font.family: Theme.fontSans
            font.pixelSize: 12
            wrapMode: Text.WordWrap
        }
    }
}
