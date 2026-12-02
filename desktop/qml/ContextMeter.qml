import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// E16.05 / E16.24: the per-session context meter + "why did it know that?".
// The chip shows how full the context is; clicking opens what memory was
// injected (and why), the compaction history and a brain switch (E16.11).
Item {
    id: cm
    property string sessionId: bridge.sessionId
    property var meter: ({})
    property var usage: []
    property int compactions: 0
    property string note: ""
    implicitWidth: chip.implicitWidth
    implicitHeight: 26

    function reload() {
        if (!bridge.connected || sessionId.length === 0) return
        bridge.intelCall("context.budget", { "session": sessionId })
        if (pop.opened) bridge.intelCall("memory.usage", { "session": sessionId, "limit": 60 })
    }
    onSessionIdChanged: { meter = ({}); usage = []; reload() }
    Timer { interval: 15000; running: cm.visible && bridge.connected; repeat: true; onTriggered: cm.reload() }
    Connections {
        target: bridge
        function onIntelResult(method, result, error) {
            if (method === "context.budget" && !error && result.session_id === cm.sessionId) {
                cm.meter = result
                cm.compactions = result.compactions || 0
            } else if (method === "memory.usage" && !error && result.session_id === cm.sessionId) {
                cm.usage = result.usage || []
            } else if (method === "session.switch_brain") {
                cm.note = error ? error : "Switched — the next turn carries a handoff (" + result.handoff_tokens + " tokens)."
                cm.reload()
            }
        }
    }

    Rectangle {
        id: chip
        visible: cm.sessionId.length > 0
        radius: Theme.radiusXs
        implicitWidth: lbl.implicitWidth + 18
        implicitHeight: 26
        color: Theme.surfaceDeep
        border.width: 1
        border.color: (cm.meter.percent || 0) > 80 ? Theme.warn : Theme.hairlineSoft
        Text {
            id: lbl
            anchors.centerIn: parent
            text: "CONTEXT " + (cm.meter.percent !== undefined ? cm.meter.percent + "%" : "—")
            color: Theme.textMuted
            font.family: Theme.fontDisplay
            font.pixelSize: 9
            font.letterSpacing: Theme.trackMid
        }
        MouseArea {
            anchors.fill: parent
            cursorShape: Qt.PointingHandCursor
            onClicked: { pop.open(); bridge.intelCall("memory.usage", { "session": cm.sessionId, "limit": 60 }) }
        }
    }

    CindroPopup {
        id: pop
        y: chip.height + 6
        width: 420
        padding: 14
        background: Rectangle { color: Theme.panel; radius: Theme.radius; border.color: Theme.hairline }
        contentItem: ColumnLayout {
            spacing: 8
            Text {
                Layout.fillWidth: true
                text: "~" + (cm.meter.used_tokens || 0) + " of " + (cm.meter.window || 0) + " tokens · memory this turn "
                      + (cm.meter.memory_tokens || 0) + " (budget " + ((cm.meter.budget || {}).memory_tokens || 0) + ")"
                      + " · compactions " + cm.compactions
                color: Theme.text; font.pixelSize: 12; wrapMode: Text.WordWrap
            }
            Text { text: "WHY IT KNEW THAT"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8 }
            ListView {
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(260, contentHeight)
                clip: true
                model: cm.usage
                delegate: Text {
                    required property var modelData
                    width: ListView.view.width
                    text: "turn " + modelData.turn + " · " + modelData.layer + " · " + modelData.reason + " — " + (modelData.text || modelData.id)
                    color: Theme.textMuted; font.pixelSize: 11; wrapMode: Text.WordWrap
                }
            }
            Text { visible: cm.usage.length === 0; text: "No memory was injected into this chat yet."; color: Theme.textFaint; font.pixelSize: 11 }
            RowLayout {
                Text { text: "Continue on"; color: Theme.text; font.pixelSize: 12 }
                Repeater {
                    model: ["claude", "codex", "api"]
                    delegate: Widgets.PillButton {
                        required property string modelData
                        label: modelData
                        onClicked: bridge.intelCall("session.switch_brain", { "session_id": cm.sessionId, "brain": modelData })
                    }
                }
            }
            Text { visible: cm.note.length > 0; Layout.fillWidth: true; text: cm.note; color: Theme.textFaint; font.pixelSize: 11; wrapMode: Text.WordWrap }
        }
    }
}
