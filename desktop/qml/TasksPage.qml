pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// TASKS page (E06.10): the durable task fabric. Every task shows its type
// (user / agent / side effect), state, WHERE it runs (E06.11 location label)
// and the reason, with Hold / Resume / Retry / Cancel and Reassign calling the
// real task.* API. New tasks take placement only from their words ("on my
// laptop", "use my real screen") — there is no target picker (E06.11).
Item {
    id: page

    ListModel { id: taskModel }
    property string filter: "open"   // open | done | all
    property string lastError: ""

    function refresh() { if (bridge.connected) bridge.taskList() }
    Component.onCompleted: refresh()

    Timer {   // tasks move on their own (dispatcher, leases): keep it live
        interval: 4000; repeat: true
        running: page.visible && bridge.connected
        onTriggered: page.refresh()
    }

    function isOpen(st) { return st !== "done" && st !== "cancelled" }
    function stateLabel(st) {
        return ({ pending: "Ready", running: "Running", waiting: "Waiting for a device",
                  held: "On hold", blocked: "Blocked", error: "Failed", done: "Done",
                  cancelled: "Cancelled" })[st] || st
    }
    function typeLabel(t) {
        return ({ user: "You asked", agent: "Bot's own", side_effect: "Side effect" })[t] || t
    }
    function whereLabel(t) {
        if (t.route && t.route.label) return t.route.label
        return ({ server_desktop: "cindro-core", laptop: "Your laptop",
                  laptop_desktop: "Isolated laptop desktop", real_screen: "Your real screen",
                  queue_until_online: "Queued for your laptop" })[t.location] || "cindro-core"
    }

    Connections {
        target: bridge
        function onConnectedChanged() { if (bridge.connected) page.refresh() }
        function onTaskActionFailed(message) { page.lastError = message }
        function onTasksListed(tasks) {
            taskModel.clear()
            for (var i = 0; i < tasks.length; i++) {
                var t = tasks[i]
                var st = "" + t.status
                if (page.filter === "open" && !page.isOpen(st)) continue
                if (page.filter === "done" && page.isOpen(st)) continue
                taskModel.append({
                    "tid": "" + t.id, "title": "" + (t.title || ""),
                    "status": st, "type": "" + (t.type || "agent"),
                    "where": page.whereLabel(t),
                    "reason": t.route && t.route.reason ? ("" + t.route.reason) : "",
                    "attempt": t.attempt || 0,
                    "result": "" + (t.result || ""),
                    "affinity": "" + (t.device_affinity || "")
                })
            }
        }
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 18
        spacing: 14

        RowLayout {
            Layout.fillWidth: true
            PageHeader {
                Layout.fillWidth: true
                title: "Tasks"
                subtitle: "Work the bots are doing or waiting to do — on the server, or queued for your laptop."
            }
            Widgets.PillButton { label: "Refresh"; Layout.alignment: Qt.AlignTop; onClicked: page.refresh() }
        }

        // ---- new task (placement from the words, no picker) ------------------
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            TextField {
                id: newTask
                Layout.fillWidth: true
                placeholderText: "Describe a task — say “on my laptop” or “use my real screen” to place it"
                color: Theme.text
                placeholderTextColor: Theme.textFaint
                font.family: Theme.fontSans; font.pixelSize: 13
                background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft }
                onAccepted: addBtn.clicked()
            }
            Widgets.PillButton {
                id: addBtn
                label: "Add task"; primary: true
                enabledBtn: bridge.connected && newTask.text.trim().length > 0
                onClicked: {
                    if (!enabledBtn) return
                    var text = newTask.text.trim()
                    bridge.taskCreate(text.length > 60 ? text.slice(0, 57) + "…" : text, text)
                    newTask.text = ""
                }
            }
        }

        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Repeater {
                model: ["open", "done", "all"]
                delegate: Rectangle {
                    id: chip
                    required property string modelData
                    radius: Theme.radiusSm
                    implicitWidth: ctext.implicitWidth + 22; implicitHeight: 28
                    color: page.filter === chip.modelData ? Theme.accentFaint : Theme.surface
                    border.width: 1
                    border.color: page.filter === chip.modelData ? Theme.accent : Theme.hairlineSoft
                    Text {
                        id: ctext; anchors.centerIn: parent
                        text: chip.modelData.toUpperCase()
                        color: page.filter === chip.modelData ? Theme.accentBright : Theme.textMuted
                        font.family: Theme.fontDisplay; font.pixelSize: 10; font.letterSpacing: Theme.trackMid
                    }
                    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                onClicked: { page.filter = chip.modelData; page.refresh() } }
                }
            }
            Item { Layout.fillWidth: true }
            Text {
                visible: page.lastError.length > 0
                text: page.lastError
                color: Theme.amber
                font.family: Theme.fontSans; font.pixelSize: 12
                elide: Text.ElideRight
                Layout.maximumWidth: 360
            }
        }

        Item {
            Layout.fillWidth: true; Layout.fillHeight: true
            visible: taskModel.count === 0
            ColumnLayout {
                anchors.centerIn: parent; width: parent.width - 60; spacing: 12
                BotFace { Layout.alignment: Qt.AlignHCenter; size: 84; state: "idle" }
                Text {
                    Layout.alignment: Qt.AlignHCenter
                    text: page.filter === "done" ? "NOTHING FINISHED YET" : "NO OPEN TASKS"
                    color: Theme.accentBright
                    font.family: Theme.fontDisplay; font.pixelSize: 15; font.weight: Font.DemiBold
                    font.letterSpacing: Theme.trackMid
                }
            }
        }

        ListView {
            Layout.fillWidth: true; Layout.fillHeight: true
            visible: taskModel.count > 0
            clip: true; spacing: 7
            model: taskModel
            boundsBehavior: Flickable.StopAtBounds
            delegate: Rectangle {
                id: row
                required property string tid
                required property string title
                required property string status
                required property string type
                required property string where
                required property string reason
                required property int attempt
                required property string result
                required property string affinity

                width: ListView.view.width
                implicitHeight: col.implicitHeight + 20
                radius: Theme.radiusSm
                color: Theme.panelSoft
                border.width: 1
                border.color: row.status === "blocked" || row.status === "error" ? Theme.dangerDim
                              : row.status === "waiting" || row.status === "held" ? Theme.amberDim
                              : Theme.hairlineSoft

                ColumnLayout {
                    id: col
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                    anchors.margins: 10
                    spacing: 6
                    RowLayout {
                        Layout.fillWidth: true; spacing: 8
                        Text {
                            Layout.fillWidth: true
                            text: row.title
                            color: Theme.text; elide: Text.ElideRight
                            font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold
                        }
                        Text {
                            text: page.typeLabel(row.type).toUpperCase()
                            color: row.type === "side_effect" ? Theme.amber : Theme.textFaint
                            font.family: Theme.fontDisplay; font.pixelSize: 9; font.letterSpacing: Theme.trackWide
                        }
                        Text {
                            text: page.stateLabel(row.status)
                            color: row.status === "running" ? Theme.success
                                   : row.status === "error" || row.status === "blocked" ? Theme.danger
                                   : row.status === "waiting" || row.status === "held" ? Theme.amber
                                   : Theme.textMuted
                            font.family: Theme.fontSans; font.pixelSize: 12
                        }
                    }
                    // E06.11: where it runs, and why — on every task.
                    Text {
                        Layout.fillWidth: true
                        text: "Runs on: " + row.where + (row.reason.length ? " · " + row.reason : "")
                              + (row.attempt > 1 ? " · attempt " + row.attempt : "")
                        color: Theme.textMuted; wrapMode: Text.WordWrap
                        font.family: Theme.fontSans; font.pixelSize: 12
                    }
                    Text {
                        Layout.fillWidth: true
                        visible: row.result.length > 0
                        text: row.result
                        color: Theme.textFaint; wrapMode: Text.WordWrap; maximumLineCount: 3; elide: Text.ElideRight
                        font.family: Theme.fontSans; font.pixelSize: 12
                    }
                    RowLayout {
                        spacing: 6
                        visible: page.isOpen(row.status) || row.status === "error" || row.status === "cancelled"
                        Widgets.PillButton {
                            label: "Hold"; visible: ["pending", "running", "waiting"].indexOf(row.status) >= 0
                            onClicked: bridge.taskAction("hold", row.tid)
                        }
                        Widgets.PillButton {
                            label: "Resume"; visible: row.status === "held"
                            onClicked: bridge.taskAction("resume", row.tid)
                        }
                        Widgets.PillButton {
                            label: "Retry"; visible: ["error", "cancelled", "blocked"].indexOf(row.status) >= 0
                            onClicked: bridge.taskAction("retry", row.tid)
                        }
                        Widgets.PillButton {
                            label: row.affinity === "server" ? "Run anywhere" : "Run on server"
                            visible: ["pending", "held", "waiting", "error", "blocked"].indexOf(row.status) >= 0
                            onClicked: bridge.taskReassign(row.tid, row.affinity === "server" ? "" : "server")
                        }
                        Widgets.PillButton {
                            label: "Cancel"; danger: true
                            visible: page.isOpen(row.status)
                            onClicked: bridge.taskAction("cancel", row.tid)
                        }
                    }
                }
            }
        }
    }
}
