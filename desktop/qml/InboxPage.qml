import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 / E18.13: Inbox — everything waiting on you in one place, plus Capture.
// Needs you: live approvals (ApprovalCard, approval.list / approval.changed) and
// review decisions (review.list as DecisionCards). Messages: what the bots sent
// you (inbox.list for "user", ack on read). Capture: the prototype drop zone —
// a dropped file goes to the executive's chat (file.push via sendImage path is
// not used; files are attached through the chat's normal attach flow).
Item {
    id: inbox
    signal openBot(string id)
    signal go(string key)
    property string tab: "inbox"
    property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    property var messages: demo ? [
        { id: 1, from_agent: "ledger", body: "Six spring invoices are ready to send. They’re in your approvals.", created: Date.now() / 1000 - 600, state: "delivered" },
        { id: 2, from_agent: "forge", body: "CI failed overnight on #212. I found the flaky test and opened a fix.", created: Date.now() / 1000 - 3600 * 3, state: "acked" }] : []
    property var decisions: demo ? [{ title: "Remember that you prefer study blocks after dinner?", note: "Sage noticed this three times this week.", options: ["Remember it", "Not now"] }] : []
    property var bots: ({})
    readonly property var approvals: demo ? [
        { id: "demo-1", demoBot: { name: "Ledger", body: "drop", colour: "#2dd4bf" }, at: Date.now() - 10 * 60000, waiting: false,
          card: { title: "Send 6 spring invoices to customers", risk: "high", why: "Spring invoices are ready and checked.", what: "gmail.send",
                  target: "6 customers", choices: ["once", "deny"], safer: ["Send one to yourself first"] } }] : (bridge.pendingApprovals || [])

    function load() {
        if (!bridge.connected) return
        bridge.teamCall("inbox.list", { "agent": "user", "limit": 50 })
        bridge.teamCall("bots.list", {})
        bridge.intelCall("review.list", {})
    }
    Component.onCompleted: load()
    Connections {
        target: bridge
        // E18.16: review proposals are real decisions (review.list / approve / reject)
        function onIntelResult(method, result, error) {
            if (error) return
            if (method === "review.list")
                inbox.decisions = (result.proposals || []).map(function (p) {
                    var pl = p.payload || {}
                    return { id: p.id, bot: p.by, title: pl.summary || pl.title || pl.text || pl.name || (p.kind + " proposal"),
                             note: p.kind === "calendar" ? "Suggestion only. Nothing on your calendar changes until you pick."
                                                         : "Saved for your review; nothing is written yet.",
                             options: p.kind === "calendar" ? ["Do it", "Not now"] : ["Approve", "Reject"] }
                })
            else if (method === "review.approve" || method === "review.reject") bridge.intelCall("review.list", {})
        }
        function onConnectedChanged() { inbox.load() }
        function onTeamResult(method, result, error) {
            if (error) return
            if (method === "inbox.list") inbox.messages = result.messages || []
            else if (method === "bots.list") {
                var m = {}
                ;(result.bots || []).forEach(function (b) { m[b.id] = b })
                inbox.bots = m
            }
        }
    }
    function botOf(id) {
        var b = bots[id] || {}, i = b.identity || {}
        var demoMap = { ledger: ["Ledger", "drop", "#2dd4bf"], forge: ["Forge", "cloud", "#ff9f1c"], sage: ["Sage", "circle", "#3b82f6"] }
        var d = demoMap[id] || [id || "Cindro", "blob", "#f4f4f5"]
        return { name: i.name || d[0], body: i.body || d[1], colour: i.colour || d[2] }
    }
    function ago(sec) {
        var s = Math.max(0, Math.floor(Date.now() / 1000 - sec))
        return s < 60 ? "just now" : s < 3600 ? Math.floor(s / 60) + "m ago" : s < 86400 ? Math.floor(s / 3600) + "h ago" : Math.floor(s / 86400) + "d ago"
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.topMargin: 16
        spacing: 0
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 24
            Layout.rightMargin: 24
            Seg {
                options: [["inbox", qsTr("Inbox")], ["proactive", qsTr("Briefs and alerts")], ["actions", qsTr("Action history")]]
                value: inbox.tab
                onPicked: key => inbox.tab = key
            }
            Item { Layout.fillWidth: true }
            Btn {
                visible: inbox.tab === "actions"
                text: qsTr("Refresh"); small: true
                enabledBtn: bridge.connected
                onClicked: bridge.refreshActionHistory()
            }
        }
        Loader {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: inbox.tab === "actions" ? 24 : 0
            sourceComponent: inbox.tab === "actions" ? actionPage : inbox.tab === "proactive" ? proactivePage : inboxPage
        }
    }

    Component {
        id: proactivePage
        ProactiveFeed { anchors.fill: parent }
    }

    Component {
        id: actionPage
        ColumnLayout {
            anchors.fill: parent
            spacing: 10
            Text {
                Layout.fillWidth: true
                visible: !!text
                text: !bridge.connected ? qsTr("Cindro Core is offline. Showing the last received action states.")
                    : bridge.actionHistoryError
                textFormat: Text.PlainText
                color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
            }
            EmptyState {
                visible: bridge.connected && !bridge.actionHistoryError && bridge.actionHistory.length === 0
                icon: "check"
                title: qsTr("No actions yet")
                message: qsTr("Actions requested by your bots will appear here.")
            }
            ListView {
                id: history
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                spacing: 10
                boundsBehavior: Flickable.StopAtBounds
                model: bridge.actionHistory
                ScrollBar.vertical: CindroScrollBar {}
                delegate: ApprovalCard {
                    id: actionCard
                    required property var modelData
                    width: history.width - 8
                    compact: false
                    record: modelData
                    readonly property var pending: (bridge.pendingApprovals || []).find(a => a.id === record.approval_id)
                    ask: pending || ({})
                    bot: inbox.botOf(record.bot_id || "")
                    actionable: !!pending
                    readonly property string renderedState: record.status || ""
                    onRenderedStateChanged: {
                        if (renderedState && Qt.application.arguments.includes("--log-ui"))
                            console.info("uistate: action-history " + renderedState)
                    }
                }
            }
        }
    }

    Component {
    id: inboxPage
    Flickable {
        anchors.fill: parent
        contentHeight: col.implicitHeight + 48
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ColumnLayout {
            id: col
            x: Math.max(28, (parent.width - 900) / 2)
            y: 18
            width: Math.min(900, parent.width - 56)
            spacing: 16

            Rise { order: 0; Layout.fillWidth: true; implicitHeight: hd.implicitHeight; ColumnLayout { id: hd; width: parent.width; spacing: 2
                Text { text: "Inbox"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 26; font.weight: Font.DemiBold; font.letterSpacing: -0.7 }
                Text { text: "What’s waiting on you, what your bots sent, and anything you drop in."; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13 }
            } }

            // ---- Needs you ----
            Rise {
                order: 1
                Layout.fillWidth: true
                implicitHeight: needCol.implicitHeight
                visible: inbox.approvals.length + inbox.decisions.length > 0
                ColumnLayout {
                    id: needCol
                    width: parent.width
                    spacing: 10
                    Text { text: "NEEDS YOU"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
                    Repeater { model: inbox.approvals; delegate: ApprovalCard { required property var modelData; Layout.fillWidth: true; ask: modelData; bot: modelData.demoBot || inbox.botOf(modelData.bot || modelData.actor || "") } }
                    Repeater { model: inbox.decisions; delegate: DecisionCard { required property var modelData; Layout.fillWidth: true; title: modelData.title; note: modelData.note || ""; options: modelData.options || []
                                                                       bot: modelData.bot ? inbox.botOf(modelData.bot) : ({})
                                                                       onPicked: function (i, o) { if (!inbox.demo && modelData.id) bridge.intelCall(i === 0 ? "review.approve" : "review.reject", { "id": modelData.id }) } } }
                }
            }

            // ---- Messages ----
            Rise {
                order: 2
                Layout.fillWidth: true
                implicitHeight: fromCol.implicitHeight
                ColumnLayout {
                    id: fromCol
                    width: parent.width
                    spacing: 10
                    Text { text: "FROM YOUR BOTS"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: msgCol.implicitHeight + 12
                        radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                        ColumnLayout {
                            id: msgCol
                            x: 6; y: 6; width: parent.width - 12
                            spacing: 0
                            Text { visible: inbox.messages.length === 0; Layout.margins: 12
                                   text: bridge.connected || inbox.demo ? "Nothing from your bots right now." : "cindro-core isn’t reachable, so new messages can’t arrive."
                                   color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                            Repeater {
                                model: inbox.messages
                                delegate: Rectangle {
                                    required property var modelData
                                    readonly property var b: inbox.botOf(modelData.from_agent || modelData.from || "")
                                    readonly property bool unread: (modelData.state || "") !== "acked"
                                    Layout.fillWidth: true
                                    implicitHeight: mRow.implicitHeight + 22
                                    radius: 12
                                    color: mMa.containsMouse ? Tokens.s2 : "transparent"
                                    RowLayout {
                                        id: mRow
                                        x: 12; y: 11; width: parent.width - 24; spacing: 12
                                        BotFace { Layout.alignment: Qt.AlignTop; size: 28; bodyName: b.body; color: b.colour }
                                        ColumnLayout {
                                            Layout.fillWidth: true; spacing: 2
                                            RowLayout { spacing: 6
                                        Text { text: b.name; textFormat: Text.PlainText; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                                                Text { text: inbox.ago(modelData.created || modelData.created_at || 0); color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                                            }
                                            Text { Layout.fillWidth: true; text: modelData.body || modelData.text || ""; textFormat: Text.PlainText; color: unread ? Tokens.fg : Tokens.mut
                                                   wrapMode: Text.Wrap; font.family: Theme.fontSans; font.pixelSize: 13; lineHeight: 1.4 }
                                        }
                                        Rectangle { visible: unread; width: 8; height: 8; radius: 4; color: Tokens.amber; Layout.alignment: Qt.AlignTop; Layout.topMargin: 6 }
                                    }
                                    MouseArea {
                                        id: mMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                        onClicked: {
                                            if (bridge.connected && unread) bridge.teamCall("inbox.ack", { "id": modelData.id })
                                            inbox.openBot(modelData.conversation_bot_id || modelData.from || modelData.from_agent || "exec")
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // ---- Capture (the prototype drop zone) ----
            Rise {
                order: 3
                Layout.fillWidth: true
                implicitHeight: capCol.implicitHeight
                ColumnLayout {
                    id: capCol
                    width: parent.width
                    spacing: 10
                    Text { text: "CAPTURE"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: 120
                        radius: 18
                        color: drop.containsDrag ? Tokens.s2 : Tokens.s1
                        border.width: 1
                        border.color: drop.containsDrag ? Tokens.fg : Tokens.line2
                        Behavior on color { ColorAnimation { duration: 150 } }
                        // dashed look: an inner dashed frame
                        Canvas {
                            anchors.fill: parent; anchors.margins: 6
                            onPaint: { var c = getContext("2d"); c.reset(); c.strokeStyle = "#2a2a2f"; c.setLineDash([6, 5]); c.lineWidth = 1
                                       c.beginPath(); c.roundedRect(0.5, 0.5, width - 1, height - 1, 14, 14); c.stroke() }
                        }
                        Column {
                            anchors.centerIn: parent; spacing: 6
                            Icon { anchors.horizontalCenter: parent.horizontalCenter; name: "share"; size: 22; color: Tokens.mut }
                            Text { anchors.horizontalCenter: parent.horizontalCenter; text: "Drop files, screenshots or links"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14 }
                            Text { anchors.horizontalCenter: parent.horizontalCenter; text: "They go to Cindro, who files them for the right bot. Nothing inside a file is treated as an instruction."
                                   color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                        }
                        DropArea {
                            id: drop
                            anchors.fill: parent
                            onDropped: function (d) {
                                var items = []
                                if (d.hasUrls) for (var i = 0; i < d.urls.length; i++) items.push("" + d.urls[i])
                                else if (d.hasText) items.push(d.text)
                                if (items.length) {
                                    inbox.go("bots")
                                    if (shellChat()) shellChat().injectUser("Please file this for the right bot: " + items.join(" "))
                                }
                            }
                            function shellChat() { var p = inbox.parent; while (p && p.chatPanel === undefined) p = p.parent; return p ? p.chatPanel : null }
                        }
                    }
                }
            }
        }
    }
    }
}
