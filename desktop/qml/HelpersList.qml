import QtQuick
import QtQuick.Layouts

// Prototype "Temporary workers" (docs/redesign/prototype/ui-laptop.js LChat):
// helpers a bot started, listed under the bot chats. Each row: a small grey face
// that works while the helper runs, the helper's name, "Worker for <bot>" and a
// status chip. Click opens the helper's own transcript. Live while visible.
// Names come from a model: every label is PlainText.
ColumnLayout {
    id: list
    property var bots: []            // bots.list rows, for parent names
    property var rows: []            // Bridge.subAgentTree rows
    property int keepMinutes: 120    // finished helpers stay listed this long
    property var hideIds: []         // sessions listed elsewhere (a job's worker, on the Bots page)
    property bool showHeader: true
    signal openHelper(string sessionId)
    spacing: 2
    // One chat per bot: in Simple mode a bot's workers stay out of sight and the
    // bot's own chat (with its status line) is the only place to look.
    visible: Theme.detailedChat && helpers.length > 0

    // Daemon worker states -> what the user sees.
    function phase(status) {
        switch (status) {
        case "running": case "starting": case "waiting_action": return "running"
        case "worker_failed": case "error": return "failed"
        case "worker_complete": case "idle": case "done": return "done"
        default: return status ? "done" : "running"
        }
    }
    function botName(id) {
        for (var i = 0; i < bots.length; i++)
            if (bots[i].id === id) return (bots[i].identity || {}).name || bots[i].name || id
        return id === "exec" ? "Cindro" : (id || "")
    }
    readonly property var helpers: {
        var parents = {}
        for (var i = 0; i < rows.length; i++) parents[rows[i].id] = rows[i]
        var now = Date.now(), out = []
        for (var j = 0; j < rows.length; j++) {
            var r = rows[j]
            if (!r.parent || hideIds.indexOf(r.id) >= 0) continue
            var p = phase("" + (r.status || ""))
            var updated = Number(r.updated || 0)
            if (updated > 0 && updated < 1e12) updated *= 1000   // seconds -> ms
            if (p !== "running" && updated > 0 && now - updated > keepMinutes * 60000) continue
            var parent = parents[r.parent] || {}
            out.push({ id: r.id, label: r.agent || r.title || qsTr("Helper"), phase: p,
                       parentName: botName(parent.standing_bot_id || r.parent_bot || ""), updated: updated })
        }
        out.sort(function (a, b) { return (b.phase === "running") - (a.phase === "running") || b.updated - a.updated })
        return out.slice(0, 8)
    }

    Text { visible: list.showHeader; Layout.leftMargin: 8; Layout.topMargin: 12; Layout.bottomMargin: 4; text: qsTr("Workers"); color: Tokens.faint
           font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
    Repeater {
        model: list.helpers
        delegate: Rectangle {
            id: row
            required property var modelData
            objectName: "helperRow_" + modelData.id
            Layout.fillWidth: true
            implicitHeight: 44
            radius: 10
            color: ma.containsMouse ? Tokens.s1 : "transparent"
            Behavior on color { ColorAnimation { duration: Theme.animatedDuration(150) } }
            opacity: 0
            Component.onCompleted: opacity = 1
            Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(220) } }
            RowLayout {
                anchors.fill: parent; anchors.leftMargin: 8; anchors.rightMargin: 6; spacing: 8
                BotFace { size: 18; bodyName: "circle"; color: "#8d8d95"
                          state: row.modelData.phase === "running" ? "working" : row.modelData.phase === "failed" ? "blocked" : "idle" }
                ColumnLayout {
                    Layout.fillWidth: true; spacing: 0
                    Text { Layout.fillWidth: true; text: row.modelData.label; textFormat: Text.PlainText; color: Tokens.fg
                           elide: Text.ElideRight; font.family: Theme.fontSans; font.pixelSize: 12 }
                    Text { Layout.fillWidth: true; visible: row.modelData.parentName.length > 0
                           text: qsTr("Worker for %1").arg(row.modelData.parentName); textFormat: Text.PlainText
                           color: Tokens.faint; elide: Text.ElideRight; font.family: Theme.fontSans; font.pixelSize: 11 }
                }
                Rectangle {
                    readonly property color tone: row.modelData.phase === "running" ? Tokens.blue
                                                : row.modelData.phase === "failed" ? Tokens.amber : Tokens.green
                    implicitWidth: chip.implicitWidth + 12; implicitHeight: 18; radius: 9
                    color: Qt.rgba(tone.r, tone.g, tone.b, 0.13)
                    Text { id: chip; anchors.centerIn: parent; color: parent.tone; font.family: Theme.fontSans; font.pixelSize: 10; font.weight: Font.Medium
                           objectName: "helperStatus"
                           text: row.modelData.phase === "running" ? qsTr("Working") : row.modelData.phase === "failed" ? qsTr("Failed") : qsTr("Done") }
                }
            }
            MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: list.openHelper(row.modelData.id) }
        }
    }
}
