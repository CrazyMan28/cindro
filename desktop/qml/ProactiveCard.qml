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
    property var checkin: ({time: "09:00", days: "daily", tz: ""})
    property bool advanced: false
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
        TimeZonePicker {
            Layout.fillWidth: true
            value: pc.cfg.tz || ""
            onPicked: value => pc.set("tz", value)
        }
        Repeater {
            model: [
                {key: "briefing_time", title: qsTr("Morning briefing"), time: "07:00"},
                {key: "recap_time", title: qsTr("Evening recap"), time: "18:00"},
                {key: "prep_time", title: qsTr("Prepare for tomorrow"), time: "20:00"},
                {key: "quiet_start", title: qsTr("Quiet hours start"), time: "22:00"},
                {key: "quiet_end", title: qsTr("Quiet hours end"), time: "07:00"}
            ]
            delegate: RowLayout {
                id: setting
                required property var modelData
                Layout.fillWidth: true
                Text { Layout.fillWidth: true; text: setting.modelData.title; color: Tokens.mut; font.pixelSize: 13; wrapMode: Text.WordWrap }
                ScheduleTime {
                    Layout.preferredWidth: 155
                    label: setting.modelData.title
                    showTimeLabel: false
                    showDays: false
                    showZone: false
                    time: pc.cfg[setting.modelData.key] || setting.modelData.time
                    onChanged: (key, value) => pc.set(setting.modelData.key, value)
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; text: qsTr("Digest interval (minutes)"); color: Tokens.mut; font.pixelSize: 13 }
            CindroSpinBox { Layout.preferredWidth: 155; from: 15; to: 720; stepSize: 15; value: pc.cfg.digest_every_min || 120; onValueModified: pc.set("digest_every_min", value) }
        }
        RowLayout {
            visible: pc.advanced
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; text: qsTr("Background budget (tokens per day)"); color: Tokens.mut; font.pixelSize: 13 }
            CindroSpinBox { Layout.preferredWidth: 155; from: 0; to: 5000000; stepSize: 50000; editable: true; value: pc.cfg.background_budget_tokens || 0; onValueModified: pc.set("background_budget_tokens", value) }
        }
        CindroSwitch { text: qsTr("Alert my phone for urgent items"); checked: pc.cfg.wake_signal === true; onToggled: pc.set("wake_signal", checked) }
        Text { text: qsTr("Active routines"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold }
        Flow {
            Layout.fillWidth: true
            spacing: 10
            Repeater {
                model: Object.keys(pc.cfg.rules || {})
                delegate: CindroSwitch {
                    required property string modelData
                    text: modelData.replace(/_/g, " ")
                    checked: (pc.cfg.rules || {})[modelData] === true
                    onToggled: pc.rule(modelData, checked)
                }
            }
        }
        Text { text: qsTr("CHECK-INS AND REMINDERS"); color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid }
        Repeater {
            model: pc.checkins
            delegate: RowLayout {
                required property var modelData
                spacing: 8
                CindroCheckBox {
                    checked: modelData.enabled
                    onToggled: bridge.intelCall("checkin.update", { "id": modelData.id, "enabled": checked })
                }
                Text { text: modelData.name + (pc.advanced ? " · " + modelData.cron : ""); color: Theme.text; font.pixelSize: 12; Layout.fillWidth: true }
                Text {
                    text: modelData.next_run ? (modelData.next_run_display || new Date(modelData.next_run).toLocaleString(Qt.locale(), "ddd HH:mm"))
                        : modelData.one_off && modelData.last_run ? qsTr("Ran") : qsTr("Paused")
                    color: Theme.textFaint; font.pixelSize: 10
                }
                CindroButton {
                    visible: modelData.kind === "checkin" || modelData.kind === "reminder"
                    text: "REMOVE"
                    onClicked: bridge.intelCall("checkin.remove", { "id": modelData.id })
                }
            }
        }
        Btn {
            text: pc.advanced ? qsTr("Hide advanced scheduling") : qsTr("Advanced scheduling")
            variant: "ghost"
            onClicked: pc.advanced = !pc.advanced
        }
        ScheduleTime {
            Layout.fillWidth: true
            time: pc.checkin.time
            days: pc.checkin.days
            zone: pc.checkin.tz
            onChanged: (key, value) => pc.checkin = Object.assign({}, pc.checkin, {[key]: value})
        }
        CindroTextField {
            id: ciWhen
            Layout.fillWidth: true
            visible: pc.advanced
            placeholderText: qsTr("Custom schedule expression (optional)")
        }
        RowLayout {
            Layout.fillWidth: true
            CindroTextField { id: ciPrompt; placeholderText: qsTr("What should Cindro check?"); Layout.fillWidth: true }
            Btn {
                text: qsTr("Add check-in")
                variant: "pri"
                enabledBtn: bridge.connected && !!ciPrompt.text.trim()
                onClicked: {
                    const time = pc.checkin.time.split(":").map(Number)
                    const cadence = time[1] + " " + time[0] + " * * " + (pc.checkin.days === "weekdays" ? "1-5" : "*")
                    bridge.intelCall("checkin.create",
                        {when: pc.advanced && ciWhen.text.trim() ? ciWhen.text.trim() : cadence,
                         prompt: ciPrompt.text.trim(), tz: pc.checkin.tz || pc.cfg.tz || ""})
                    ciWhen.clear()
                    ciPrompt.clear()
                }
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
                CindroButton { text: "APPROVE"; onClicked: bridge.intelCall("review.approve", { "id": modelData.id }) }
                CindroButton { text: "REJECT"; onClicked: bridge.intelCall("review.reject", { "id": modelData.id }) }
            }
        }
    }
}
