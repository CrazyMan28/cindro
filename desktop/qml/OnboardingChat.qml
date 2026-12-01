pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts

Rectangle {
    id: setup
    color: Tokens.bg
    signal finished()
    signal openSettings(string section)
    property var setupData: ({})
    property var messages: []
    property var known: ({})
    property var cardEdits: ({})
    property int lastSeq: -1
    property string errorText: ""
    property bool busy: false
    property bool waiting: false
    property string partial: ""
    property var login: ({})
    property string qrSvg: ""
    property var voices: []
    property string voiceError: ""
    property bool modelOpen: false
    property bool progressOpen: false
    property var modelProposal: ({})
    readonly property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    readonly property string sid: setupData.session_id || ""
    readonly property var executive: setupData.executive || {}
    readonly property var face: executive.face || {}
    readonly property var selection: setupData.selection || {}
    readonly property var cards: (setupData.card_order || []).map(id => setupData.cards[id])
        .filter(c => c.status === "pending").concat(progressOpen ? [{id: "", kind: "progress"}] : [])
    readonly property var bodies: ["blob", "circle", "drop", "star", "flower", "cloud", "clover"]
    readonly property var colours: ["#f4f4f5", "#8ab4f8", "#c7a3ff", "#fb7185", "#fbbf24", "#74d7ad"]

    function call(method, params) {
        errorText = ""
        bridge.onboarding("onboarding." + method, params || {})
    }
    function mergeEvent(event, seq, live) {
        if (seq >= 0 && known[seq]) return
        if (seq >= 0) {
            known[seq] = true
            lastSeq = Math.max(lastSeq, seq)
        }
        if (event.kind === "message" && event.text) {
            messages = messages.concat([{ seq: seq, role: event.role, text: event.text }]).sort((a, b) => a.seq - b.seq)
            if (live && event.role === "user" && waiting) {
                waiting = false
                if (composer.text.trim() === event.text.trim()) composer.clear()
            }
            if (event.role === "assistant" && live) partial = ""
        }
        if (live) {
            if (event.kind === "turn_started") { busy = true; partial = ""; errorText = "" }
            if (event.kind === "message_delta") partial = event.text || ""
            if (event.kind === "error") errorText = event.message || qsTr("The provider could not complete this turn.")
            if (event.kind === "final" || event.kind === "error") { busy = false; waiting = false; partial = "" }
        }
    }
    function send() {
        var text = composer.text.trim()
        if (!text || waiting || busy || !bridge.connected) return
        waiting = true
        errorText = ""
        bridge.sendOnboarding(text)
    }
    function review(card, action, changes) {
        call("card", {card_id: card.id, action: action, changes: changes || {}})
    }

    onMessagesChanged: {
        if (cards.length === 0 && scroll.contentItem && scroll.contentHeight > scroll.availableHeight)
            Qt.callLater(() => scroll.contentItem.contentY = Math.max(0, scroll.contentHeight - scroll.availableHeight))
    }
    readonly property string latestProposalId: {
        const order = setupData.card_order || []
        return order.length ? order[order.length - 1] : ""
    }
    onLatestProposalIdChanged: {
        if (!latestProposalId) return
        Qt.callLater(function () {
            const index = setup.cards.findIndex(card => card.id === setup.latestProposalId)
            const item = index >= 0 ? proposalItems.itemAt(index) : null
            if (item && scroll.contentItem)
                scroll.contentItem.contentY = Math.min(item.y, Math.max(0, scroll.contentHeight - scroll.availableHeight))
        })
    }
    onSidChanged: {
        known = ({})
        cardEdits = ({})
        messages = []
        lastSeq = -1
        bridge.watchOnboarding(sid)
        if (sid) bridge.onboardingHistory(-1)
    }
    Component.onCompleted: if (!demo) call("get")
    Component.onDestruction: bridge.watchOnboarding("")
    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) {
                setup.call("get")
                bridge.onboardingHistory(setup.lastSeq)
            } else setup.waiting = false
        }
        function onOnboardingState(incoming, error) {
            if (error) { setup.errorText = error; setup.waiting = false; return }
            if (!incoming.phase || (setup.setupData.rev || 0) > incoming.rev) return
            setup.setupData = incoming
            setup.busy = incoming.busy || false
        }
        function onOnboardingEvent(event) { setup.mergeEvent(event, event.seq, true) }
        function onOnboardingEvents(events) {
            for (const row of events)
                setup.mergeEvent(row.ev, row.seq, false)
            if (events.length === 500 && setup.lastSeq >= 0)
                bridge.onboardingHistory(events[events.length - 1].seq)
        }
        function onPairingStarted(svg, code, payload, exp) { setup.qrSvg = svg }
        function onVoicesListed(rows) { setup.voices = rows }
        function onVoiceCloneResult(ok, error) { setup.voiceError = ok ? "" : error }
        function onIntelResult(method, result, error) {
            if (method === "auth.chatgpt.login") {
                if (error) setup.errorText = error
                else setup.login = result
            }
        }
    }
    Timer {
        interval: 10500
        repeat: true
        running: bridge.connected && (!setup.sid || setup.modelOpen)
        onTriggered: bridge.onboarding("onboarding.get")
    }

    component Copy: Text {
        Layout.fillWidth: true
        wrapMode: Text.Wrap
        textFormat: Text.PlainText
        font.family: Theme.fontSans
        font.pixelSize: 14
        color: Tokens.fg
    }
    component SetupField: TextField {
        id: input
        color: Tokens.fg
        placeholderTextColor: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 14
        leftPadding: 12
        rightPadding: 12
        topPadding: 10
        bottomPadding: 10
        background: Rectangle {
            radius: 10
            color: Tokens.s2
            border.width: 1
            border.color: input.activeFocus ? Tokens.mut : Tokens.line
        }
    }
    component SetupChoice: ComboBox {
        palette.base: Tokens.s2
        palette.window: Tokens.s2
        palette.button: Tokens.s2
        palette.buttonText: Tokens.fg
        palette.text: Tokens.fg
        palette.highlight: Tokens.s3
        palette.highlightedText: Tokens.fg
        font.family: Theme.fontSans
        font.pixelSize: 14
    }
    component ProviderPicker: ColumnLayout {
        id: picker
        property var initial: ({})
        readonly property var providers: setup.setupData.providers || []
        property string providerId: initial.provider || ""
        property string modelId: initial.model || ""
        property string effort: initial.effort || ""
        readonly property var provider: providers.find(row => row.id === providerId) || {}
        readonly property var models: provider.models || []
        readonly property var currentModel: models.find(row => row.id === modelId) || {}
        readonly property var efforts: [""].concat(currentModel.efforts || [])
        readonly property bool valid: !!provider.available && !!currentModel.id && efforts.indexOf(effort) >= 0
        function value() { return {provider: providerId, model: modelId, effort: effort} }

        SetupChoice {
            Layout.fillWidth: true
            Accessible.name: qsTr("AI provider")
            model: picker.providers
            textRole: "label"
            currentIndex: picker.providers.findIndex(row => row.id === picker.providerId)
            displayText: currentIndex >= 0 ? currentText : qsTr("Choose an AI provider")
            onActivated: function(i) {
                picker.providerId = picker.providers[i].id
                picker.modelId = ""
                picker.effort = ""
            }
        }
        Copy { visible: !!picker.provider.status; text: picker.provider.status || "" }
        SetupChoice {
            Layout.fillWidth: true
            Accessible.name: qsTr("AI model")
            enabled: picker.models.length > 0
            model: picker.models
            textRole: "label"
            currentIndex: picker.models.findIndex(row => row.id === picker.modelId)
            displayText: currentIndex >= 0 ? currentText : qsTr("Choose a model")
            onActivated: function(i) { picker.modelId = picker.models[i].id; picker.effort = "" }
        }
        SetupChoice {
            Layout.fillWidth: true
            visible: picker.efforts.length > 1
            Accessible.name: qsTr("Reasoning effort")
            model: picker.efforts.map(effort => effort || qsTr("Default reasoning effort"))
            currentIndex: picker.efforts.indexOf(picker.effort)
            onActivated: function(i) { picker.effort = picker.efforts[i] }
        }
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 16
        spacing: 12
        RowLayout {
            Layout.fillWidth: true
            BotFace {
                size: 42
                bodyName: setup.face.body || "blob"
                color: setup.face.colour || "#f4f4f5"
                state: !bridge.connected && !setup.demo ? "offline" : setup.busy ? "thinking" : "idle"
            }
            ColumnLayout {
                Layout.fillWidth: true
                Copy { text: setup.executive.name || qsTr("Executive setup"); font.weight: Font.DemiBold }
                Copy { text: [setup.selection.model, "cindro-core"].filter(Boolean).join(" · "); color: Tokens.mut; font.pixelSize: 12 }
            }
            Btn {
                text: qsTr("Finish later")
                small: true
                enabled: bridge.connected
                onClicked: setup.call("suspend")
            }
        }

        ScrollView {
            id: scroll
            Layout.fillWidth: true
            Layout.fillHeight: true
            contentWidth: availableWidth
            clip: true
            ColumnLayout {
                width: Math.min(scroll.availableWidth, 840)
                x: Math.max(0, (scroll.availableWidth - width) / 2)
                spacing: 12
                ColumnLayout {
                    visible: !setup.sid
                    Layout.fillWidth: true
                    spacing: 10
                    BotFace {
                        Layout.alignment: Qt.AlignHCenter
                        size: 116
                        track: true
                        bodyName: bodyPicker.currentText || "blob"
                        color: /^#[0-9a-fA-F]{6}$/.test(colourField.text) ? colourField.text : "#f4f4f5"
                        state: "sleeping"
                    }
                    Copy { text: qsTr("Choose your executive’s appearance and model"); font.pixelSize: 18 }
                    SetupChoice {
                        id: bodyPicker
                        Layout.fillWidth: true
                        Accessible.name: qsTr("Body")
                        model: setup.bodies
                        currentIndex: Math.max(0, setup.bodies.indexOf(setup.face.body || "blob"))
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 6
                        Repeater {
                            model: setup.colours
                            delegate: RoundButton {
                                required property string modelData
                                Accessible.name: qsTr("Colour %1").arg(modelData)
                                text: colourField.text === modelData ? "✓" : ""
                                width: 32; height: 32
                                background: Rectangle { radius: 16; color: parent.modelData }
                                onClicked: colourField.text = modelData
                            }
                        }
                    }
                    SetupField {
                        id: colourField
                        Layout.fillWidth: true
                        Accessible.name: qsTr("Hex colour")
                        text: setup.face.colour || "#f4f4f5"
                        placeholderText: "#rrggbb"
                    }
                    ProviderPicker { id: firstModel; Layout.fillWidth: true }
                    RowLayout {
                        Layout.fillWidth: true
                        Btn {
                            text: qsTr("Wake executive")
                            enabled: bridge.connected && firstModel.valid && /^#[0-9a-fA-F]{6}$/.test(colourField.text)
                            onClicked: setup.call("start", Object.assign(firstModel.value(), {body: bodyPicker.currentText, colour: colourField.text}))
                        }
                        Btn {
                            small: true
                            text: qsTr("Configure providers")
                            onClicked: setup.modelOpen = !setup.modelOpen
                        }
                    }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: setup.modelOpen
                    ProviderPicker { id: replacement; visible: !!setup.sid; Layout.fillWidth: true; initial: setup.modelProposal.id ? setup.modelProposal : setup.selection }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 6
                        Btn {
                            text: qsTr("Switch model")
                            visible: !!setup.sid
                            enabled: replacement.valid && !setup.busy
                            onClicked: {
                                if (setup.modelProposal.id)
                                    setup.review(setup.modelProposal, "apply", replacement.value())
                                else setup.call("select_model", replacement.value())
                            }
                        }
                        Btn { text: qsTr("Sign in to Codex"); onClicked: bridge.intelCall("auth.chatgpt.login", {device: true}) }
                        Btn { text: qsTr("Provider settings"); onClicked: setup.openSettings("models") }
                        Btn { text: qsTr("Refresh"); onClicked: setup.call("get") }
                    }
                    Copy { visible: !!setup.login.userCode; text: qsTr("Enter this device code in your browser: %1").arg(setup.login.userCode || "") }
                    Btn {
                        visible: !!setup.login.verificationUrl
                        text: qsTr("Open sign-in")
                        onClicked: Qt.openUrlExternally(setup.login.verificationUrl)
                    }
                }
                Repeater {
                    model: setup.messages
                    delegate: Rectangle {
                        id: bubble
                        required property var modelData
                        Layout.fillWidth: true
                        implicitHeight: bubbleText.implicitHeight + 24
                        radius: 12
                        color: modelData.role === "user" ? Tokens.s3 : Tokens.s1
                        ColumnLayout {
                            id: bubbleText
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.top: parent.top
                            anchors.margins: 12
                            Copy { text: bubble.modelData.role === "user" ? qsTr("You") : setup.executive.name || qsTr("Executive"); color: Tokens.mut; font.pixelSize: 12 }
                            Copy { text: bubble.modelData.text }
                        }
                    }
                }
                Copy {
                    visible: !!setup.partial
                    text: setup.partial
                }
                Copy {
                    visible: setup.busy && !setup.partial
                    text: qsTr("Thinking…")
                    color: Tokens.mut
                }
                Repeater {
                    model: (bridge.pendingApprovals || []).filter(a => a.session_id === setup.sid)
                    delegate: ApprovalCard {
                        required property var modelData
                        Layout.fillWidth: true
                        ask: modelData
                        bot: setup.executive
                    }
                }
                Repeater {
                    id: proposalItems
                    model: setup.cards
                    delegate: Rectangle {
                        id: proposal
                        required property var modelData
                        readonly property string kind: modelData.kind
                        Component.onCompleted: {
                            if (typeof shotMode !== "undefined" && shotMode)
                                console.info("uistate:onboarding-card:" + kind)
                        }
                        readonly property var changes: setup.cardEdits[modelData.id] || {}
                        readonly property var labels: ({
                            identity: qsTr("Executive identity"), model: qsTr("Executive model"),
                            memory: qsTr("Review a memory"), bot: qsTr("Proposed specialist"),
                            briefing: qsTr("Morning briefing"), connections: qsTr("Connect accounts"),
                            pair: qsTr("Pair a phone"), voice: qsTr("Choose a voice"),
                            device: qsTr("Manage devices"), workspace: qsTr("Workspace folders"),
                            permissions: qsTr("Review permissions"), automation: qsTr("Automations"),
                            memory_review: qsTr("Review memories"), objective: qsTr("Setup objective"),
                            memory_edit: qsTr("Correct a memory"), memory_remove: qsTr("Remove a memory"),
                            bot_update: qsTr("Update specialist"), connector_access: qsTr("Connector access"),
                            bot_permission: qsTr("Specialist tool permission"),
                            progress: qsTr("Setup progress")
                        })
                        readonly property var editable: ({
                            identity: ["name", "user_name", "personality", "body", "colour"],
                            memory: ["text"], memory_edit: ["text"], memory_remove: ["reason"],
                            briefing: ["time", "days", "tz"],
                            bot_update: ["name", "body", "colour", "personality", "responsibilities"],
                            connector_access: ["bot_id", "scope", "decision"],
                            bot_permission: ["bot_id", "tool", "decision"],
                            bot: ["name", "personality", "body", "colour", "reason", "responsibilities"],
                            objective: ["objective", "status"]
                        })[kind] || []
                        Layout.fillWidth: true
                        color: Tokens.s2
                        radius: 12
                        implicitHeight: fields.implicitHeight + 24
                        ColumnLayout {
                            id: fields
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.top: parent.top
                            anchors.margins: 12
                            Copy { text: proposal.labels[proposal.kind]; font.weight: Font.DemiBold }
                            Copy {
                                visible: ["memory", "memory_edit"].includes(proposal.kind)
                                text: proposal.modelData.reason || qsTr("From this conversation")
                                color: Tokens.mut
                            }
                            BotFace {
                                visible: ["identity", "bot", "bot_update"].includes(proposal.kind)
                                size: 56
                                bodyName: proposal.changes.body || proposal.modelData.body || setup.face.body || "blob"
                                readonly property string choice: proposal.changes.colour || proposal.modelData.colour || setup.face.colour || "#f4f4f5"
                                color: /^#[0-9a-fA-F]{6}$/.test(choice) ? choice : "#f4f4f5"
                            }
                            Repeater {
                                model: proposal.editable.filter(k => !["identity", "bot_update"].includes(proposal.kind) || proposal.modelData[k] !== undefined)
                                delegate: ColumnLayout {
                                    id: fieldRow
                                    required property string modelData
                                    Layout.fillWidth: true
                                    Copy { text: fieldRow.modelData.replace(/_/g, " "); color: Tokens.mut; font.pixelSize: 12 }
                                    SetupField {
                                        Layout.fillWidth: true
                                        Accessible.name: fieldRow.modelData.replace(/_/g, " ")
                                        text: proposal.changes[fieldRow.modelData] ?? proposal.modelData[fieldRow.modelData] ?? ""
                                        onTextEdited: {
                                            const edits = Object.assign({}, setup.cardEdits)
                                            edits[proposal.modelData.id] =
                                                Object.assign({}, proposal.changes, {[fieldRow.modelData]: text})
                                            setup.cardEdits = edits
                                        }
                                    }
                                }
                            }
                            ProviderPicker {
                                id: botModel
                                visible: proposal.kind === "bot" || (proposal.kind === "bot_update" && !!proposal.modelData.provider)
                                Layout.fillWidth: true
                                initial: proposal.modelData
                            }
                            SetupChoice {
                                visible: proposal.kind === "bot" || (proposal.kind === "bot_update" && proposal.modelData.voice_id !== undefined)
                                Layout.fillWidth: true
                                Accessible.name: qsTr("Specialist voice")
                                model: [{id: "", label: qsTr("Default voice")}].concat(setup.voices)
                                textRole: "label"
                                currentIndex: model.findIndex(v => v.id === (proposal.changes.voice_id ?? proposal.modelData.voice_id ?? ""))
                                displayText: currentIndex >= 0 ? currentText : qsTr("Choose a specialist voice")
                                Component.onCompleted: if (visible && !setup.voices.length) bridge.listVoices()
                                onActivated: function(i) {
                                    const edits = Object.assign({}, setup.cardEdits)
                                    edits[proposal.modelData.id] = Object.assign({}, proposal.changes, {voice_id: model[i].id})
                                    setup.cardEdits = edits
                                }
                            }
                            Loader {
                                active: ["connections", "device", "workspace"].includes(proposal.kind)
                                visible: active
                                Layout.fillWidth: true
                                sourceComponent: proposal.kind === "connections" ? connections : proposal.kind === "workspace" ? workspaces : devices
                            }
                            Component { id: connections; ConnectionsCard {} }
                            Component { id: devices; DevicesCard {} }
                            Component {
                                id: workspaces
                                ColumnLayout {
                                    id: folderList
                                    property var bots: []
                                    Component.onCompleted: bridge.teamCall("bots.list", {})
                                    Connections {
                                        target: bridge
                                        function onTeamResult(method, result, error) {
                                            if (method === "bots.list" && !error)
                                                folderList.bots = (result.bots || []).filter(bot => bot.kind !== "worker" && !bot.archived)
                                        }
                                    }
                                    Repeater {
                                        model: folderList.bots
                                        delegate: BotFolderRow {
                                            required property var modelData
                                            Layout.fillWidth: true
                                            botId: modelData.id
                                            botName: modelData.name || modelData.id
                                        }
                                    }
                                }
                            }
                            Copy {
                                visible: proposal.kind === "pair"
                                color: Tokens.mut
                                readonly property var phone: setup.setupData.native_phone || {}
                                readonly property string ext: (phone.bot_extensions || {}).exec || ""
                                text: phone.user_extension && ext
                                    ? qsTr("Your phone extension is %1. The executive’s is %2.").arg(phone.user_extension).arg(ext)
                                    : phone.reachable ? qsTr("Looking up phone extensions…") : qsTr("Native phone service unavailable.")
                            }
                            Image {
                                Layout.alignment: Qt.AlignHCenter
                                Layout.preferredWidth: 170
                                Layout.preferredHeight: 170
                                visible: proposal.kind === "pair" && !!setup.qrSvg
                                source: visible ? "data:image/svg+xml;utf8," + encodeURIComponent(setup.qrSvg) : ""
                            }
                            Loader {
                                active: proposal.kind === "voice"
                                visible: active
                                Layout.fillWidth: true
                                sourceComponent: Component {
                                    SpeechSetupCard { onConfigured: bridge.listVoices() }
                                }
                            }
                            Copy { visible: proposal.kind === "voice" && !!setup.voiceError; text: setup.voiceError }
                            SetupChoice {
                                id: voicePicker
                                Layout.fillWidth: true
                                visible: proposal.kind === "voice"
                                model: setup.voices
                                textRole: "label"
                                onVisibleChanged: if (visible) bridge.listVoices()
                            }
                            Repeater {
                                model: proposal.kind === "progress" ? Object.keys(setup.setupData.objectives || {}) : []
                                delegate: RowLayout {
                                    required property string modelData
                                    Layout.fillWidth: true
                                    Copy { text: modelData + " · " + setup.setupData.objectives[modelData] }
                                    Btn {
                                        small: true
                                        text: setup.setupData.objectives[parent.modelData] === "skipped" ? qsTr("Revisit") : qsTr("Skip")
                                        onClicked: setup.call("objective", {objective: parent.modelData,
                                            status: setup.setupData.objectives[parent.modelData] === "skipped" ? "open" : "skipped"})
                                    }
                                }
                            }
                            Flow {
                                Layout.fillWidth: true
                                spacing: 6
                                Btn {
                                    visible: proposal.editable.length > 0
                                    text: proposal.kind === "bot" ? qsTr("Hire specialist") : qsTr("Apply")
                                    enabled: !botModel.visible || botModel.valid
                                    onClicked: setup.review(proposal.modelData, "apply", botModel.visible
                                        ? Object.assign({}, proposal.changes, botModel.value()) : proposal.changes)
                                }
                                Btn {
                                    visible: proposal.kind === "model"
                                    text: qsTr("Review model")
                                    onClicked: { setup.modelProposal = proposal.modelData; setup.modelOpen = true }
                                }
                                Btn { visible: proposal.kind === "pair"; text: qsTr("Generate QR"); onClicked: bridge.devicesPairStart() }
                                Btn {
                                    visible: proposal.kind === "voice" && voicePicker.currentIndex >= 0
                                    text: qsTr("Preview")
                                    onClicked: bridge.previewVoice(setup.voices[voicePicker.currentIndex].id)
                                }
                                Btn {
                                    visible: proposal.kind === "voice" && voicePicker.currentIndex >= 0
                                    text: qsTr("Use voice")
                                    onClicked: setup.call("card", {card_id: proposal.modelData.id, action: "apply",
                                        voice: setup.voices[voicePicker.currentIndex].id})
                                }
                                Btn {
                                    readonly property var sections: ({permissions: "permissions",
                                        automation: "automations", memory_review: "memory"})
                                    visible: !!sections[proposal.kind]
                                    text: qsTr("Open settings")
                                    onClicked: setup.openSettings(sections[proposal.kind])
                                }
                                Btn {
                                    small: true
                                    text: qsTr("Dismiss")
                                    onClicked: {
                                        if (proposal.modelData.id) setup.review(proposal.modelData, "dismiss")
                                        else setup.progressOpen = false
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        Copy { color: Tokens.mut; visible: !!setup.errorText; text: setup.errorText }
        RowLayout {
            Layout.fillWidth: true
            Layout.maximumWidth: 840
            Layout.alignment: Qt.AlignHCenter
            visible: !!setup.sid
            SetupField {
                id: composer
                Layout.fillWidth: true
                placeholderText: qsTr("Message your executive")
                Accessible.name: placeholderText
                onAccepted: setup.send()
            }
            Btn {
                text: setup.busy ? qsTr("Stop") : qsTr("Send")
                enabled: bridge.connected && (setup.busy || (!setup.waiting && composer.text.trim().length > 0))
                onClicked: setup.busy ? bridge.stopOnboarding() : setup.send()
            }
        }
        Flow {
            Layout.fillWidth: true
            Layout.maximumWidth: 840
            Layout.alignment: Qt.AlignHCenter
            visible: !!setup.sid
            spacing: 6
            Btn { small: true; text: qsTr("Model"); onClicked: { setup.modelProposal = ({}); setup.modelOpen = !setup.modelOpen } }
            Btn { small: true; text: qsTr("Progress"); onClicked: setup.progressOpen = !setup.progressOpen }
            Btn {
                small: true
                text: qsTr("Retry")
                visible: !setup.busy && (!!setup.errorText || setup.setupData.session_state === "error")
                onClicked: setup.call("retry")
            }
            Btn {
                small: true
                text: qsTr("Finish setup")
                enabled: bridge.connected
                onClicked: setup.call("finish")
            }
        }
    }
}
