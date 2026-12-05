import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import "ModelSettings.js" as Models

// M4 / E18.07: the prototype BotPanel — one simple place for a bot: its face
// (96, tracks the pointer), name, "role · state", Pin, and Activity / Tasks /
// Library. Everything comes from bots.panel (E13: the server, never invented).
Rectangle {
    id: bp
    property string botId: "exec"
    property var panel: ({})
    property string tab: "activity"
    property bool hideSugg: false
    property bool choosingVoice: false
    property var voiceOptions: []
    property string voiceError: ""
    property var communication: ({})
    property string communicationError: ""
    property bool savingCommunication: false
    signal openComputer(string sessionId)
    signal say(string text)

    color: Tokens.bg
    readonly property var bot: panel.bot || ({})
    readonly property var ident: bot.identity || ({})
    readonly property var face: panel.face || ({})
    readonly property bool pinned: ((bridge.uiPrefs || {}).pins || []).indexOf(botId) >= 0
    readonly property var stateWord: ({ idle: "Idle", thinking: "Thinking", working: "Working", using_tool: "Using a tool", approval: "Waiting for approval", talking: "Talking", blocked: "Needs you",
                                       happy: "Done", sleeping: "Paused", alert: "Urgent", listening: "Listening", offline: "Offline" })
    function roleOf(k) { return k === "executive" ? "Executive" : k === "worker" ? "Worker" : "Specialist" }

    function load() { if (bridge.connected && botId.length) bridge.teamCall("bots.panel", { "id": botId }) }
    function loadCommunication() { if (bridge.connected && botId.length) bridge.teamCall("bots.preferences.get", { "id": botId }) }
    function setCommunication(key, value) {
        if (savingCommunication) return
        savingCommunication = true
        communicationError = ""
        var patch = {}; patch[key] = value
        bridge.teamCall("bots.preferences.set", { "id": botId, "preferences": patch })
    }
    onBotIdChanged: { panel = ({}); communication = ({}); choosingVoice = false; voiceError = ""; load(); loadCommunication() }
    Component.onCompleted: { load(); loadCommunication() }
    Timer { interval: 8000; running: bp.visible && bridge.connected; repeat: true; onTriggered: bp.load() }
    Connections {
        target: bridge
        function onTeamResult(method, result, error) {
            if (method === "bots.panel" && !error && result.bot && result.bot.id === bp.botId) bp.panel = result
            if (method === "bots.preferences.get" || method === "bots.preferences.set") {
                if (method === "bots.preferences.set") bp.savingCommunication = false
                if (error) bp.communicationError = error
                else if (result.id === bp.botId) { bp.communication = result.preferences || ({}); bp.communicationError = "" }
            }
            if (method === "bots.voice.set" && bp.choosingVoice) {
                bp.voiceError = error
                if (!error && result.id === bp.botId) { bp.choosingVoice = false; bp.load() }
            }
        }
        function onVoicesListed(rows) {
            bp.voiceOptions = [{ id: "", label: "Server default" }].concat(rows)
        }
        function onVoiceCloneResult(ok, error) {
            if (!ok && bp.choosingVoice) bp.voiceError = error
        }
        function onTeamChanged() { bp.load(); bp.loadCommunication() }
        function onIntelChanged() { if (bp.visible) bp.load() }
    }
    function togglePin() {
        var pins = (((bridge.uiPrefs || {}).pins) || []).slice()
        var i = pins.indexOf(botId)
        if (i >= 0) pins.splice(i, 1); else pins.push(botId)
        bridge.setUiPrefs({ "pins": pins })
    }

    ModelProfileSheet { id: brainEditor }

    Rectangle { anchors.left: parent.left; width: 1; height: parent.height; color: Tokens.line }

    Flickable {
        anchors.fill: parent
        anchors.leftMargin: 1
        contentHeight: col.implicitHeight + 32
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ColumnLayout {
            id: col
            x: 14; y: 20
            width: parent.width - 28
            spacing: 14

            // ---- head ----
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 6
                BotFace {
                    Layout.alignment: Qt.AlignHCenter
                    size: 96
                    track: true
                    bodyName: bp.face.body || bp.ident.body || "blob"
                    color: bp.face.colour || bp.ident.colour || "#f4f4f5"
                    state: !bridge.connected ? "offline" : bp.face.state || "idle"
                    personality: bp.ident.personality || bp.bot.personality || ""
                }
                Text { Layout.alignment: Qt.AlignHCenter; text: bp.ident.name || bp.bot.name || ""; color: Tokens.fg
                       font.family: Theme.fontSans; font.pixelSize: 17; font.weight: Font.DemiBold }
                Text { Layout.alignment: Qt.AlignHCenter; text: bp.roleOf(bp.bot.kind) + " · " + (bp.stateWord[bp.face.state] || "Idle")
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                Btn { Layout.alignment: Qt.AlignHCenter; small: true; variant: "ghost"; icon: "pin"; text: bp.pinned ? "Unpin" : "Pin"
                      onClicked: bp.togglePin() }
                Seg {
                    Layout.alignment: Qt.AlignHCenter
                    small: true
                    options: [["activity", "Activity"], ["tasks", "Tasks"], ["library", "Library"]]
                    value: bp.tab
                    onPicked: function (v) { bp.tab = v }
                }
            }

            // ---- tab body (pgIn on switch) ----
            ColumnLayout {
                id: body
                Layout.fillWidth: true
                spacing: 14
                property real t: 1
                opacity: t
                transform: Translate { y: (1 - body.t) * 10 }
                Connections { target: bp; function onTabChanged() { body.t = 0; tabIn.restart() } }
                NumberAnimation { id: tabIn; target: body; property: "t"; to: 1; duration: Theme.reducedMotion ? 0 : 420
                                  easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }

                // Activity
                Section {
                    visible: bp.tab === "activity" && !bp.hideSugg && (bp.panel.suggestions || []).length > 0
                    label: "Suggested"; linkText: "Hide"; onLink: bp.hideSugg = true
                    Repeater {
                        model: bp.panel.suggestions || []
                        delegate: PRow {
                            required property var modelData
                            icon: "spark"; text: modelData.text; chevron: true
                            onClicked: bp.say(modelData.text)
                        }
                    }
                }
                Section {
                    visible: bp.tab === "activity"
                    label: "Computer"
                    // .bp-comp: name + state, and the live thumbnail (E18.04)
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: 92
                        radius: 12
                        color: compMa.containsMouse ? Tokens.s2 : "transparent"
                        Behavior on color { ColorAnimation { duration: 150 } }
                        RowLayout {
                            anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 10; spacing: 10
                            ColumnLayout {
                                Layout.fillWidth: true; spacing: 2
                                Text { Layout.fillWidth: true; text: (bp.ident.name || "Its") + "’s computer"; color: Tokens.fg; elide: Text.ElideRight
                                       font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold }
                                Text { Layout.fillWidth: true; elide: Text.ElideRight
                                       text: !bridge.connected ? "Offline" : deskThumb.live ? "Live · Cindro Core"
                                             : bp.panel.computer && bp.panel.computer.state ? bp.panel.computer.state.replace("_", " ") : "No live preview"
                                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                            }
                            BotDeskThumb { id: deskThumb; botId: bp.botId; active: bp.visible && bp.tab === "activity"
                                           Layout.preferredWidth: 112; Layout.preferredHeight: 70 }
                        }
                        MouseArea { id: compMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                    onClicked: bp.openComputer((bp.panel.computer || {}).session_id || "") }
                    }
                }
                Section {
                    visible: bp.tab === "activity"
                    label: "Now"
                    PRow { text: (bp.panel.activity || {}).label || "Idle"; clickable: false }
                }
                Section {
                    visible: bp.tab === "activity" && !!bp.bot.id && bp.bot.kind !== "worker"
                    label: "Communication"
                    Text { Layout.fillWidth: true; text: "Proactivity"; color: Tokens.faint }
                    ComboBox {
                        objectName: "companionProactivity"
                        Layout.fillWidth: true
                        enabled: !!bp.communication.proactivity && !bp.savingCommunication
                        textRole: "label"; valueRole: "value"
                        model: [{label: "Reactive", value: "reactive"}, {label: "Proactive", value: "proactive"}, {label: "Highly proactive", value: "highly_proactive"}]
                        currentIndex: Math.max(0, indexOfValue(bp.communication.proactivity || "proactive"))
                        onActivated: bp.setCommunication("proactivity", currentValue)
                    }
                    Text { Layout.fillWidth: true; text: "GitHub signals"; color: Tokens.faint }
                    ComboBox {
                        objectName: "companionGithubEvents"
                        Layout.fillWidth: true
                        enabled: !!bp.communication.github_events && !bp.savingCommunication
                        textRole: "label"; valueRole: "value"
                        model: [{label: "Off", value: "off"}, {label: "Investigate watched repositories", value: "on"}]
                        currentIndex: Math.max(0, indexOfValue(bp.communication.github_events || "off"))
                        onActivated: bp.setCommunication("github_events", currentValue)
                    }
                    Text { Layout.fillWidth: true; text: "Uses existing GitHub access and respects quiet hours and wake limits."; color: Tokens.faint; wrapMode: Text.Wrap }
                    Text { Layout.fillWidth: true; text: "Investigation budget"; color: Tokens.faint }
                    ComboBox {
                        objectName: "companionInvestigationBudget"
                        Layout.fillWidth: true
                        enabled: !!bp.communication.investigation_budget && !bp.savingCommunication
                        textRole: "label"; valueRole: "value"
                        model: [{label: "Low (one wake per day)", value: "low"}, {label: "Standard", value: "standard"}]
                        currentIndex: Math.max(0, indexOfValue(bp.communication.investigation_budget || "standard"))
                        onActivated: bp.setCommunication("investigation_budget", currentValue)
                    }
                    Text { Layout.fillWidth: true; text: "Conversation while working"; color: Tokens.faint }
                    ComboBox {
                        objectName: "companionConversationWhileWorking"
                        Layout.fillWidth: true
                        enabled: !!bp.communication.conversation_while_working && !bp.savingCommunication
                        textRole: "label"; valueRole: "value"
                        model: [{label: "On", value: "on"}, {label: "Queue messages", value: "off"}]
                        currentIndex: Math.max(0, indexOfValue(bp.communication.conversation_while_working || "on"))
                        onActivated: bp.setCommunication("conversation_while_working", currentValue)
                    }
                    Text { Layout.fillWidth: true; text: "Progress updates"; color: Tokens.faint }
                    ComboBox {
                        objectName: "companionProgress"
                        Layout.fillWidth: true
                        enabled: !!bp.communication.progress && !bp.savingCommunication
                        textRole: "label"; valueRole: "value"
                        model: [{label: "Minimal", value: "minimal"}, {label: "Milestones", value: "milestones"}, {label: "Frequent", value: "frequent"}]
                        currentIndex: Math.max(0, indexOfValue(bp.communication.progress || "milestones"))
                        onActivated: bp.setCommunication("progress", currentValue)
                    }
                    Text { Layout.fillWidth: true; text: "Style"; color: Tokens.faint }
                    ComboBox {
                        objectName: "companionStyle"
                        Layout.fillWidth: true
                        enabled: !!bp.communication.style && !bp.savingCommunication
                        textRole: "label"; valueRole: "value"
                        model: [{label: "Natural", value: "natural"}, {label: "Concise", value: "concise"}, {label: "Technical", value: "technical"}, {label: "Casual", value: "casual"}]
                        currentIndex: Math.max(0, indexOfValue(bp.communication.style || "natural"))
                        onActivated: bp.setCommunication("style", currentValue)
                    }
                    Text { visible: !!bp.communicationError; Layout.fillWidth: true; text: bp.communicationError; color: Tokens.faint; wrapMode: Text.Wrap }
                }
                Section {
                    visible: bp.tab === "activity"
                    label: "Voice & brain"
                    PRow {
                        text: "Voice"
                        value: (bp.panel.voice_brain || {}).voice || "Server default"
                        clickable: !!bp.bot.id && bp.bot.kind !== "worker" && bp.bot.archived !== true
                        chevron: clickable
                        onClicked: { bp.choosingVoice = !bp.choosingVoice; bp.voiceError = ""; if (bp.choosingVoice) bridge.listVoices() }
                    }
                    ColumnLayout {
                        visible: bp.choosingVoice
                        Layout.fillWidth: true
                        CindroComboBox {
                            id: botVoice
                            Layout.fillWidth: true
                            model: bp.voiceOptions
                            textRole: "label"
                            valueRole: "id"
                            onModelChanged: currentIndex = Math.max(0, indexOfValue(bp.bot.voice_id || ""))
                        }
                        RowLayout {
                            Btn {
                                small: true; text: "Preview"
                                enabledBtn: botVoice.currentIndex > 0
                                onClicked: { bp.voiceError = ""; bridge.previewVoice(botVoice.currentValue) }
                            }
                            Btn {
                                small: true; text: "Save voice"
                                enabledBtn: botVoice.currentIndex >= 0
                                onClicked: bridge.teamCall("bots.voice.set", { id: bp.botId, voice_id: botVoice.currentValue })
                            }
                        }
                        Text {
                            Layout.fillWidth: true; visible: bp.voiceError.length > 0
                            text: bp.voiceError; color: Theme.danger; wrapMode: Text.WordWrap
                        }
                    }
                    PRow {
                        readonly property var settings: bp.panel.voice_brain || ({})
                        text: "Configure model"
                        sub: Models.name(settings.provider) + " · " + Models.modelLabel(settings.model)
                        chevron: true
                        clickable: !!bp.bot.id && bp.bot.kind !== "worker" && bp.bot.archived !== true
                        onClicked: brainEditor.openFor("agent:" + bp.botId, bp.bot.name, {}, bp.face, false, false)
                    }
                    PRow { text: "Personality"; value: bp.ident.personality || bp.bot.personality || "—"; clickable: false }
                }
                // Tasks
                Section {
                    visible: bp.tab === "tasks"
                    label: "Tasks"
                    Repeater {
                        model: bp.panel.tasks || []
                        delegate: PRow { required property var modelData; text: modelData.title; value: modelData.status; clickable: false }
                    }
                    PRow { visible: (bp.panel.tasks || []).length === 0; text: "No tasks right now."; faint: true; clickable: false }
                }
                // Library
                Section {
                    visible: bp.tab === "library"
                    label: "Files"
                    Repeater {
                        model: ((bp.panel.library || {}).files || []).slice(0, 12)
                        delegate: PRow { required property var modelData; icon: "folder"; text: modelData.name; clickable: false }
                    }
                    PRow { visible: ((bp.panel.library || {}).files || []).length === 0; text: "No folder of its own yet."; faint: true; clickable: false }
                }
                Section {
                    visible: bp.tab === "library"
                    label: "Remembers"
                    PRow { text: ((bp.panel.library || {}).memories || 0) > 0
                                 ? ((bp.panel.library || {}).memories + " private memories") : "Nothing private yet; it uses shared memory."
                           faint: ((bp.panel.library || {}).memories || 0) === 0; clickable: false }
                }
                Section {
                    visible: bp.tab === "library"
                    label: "Skills"
                    Repeater {
                        model: ((bp.panel.library || {}).skills || []).slice(0, 6)
                        delegate: PRow { required property var modelData; icon: "spark"; text: modelData; clickable: false }
                    }
                }
            }
        }
    }

    // the prototype .bp-sec / .bp-lbl / .bp-card
    component Section: ColumnLayout {
        default property alias rows: card.data
        property string label: ""
        property string linkText: ""
        signal link()
        Layout.fillWidth: true
        spacing: 6
        RowLayout {
            Layout.fillWidth: true
            Text { text: label; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
            Item { Layout.fillWidth: true }
            Text { visible: linkText.length > 0; text: linkText; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
                   MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: link() } }
        }
        Rectangle {
            Layout.fillWidth: true
            implicitHeight: card.implicitHeight
            radius: 12
            color: Tokens.s1
            border.width: 1
            border.color: Tokens.line
            ColumnLayout { id: card; width: parent.width; spacing: 0 }
        }
    }
    component PRow: Rectangle {
        id: pr
        property string icon: ""
        property string text: ""
        property string sub: ""
        property string value: ""
        property bool chevron: false
        property bool clickable: true
        property bool faint: false
        signal clicked()
        Layout.fillWidth: true
        implicitHeight: Math.max(40, prCol.implicitHeight + 18, prValue.visible ? prValue.implicitHeight + 18 : 0)
        radius: 12
        color: prMa.containsMouse && pr.clickable ? Tokens.s2 : "transparent"
        RowLayout {
            anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 12; spacing: 10
            Icon { visible: pr.icon.length > 0; name: pr.icon; size: 15; color: Tokens.fg }
            ColumnLayout {
                id: prCol
                Layout.fillWidth: true; spacing: 1
                Text { Layout.fillWidth: true; text: pr.text; color: pr.faint ? Tokens.faint : Tokens.fg; font.family: Theme.fontSans
                       font.pixelSize: pr.faint ? 12 : 13; wrapMode: Text.WordWrap; maximumLineCount: 3; elide: Text.ElideRight }
                Text {
                    Layout.fillWidth: true
                    visible: pr.sub.length > 0
                    text: pr.sub
                    color: Tokens.faint
                    font.family: Theme.fontSans
                    font.pixelSize: 12
                    wrapMode: Text.Wrap
                }
            }
            Text {
                id: prValue
                Layout.maximumWidth: Math.max(0, pr.width * 0.54)
                visible: pr.value.length > 0
                text: pr.value
                textFormat: Text.PlainText
                color: Tokens.mut
                font.family: Theme.fontSans
                font.pixelSize: 12
                wrapMode: Text.Wrap
            }
            Icon { visible: pr.chevron; name: "right"; size: 14; color: Tokens.faint }
        }
        MouseArea { id: prMa; anchors.fill: parent; hoverEnabled: true; enabled: pr.clickable; cursorShape: Qt.PointingHandCursor; onClicked: pr.clicked() }
    }
}
