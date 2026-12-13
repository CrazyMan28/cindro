pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import "WidgetState.js" as WidgetState
import "Configuration.js" as Configuration
import "ModelSettings.js" as Models

Rectangle {
    id: setup
    color: Tokens.bg
    signal finished()
    signal openSettings(string section)
    property var setupData: ({})
    property var messages: []
    property var known: ({})
    property var widgetDrafts: ({})
    property var widgetStates: ({})
    property var cardEdits: ({})
    property int lastSeq: -1
    property bool followingTail: true
    property string errorText: ""
    property bool busy: false
    property bool waiting: false
    property string partial: ""
    property var login: ({})
    // ChatGPT sign-in status, shown beside its own buttons (not errorText,
    // whose Retry re-runs the chat turn).
    property string loginStatus: ""
    property bool loginFailed: false
    property string qrSvg: ""
    property var voices: []
    property var standingBots: []
    property string voiceError: ""
    property bool modelOpen: false
    property bool progressOpen: false
    property var modelProposal: ({})
    property string reviewCardId: ""
    readonly property bool reviewing: !!reviewCardId
    readonly property var reviewCard: reviewing ? (setupData.cards || {})[reviewCardId] || {} : {}
    readonly property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    readonly property string sid: (reviewing ? reviewCard.review_session : setupData.session_id) || ""
    readonly property var executive: setupData.executive || {}
    readonly property var face: executive.face || {}
    readonly property var selection: setupData.selection || {}
    readonly property var cards: (setupData.card_order || []).map(id => setupData.cards[id])
        .filter(c => c && c.status === "pending" && (reviewing ? c.id === reviewCardId : !c.review_session))
        .concat(progressOpen && !reviewing ? [{id: "", kind: "progress"}] : [])
    property var firstAppearance: ({})
    function editCard(id, key, value) {
        cardEdits = Object.assign({}, cardEdits, {[id]: Object.assign({}, cardEdits[id] || {}, {[key]: value})})
    }
    function call(method, params) {
        errorText = ""
        bridge.onboarding("onboarding." + method, params || {})
    }
    function mergeEvent(event, seq, live) {
        if (event.kind === "widget_state" && event.card_id && event.values) {
            widgetStates = Object.assign({}, widgetStates, {[event.card_id]: event.values})
            return
        }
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
        if (event.kind === "chat_card" && event.card_type === "widget" && event.card_id && event.spec) {
            const next = messages.slice()
            const at = next.findIndex(row => row.cardId === event.card_id)
            const row = { seq: event.origin_seq >= 0 ? event.origin_seq : seq,
                          revision: seq, cardId: event.card_id, title: event.title || "", spec: event.spec }
            if (at < 0)
                next.push(row)
            else if (next[at].revision <= seq) {
                if (widgetStates[event.card_id]) {
                    const current = WidgetState.keepUnchangedBindings(next[at].spec, event.spec, widgetStates[event.card_id])
                    widgetStates = Object.assign({}, widgetStates, {[event.card_id]: current})
                }
                next[at] = row
            }
            messages = next.sort((a, b) => a.seq - b.seq)
        }
        if (event.kind === "attachment" && event.file_id
                && !messages.some(row => row.attachment && row.attachment.file_id === event.file_id)) {
            messages = messages.concat([{seq: seq, attachment: event}]).sort((a, b) => a.seq - b.seq)
        }
        if (live) {
            if (event.kind === "turn_started") { busy = true; partial = ""; errorText = "" }
            if (event.kind === "message_delta") partial = (partial + (event.text || "")).slice(0, 12000)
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
        call("card", {card_id: card.id, card_revision: card.revision ?? 1, action: action, changes: changes || {}})
    }

    function followLatestMessage() {
        if (!sid || !followingTail || cards.length > 0 || !scroll.contentItem)
            return
        Qt.callLater(function () {
            if (setup.sid && setup.followingTail && setup.cards.length === 0 && scroll.contentItem)
                scroll.contentItem.contentY = Math.max(0, scroll.contentHeight - scroll.availableHeight)
        })
    }
    onMessagesChanged: followLatestMessage()
    onCardsChanged: followLatestMessage()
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
        if (reviewing) return
        known = ({})
        widgetDrafts = ({})
        widgetStates = ({})
        cardEdits = ({})
        messages = []
        lastSeq = -1
        bridge.watchOnboarding(sid)
        if (sid) bridge.onboardingHistory(-1)
    }
    Component.onCompleted: if (!demo) {
        call("get")
        if (bridge.connected) bridge.teamCall("bots.list", {})
    }
    Component.onDestruction: bridge.watchOnboarding("")
    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) {
                setup.call("get")
                bridge.teamCall("bots.list", {})
                if (!setup.reviewing) bridge.onboardingHistory(setup.lastSeq)
            } else {
                setup.waiting = false
                setup.login = ({}) // a restarted daemon is no longer polling for this code
                setup.loginStatus = ""
                setup.loginFailed = false
            }
        }
        function onOnboardingState(incoming, error) {
            if (error) { setup.errorText = error; setup.waiting = false; return }
            if (!incoming.phase || (setup.setupData.rev || 0) > incoming.rev) return
            const edits = Object.assign({}, setup.cardEdits)
            for (const id of Object.keys(edits)) {
                const before = (setup.setupData.cards || {})[id] || {}
                const after = (incoming.cards || {})[id]
                if (!after || after.status !== "pending") {
                    delete edits[id]
                    continue
                }
                const remaining = Object.assign({}, edits[id])
                for (const key of Object.keys(remaining))
                    if (before[key] !== after[key]) delete remaining[key]
                edits[id] = remaining
            }
            setup.cardEdits = edits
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
        function onTeamChanged() { if (bridge.connected) bridge.teamCall("bots.list", {}) }
        function onTeamResult(method, result, error) {
            if (method === "bots.list" && !error) setup.standingBots = (result.bots || []).filter(bot => bot.kind !== "worker" && !bot.archived)
        }
        function onVoicesListed(rows) { setup.voices = rows }
        function onVoiceCloneResult(ok, error) { setup.voiceError = ok ? "" : error }
        function onIntelResult(method, result, error) {
            if (method === "auth.chatgpt.login") {
                // Show only a code Codex still polls for (Models.chatgptLogin).
                const shown = setup.login
                const next = Models.chatgptLogin(shown, result, error)
                setup.login = next
                if (next.userCode) {
                    setup.loginStatus = ""
                    setup.loginFailed = false
                } else if (next !== shown) {
                    setup.loginFailed = !!(error || result.error)
                    setup.loginStatus = error || result.error || (result.success ? qsTr("Signed in to ChatGPT.") : "")
                }
            }
        }
    }
    function chatgptSignIn(fresh) {
        setup.loginStatus = ""
        setup.loginFailed = false
        bridge.intelCall("auth.chatgpt.login", {device: true, fresh: !!fresh})
    }
    Timer {
        // A code past its poll window is dead even if its end event was missed.
        interval: 5000
        repeat: true
        running: !!setup.login.userCode
        onTriggered: if (Models.chatgptLoginExpired(setup.login, Date.now())) {
            setup.login = ({})
            setup.loginFailed = true
            setup.loginStatus = qsTr("That code expired. Press Get a new code.")
        }
    }
    Timer {
        interval: 10500
        repeat: true
        running: bridge.connected && !setup.reviewing && (!setup.sid || setup.modelOpen)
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
    component SetupField: CindroTextField {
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
    component SetupDescription: CindroTextArea {
        id: input
        Layout.fillWidth: true
        Layout.preferredHeight: Math.max(84, implicitHeight)
        wrapMode: TextEdit.Wrap
        selectByMouse: true
        font.pixelSize: 14

        function revealCursor() {
            const viewport = scroll.contentItem
            if (!activeFocus || !viewport)
                return
            const top = mapToItem(viewport.contentItem, 0, cursorRectangle.y).y
            const bottom = top + cursorRectangle.height
            if (top < viewport.contentY)
                viewport.contentY = Math.max(0, top - 8)
            else if (bottom > viewport.contentY + viewport.height)
                viewport.contentY = Math.min(bottom - viewport.height + 8,
                                             Math.max(0, viewport.contentHeight - viewport.height))
        }
        onActiveFocusChanged: if (activeFocus) Qt.callLater(revealCursor)
        onCursorRectangleChanged: if (activeFocus) Qt.callLater(revealCursor)
    }
    component SetupChoice: CindroComboBox {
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
        property string providerId: initial.provider || (providers.find(row => row.available && row.models?.length) || {}).id || ""
        property string modelId: initial.model || (models[0] || {}).id || ""
        property string effort: initial.effort || ""
        readonly property var provider: providers.find(row => row.id === providerId) || {}
        readonly property var models: provider.models || []
        readonly property var currentModel: models.find(row => row.id === modelId) || {}
        readonly property var efforts: [""].concat(currentModel.efforts || [])
        readonly property bool valid: !!provider.available && !!currentModel.id && efforts.indexOf(effort) >= 0
        function value() { return {provider: providerId, model: modelId, effort: effort} }

        ModelChoice {
            label: qsTr("Provider")
            key: picker.providerId
            options: picker.providers.map(row => ({key: row.id, label: row.label}))
            onPicked: value => {
                picker.providerId = value
                picker.modelId = (picker.models[0] || {}).id || ""
                picker.effort = ""
            }
        }
        Copy { visible: !!picker.provider.status; text: picker.provider.status || "" }
        ModelChoice {
            label: qsTr("Model")
            key: picker.modelId
            enabled: picker.models.length > 0
            searchable: true
            options: picker.models.map(row => ({key: row.id, label: row.label}))
            onPicked: value => { picker.modelId = value; picker.effort = "" }
        }
        ModelChoice {
            visible: picker.efforts.length > 1
            label: qsTr("Reasoning effort")
            key: picker.effort
            options: picker.efforts.map(value => ({key: value, label: Configuration.reasoningLabel(value)}))
            onPicked: value => picker.effort = value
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
                Copy { text: setup.reviewing ? qsTr("Specialist proposal") : setup.executive.name || qsTr("Executive setup"); font.weight: Font.DemiBold }
                Copy { text: setup.reviewing ? qsTr("Review the companion’s configuration") : setup.busy ? qsTr("Getting your companion ready") : qsTr("Companion setup"); color: Tokens.mut; font.pixelSize: 12 }
            }
            Btn {
                text: setup.reviewing ? qsTr("Close") : qsTr("Finish later")
                small: true
                enabled: setup.reviewing || bridge.connected
                onClicked: {
                    if (setup.reviewing) setup.finished()
                    else setup.call("suspend")
                }
            }
        }

        ScrollView {
            id: scroll
            Layout.fillWidth: true
            Layout.fillHeight: true
            contentWidth: availableWidth
            clip: true
            onContentHeightChanged: setup.followLatestMessage()
            Connections {
                target: scroll.contentItem
                ignoreUnknownSignals: true
                function onMovementEnded() {
                    setup.followingTail = scroll.contentItem.contentY >= scroll.contentHeight - scroll.availableHeight - 40
                }
            }
            ColumnLayout {
                width: Math.min(scroll.availableWidth, 840)
                x: Math.max(0, (scroll.availableWidth - width) / 2)
                spacing: 12
                ColumnLayout {
                    visible: !setup.reviewing && !setup.sid
                    Layout.fillWidth: true
                    spacing: 10
                    Copy {
                        text: qsTr("Make Cindro yours")
                        font.pixelSize: 28
                        font.weight: Font.DemiBold
                    }
                    BotAppearance {
                        id: firstLook
                        viewport: scroll.contentItem
                        Layout.fillWidth: true
                        name: setup.executive.name || qsTr("Cindro")
                        body: setup.firstAppearance.body || setup.face.body || "blob"
                        colour: setup.firstAppearance.colour || setup.face.colour || "#e8eaed"
                        personality: setup.firstAppearance.personality || setup.executive.personality || qsTr("Calm & direct")
                        onEdited: (key, value) => setup.firstAppearance = Object.assign({}, setup.firstAppearance, {[key]: value})
                    }
                    ProviderPicker { id: firstModel; Layout.fillWidth: true }
                    RowLayout {
                        Layout.fillWidth: true
                        Btn {
                            text: qsTr("Wake executive")
                            variant: "pri"
                            enabled: bridge.connected && firstModel.valid
                            onClicked: setup.call("start", Object.assign(firstModel.value(),
                                {body: firstLook.body, colour: firstLook.colour, personality: firstLook.personality}))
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
                    ProviderPicker { id: replacement; visible: !setup.reviewing && !!setup.sid; Layout.fillWidth: true; initial: setup.modelProposal.id ? setup.modelProposal : setup.selection }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 6
                        Btn {
                            text: qsTr("Switch model")
                            visible: !setup.reviewing && !!setup.sid
                            enabled: replacement.valid && !setup.busy
                            onClicked: {
                                if (setup.modelProposal.id)
                                    setup.review(setup.modelProposal, "apply", replacement.value())
                                else setup.call("select_model", replacement.value())
                            }
                        }
                        Btn {
                            objectName: "chatgptSignIn"
                            visible: !setup.login.userCode && !setup.loginFailed
                            text: qsTr("Sign in to Codex")
                            onClicked: setup.chatgptSignIn(false)
                        }
                        Btn { text: qsTr("Provider settings"); onClicked: setup.openSettings("models") }
                        Btn { text: qsTr("Refresh"); onClicked: setup.call("get") }
                    }
                    Copy { objectName: "chatgptCode"; visible: !!setup.login.userCode; text: qsTr("Enter this device code in your browser: %1").arg(setup.login.userCode || "") }
                    Copy {
                        visible: !!setup.login.userCode
                        color: Tokens.mut
                        text: qsTr("If ChatGPT refuses the code, turn on device code sign-in in ChatGPT Settings, Security.")
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 6
                        visible: !!setup.login.userCode || setup.loginFailed
                        Btn {
                            objectName: "chatgptOpenSignIn"
                            visible: !!setup.login.userCode
                            enabled: !!Models.chatgptSignInUrl(setup.login)
                            text: qsTr("Open sign-in")
                            onClicked: {
                                const url = Models.chatgptSignInUrl(setup.login)
                                if (url) Qt.openUrlExternally(url)
                            }
                        }
                        // Cancels the shown code and starts a fresh one.
                        Btn { objectName: "chatgptNewCode"; text: qsTr("Get a new code"); onClicked: setup.chatgptSignIn(true) }
                    }
                    Copy {
                        objectName: "chatgptLoginStatus"
                        visible: !!setup.loginStatus
                        color: setup.loginFailed ? Tokens.red : Tokens.fg
                        text: setup.loginStatus
                    }
                }
                Repeater {
                    model: setup.messages
                    delegate: Loader {
                        id: row
                        required property var modelData
                        Layout.fillWidth: true
                        readonly property bool inViewport: setup.visible && scroll.contentItem
                            && y + height > scroll.contentItem.contentY
                            && y < scroll.contentItem.contentY + scroll.availableHeight
                        sourceComponent: modelData.spec ? widgetRow : modelData.attachment ? attachmentRow : messageRow
                        Component {
                            id: widgetRow
                            ChatWidget {
                                widgetId: row.modelData.cardId
                                sessionId: setup.sid
                                title: row.modelData.title
                                spec: row.modelData.spec
                                published: true
                                presentationActive: row.inViewport
                                draft: setup.widgetDrafts[widgetId] || {}
                                liveValues: setup.widgetStates[widgetId] || {}
                                onDraftChangedByUser: function(values) {
                                    setup.widgetDrafts = Object.assign({}, setup.widgetDrafts, {[widgetId]: values})
                                }
                            }
                        }
                        Component {
                            id: attachmentRow
                            ChatAttachment {
                                sessionId: setup.sid
                                loadPreview: row.inViewport
                                attachment: row.modelData.attachment
                            }
                        }
                        Component {
                            id: messageRow
                            Rectangle {
                                implicitHeight: bubbleText.implicitHeight + 24
                                radius: Theme.radius
                                color: row.modelData.role === "user" ? Theme.surfaceStrong : Theme.panel
                                ColumnLayout {
                                    id: bubbleText
                                    anchors.left: parent.left
                                    anchors.right: parent.right
                                    anchors.top: parent.top
                                    anchors.margins: 12
                                    spacing: 6
                                    Copy { text: row.modelData.role === "user" ? qsTr("You") : setup.executive.name || qsTr("Executive"); color: Theme.textMuted; font.pixelSize: 12 }
                                    Copy {
                                        visible: row.modelData.role === "user"
                                        text: row.modelData.text.slice(0, 12000)
                                        font.pixelSize: Math.round(14 * Theme.chatScale)
                                    }
                                    ChatMarkdown {
                                        visible: row.modelData.role !== "user"
                                        Layout.fillWidth: true
                                        markdown: visible ? row.modelData.text : ""
                                    }
                                }
                            }
                        }
                    }
                }
                ChatMarkdown {
                    Layout.fillWidth: true
                    visible: !!setup.partial
                    markdown: setup.partial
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
                Copy {
                    visible: setup.reviewing && !!setup.setupData.phase && setup.cards.length === 0
                    text: setup.reviewCard.status === "applied" ? qsTr("This companion has joined your team.")
                        : setup.reviewCard.status === "dismissed" ? qsTr("You dismissed this proposal.")
                        : qsTr("This proposal is no longer available.")
                    color: Tokens.mut
                }
                Repeater {
                    id: proposalItems
                    model: setup.cards
                    delegate: Rectangle {
                        id: proposal
                        required property var modelData
                        readonly property string kind: modelData.kind
                        readonly property bool specialist: kind === "bot" || kind === "bot_update"
                        Component.onCompleted: {
                            if (typeof shotMode !== "undefined" && shotMode)
                                console.info("uistate:onboarding-card:" + kind)
                        }
                        readonly property var changes: setup.cardEdits[modelData.id] || {}
                        readonly property var labels: ({
                            identity: qsTr("Executive identity"), model: qsTr("Executive model"),
                            memory: qsTr("Review a memory"), bot: qsTr("Proposed specialist"),
                            briefing: qsTr("Morning briefing"), connections: qsTr("Connect accounts"),
                            pair: qsTr("Pair a phone"), voice: qsTr("Choose a voice"), calls: qsTr("Phone calls"),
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
                            bot_update: ["name", "body", "colour", "responsibilities", "personality"],
                            connector_access: ["bot_id", "scope", "decision"],
                            bot_permission: ["bot_id", "tool", "decision"],
                            bot: ["name", "body", "colour", "responsibilities", "personality", "reason"],
                            objective: ["objective", "status"]
                        })[kind] || []
                        readonly property var descriptionLimits: ({responsibilities: 4000, personality: 240, reason: 500})
                        readonly property bool descriptionsFit: !specialist || Object.keys(descriptionLimits)
                            .every(key => (changes[key] ?? modelData[key] ?? "").trim().length <= descriptionLimits[key])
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
                            Copy {
                                text: proposal.labels[proposal.kind]
                                font.pixelSize: proposal.specialist ? 17 : 14
                                font.weight: Font.DemiBold
                            }
                            Copy {
                                visible: ["memory", "memory_edit"].includes(proposal.kind)
                                text: proposal.modelData.reason || qsTr("From this conversation")
                                color: Tokens.mut
                            }
                            BotAppearance {
                                viewport: scroll.contentItem
                                visible: ["identity", "bot", "bot_update"].includes(proposal.kind)
                                Layout.fillWidth: true
                                name: proposal.changes.name ?? proposal.modelData.name ?? setup.executive.name ?? ""
                                body: proposal.changes.body ?? proposal.modelData.body ?? setup.face.body ?? "blob"
                                colour: proposal.changes.colour ?? proposal.modelData.colour ?? setup.face.colour ?? "#f4f4f5"
                                personality: proposal.changes.personality ?? proposal.modelData.personality ?? ""
                                editShape: proposal.kind !== "bot_update" || proposal.modelData.body !== undefined
                                editColour: proposal.kind !== "bot_update" || proposal.modelData.colour !== undefined
                                editPersonality: proposal.kind !== "bot_update" || proposal.modelData.personality !== undefined
                                onEdited: (key, value) => setup.editCard(proposal.modelData.id, key, value)
                            }
                            Copy {
                                visible: proposal.specialist
                                Layout.topMargin: 12
                                text: qsTr("Role and behavior")
                                font.pixelSize: 16
                                font.weight: Font.DemiBold
                            }
                            Repeater {
                                model: proposal.editable.filter(k => ["name", "user_name", "personality", "text", "reason", "responsibilities"].includes(k)
                                    && (!["identity", "bot_update"].includes(proposal.kind) || proposal.modelData[k] !== undefined))
                                delegate: ColumnLayout {
                                    id: fieldRow
                                    required property string modelData
                                    Layout.fillWidth: true
                                    readonly property string value: proposal.changes[modelData] ?? proposal.modelData[modelData] ?? ""
                                    readonly property int limit: proposal.specialist ? (proposal.descriptionLimits[modelData] || 0) : 0
                                    readonly property string label: ({
                                        name: qsTr("Name"), user_name: qsTr("What should your companion call you?"),
                                        personality: proposal.specialist ? qsTr("Communication style") : qsTr("Describe the personality"),
                                        text: qsTr("Memory"), reason: qsTr("Why this is needed"), responsibilities: qsTr("Responsibilities")
                                    })[modelData]
                                    Copy { text: fieldRow.label; color: Tokens.mut; font.pixelSize: 12 }
                                    SetupField {
                                        visible: fieldRow.limit === 0
                                        Layout.fillWidth: true
                                        Accessible.name: fieldRow.label
                                        text: fieldRow.value
                                        onTextEdited: setup.editCard(proposal.modelData.id, fieldRow.modelData, text)
                                    }
                                    SetupDescription {
                                        visible: fieldRow.limit > 0
                                        Accessible.name: fieldRow.label
                                        placeholderText: ({
                                            responsibilities: qsTr("What should this specialist take care of?"),
                                            personality: qsTr("How should this specialist communicate?"),
                                            reason: qsTr("What would having this specialist help with? (optional)")
                                        })[fieldRow.modelData] || ""
                                        text: fieldRow.value
                                        onTextChanged: if (activeFocus && text !== fieldRow.value)
                                            setup.editCard(proposal.modelData.id, fieldRow.modelData, text)
                                    }
                                    Copy {
                                        visible: fieldRow.limit > 0 && fieldRow.value.trim().length > fieldRow.limit
                                        text: qsTr("Use at most %1 characters.").arg(fieldRow.limit)
                                        color: Tokens.red
                                        font.pixelSize: 12
                                    }
                                }
                            }
                            Copy {
                                visible: proposal.kind === "bot"
                                text: qsTr("Starts supervised. You can review access to tools and accounts separately.")
                                color: Tokens.mut
                            }
                            ProviderPicker {
                                id: botModel
                                visible: proposal.kind === "bot" || (proposal.kind === "bot_update" && !!proposal.modelData.provider)
                                Layout.fillWidth: true
                                initial: proposal.modelData
                            }
                            RowLayout {
                                visible: proposal.kind === "bot" || (proposal.kind === "bot_update" && proposal.modelData.voice_id !== undefined)
                                Layout.fillWidth: true
                                Component.onCompleted: if (visible && !setup.voices.length) bridge.listVoices()
                                SetupChoice {
                                id: specialistVoice
                                Layout.fillWidth: true
                                Accessible.name: qsTr("Specialist voice")
                                model: [{id: "", label: qsTr("Default voice")}].concat(setup.voices)
                                textRole: "label"
                                currentIndex: model.findIndex(v => v.id === (proposal.changes.voice_id ?? proposal.modelData.voice_id ?? ""))
                                displayText: currentIndex >= 0 ? currentText : qsTr("Choose a specialist voice")
                                onActivated: i => setup.editCard(proposal.modelData.id, "voice_id", model[i].id)
                                }
                                Btn {
                                    text: qsTr("Play voice")
                                    enabledBtn: specialistVoice.currentIndex > 0
                                    onClicked: bridge.previewVoice(specialistVoice.model[specialistVoice.currentIndex].id)
                                }
                            }
                            ScheduleTime {
                                id: briefingTime
                                visible: proposal.kind === "briefing"
                                Layout.fillWidth: true
                                time: proposal.changes.time ?? proposal.modelData.time ?? "09:00"
                                days: proposal.changes.days ?? proposal.modelData.days ?? "daily"
                                zone: proposal.changes.tz ?? proposal.modelData.tz ?? ""
                                onChanged: (key, value) => setup.editCard(proposal.modelData.id, key, value)
                            }
                            ColumnLayout {
                                visible: proposal.kind === "connector_access" || proposal.kind === "bot_permission"
                                Layout.fillWidth: true
                                Copy {
                                    text: (setup.standingBots.find(bot => bot.id === proposal.modelData.bot_id) || {}).name || qsTr("Companion")
                                    color: Tokens.fg
                                }
                                Copy {
                                    text: proposal.kind === "connector_access"
                                        ? Configuration.scopeLabel(proposal.modelData.scope)
                                        : Configuration.toolLabel(proposal.modelData.tool)
                                    color: Tokens.mut
                                }
                                Seg {
                                    options: proposal.kind === "connector_access"
                                        ? [["grant", qsTr("Allow access")], ["revoke", qsTr("Revoke access")]]
                                        : [["ask", qsTr("Ask first")], ["deny", qsTr("Block")]]
                                    value: proposal.changes.decision ?? proposal.modelData.decision ?? ""
                                    onPicked: value => setup.editCard(proposal.modelData.id, "decision", value)
                                }
                            }
                            Loader {
                                active: ["connections", "device", "workspace"].includes(proposal.kind)
                                visible: active
                                Layout.fillWidth: true
                                sourceComponent: proposal.kind === "connections" ? connections : proposal.kind === "workspace" ? workspaces : devices
                            }
                            Component { id: connections; ConnectionsCard { requestContext: proposal.modelData } }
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
                            Loader {
                                active: proposal.kind === "calls"
                                visible: active
                                Layout.fillWidth: true
                                sourceComponent: Component { CallsSetup { compact: true } }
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
                                    enabled: proposal.descriptionsFit && (!botModel.visible || botModel.valid)
                                    onClicked: {
                                        let changes = proposal.changes
                                        if (botModel.visible) changes = Object.assign({}, changes, botModel.value())
                                        if (proposal.kind === "briefing")
                                            changes = Object.assign({}, changes, {time: briefingTime.time, days: briefingTime.days, tz: briefingTime.zone})
                                        setup.review(proposal.modelData, "apply", changes)
                                    }
                                }
                                Btn {
                                    visible: proposal.kind === "model"
                                    text: qsTr("Review model")
                                    onClicked: { setup.modelProposal = proposal.modelData; setup.modelOpen = true }
                                }
                                Btn { visible: proposal.kind === "pair"; text: qsTr("Generate QR"); onClicked: bridge.devicesPairStart() }
                                Btn {
                                    visible: proposal.kind === "calls"
                                    text: qsTr("Done")
                                    onClicked: setup.call("card", {card_id: proposal.modelData.id, card_revision: proposal.modelData.revision ?? 1,
                                        action: "apply"})
                                }
                                Btn {
                                    visible: proposal.kind === "voice" && voicePicker.currentIndex >= 0
                                    text: qsTr("Preview")
                                    onClicked: bridge.previewVoice(setup.voices[voicePicker.currentIndex].id)
                                }
                                Btn {
                                    visible: proposal.kind === "voice" && voicePicker.currentIndex >= 0
                                    text: qsTr("Use voice")
                                    onClicked: setup.call("card", {card_id: proposal.modelData.id, card_revision: proposal.modelData.revision ?? 1,
                                        action: "apply", voice: setup.voices[voicePicker.currentIndex].id})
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
            visible: !setup.reviewing && !!setup.sid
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
            visible: !setup.reviewing && !!setup.sid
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
