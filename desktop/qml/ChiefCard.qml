pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// E46: the chief of staff's settings (docs/PROACTIVE.md) — how loudly each
// source may interrupt, who always gets through, check-ins, the guardrails for
// work Cindro starts on its own, the user's own rules and the standing orders.
Rectangle {
    id: cc
    property var cfg: ({})
    property var orders: []
    property var rules: []
    property var usage: ({})
    property string notice: ""
    property bool adding: false
    readonly property var levels: [
        { key: "off", name: qsTr("Never") }, { key: "urgent", name: qsTr("Only urgent") },
        { key: "important", name: qsTr("Important") }, { key: "everything", name: qsTr("Everything") }]
    readonly property var sources: [
        { key: "mail", name: qsTr("Email") }, { key: "calendar", name: qsTr("Calendar") },
        { key: "code", name: qsTr("Code and CI") }, { key: "jobs", name: qsTr("Jobs Cindro started") }]
    Layout.fillWidth: true
    radius: Theme.radiusSm
    color: Theme.surface
    border.width: 1
    border.color: Theme.hairlineSoft
    implicitHeight: col.implicitHeight + 24
    function load() {
        if (!bridge.connected) return
        bridge.intelCall("proactive.get", {})
        bridge.intelCall("proactive.orders.list", {})
        bridge.intelCall("proactive.rules.list", {})
        bridge.intelCall("proactive.usage", {})
    }
    function set(k, v) { var p = {}; p[k] = v; bridge.intelCall("proactive.set", p) }
    function levelIndex(source) {
        var v = (cc.cfg.alert_levels || {})[source] || "important"
        for (var i = 0; i < cc.levels.length; ++i) if (cc.levels[i].key === v) return i
        return 2
    }
    function orderLine(o) {
        var every = o.every_min >= 60 && o.every_min % 60 === 0 ? qsTr("every %1 h").arg(o.every_min / 60) : qsTr("every %1 min").arg(o.every_min)
        return o.kind === "ready_issue" ? qsTr("%1 · next issue labelled “%2” in %3").arg(every).arg(o.label).arg(o.repo) : every
    }
    function orderState(o) {
        return o.state === "active" ? qsTr("Active") : o.state === "paused" ? qsTr("Paused")
             : o.approval_id ? qsTr("Waiting for your approval") : qsTr("Not approved yet")
    }
    Component.onCompleted: load()
    Connections {
        target: bridge
        function onConnectedChanged() { cc.load() }
        function onProactiveChanged(what) {
            if (what === "orders") bridge.intelCall("proactive.orders.list", {})
            else if (what === "rules") bridge.intelCall("proactive.rules.list", {})
            else if (what === "items") bridge.intelCall("proactive.usage", {})
        }
        function onIntelResult(method, result, error) {
            if (method.indexOf("proactive.orders.") === 0 || method.indexOf("proactive.rules.") === 0)
                cc.notice = error.length ? error : ""
            if (error.length) return
            if (method === "proactive.get" || method === "proactive.set") cc.cfg = result
            else if (method === "proactive.orders.list") cc.orders = result.orders || []
            else if (method === "proactive.rules.list") cc.rules = result.rules || []
            else if (method === "proactive.usage") cc.usage = result
            else if (method === "proactive.orders.approve" && result.state === "needs_approval")
                cc.notice = qsTr("Approve it in Inbox to let it run.")
            else if (method === "proactive.orders.put") {
                cc.adding = false
                if (result.id) bridge.intelCall("proactive.orders.approve", { "id": result.id })
            }
        }
    }
    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: 14
        spacing: 8
        Text { text: "// CHIEF OF STAFF"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid; font.weight: Font.DemiBold }
        Text {
            Layout.fillWidth: true; wrapMode: Text.WordWrap
            text: qsTr("Cindro tells you right away only when something changes what you will do, needs you soon and is news. Everything else waits for a check-in or the morning brief.")
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
        }
        CindroSwitch {
            text: qsTr("Pause everything Cindro does on its own")
            checked: cc.cfg.paused === true
            onToggled: cc.set("paused", checked)
        }
        Text { text: qsTr("Tell me right away about"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold }
        Repeater {
            model: cc.sources
            delegate: RowLayout {
                id: srcRow
                required property var modelData
                Layout.fillWidth: true
                Text { Layout.fillWidth: true; text: srcRow.modelData.name; color: Tokens.mut; font.pixelSize: 13 }
                CindroComboBox {
                    Layout.preferredWidth: 170
                    model: cc.levels
                    textRole: "name"
                    valueRole: "key"
                    currentIndex: cc.levelIndex(srcRow.modelData.key)
                    Accessible.name: srcRow.modelData.name
                    onActivated: {
                        var l = {}
                        l[srcRow.modelData.key] = currentValue
                        cc.set("alert_levels", l)
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; text: qsTr("Always tell me about mail from"); color: Tokens.mut; font.pixelSize: 13 }
            CindroTextField {
                id: vips
                Layout.preferredWidth: 260
                placeholderText: qsTr("name@example.com, example.org")
                text: (cc.cfg.vips || []).join(", ")
                onEditingFinished: cc.set("vips", text.split(",").map(function (x) { return x.trim() }).filter(function (x) { return x.length > 0 }))
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; text: qsTr("During quiet hours, let through"); color: Tokens.mut; font.pixelSize: 13 }
            CindroComboBox {
                Layout.preferredWidth: 170
                model: [{ key: "none", name: qsTr("Nothing") }, { key: "vips", name: qsTr("Those people only") },
                        { key: "urgent", name: qsTr("Anything urgent") }]
                textRole: "name"
                valueRole: "key"
                currentIndex: cc.cfg.break_quiet === "none" ? 0 : cc.cfg.break_quiet === "urgent" ? 2 : 1
                Accessible.name: qsTr("During quiet hours, let through")
                onActivated: cc.set("break_quiet", currentValue)
            }
        }
        CindroSwitch {
            text: qsTr("Send the morning brief when quiet hours end")
            checked: cc.cfg.briefing_follow_quiet !== false
            onToggled: cc.set("briefing_follow_quiet", checked)
        }
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; text: qsTr("Check in every (minutes, 0 = never)"); color: Tokens.mut; font.pixelSize: 13 }
            CindroSpinBox { Layout.preferredWidth: 155; from: 0; to: 1440; stepSize: 30; value: cc.cfg.checkin_every_min === undefined ? 180 : cc.cfg.checkin_every_min; onValueModified: cc.set("checkin_every_min", value) }
        }
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; text: qsTr("Interrupt me at most (times an hour)"); color: Tokens.mut; font.pixelSize: 13 }
            CindroSpinBox { Layout.preferredWidth: 155; from: 1; to: 30; value: cc.cfg.max_alerts_per_hour || 4; onValueModified: cc.set("max_alerts_per_hour", value) }
        }
        Text { text: qsTr("Work Cindro starts on its own"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold }
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; text: qsTr("Jobs at the same time"); color: Tokens.mut; font.pixelSize: 13 }
            CindroSpinBox { Layout.preferredWidth: 155; from: 1; to: 8; value: cc.cfg.max_auto_jobs || 2; onValueModified: cc.set("max_auto_jobs", value) }
        }
        RowLayout {
            Layout.fillWidth: true
            Text { Layout.fillWidth: true; text: qsTr("Jobs a day"); color: Tokens.mut; font.pixelSize: 13 }
            CindroSpinBox { Layout.preferredWidth: 155; from: 1; to: 100; value: cc.cfg.max_auto_jobs_per_day || 8; onValueModified: cc.set("max_auto_jobs_per_day", value) }
        }
        Text {
            Layout.fillWidth: true; wrapMode: Text.WordWrap
            text: qsTr("Today: %1 of %2 jobs started, %3 running now. Email is checked %4.")
                .arg(cc.usage.auto_jobs_today || 0).arg(cc.usage.max_auto_jobs_per_day || 8).arg(cc.usage.active_auto_jobs || 0)
                .arg((cc.usage.gmail || {}).mode === "push" ? qsTr("as it arrives") : qsTr("every minute"))
                + (cc.usage.triage_model === false ? " " + qsTr("No reviewer model is connected, so new mail waits for the brief.") : "")
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
        }

        Text { text: qsTr("STANDING ORDERS"); color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid }
        Text {
            visible: cc.orders.length === 0
            Layout.fillWidth: true; wrapMode: Text.WordWrap
            text: qsTr("No standing orders. Add one, or ask Cindro in chat: “every hour, take the next issue labelled ready”.")
            color: Tokens.mut; font.pixelSize: 12
        }
        Repeater {
            model: cc.orders
            delegate: ColumnLayout {
                id: ord
                required property var modelData
                Layout.fillWidth: true
                spacing: 3
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    Text { Layout.fillWidth: true; text: ord.modelData.title; color: Theme.text; font.pixelSize: 13; font.weight: Font.DemiBold; elide: Text.ElideRight }
                    Text { text: cc.orderState(ord.modelData); color: ord.modelData.state === "active" ? Tokens.green : Tokens.amber; font.pixelSize: 11 }
                }
                Text { Layout.fillWidth: true; text: cc.orderLine(ord.modelData); color: Tokens.mut; font.pixelSize: 12; wrapMode: Text.WordWrap }
                Text {
                    Layout.fillWidth: true; visible: !!ord.modelData.last_note
                    text: ord.modelData.last_note || ""; textFormat: Text.PlainText
                    color: Theme.textFaint; font.pixelSize: 11; wrapMode: Text.WordWrap
                }
                RowLayout {
                    spacing: 6
                    Btn { visible: ord.modelData.state === "pending"; text: qsTr("Approve"); small: true; variant: "pri"; onClicked: bridge.intelCall("proactive.orders.approve", { "id": ord.modelData.id }) }
                    Btn { visible: ord.modelData.state === "active"; text: qsTr("Run now"); small: true; onClicked: bridge.intelCall("proactive.orders.run_now", { "id": ord.modelData.id }) }
                    Btn { visible: ord.modelData.state === "active"; text: qsTr("Pause"); small: true; onClicked: bridge.intelCall("proactive.orders.pause", { "id": ord.modelData.id }) }
                    Btn { visible: ord.modelData.state === "paused"; text: qsTr("Resume"); small: true; onClicked: bridge.intelCall("proactive.orders.resume", { "id": ord.modelData.id }) }
                    Btn { text: qsTr("Remove"); small: true; variant: "ghost"; onClicked: bridge.intelCall("proactive.orders.remove", { "id": ord.modelData.id }) }
                }
            }
        }
        Text {
            visible: !!cc.notice
            Layout.fillWidth: true; wrapMode: Text.WordWrap; textFormat: Text.PlainText
            text: cc.notice; color: Tokens.amber; font.pixelSize: 12
        }
        Btn { visible: !cc.adding; text: qsTr("Add a standing order"); variant: "ghost"; onClicked: cc.adding = true }
        ColumnLayout {
            visible: cc.adding
            Layout.fillWidth: true
            spacing: 6
            CindroTextField { id: oTitle; Layout.fillWidth: true; placeholderText: qsTr("Name, for example “Ready issues”") }
            RowLayout {
                Layout.fillWidth: true
                CindroTextField { id: oRepo; Layout.fillWidth: true; placeholderText: qsTr("GitHub repository (owner/name)") }
                CindroTextField { id: oLabel; Layout.preferredWidth: 120; placeholderText: qsTr("Label"); text: "ready" }
            }
            RowLayout {
                Layout.fillWidth: true
                Text { Layout.fillWidth: true; text: qsTr("Every (minutes)"); color: Tokens.mut; font.pixelSize: 13 }
                CindroSpinBox { id: oEvery; Layout.preferredWidth: 155; from: 15; to: 10080; stepSize: 15; value: 60 }
            }
            CindroTextField {
                id: oWhat
                Layout.fillWidth: true
                placeholderText: qsTr("What the worker should do each time")
                text: qsTr("Implement the issue on a new branch and open a pull request.")
            }
            Text {
                Layout.fillWidth: true; wrapMode: Text.WordWrap
                text: qsTr("Cindro only takes issues whose label was applied by your own account, opens a pull request and never merges. You approve the order once; editing it asks again.")
                color: Tokens.mut; font.pixelSize: 12
            }
            RowLayout {
                spacing: 6
                Btn {
                    text: qsTr("Save and approve")
                    variant: "pri"
                    enabledBtn: bridge.connected && !!oTitle.text.trim() && !!oWhat.text.trim()
                    onClicked: bridge.intelCall("proactive.orders.put", {
                        "title": oTitle.text.trim(), "kind": oRepo.text.trim() ? "ready_issue" : "prompt",
                        "every_min": oEvery.value, "repo": oRepo.text.trim(), "label": oLabel.text.trim() || "ready",
                        "instructions": oWhat.text.trim() })
                }
                Btn { text: qsTr("Cancel"); variant: "ghost"; onClicked: cc.adding = false }
            }
        }

        Text { visible: cc.rules.length > 0; text: qsTr("YOUR RULES"); color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid }
        Repeater {
            model: cc.rules
            delegate: RowLayout {
                id: ruleRow
                required property var modelData
                Layout.fillWidth: true
                Text {
                    Layout.fillWidth: true; elide: Text.ElideRight; textFormat: Text.PlainText
                    text: (ruleRow.modelData.level === "drop" ? qsTr("Never mention") : ruleRow.modelData.level === "alert" ? qsTr("Always tell me") : qsTr("Only in the brief"))
                        + " · " + ruleRow.modelData.pattern
                    color: Theme.text; font.pixelSize: 12
                }
                Btn { text: qsTr("Remove"); small: true; variant: "ghost"; onClicked: bridge.intelCall("proactive.rules.remove", { "id": ruleRow.modelData.id }) }
            }
        }
    }
}
