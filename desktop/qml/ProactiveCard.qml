pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// E15.13: proactive settings — briefing / recap / prep times, time zone, quiet
// hours, digest cadence, background budget, wake signal, every rule pausable;
// check-ins (daily / weekly / one-off) with pause + remove; the review queue.
Rectangle {
    id: pc
    property var cfg: ({})
    property var checkins: []
    property var proposals: []
    Layout.fillWidth: true
    radius: Theme.radiusSm
    color: Theme.surface
    border.width: 1
    border.color: Theme.hairlineSoft
    implicitHeight: col.implicitHeight + 24
    function load() {
        if (!bridge.connected) return
        bridge.intelCall("proactive.get", {})
        bridge.intelCall("checkin.list", {})
        bridge.intelCall("review.list", {})
    }
    Component.onCompleted: load()
    Connections {
        target: bridge
        function onConnectedChanged() { pc.load() }
        function onIntelResult(method, result, error) {
            if (error.length) return
            if (method === "proactive.get" || method === "proactive.set") pc.cfg = result
            else if (method === "checkin.list") pc.checkins = result.checkins || []
            else if (method === "review.list") pc.proposals = result.proposals || []
            else if (method.indexOf("checkin.") === 0 || method.indexOf("review.") === 0) pc.load()
        }
    }
    function set(k, v) { var p = {}; p[k] = v; bridge.intelCall("proactive.set", p) }
    function rule(k, on) { var r = {}; r[k] = on; bridge.intelCall("proactive.set", { "rules": r }) }
    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: 14
        spacing: 8
        Text { text: "// PROACTIVE"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid; font.weight: Font.DemiBold }
        GridLayout {
            columns: 4
            columnSpacing: 10
            rowSpacing: 6
            Text { text: "Morning briefing"; color: Theme.textMuted; font.pixelSize: 12 }
            TextField { text: pc.cfg.briefing_time || ""; placeholderText: "07:00"; Layout.preferredWidth: 80; onEditingFinished: pc.set("briefing_time", text) }
            Text { text: "Time zone"; color: Theme.textMuted; font.pixelSize: 12 }
            TextField { text: pc.cfg.tz || ""; placeholderText: "Europe/Berlin"; Layout.preferredWidth: 160; onEditingFinished: pc.set("tz", text) }
            Text { text: "Evening recap"; color: Theme.textMuted; font.pixelSize: 12 }
            TextField { text: pc.cfg.recap_time || ""; Layout.preferredWidth: 80; onEditingFinished: pc.set("recap_time", text) }
            Text { text: "Tomorrow prep"; color: Theme.textMuted; font.pixelSize: 12 }
            TextField { text: pc.cfg.prep_time || ""; Layout.preferredWidth: 80; onEditingFinished: pc.set("prep_time", text) }
            Text { text: "Quiet from"; color: Theme.textMuted; font.pixelSize: 12 }
            TextField { text: pc.cfg.quiet_start || ""; Layout.preferredWidth: 80; onEditingFinished: pc.set("quiet_start", text) }
            Text { text: "until"; color: Theme.textMuted; font.pixelSize: 12 }
            TextField { text: pc.cfg.quiet_end || ""; Layout.preferredWidth: 80; onEditingFinished: pc.set("quiet_end", text) }
            Text { text: "Digest every (min)"; color: Theme.textMuted; font.pixelSize: 12 }
            SpinBox { from: 15; to: 720; stepSize: 15; value: pc.cfg.digest_every_min || 120; onValueModified: pc.set("digest_every_min", value) }
            Text { text: "Background budget (tokens/day)"; color: Theme.textMuted; font.pixelSize: 12 }
            SpinBox { from: 0; to: 5000000; stepSize: 50000; editable: true; value: pc.cfg.background_budget_tokens || 0; onValueModified: pc.set("background_budget_tokens", value) }
        }
        CheckBox { text: "Wake signal on the phone for urgent items"; checked: pc.cfg.wake_signal === true; onToggled: pc.set("wake_signal", checked) }
        Text { text: "RULES (pause any)"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid }
        Flow {
            Layout.fillWidth: true
            spacing: 10
            Repeater {
                model: Object.keys(pc.cfg.rules || {})
                delegate: CheckBox {
                    required property string modelData
                    text: modelData.replace("_", " ")
                    checked: (pc.cfg.rules || {})[modelData] === true
                    onToggled: pc.rule(modelData, checked)
                }
            }
        }
        Text { text: "CHECK-INS"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid }
        Repeater {
            model: pc.checkins
            delegate: RowLayout {
                required property var modelData
                spacing: 8
                CheckBox {
                    checked: modelData.enabled
                    onToggled: bridge.intelCall("checkin.update", { "id": modelData.id, "enabled": checked })
                }
                Text { text: modelData.name + " — " + modelData.cron + (modelData.tz ? " (" + modelData.tz + ")" : ""); color: Theme.text; font.pixelSize: 12; Layout.fillWidth: true }
                Text {
                    text: modelData.next_run ? "next " + new Date(modelData.next_run).toLocaleString(Qt.locale(), "ddd HH:mm") : "paused"
                    color: Theme.textFaint; font.pixelSize: 10
                }
                Button {
                    visible: modelData.kind === "checkin"
                    text: "REMOVE"
                    onClicked: bridge.intelCall("checkin.remove", { "id": modelData.id })
                }
            }
        }
        RowLayout {
            TextField { id: ciWhen; placeholderText: "daily 09:00 · 0 18 * * 5 · once 2026-12-01 09:30"; Layout.fillWidth: true }
            TextField { id: ciPrompt; placeholderText: "What should I ask?"; Layout.fillWidth: true }
            Button {
                text: "ADD CHECK-IN"
                enabled: ciWhen.text.length > 0
                onClicked: { bridge.intelCall("checkin.create", { "when": ciWhen.text, "prompt": ciPrompt.text }); ciWhen.text = ""; ciPrompt.text = "" }
            }
        }
        Text { visible: pc.proposals.length > 0; text: "WAITING FOR YOUR REVIEW"; color: Theme.amber; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid }
        Repeater {
            model: pc.proposals
            delegate: RowLayout {
                required property var modelData
                Text {
                    text: modelData.kind + ": " + (modelData.payload.text || modelData.payload.name || modelData.payload.summary || "")
                    color: Theme.text; font.pixelSize: 12; Layout.fillWidth: true; elide: Text.ElideRight
                }
                Button { text: "APPROVE"; onClicked: bridge.intelCall("review.approve", { "id": modelData.id }) }
                Button { text: "REJECT"; onClicked: bridge.intelCall("review.reject", { "id": modelData.id }) }
            }
        }
    }
}
