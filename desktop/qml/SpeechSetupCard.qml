import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

ColumnLayout {
    id: card
    property var speech: ({})
    property string error: ""
    property string pending: ""
    property bool enteringKey: false
    signal configured()

    spacing: 8
    Component.onCompleted: if (bridge.connected && visible) bridge.voiceConfig("get")
    onVisibleChanged: if (bridge.connected && visible) bridge.voiceConfig("get")
    Connections {
        target: bridge
        function onConnectedChanged() {
            card.pending = ""
            if (bridge.connected && card.visible) bridge.voiceConfig("get")
        }
        function onVoiceConfigResult(action, state, error) {
            card.pending = ""
            card.error = error
            if (error) return
            card.speech = state
            if (action !== "get") {
                card.enteringKey = false
                card.configured()
            }
        }
    }

    RowLayout {
        Layout.fillWidth: true
        Btn {
            small: true
            visible: !card.enteringKey
            enabledBtn: bridge.connected && card.pending.length === 0
            text: card.speech.mistral_configured ? "Replace Mistral key" : "Set up Mistral speech"
            onClicked: { card.enteringKey = true; apiKey.forceActiveFocus() }
        }
        Btn {
            small: true
            visible: card.speech.local_available === true && (card.speech.stt_provider !== "whisper" || card.speech.tts_provider !== "piper")
            enabledBtn: bridge.connected && card.pending.length === 0
            text: "Use local speech"
            onClicked: { card.pending = "local"; bridge.voiceConfig("local") }
        }
    }
    RowLayout {
        visible: card.enteringKey
        Layout.fillWidth: true
        CindroTextField {
            id: apiKey
            Layout.fillWidth: true
            placeholderText: "Mistral API key"
            Accessible.name: placeholderText
            echoMode: TextInput.Password
            inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
            maximumLength: 512
            enabled: card.pending.length === 0
            onAccepted: if (verify.enabledBtn) verify.clicked()
        }
        Btn {
            id: verify
            small: true
            text: "Verify and save"
            enabledBtn: bridge.connected && card.pending.length === 0 && apiKey.text.trim().length > 0
            onClicked: {
                card.pending = "mistral"
                card.error = ""
                bridge.voiceConfig("mistral", apiKey.text)
                apiKey.clear()
            }
        }
        Btn {
            small: true
            variant: "ghost"
            text: "Cancel"
            enabledBtn: card.pending.length === 0
            onClicked: { apiKey.clear(); card.enteringKey = false }
        }
    }
    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        wrapMode: Text.WordWrap
        color: card.error ? Theme.danger : Tokens.faint
        font.family: Theme.fontSans
        font.pixelSize: 12
        text: card.error || (card.pending === "mistral" ? "Testing speech recognition and playback…"
                             : card.speech.stt_provider === "whisper" && card.speech.tts_provider === "piper"
                               ? "Local speech is enabled."
                             : card.speech.mistral_configured ? "Mistral speech verified on the server." : "")
    }
}
