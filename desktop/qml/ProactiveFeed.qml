pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// E46: Inbox → "Briefs and alerts". What Cindro noticed and what it did with
// it (told you, waiting for the brief, dropped), what is still open, and the
// recent briefs. Each item can be saved for later, dismissed, or turned into
// a rule for its sender.
Item {
    id: feed
    property var items: []
    property var loops: []
    property var briefs: []
    property string filter: "all"
    readonly property var shown: items.filter(function (i) {
        return feed.filter === "all" ? i.state !== "dismissed"
             : feed.filter === "told" ? i.state === "told"
             : feed.filter === "waiting" ? (i.state === "held" || i.state === "new") : i.state === "dismissed"
    })
    function load() {
        if (!bridge.connected) return
        bridge.intelCall("proactive.items.list", { "limit": 120 })
        bridge.intelCall("proactive.loops.list", {})
        bridge.intelCall("briefing.list", { "limit": 5 })
    }
    function sourceName(s) {
        return s === "gmail" ? qsTr("Email") : s === "calendar" ? qsTr("Calendar") : s === "github" ? qsTr("GitHub")
             : s === "job" ? qsTr("Job") : qsTr("Cindro")
    }
    function stateLine(i) {
        var when = i.told_at > 0 ? " · " + new Date(i.told_at).toLocaleString(Qt.locale(), "ddd HH:mm") : ""
        if (i.state === "told")
            return (i.told_via === "alert" ? qsTr("Told you right away") : i.told_via === "checkin" ? qsTr("Told you at a check-in") : qsTr("In your brief")) + when
        if (i.state === "dismissed") return qsTr("Dropped")
        if (i.state === "acted") return qsTr("Done")
        if (i.level === "alert" && i.release_at > 0) return qsTr("Held until quiet hours end")
        return i.level === "brief" ? qsTr("Waiting for the morning brief") : qsTr("Waiting for the next check-in")
    }
    function who(i) {
        var s = ("" + (i.sender || "")).replace(/<.*>/, "").replace(/"/g, "").trim()
        return s.length ? s : ("" + (i.sender || ""))
    }
    Component.onCompleted: load()
    Connections {
        target: bridge
        function onConnectedChanged() { feed.load() }
        function onProactiveChanged(what) { if (what === "items" || what === "loops") reload.restart() }
        function onIntelResult(method, result, error) {
            if (error.length) return
            if (method === "proactive.items.list") feed.items = result.items || []
            else if (method === "proactive.loops.list") feed.loops = result.loops || []
            else if (method === "briefing.list") feed.briefs = result.briefings || []
        }
    }
    Timer { id: reload; interval: 400; onTriggered: feed.load() }

    ScrollView {
        anchors.fill: parent
        contentWidth: availableWidth
        ColumnLayout {
            width: parent.width
            spacing: 10
            Item { Layout.preferredHeight: 6 }
            ColumnLayout {
                visible: feed.loops.length > 0
                Layout.fillWidth: true
                Layout.leftMargin: 24; Layout.rightMargin: 24
                spacing: 6
                Text { text: qsTr("Still open"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                Repeater {
                    model: feed.loops
                    delegate: RowLayout {
                        id: loopRow
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 8
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; textFormat: Text.PlainText
                            text: loopRow.modelData.title + (loopRow.modelData.due_at > 0
                                ? " · " + qsTr("due %1").arg(new Date(loopRow.modelData.due_at).toLocaleString(Qt.locale(), "ddd HH:mm")) : "")
                            color: Theme.text; font.pixelSize: 13
                        }
                        Btn { text: qsTr("Done"); small: true; onClicked: bridge.intelCall("proactive.loops.close", { "id": loopRow.modelData.id }) }
                        Btn { text: qsTr("Drop"); small: true; variant: "ghost"; onClicked: bridge.intelCall("proactive.loops.close", { "id": loopRow.modelData.id, "state": "dropped" }) }
                    }
                }
            }
            RowLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 24; Layout.rightMargin: 24
                Text { Layout.fillWidth: true; text: qsTr("What Cindro noticed"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                Seg {
                    options: [["all", qsTr("All")], ["told", qsTr("Told")], ["waiting", qsTr("Waiting")], ["dropped", qsTr("Dropped")]]
                    value: feed.filter
                    onPicked: key => feed.filter = key
                }
            }
            Text {
                visible: feed.shown.length === 0
                Layout.fillWidth: true
                Layout.leftMargin: 24; Layout.rightMargin: 24
                wrapMode: Text.WordWrap
                text: bridge.connected ? qsTr("Nothing here yet. Connect Gmail or Calendar in Settings and Cindro starts keeping watch.")
                                       : qsTr("This list is available when the connection returns.")
                color: Tokens.mut; font.pixelSize: 13
            }
            Repeater {
                model: feed.shown
                delegate: Rectangle {
                    id: card
                    required property var modelData
                    Layout.fillWidth: true
                    Layout.leftMargin: 24; Layout.rightMargin: 24
                    radius: Theme.radiusSm
                    color: Theme.surface
                    border.width: 1
                    border.color: Theme.hairlineSoft
                    implicitHeight: body.implicitHeight + 20
                    ColumnLayout {
                        id: body
                        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                        anchors.margins: 10
                        spacing: 3
                        RowLayout {
                            Layout.fillWidth: true
                            Text {
                                Layout.fillWidth: true; elide: Text.ElideRight; textFormat: Text.PlainText
                                text: feed.sourceName(card.modelData.source) + (feed.who(card.modelData).length ? " · " + feed.who(card.modelData) : "")
                                color: Tokens.mut; font.pixelSize: 12
                            }
                            Text { text: feed.stateLine(card.modelData); color: card.modelData.state === "told" ? Tokens.mut : Tokens.amber; font.pixelSize: 11 }
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; textFormat: Text.PlainText
                            text: card.modelData.subject || card.modelData.summary || ""
                            color: Theme.text; font.pixelSize: 13; font.weight: Font.DemiBold
                        }
                        Text {
                            visible: !!card.modelData.summary && card.modelData.summary !== card.modelData.subject
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; textFormat: Text.PlainText
                            text: card.modelData.summary || ""
                            color: Theme.text; font.pixelSize: 12
                        }
                        Text {
                            visible: !!card.modelData.reason
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; textFormat: Text.PlainText
                            text: card.modelData.reason || ""
                            color: Theme.textFaint; font.pixelSize: 11
                        }
                        RowLayout {
                            visible: card.modelData.state !== "dismissed" && card.modelData.state !== "acted"
                            spacing: 6
                            Btn { visible: card.modelData.state !== "told"; text: qsTr("Later"); small: true; onClicked: bridge.intelCall("proactive.items.act", { "id": card.modelData.id, "action": "later" }) }
                            Btn { text: qsTr("Done"); small: true; onClicked: bridge.intelCall("proactive.items.act", { "id": card.modelData.id, "action": "done" }) }
                            Btn { text: qsTr("Not important"); small: true; variant: "ghost"; onClicked: bridge.intelCall("proactive.items.act", { "id": card.modelData.id, "action": "dismiss" }) }
                            Btn { visible: card.modelData.source === "gmail"; text: qsTr("Always tell me"); small: true; variant: "ghost"; onClicked: bridge.intelCall("proactive.items.act", { "id": card.modelData.id, "action": "important_sender" }) }
                            Btn { visible: card.modelData.source === "gmail"; text: qsTr("Mute sender"); small: true; variant: "ghost"; onClicked: bridge.intelCall("proactive.items.act", { "id": card.modelData.id, "action": "mute_sender" }) }
                        }
                    }
                }
            }
            ColumnLayout {
                visible: feed.briefs.length > 0
                Layout.fillWidth: true
                Layout.leftMargin: 24; Layout.rightMargin: 24
                spacing: 6
                Text { text: qsTr("Recent briefs"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                Repeater {
                    model: feed.briefs
                    delegate: Text {
                        required property var modelData
                        Layout.fillWidth: true; wrapMode: Text.WordWrap; textFormat: Text.PlainText
                        text: (modelData.title || qsTr("Brief")) + "\n" + ("" + (modelData.text || "")).split("\n").slice(1, 7).join("\n")
                        color: Theme.text; font.pixelSize: 12
                    }
                }
            }
            Btn {
                Layout.leftMargin: 24
                text: qsTr("Check in now"); small: true
                enabledBtn: bridge.connected
                onClicked: bridge.intelCall("proactive.checkin_now", {})
            }
            Item { Layout.preferredHeight: 16 }
        }
    }
}
