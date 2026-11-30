import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 / E18.13: Plans — the prototype LPlans. Tasks are the server's durable
// task fabric (task.list) grouped by objective; tap a task for its prompt,
// result and dependencies, with Hold / Release / Retry (task.* via the Bridge).
// Objectives and capacity have no server model yet, so they say so (E18.16).
Item {
    id: plans
    property string tab: "tasks"
    property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    property var tasks: demo ? [
        { id: "t-212", title: "Fix the flaky test that broke CI on #212", status: "running", tags: ["forge"], device_affinity: "laptop", objective_id: "Ship the auth refactor", deps: [] },
        { id: "t-213", title: "Write tests for the new token service", status: "queued", tags: ["forge"], device_affinity: "server", objective_id: "Ship the auth refactor", deps: ["t-212"] },
        { id: "t-301", title: "Send the six spring invoices", status: "waiting", tags: ["ledger"], device_affinity: "server", objective_id: "Close out spring", deps: [] },
        { id: "t-302", title: "Plan Friday’s calculus study blocks", status: "done", tags: ["sage"], device_affinity: "server", objective_id: "", deps: [] }] : []
    property string openId: ""
    Component.onCompleted: if (bridge.connected) bridge.taskList()
    Connections {
        target: bridge
        function onTasksListed(list) { plans.tasks = list }
        function onConnectedChanged() { if (bridge.connected) bridge.taskList() }
    }
    Timer { interval: 8000; repeat: true; running: plans.visible && bridge.connected; onTriggered: bridge.taskList() }

    readonly property var groups: {
        var g = {}, order = []
        for (var i = 0; i < tasks.length; i++) {
            var k = tasks[i].objective_id || ""
            if (!(k in g)) { g[k] = []; order.push(k) }
            g[k].push(tasks[i])
        }
        order.sort(function (a, b) { return (a === "") - (b === "") })
        return order.map(function (k) { return { objective: k, tasks: g[k] } })
    }
    function chipKind(s) { return s === "done" || s === "completed" ? "ok" : s === "running" ? "info" : s === "blocked" || s === "error" || s === "failed" ? "bad" : s === "waiting" || s === "held" ? "warn" : "" }

    Flickable {
        anchors.fill: parent
        contentHeight: col.implicitHeight + 56
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ColumnLayout {
            id: col
            x: Math.max(28, (parent.width - 1000) / 2)
            y: 28
            width: Math.min(1000, parent.width - 56)
            spacing: 16

            Rise { order: 0; Layout.fillWidth: true; implicitHeight: hd.implicitHeight
                RowLayout { id: hd; width: parent.width
                    ColumnLayout { Layout.fillWidth: true; spacing: 2
                        Text { text: "Plans"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 26; font.weight: Font.DemiBold; font.letterSpacing: -0.7 }
                        Text { text: "Objectives, what they depend on, and whether the week fits."; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13 }
                    }
                    Seg { options: [["objectives", "Objectives"], ["tasks", "Tasks"], ["capacity", "Capacity"]]; value: plans.tab
                          onPicked: function (v) { plans.tab = v; body.t = 0; bodyIn.restart() } }
                }
            }

            ColumnLayout {
                id: body
                Layout.fillWidth: true
                spacing: 14
                property real t: 1
                opacity: t
                transform: Translate { y: (1 - body.t) * 10 }
                NumberAnimation { id: bodyIn; target: body; property: "t"; to: 1; duration: Theme.reducedMotion ? 0 : 420
                                  easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }

                // ---- Tasks, grouped by objective ----
                Text { visible: plans.tab === "tasks" && plans.tasks.length === 0
                       text: bridge.connected ? "No tasks right now." : "cindro-core isn’t reachable, so tasks can’t load."
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                Repeater {
                    model: plans.tab === "tasks" ? plans.groups : []
                    delegate: ColumnLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 8
                        Text { text: (modelData.objective || "Not part of an objective").toUpperCase(); color: Tokens.faint
                               font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
                        Rectangle {
                            Layout.fillWidth: true
                            implicitHeight: tCol.implicitHeight + 12
                            radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                            ColumnLayout {
                                id: tCol
                                x: 6; y: 6; width: parent.width - 12; spacing: 0
                                Repeater {
                                    model: modelData.tasks
                                    delegate: ColumnLayout {
                                        required property var modelData
                                        readonly property bool opened: plans.openId === modelData.id
                                        Layout.fillWidth: true
                                        spacing: 0
                                        Rectangle {
                                            Layout.fillWidth: true
                                            implicitHeight: 48; radius: 12
                                            color: tMa.containsMouse ? Tokens.s2 : "transparent"
                                            RowLayout {
                                                anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 12; spacing: 10
                                                Text { text: modelData.id; color: Tokens.faint; font.family: Theme.fontMono; font.pixelSize: 12 }
                                                Text { Layout.fillWidth: true; text: modelData.title || modelData.prompt || ""; elide: Text.ElideRight
                                                       color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13 }
                                                Chip { visible: (modelData.device_affinity || "").length > 0; text: modelData.device_affinity || "" }
                                                Chip { text: (modelData.status || "").replace("_", " "); kind: plans.chipKind(modelData.status) }
                                                Icon { name: opened ? "down" : "right"; size: 14; color: Tokens.faint }
                                            }
                                            MouseArea { id: tMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                                        onClicked: plans.openId = opened ? "" : modelData.id }
                                        }
                                        ColumnLayout {
                                            visible: opened
                                            Layout.fillWidth: true
                                            Layout.leftMargin: 52; Layout.rightMargin: 14; Layout.bottomMargin: 12
                                            spacing: 8
                                            Text { Layout.fillWidth: true; visible: (modelData.prompt || "").length > 0 && modelData.prompt !== modelData.title
                                                   text: modelData.prompt || ""; wrapMode: Text.Wrap; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13 }
                                            Text { visible: (modelData.deps || []).length > 0; text: "Waits for " + (modelData.deps || []).join(", ")
                                                   color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                                            Text { Layout.fillWidth: true; visible: (modelData.result || "").length > 0; text: modelData.result || ""; wrapMode: Text.Wrap
                                                   color: Tokens.mut; font.family: Theme.fontMono; font.pixelSize: 12; maximumLineCount: 6; elide: Text.ElideRight }
                                            RowLayout {
                                                spacing: 6
                                                Btn { small: true; text: "Retry"; onClicked: bridge.taskAction("retry", modelData.id) }
                                                Btn { small: true; variant: "ghost"; text: modelData.status === "held" ? "Release" : "Hold"
                                                      onClicked: bridge.taskAction(modelData.status === "held" ? "resume" : "hold", modelData.id) }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // ---- Objectives / Capacity: honest ----
                Rectangle {
                    visible: plans.tab !== "tasks"
                    Layout.fillWidth: true
                    implicitHeight: nyCol.implicitHeight + 36
                    radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                    ColumnLayout {
                        id: nyCol
                        x: 18; y: 18; width: parent.width - 36; spacing: 6
                        Text { text: "Not available yet"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; font.weight: Font.Medium }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13
                            text: plans.tab === "objectives"
                                  ? "Objectives with milestones and a dependency graph need the server’s objective model, which isn’t built yet. Tasks already group by the objective they belong to."
                                  : "Weekly capacity (whether the week fits) needs the objective model and time estimates, which aren’t built yet."
                        }
                    }
                }
            }
        }
    }
}
