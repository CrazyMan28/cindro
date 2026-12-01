pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// E13: the TEAM — the executive and its specialists, each with its own face,
// stage and canonical chat. Workers are temporary and appear only in Detailed
// (E13.08). Tapping a bot opens its panel (bots.panel: activity, computer, tasks,
// library, voice & brain, suggestions — all from the server, E13.11).
ColumnLayout {
    id: roster
    spacing: 10

    signal openChat(string sessionId, string name)

    property var bots: []
    property var panel: ({})
    property string error: ""
    property string pendingFolder: "" // E21.09: set while a hire from this laptop is in flight

    function refresh() { bridge.teamCall("bots.list", { "detailed": Theme.detailedChat }) }
    Component.onCompleted: if (bridge.connected) refresh()

    Connections {
        target: bridge
        function onConnectedChanged() { if (bridge.connected) roster.refresh() }
        function onTeamChanged() { roster.refresh(); if (panelPop.opened && roster.panel.bot) bridge.teamCall("bots.panel", { "id": roster.panel.bot.id }) }
        function onTeamResult(method, result, error) {
            roster.error = error
            if (error.length > 0) return
            if (method === "bots.list") roster.bots = result.bots || []
            else if (method === "bots.panel") { roster.panel = result; panelPop.open() }
            else if (method === "bots.standing") roster.openChat(result.session_id, roster.panel.bot ? roster.panel.bot.name : "")
            else if (method === "bots.hire" && roster.pendingFolder.length && result.bot && result.bot.id) {
                // E21.09: the new bot's folder on this laptop, synced with its workspace
                bridge.setBotFolder(result.bot.id, roster.pendingFolder)
                roster.pendingFolder = ""
                roster.refresh()
            }
            else if (method === "bots.stage.set" || method === "bots.archive" || method === "bots.restore"
                     || method === "bots.suggestion.hide" || method === "bots.hire") {
                roster.refresh()
                if (roster.panel.bot) bridge.teamCall("bots.panel", { "id": roster.panel.bot.id })
            }
        }
    }
    Connections {
        target: Theme
        function onDetailedChatChanged() { roster.refresh() }
    }

    RowLayout {
        Layout.fillWidth: true
        Text {
            text: "TEAM"
            color: Theme.accentBright
            font.family: Theme.fontDisplay; font.pixelSize: 12; font.letterSpacing: Theme.trackWide
        }
        Text {
            text: roster.bots.length + (roster.bots.length === 1 ? " bot" : " bots")
            color: Theme.textFaint; font.pixelSize: 11
        }
        Item { Layout.fillWidth: true }
        Text {
            visible: roster.error.length > 0
            text: roster.error
            color: Theme.danger; font.pixelSize: 11
        }
        CindroButton {
            text: Theme.detailedChat ? "DETAILED" : "SIMPLE"
            onClicked: bridge.setUiPrefs({ "detail": Theme.detailedChat ? "simple" : "detailed" })
            ToolTip.visible: hovered
            ToolTip.text: "Detailed also shows temporary workers"
        }
        CindroButton { text: "HIRE"; onClicked: hireDlg.open() }
    }

    Flow {
        Layout.fillWidth: true
        spacing: 10
        Repeater {
            model: roster.bots
            delegate: Rectangle {
                id: card
                required property var modelData
                width: 168; height: 150
                radius: Theme.radiusSm
                color: Theme.surfaceDeep
                border.width: 1
                border.color: modelData.kind === "executive" ? Theme.accent : Theme.hairlineSoft
                opacity: modelData.kind === "worker" ? 0.75 : 1
                ColumnLayout {
                    anchors.fill: parent
                    anchors.margins: 10
                    spacing: 4
                    BotFace {
                        Layout.alignment: Qt.AlignHCenter
                        size: 56
                        bodyName: (card.modelData.identity || {}).body || "blob"
                        color: (card.modelData.identity || {}).colour || "#f4f4f5"
                        state: (card.modelData.face || {}).state || "idle"
                        still: true
                    }
                    Text {
                        Layout.alignment: Qt.AlignHCenter
                        text: card.modelData.name
                        color: Theme.text; font.pixelSize: 13; font.weight: Font.DemiBold
                        elide: Text.ElideRight; Layout.maximumWidth: 148
                    }
                    Text {
                        Layout.alignment: Qt.AlignHCenter
                        text: card.modelData.kind.toUpperCase() + " · " + card.modelData.stage.toUpperCase()
                        color: card.modelData.stage === "trusted" ? Theme.textFaint : Theme.amber
                        font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid
                    }
                }
                MouseArea {
                    anchors.fill: parent
                    cursorShape: Qt.PointingHandCursor
                    onClicked: bridge.teamCall("bots.panel", { "id": card.modelData.id })
                }
            }
        }
    }

    // ---- the bot panel (E13.11) --------------------------------------------------------
    CindroPopup {
        id: panelPop
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(560, parent ? parent.width - 40 : 560)
        modal: true
        padding: 18
        background: Rectangle { color: Theme.surface; radius: Theme.radiusSm; border.color: Theme.hairline }
        readonly property var b: roster.panel.bot || {}
        contentItem: ColumnLayout {
            spacing: 10
            RowLayout {
                spacing: 12
                BotFace {
                    size: 64
                    bodyName: (panelPop.b.identity || {}).body || "blob"
                    color: (panelPop.b.identity || {}).colour || "#f4f4f5"
                    state: (roster.panel.face || {}).state || "idle"
                }
                ColumnLayout {
                    spacing: 2
                    Text { text: panelPop.b.name || ""; color: Theme.text; font.pixelSize: 17; font.weight: Font.DemiBold }
                    Text { text: (panelPop.b.identity || {}).personality || ""; color: Theme.textMuted; font.pixelSize: 11; wrapMode: Text.Wrap; Layout.maximumWidth: 380 }
                    Text {
                        text: (panelPop.b.kind || "").toUpperCase() + " · " + (panelPop.b.stage || "").toUpperCase()
                              + " · " + (panelPop.b.trust_domain || "")
                        color: Theme.textFaint; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid
                    }
                }
            }
            Repeater {
                model: {
                    var p = roster.panel
                    var lib = p.library || {}
                    var vb = p.voice_brain || {}
                    var comp = p.computer || {}
                    return [
                        ["NOW", (p.activity || {}).label || "Idle"],
                        ["COMPUTER", (comp.state || "none") + (comp.app ? " · " + comp.app : "")],
                        ["TASKS", (p.tasks || []).length === 0 ? "none" : (p.tasks || []).map(function (t) { return t.title + " (" + t.status + ")" }).join(" · ")],
                        ["LIBRARY", (lib.files || []).length + " files · " + (lib.memories || 0) + " memories · " + (lib.skills || []).length + " skills"],
                        ["BRAIN", (vb.brain || "default") + " · " + (vb.model || "default") + (vb.profile_ref ? " · profile " + vb.profile_ref : "")],
                        ["VOICE", vb.voice || "default"]
                    ]
                }
                delegate: RowLayout {
                    required property var modelData
                    spacing: 10
                    Text { text: modelData[0]; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid; Layout.preferredWidth: 70 }
                    Text { text: modelData[1]; color: Theme.textMuted; font.pixelSize: 12; wrapMode: Text.Wrap; Layout.fillWidth: true; Layout.maximumWidth: 420 }
                }
            }
            Text {
                visible: (roster.panel.suggestions || []).length > 0
                text: "SUGGESTIONS"
                color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid
            }
            Repeater {
                model: roster.panel.suggestions || []
                delegate: RowLayout {
                    required property var modelData
                    Text { text: modelData.text; color: Theme.text; font.pixelSize: 12; wrapMode: Text.Wrap; Layout.fillWidth: true; Layout.maximumWidth: 420 }
                    CindroButton {
                        text: "HIDE"
                        onClicked: bridge.teamCall("bots.suggestion.hide", { "id": panelPop.b.id, "suggestion_id": modelData.id })
                    }
                }
            }
            RowLayout {
                spacing: 8
                CindroButton {
                    text: "OPEN CHAT"
                    enabled: panelPop.b.kind !== "worker"
                    onClicked: { bridge.teamCall("bots.standing", { "id": panelPop.b.id }); panelPop.close() }
                }
                CindroButton {
                    visible: panelPop.b.stage !== "trusted" && panelPop.b.kind !== "worker"
                    text: panelPop.b.stage === "observe" ? "MAKE SUPERVISED" : "TRUST (FINGERPRINT)"
                    onClicked: bridge.teamCall("bots.stage.set", { "id": panelPop.b.id,
                                                                   "stage": panelPop.b.stage === "observe" ? "supervised" : "trusted" })
                }
                CindroButton {
                    visible: panelPop.b.kind === "specialist"
                    text: panelPop.b.archived ? "RESTORE" : "ARCHIVE"
                    onClicked: bridge.teamCall(panelPop.b.archived ? "bots.restore" : "bots.archive", { "id": panelPop.b.id })
                }
                Item { Layout.fillWidth: true }
                CindroButton { text: "CLOSE"; onClicked: panelPop.close() }
            }
        }
    }

    // ---- hire a specialist directly (the user is hiring: no proposal needed) ----
    CindroPopup {
        id: hireDlg
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: 420
        modal: true
        padding: 18
        background: Rectangle { color: Theme.surface; radius: Theme.radiusSm; border.color: Theme.hairline }
        contentItem: ColumnLayout {
            spacing: 8
            Text { text: "Hire a specialist"; color: Theme.text; font.pixelSize: 15; font.weight: Font.DemiBold }
            Text { text: "New bots start supervised: every change asks you first."; color: Theme.textMuted; font.pixelSize: 11 }
            CindroTextField { id: hName; placeholderText: "Name"; Layout.fillWidth: true }
            CindroTextField { id: hPers; placeholderText: "Personality (one line)"; Layout.fillWidth: true }
            CindroComboBox { id: hBody; model: ["blob", "star", "flower", "drop", "circle", "cloud", "clover"]; Layout.fillWidth: true }
            CindroCheckBox { id: hObserve; text: "Start in Observe (suggestions only)" }
            // E21.09: pick the bot's folder on this laptop (two-way sync with its server workspace)
            CindroCheckBox { id: hSync; text: "Give it a folder on this laptop (syncs both ways)"; checked: true }
            CindroTextField { id: hFolder; visible: hSync.checked; Layout.fillWidth: true
                        placeholderText: bridge.defaultBotFolder(hName.text.trim() || "Bot")
                        text: "" }
            RowLayout {
                Item { Layout.fillWidth: true }
                CindroButton { text: "CANCEL"; onClicked: hireDlg.close() }
                CindroButton {
                    text: "HIRE"
                    enabled: hName.text.trim().length > 0
                    onClicked: {
                        bridge.teamCall("bots.hire", { "bot": { "name": hName.text.trim(),
                                                                 "stage": hObserve.checked ? "observe" : "supervised",
                                                                 "identity": { "name": hName.text.trim(), "personality": hPers.text,
                                                                               "body": hBody.currentText } } })
                        roster.pendingFolder = hSync.checked ? (hFolder.text.trim() || bridge.defaultBotFolder(hName.text.trim())) : ""
                        hName.text = ""; hPers.text = ""; hFolder.text = ""
                        hireDlg.close()
                    }
                }
            }
        }
    }
}
