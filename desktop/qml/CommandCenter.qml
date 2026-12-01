pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// E15.11: the command center — what is running, what is blocked (approvals,
// capacity, sign-in), goals, the latest events, and the briefing / recap /
// prep — all from command.center (real server events, nothing invented).
Rectangle {
    id: cc
    property var info: ({})
    Layout.fillWidth: true
    radius: Theme.radiusSm
    color: Theme.surfaceDeep
    border.width: 1
    border.color: Theme.hairlineSoft
    implicitHeight: col.implicitHeight + 22
    visible: bridge.connected
    function load() { if (bridge.connected) bridge.intelCall("command.center", {}) }
    Component.onCompleted: load()
    Timer { interval: 20000; running: cc.visible; repeat: true; onTriggered: cc.load() }
    Connections {
        target: bridge
        function onIntelChanged() { cc.load() }
        function onIntelResult(method, result, error) {
            if (method === "command.center" && !error.length) cc.info = result
            else if (method === "briefing.run_now") cc.load()
        }
    }
    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: 12
        spacing: 6
        RowLayout {
            Text { text: "COMMAND CENTER"; color: Theme.accentBright; font.family: Theme.fontDisplay; font.pixelSize: 10; font.letterSpacing: Theme.trackWide }
            Item { Layout.fillWidth: true }
            CindroButton { text: "BRIEF ME"; onClicked: bridge.intelCall("briefing.run_now", { "kind": "briefing" }) }
            CindroButton { text: "RECAP"; onClicked: bridge.intelCall("briefing.run_now", { "kind": "recap" }) }
            CindroButton { text: "PREP TOMORROW"; onClicked: bridge.intelCall("briefing.run_now", { "kind": "prep" }) }
        }
        Repeater {
            model: [["NOW", cc.info.active || [], function (x) { return (x.title || x.task_id || "work") + " — " + (x.activity || "") }],
                    ["BLOCKED", cc.info.blockers || [], function (x) { return "[" + x.kind + "] " + (x.title || "") + (x.why ? " — " + x.why : "") }],
                    ["GOALS", cc.info.milestones || [], function (x) { return x.title + " — " + x.status }],
                    ["EVENTS", (cc.info.events || []).slice(-6), function (x) { return x.subject || x.kind }]]
            delegate: ColumnLayout {
                required property var modelData
                visible: modelData[1].length > 0
                spacing: 2
                Text { text: modelData[0]; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid }
                Repeater {
                    model: modelData[1].slice(0, 6)
                    delegate: Text {
                        required property var modelData
                        required property int index
                        text: "• " + parent.parent.modelData[2](modelData)
                        color: Theme.text; font.pixelSize: 12; elide: Text.ElideRight; Layout.maximumWidth: 640
                    }
                }
            }
        }
        Text {
            visible: (cc.info.active || []).length + (cc.info.blockers || []).length + (cc.info.milestones || []).length === 0
            text: "Nothing running and nothing blocked."
            color: Theme.textFaint; font.pixelSize: 12
        }
        Text {
            text: "Briefing " + ((cc.info.next || {}).briefing || "—") + " · recap " + ((cc.info.next || {}).recap || "—")
                  + " · prep " + ((cc.info.next || {}).prep || "—")
            color: Theme.textFaint; font.pixelSize: 10
        }
    }
}
