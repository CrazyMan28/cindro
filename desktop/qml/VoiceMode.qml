pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import QtQuick.Effects
import CindroSidebar
import "WidgetState.js" as WidgetState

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
// orb. Conversation widgets use the same renderer as the chat transcript.
Item {
    id: page
    focus: true
    property bool activePage: visible && enabled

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

    property var latestWidget: null
    property int widgetRevision: -1
    property var widgetValues: ({})
    property var widgetDraft: ({})

    Component.onCompleted: {
        if (bridge.connected) bridge.loadSettings()
        Qt.callLater(page.refreshWidgets)
        page.speakers = bridge.audioOutputs()
    }

    function refreshWidgets() {
        if (activePage && bridge.connected)
            bridge.loadVoiceWidgets()
    }

    function clearWidget() {
        latestWidget = null
        widgetRevision = -1
        widgetValues = ({})
        widgetDraft = ({})
    }

    function acceptWidget(event, seq) {
        if (event.kind === "widget_state" && latestWidget && event.card_id === latestWidget.card_id) {
            widgetValues = event.values || ({})
            return
        }
        if (event.kind !== "chat_card" || event.card_type !== "widget" || !event.card_id || !event.spec
                || seq <= widgetRevision)
            return
        if (latestWidget && event.card_id === latestWidget.card_id) {
            widgetValues = WidgetState.keepUnchangedBindings(latestWidget.spec, event.spec, widgetValues)
        } else {
            widgetValues = ({})
            widgetDraft = ({})
        }
        widgetRevision = seq
        latestWidget = event
    }

    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) {
                bridge.loadSettings()
                Qt.callLater(page.refreshWidgets)
            }
        }
        function onVoiceSessionIdChanged() {
            page.clearWidget()
            Qt.callLater(page.refreshWidgets)
        }
        function onVoiceWidgetHistory(events) {
            if (!page.activePage) return
            for (const row of events) {
                if (row.ev && typeof row.seq === "number")
                    page.acceptWidget(row.ev, row.seq)
            }
            // The first live sample may have arrived before the definition.
            if (page.latestWidget)
                bridge.setPageViewing(bridge.voiceSessionId, "chat")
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
            if (!page.activePage || !bridge.voiceSessionId || ev.session_id !== bridge.voiceSessionId)
                return
            page.acceptWidget(ev, typeof ev.seq === "number" ? ev.seq : -1)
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
    onActivePageChanged: {
        if (!activePage) {
            voiceSettings.close()
            return
        }
        page.forceActiveFocus()
        Qt.callLater(page.refreshWidgets)
    }

    CindroDialog {
        id: voiceSettings
        anchors.centerIn: Overlay.overlay
        title: qsTr("Voice settings")
        modal: true
        width: Math.min(560, page.width - 24)
        height: Math.min(implicitHeight, page.height - 24)
        standardButtons: Dialog.Close
        onOpened: if (bridge.connected) bridge.listVoices()

        contentItem: Flickable {
            id: settingsScroll
            clip: true
            implicitHeight: settingsGrid.implicitHeight
            contentWidth: width
            contentHeight: settingsGrid.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: CindroScrollBar {}
            GridLayout {
                id: settingsGrid
                width: Math.max(0, settingsScroll.width - 8)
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
        }
    }

    Component {
        id: conversationWidget
        ChatWidget {
            widgetId: page.latestWidget?.card_id || ""
            sessionId: bridge.voiceSessionId
            title: page.latestWidget?.title || ""
            spec: page.latestWidget?.spec || ({})
            published: true
            draft: page.widgetDraft
            liveValues: page.widgetValues
            onDraftChangedByUser: values => page.widgetDraft = values
        }
    }

    Component {
        id: sideWidget
        Flickable {
            id: widgetViewport
            clip: true
            implicitHeight: 190
            contentWidth: width
            contentHeight: widgetCard.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: CindroScrollBar {}

            Loader {
                id: widgetCard
                width: Math.max(0, widgetViewport.width - 8)
                sourceComponent: conversationWidget
            }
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

    Flickable {
        id: voiceViewport
        anchors.fill: parent
        clip: true
        contentWidth: width
        contentHeight: Math.max(height, voiceContent.implicitHeight + 36)
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: CindroScrollBar {}

        ColumnLayout {
            id: voiceContent
            x: 18
            y: 18
            width: Math.max(0, voiceViewport.width - 36)
            height: voiceViewport.contentHeight - 36
            spacing: 14

            PageHeader {
                Layout.fillWidth: true
                title: "Voice Mode"
                subtitle: qsTr("Tap your companion or press Space to start or stop listening.")
            }

            Btn {
                Layout.alignment: Qt.AlignHCenter
                text: qsTr("Voice settings")
                variant: "ghost"
                onClicked: voiceSettings.open()
            }
            // ---- center stage: orb and the latest conversation widget ----------
            GridLayout {
                id: stage
                Layout.fillWidth: true
                Layout.fillHeight: true
                readonly property bool showsWidget: page.latestWidget !== null
                readonly property bool sideBySide: showsWidget && width >= 700
                Layout.minimumHeight: showsWidget && !sideBySide ? 254 : 155
                columns: sideBySide ? 2 : 1
                columnSpacing: 16
                rowSpacing: 8

                Item {
                    id: orbArea
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    Layout.preferredWidth: stage.sideBySide ? stage.width * 0.52 : stage.width
                    Layout.preferredHeight: stage.showsWidget && !stage.sideBySide ? 114 : 190

                    // The glowing orb cluster, centered.
                    Item {
                        id: orbCluster
                        anchors.centerIn: parent
                        width: Math.min(orbArea.width, orbArea.height) * 0.72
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

                    FloatingWidgetLayer {
                        anchors.fill: parent
                        maxCards: 4
                        sessionId: bridge.voiceSessionId
                    }
                }

                Loader {
                    id: widgetRegion
                    Layout.fillWidth: true
                    Layout.fillHeight: stage.sideBySide
                    Layout.minimumWidth: 0
                    Layout.minimumHeight: stage.sideBySide ? 0 : widgetRegion.implicitHeight
                    Layout.preferredWidth: stage.sideBySide ? stage.width * 0.48 : stage.width
                    Layout.preferredHeight: widgetRegion.implicitHeight
                    visible: stage.showsWidget
                    active: visible && page.activePage
                    sourceComponent: stage.sideBySide ? sideWidget : conversationWidget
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
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                Layout.alignment: Qt.AlignHCenter
                Layout.maximumWidth: 520
                horizontalAlignment: Text.AlignHCenter
                text: "⚠ " + page.voiceError
                textFormat: Text.PlainText
                color: Theme.danger
                font.family: Theme.fontSans
                font.pixelSize: 12
                wrapMode: Text.Wrap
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
                    textFormat: Text.PlainText
                    color: Theme.textMuted
                    font.family: Theme.fontSans
                    font.pixelSize: 14
                    font.italic: true
                    wrapMode: Text.Wrap
                }
                Text {
                    visible: page.replyText.length > 0
                    Layout.fillWidth: true
                    horizontalAlignment: Text.AlignHCenter
                    text: page.replyText
                    textFormat: Text.PlainText
                    color: Theme.text
                    font.family: Theme.fontSans
                    font.pixelSize: 15
                    wrapMode: Text.Wrap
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
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                Layout.alignment: Qt.AlignHCenter
                Layout.bottomMargin: 4
                horizontalAlignment: Text.AlignHCenter
                text: qsTr("Ask Cindro for a visual aid during your conversation.")
                color: Theme.textFaint
                font.family: Theme.fontSans
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
        }
    }
}
