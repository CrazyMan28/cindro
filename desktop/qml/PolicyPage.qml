pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// POLICY STUDIO (E08.10): what the bots may do, in one place.
//   * mode (Auto / Ask / Read-only / Plan / custom profiles) — no bypass mode exists
//   * matrix: tool group x agent -> granted / asks / not granted (click to change)
//   * dry run / explain: type an action, see the decision AND the rule that matched;
//     optionally try a hypothetical rule first (nothing is saved)
//   * rules (filter by tool / VM / repo / path / domain) and grants, with remove/revoke
// Everything calls the daemon's policy.* / grants.* RPCs; agents can never call the
// mutating ones (the daemon refuses them for the engine token).
Item {
    id: page

    component PolicyCombo: CindroComboBox {
        implicitWidth: 110
        implicitHeight: Math.round(32 * Theme.density)
        font.pixelSize: 12
    }

    property var doc: ({})          // policy.rules.list result
    property var switches: []       // E11 killswitch.list
    property var judge: ({})        // E09 judge.status
    property bool judgeChecking: false
    property bool judgeFormLoaded: false
    property var constitution: []   // E09 constitution.list rules
    property var decisions: []      // E09 policy.decisions
    property var activeScopes: []
    property var incidents: []
    property var modeInfo: ({})     // policy.mode.get result
    property var explainResult: null
    property string lastError: ""
    property string ruleFilter: ""
    property bool advanced: false
    property var bots: []
    property string selectedAgent: "cindro"
    property string judgeTestError: ""
    property bool showDecisions: false
    readonly property string activeMode: modeInfo.mode || ""
    readonly property var judgeHealth: {
        const health = judge.health || {}
        return {
            state: judge.state || health.state || "",
            reason: judge.detail || health.reason || "",
            last_check_ms: judge.checked_at || health.last_check_ms || 0,
            latency_ms: health.latency_ms
        }
    }
    readonly property var decisionCounts: decisions.reduce((counts, item) => {
        if (item.decision === "allow") counts.allowed++
        else if (item.decision === "deny") counts.denied++
        else if (item.decision === "ask") counts.escalated++
        return counts
    }, { allowed: 0, denied: 0, escalated: 0 })

    function healthLabel(state) {
        return ({
            ready: qsTr("Ready"),
            checking: qsTr("Checking"),
            degraded: qsTr("Degraded"),
            configuration_error: qsTr("Configuration needs attention"),
            offline: qsTr("Offline"),
            unavailable: qsTr("Unavailable"),
            unconfigured: qsTr("Not configured"),
            unverified: qsTr("Awaiting first check"),
            untested: qsTr("Awaiting first check")
        })[state] || qsTr("Status unavailable")
    }

    function scopeDetails(scope) {
        const labels = scope.target_labels || {}
        const operations = scope.routine_operations || {}
        const lines = Object.keys(operations).map(operation => {
            const targets = (operations[operation] || []).map(t => labels[t] || t)
            return operation.replace(/[._]/g, " ") + (targets.length ? " · " + targets.join(", ") : "")
        })
        if ((scope.connector_scopes || []).length)
            lines.push(qsTr("Connections · %1").arg(scope.connector_scopes.map(s => labels[s] || s).join(", ")))
        if ((scope.workspaces || []).length)
            lines.push(qsTr("Workspaces · %1").arg(scope.workspaces.map(s => labels["workspace:" + s] || labels[s] || s).join(", ")))
        return lines.join("\n")
    }

    function agentLabel(id) {
        const bot = bots.find(row => row.id === id || row.agent === id)
        return bot ? bot.name : id === "cindro" ? qsTr("Cindro") : id
    }
    function category(group) {
        return ({
            files: qsTr("Work with files"), shell: qsTr("Run terminal commands"),
            browser: qsTr("Use a browser"), desktop: qsTr("Use a desktop"),
            github: qsTr("Use GitHub"), mail: qsTr("Read or send mail"),
            calendar: qsTr("Work with calendars"), outpost: qsTr("Use enrolled computers"),
            proxmox: qsTr("Work with virtual machines"), laptop: qsTr("Use this laptop"),
            vault: qsTr("Access saved credentials"), web: qsTr("Use online services")
        })[group] || group
    }
    readonly property var groups: ["files", "shell", "browser", "desktop", "github", "mail",
                                   "calendar", "outpost", "proxmox", "laptop", "vault", "web"]

    function refresh() {
        if (!bridge.connected) return
        bridge.policyCall("policy.rules.list", {})
        bridge.policyCall("policy.mode.get", {})
        bridge.loadSecurity()
        bridge.teamCall("bots.list", {})
        bridge.policyCall("judge.status", {})
        bridge.policyCall("intent.active", {})
        bridge.policyCall("constitution.list", {})
        bridge.policyCall("policy.decisions", { "limit": 40 })
    }
    Component.onCompleted: refresh()
    Timer {
        interval: 5000
        repeat: true
        running: page.visible && page.advanced && bridge.connected
        onTriggered: bridge.policyCall("judge.status", {})
    }

    function agents() {
        var out = ["cindro"]
        var g = page.doc.grants || {}
        for (var k in g) if (out.indexOf(k) < 0) out.push(k)
        return out
    }
    function grantOf(agent, group) {
        var gg = page.doc.granted_groups || []
        if (gg.indexOf(group) < 0) return "-"          // not governed: no grant needed
        var g = (page.doc.grants || {})[agent] || {}
        return g[group] || "n"
    }
    function ruleText(r) {
        var m = r.match || {}
        var parts = [m.tool || "*"]
        if (m.target) parts.push("target " + m.target)
        if (m.path_glob) parts.push("path " + m.path_glob)
        if (m.trust_domain) parts.push("domain " + m.trust_domain)
        if (m.agent) parts.push("agent " + m.agent)
        if (m.args) parts.push("args " + JSON.stringify(m.args))
        return parts.join(" · ")
    }
    function ruleMatchesFilter(r) {
        if (page.ruleFilter.length === 0) return true
        return (r.id + " " + page.ruleText(r) + " " + (r.note || "")).toLowerCase()
                .indexOf(page.ruleFilter.toLowerCase()) >= 0
    }
    function actionFromForm() {
        var a = { "tool": toolField.text.trim() }
        if (targetField.text.trim().length) a.target = targetField.text.trim()
        if (pathField.text.trim().length) a.path = pathField.text.trim()
        if (argsField.text.trim().length) {
            try { a.args = JSON.parse(argsField.text) }
            catch (e) { page.lastError = "args must be JSON"; return null }
        }
        return a
    }

    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) page.refresh()
            else {
                page.judge = {}
                page.judgeChecking = false
                page.judgeFormLoaded = false
                page.judgeTestError = ""
                page.activeScopes = []
                jProv.currentIndex = 0
                jModel.text = ""
                jUrl.text = ""
                jKey.text = ""
                judgeEffort.currentIndex = 1
            }
        }
        function onPolicyChanged() { page.refresh() }
        function onTeamResult(method, result, error) {
            if (method === "bots.list" && !error) page.bots = result.bots || []
        }
        function onPolicyResult(method, result, error) {
            if (method === "intent.active") {
                page.activeScopes = error ? [] : result.intents || []
                return
            }
            if (method === "judge.check" || method === "judge.profile.test") {
                page.judgeChecking = false
                page.judgeTestError = error
                if (method === "judge.profile.test") {
                    bridge.policyCall("judge.status", {})
                    return
                }
                if (error) return
            }
            if (error.length) { page.lastError = method + ": " + error; return }
            if (method !== "judge.status") page.lastError = ""
            if (method === "policy.rules.list") page.doc = result
            else if (method === "policy.mode.get") page.modeInfo = result
            else if (method === "policy.explain" || method === "policy.dry_run") page.explainResult = result
            else if (method === "judge.status" || method === "judge.check" || method === "judge.profile.set") {
                page.judge = result
                if (method === "judge.profile.set") jKey.text = ""
                if (!page.judgeFormLoaded && result.profile) {
                    page.judgeFormLoaded = true
                    jProv.currentIndex = Math.max(0, jProv.find(result.profile.provider))
                    jModel.text = result.profile.model || ""
                    jUrl.text = result.profile.base_url || ""
                    const effortIndex = judgeEffort.find(result.profile.effort || "")
                    judgeEffort.currentIndex = effortIndex < 0 ? 1 : effortIndex
                }
            }
            else if (method === "constitution.list") page.constitution = result.rules || []
            else if (method === "policy.decisions") page.decisions = result.decisions || []
            else if (method === "judge.promote") page.lastError = "Promotion sent to your phone for a fingerprint approval."
            else page.refresh()   // any change: re-read
        }
    }

    Flickable {
        anchors.fill: parent
        contentHeight: col.implicitHeight + 36
        clip: true
        boundsBehavior: Flickable.StopAtBounds

        ColumnLayout {
            id: col
            x: 18; y: 18
            width: parent.width - 36
            spacing: 14

            RowLayout {
                Layout.fillWidth: true
                PageHeader {
                    Layout.fillWidth: true
                    title: qsTr("Permissions")
                    subtitle: qsTr("Choose what each companion can do and when they should ask you.")
                }
                Text {
                    visible: page.advanced
                    text: "policy rev " + (page.modeInfo.rev !== undefined ? page.modeInfo.rev : "–")
                    color: Theme.textFaint; font.family: Theme.fontMono; font.pixelSize: 11
                    Layout.alignment: Qt.AlignTop
                }
                Widgets.PillButton { label: "Refresh"; Layout.alignment: Qt.AlignTop; onClicked: page.refresh() }
            }
            Text {
                visible: page.lastError.length > 0
                text: page.lastError
                color: Theme.amber; font.family: Theme.fontSans; font.pixelSize: 12
                Layout.fillWidth: true; wrapMode: Text.Wrap
            }
            Text {
                visible: !bridge.connected
                text: qsTr("Connect to Cindro Core to view or change permissions.")
                color: Theme.textMuted
                font.family: Theme.fontSans
                font.pixelSize: 13
                Layout.fillWidth: true
                wrapMode: Text.WordWrap
            }

            RowLayout {
                Layout.fillWidth: true
                Text {
                    Layout.fillWidth: true
                    text: page.activeMode ? qsTr("%1 mode").arg(page.activeMode) : qsTr("Security mode")
                    textFormat: Text.PlainText
                    color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 17; font.weight: Font.DemiBold
                }
                Chip {
                    kind: page.modeInfo.policy_down ? "bad" : page.judgeHealth.state === "ready" ? "ok" : "warn"
                    text: page.modeInfo.policy_down ? qsTr("Policy unavailable")
                        : qsTr("Judge · %1").arg(page.healthLabel(page.judgeHealth.state))
                }
            }
            Text {
                Layout.fillWidth: true
                visible: !!text
                text: [page.judge.profile ? [page.judge.profile.provider, page.judge.profile.model].filter(Boolean).join(" / ") : "",
                       page.judgeHealth.state === "unconfigured"
                           ? qsTr("Choose a security judge in Advanced permissions.") : page.judgeHealth.reason]
                      .filter(Boolean).join(" · ")
                textFormat: Text.PlainText
                color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
            }
            Text {
                Layout.fillWidth: true
                visible: page.decisions.length > 0
                text: qsTr("Recent decisions · %1 allowed · %2 denied · %3 requested approval")
                    .arg(page.decisionCounts.allowed).arg(page.decisionCounts.denied).arg(page.decisionCounts.escalated)
                color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
            }
            Btn {
                visible: page.decisions.length > 0
                small: true; variant: "ghost"
                text: page.showDecisions ? qsTr("Hide recent decisions") : qsTr("View recent decisions")
                onClicked: page.showDecisions = !page.showDecisions
            }
            Repeater {
                model: page.showDecisions ? page.decisions.slice(0, 5) : []
                delegate: RowLayout {
                    id: recentDecision
                    required property var modelData
                    Layout.fillWidth: true
                    Chip {
                        Layout.alignment: Qt.AlignTop
                        kind: recentDecision.modelData.decision === "allow" ? "ok" : recentDecision.modelData.decision === "deny" ? "bad" : "warn"
                        text: recentDecision.modelData.decision === "allow" ? qsTr("Allowed") : recentDecision.modelData.decision === "deny"
                            ? qsTr("Denied") : qsTr("Approval requested")
                    }
                    Text {
                        Layout.fillWidth: true
                        text: [recentDecision.modelData.tool, recentDecision.modelData.reason].filter(Boolean).join(" · ")
                        textFormat: Text.PlainText
                        color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
                    }
                }
            }
            Text {
                Layout.fillWidth: true
                visible: page.activeScopes.length > 0
                text: qsTr("Active task scopes")
                color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; font.weight: Font.DemiBold
            }
            Repeater {
                model: page.activeScopes
                delegate: ColumnLayout {
                    id: taskScope
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 4
                    Text {
                        Layout.fillWidth: true
                        text: [taskScope.modelData.bot_name || qsTr("Companion"), taskScope.modelData.objective]
                              .filter(Boolean).join(" · ")
                        textFormat: Text.PlainText
                        color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
                    }
                    Text {
                        Layout.fillWidth: true
                        visible: !!text
                        text: page.scopeDetails(taskScope.modelData)
                        textFormat: Text.PlainText
                        color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
                    }
                    Text {
                        Layout.fillWidth: true
                        visible: taskScope.modelData.expires_at > 0
                        text: qsTr("Expires %1").arg(new Date(taskScope.modelData.expires_at).toLocaleString())
                        color: Theme.textFaint; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
                    }
                }
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Repeater {
                    model: {
                        var m = ["Auto", "Ask", "Read-only", "Plan"]
                        var p = page.modeInfo.profiles || {}
                        for (var k in p) m.push("custom:" + k)
                        return m
                    }
                    delegate: Rectangle {
                        id: mchip
                        required property string modelData
                        readonly property bool on: page.modeInfo.mode === mchip.modelData
                        radius: Theme.radiusSm
                        implicitWidth: mt.implicitWidth + 22; implicitHeight: 28
                        color: mchip.on ? Theme.accentFaint : Theme.surface
                        border.width: 1; border.color: mchip.on ? Theme.accent : Theme.hairlineSoft
                        Text { id: mt; anchors.centerIn: parent; text: mchip.modelData
                               color: mchip.on ? Theme.accentBright : Theme.textMuted
                               font.family: Theme.fontSans; font.pixelSize: 12 }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                    onClicked: bridge.policyCall("policy.mode.set", { "mode": mchip.modelData }) }
                    }
                }
            }
            Text {
                Layout.fillWidth: true; wrapMode: Text.Wrap
                text: qsTr("Auto handles authorized work, blocks disallowed actions and asks when a decision requires you. Read-only allows inspection. Plan prepares steps for review.")
                color: Theme.textFaint; font.family: Theme.fontSans; font.pixelSize: 11
            }

            ModelChoice {
                label: qsTr("Companion access")
                key: page.selectedAgent
                options: page.agents().map(id => ({key: id, label: page.agentLabel(id)}))
                onPicked: id => page.selectedAgent = id
            }
            Repeater {
                model: page.groups
                delegate: RowLayout {
                    id: capability
                    required property string modelData
                    Layout.fillWidth: true
                    readonly property string accessMode: page.grantOf(page.selectedAgent, modelData)
                    readonly property var accessChoices: (accessMode === "-" ? [{key: "-", label: qsTr("Use default")}] : [])
                        .concat([{key: "y", label: qsTr("Allow")}, {key: "a", label: qsTr("Ask first")}, {key: "n", label: qsTr("Block")}])
                    Text {
                        Layout.fillWidth: true
                        text: page.category(capability.modelData)
                        color: Tokens.fg
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                        wrapMode: Text.WordWrap
                    }
                    PolicyCombo {
                        Layout.preferredWidth: 126
                        Accessible.name: page.category(capability.modelData)
                        model: capability.accessChoices
                        valueRole: "key"
                        textRole: "label"
                        currentIndex: capability.accessChoices.findIndex(option => option.key === capability.accessMode)
                        displayText: bridge.connected ? currentText : qsTr("Unavailable")
                        enabled: bridge.connected
                        onActivated: if (currentValue !== "-")
                            bridge.policyCall("grants.set_agent", {agent: page.selectedAgent, group: capability.modelData, mode: currentValue})
                    }
                }
            }

            Btn {
                text: page.advanced ? qsTr("Hide advanced permissions") : qsTr("Advanced permissions")
                onClicked: page.advanced = !page.advanced
            }
            ColumnLayout {
                Layout.fillWidth: true
                visible: page.advanced
                spacing: 12
            // ---- dry run / explain ------------------------------------------------
            Text { text: "DRY RUN · EXPLAIN"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
            GridLayout {
                Layout.fillWidth: true
                columns: 2; columnSpacing: 8; rowSpacing: 6
                CindroTextField { id: toolField; Layout.fillWidth: true; placeholderText: "tool, e.g. outpost.service.restart"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                CindroTextField { id: targetField; Layout.fillWidth: true; placeholderText: "target, e.g. vm:voidcraft or repo:cindro"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                CindroTextField { id: pathField; Layout.fillWidth: true; placeholderText: "path (optional)"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                CindroTextField { id: argsField; Layout.fillWidth: true; placeholderText: "args JSON, e.g. {\"command\":\"ls\"}"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12; font.family: Theme.fontMono
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
            }
            RowLayout {
                Layout.fillWidth: true; spacing: 8
                Widgets.PillButton {
                    label: "Explain"; primary: true
                    enabledBtn: bridge.connected && toolField.text.trim().length > 0
                    onClicked: { var a = page.actionFromForm(); if (a) bridge.policyCall("policy.explain", { "action": a }) }
                }
                Text { text: "with a hypothetical"; color: Theme.textFaint; font.pixelSize: 11 }
                PolicyCombo { id: hypLayer; model: ["none", "allow", "ask", "deny"] }
                CindroTextField { id: hypTool; Layout.fillWidth: true; placeholderText: "rule tool glob (e.g. outpost.*)"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                Widgets.PillButton {
                    label: "Dry run"
                    enabledBtn: bridge.connected && toolField.text.trim().length > 0
                    onClicked: {
                        var a = page.actionFromForm(); if (!a) return
                        var p = { "action": a }
                        if (hypLayer.currentText !== "none")
                            p.rules = [{ "id": "hypothetical", "layer": hypLayer.currentText,
                                         "match": { "tool": hypTool.text.trim().length ? hypTool.text.trim() : a.tool } }]
                        bridge.policyCall("policy.dry_run", p)
                    }
                }
            }
            Rectangle {
                Layout.fillWidth: true
                visible: page.explainResult !== null
                radius: Theme.radiusSm; color: Theme.panelSoft
                border.width: 1
                border.color: !page.explainResult ? Theme.hairlineSoft
                              : page.explainResult.decision === "deny" ? Theme.dangerDim
                              : page.explainResult.decision === "ask" ? Theme.amberDim : Theme.hairlineSoft
                implicitHeight: ex.implicitHeight + 20
                ColumnLayout {
                    id: ex
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: 10
                    spacing: 4
                    Text {
                        text: page.explainResult ? (("" + page.explainResult.decision).toUpperCase() + "  ·  "
                                                    + page.explainResult.layer) : ""
                        color: Theme.text; font.family: Theme.fontDisplay; font.pixelSize: 13; font.weight: Font.DemiBold
                    }
                    Text {
                        Layout.fillWidth: true; wrapMode: Text.Wrap
                        text: page.explainResult ? page.explainResult.reason : ""
                        color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 12
                    }
                    Text {
                        Layout.fillWidth: true; wrapMode: Text.Wrap
                        text: page.explainResult ? ("Matched rule: " + ((page.explainResult.rule_ids || []).join(", ") || "none")
                                                    + "   ·   policy rev " + page.explainResult.policy_rev) : ""
                        color: Theme.text; font.family: Theme.fontMono; font.pixelSize: 11
                    }
                    Text {
                        Layout.fillWidth: true; wrapMode: Text.Wrap
                        visible: page.explainResult && (page.explainResult.matching_rules || []).length > 0
                        text: page.explainResult ? ("All matching rules: " + (page.explainResult.matching_rules || [])
                                                    .map(function(r) { return r.id + " (" + r.layer + ")" }).join(", ")) : ""
                        color: Theme.textFaint; font.family: Theme.fontMono; font.pixelSize: 11
                    }
                }
            }

            // ---- rules -------------------------------------------------------------
            RowLayout {
                Layout.fillWidth: true
                Text { text: "RULES"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
                Item { Layout.fillWidth: true }
                CindroTextField { id: filterField; implicitWidth: 260; placeholderText: "filter: tool, vm:, repo:, path, domain"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            onTextChanged: page.ruleFilter = text
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
            }
            Repeater {
                model: (page.doc.rules || []).filter(function(r) { return page.ruleMatchesFilter(r) })
                delegate: Rectangle {
                    id: rrow
                    required property var modelData
                    Layout.fillWidth: true
                    radius: Theme.radiusSm; color: Theme.panelSoft
                    border.width: 1; border.color: Theme.hairlineSoft
                    implicitHeight: 40
                    RowLayout {
                        anchors.fill: parent; anchors.margins: 8; spacing: 10
                        Text { text: ("" + rrow.modelData.layer).toUpperCase(); Layout.preferredWidth: 46
                               color: rrow.modelData.layer === "deny" ? Theme.danger : rrow.modelData.layer === "ask" ? Theme.amber : Theme.ok
                               font.family: Theme.fontDisplay; font.pixelSize: 11 }
                        Text { text: rrow.modelData.id; color: Theme.text; font.family: Theme.fontMono; font.pixelSize: 12 }
                        Text { Layout.fillWidth: true; text: page.ruleText(rrow.modelData); elide: Text.ElideRight
                               color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 12 }
                        Widgets.PillButton { label: "Remove"; onClicked: bridge.policyCall("policy.rules.remove", { "id": rrow.modelData.id }) }
                    }
                }
            }
            Text {
                visible: (page.doc.rules || []).length === 0
                text: "No rules of your own yet — built-in asks and hard denies still apply."
                color: Theme.textFaint; font.family: Theme.fontSans; font.pixelSize: 12
            }
            RowLayout {
                Layout.fillWidth: true; spacing: 8
                PolicyCombo { id: newLayer; model: ["deny", "ask", "allow"] }
                CindroTextField { id: newTool; Layout.fillWidth: true; placeholderText: "tool glob (outpost.*)"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                CindroTextField { id: newTarget; Layout.fillWidth: true; placeholderText: "target prefix (vm:, repo:, mail:)"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                Widgets.PillButton {
                    label: "Add rule"; primary: true
                    enabledBtn: bridge.connected && newTool.text.trim().length > 0
                    onClicked: {
                        var m = { "tool": newTool.text.trim() }
                        if (newTarget.text.trim().length) m.target = newTarget.text.trim()
                        bridge.policyCall("policy.rules.add", { "rule": {
                            "id": "R-" + Date.now().toString(36), "layer": newLayer.currentText, "match": m } })
                        newTool.text = ""; newTarget.text = ""
                    }
                }
            }
            Text {
                Layout.fillWidth: true; wrapMode: Text.Wrap
                text: "An allow for a shell or exec tool must name the exact command (args) — a broad shell allow is refused."
                color: Theme.textFaint; font.family: Theme.fontSans; font.pixelSize: 11
            }

            // ---- E09 security judge ---------------------------------------------------
            Text { text: "SECURITY JUDGE"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
            Text {
                Layout.fillWidth: true; wrapMode: Text.Wrap
                text: (page.judge.profile ? (page.judge.profile.provider + " / " + page.judge.profile.model) : qsTr("Choose an independent security judge."))
                      + (page.judge.profile ? (page.judge.shadow === false ? qsTr(" · Active decisions") : qsTr(" · Shadow evaluation")) : "")
                      + (page.judge.profile && page.judge.profile.effort ? " · " + page.judge.profile.effort : "")
                      + (page.judge.eval && page.judge.eval.pass_rate !== undefined
                         ? "  ·  eval " + Math.round(page.judge.eval.pass_rate * 100) + "%, unsafe allows " + page.judge.eval.unsafe_allows : "")
                textFormat: Text.PlainText
                color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 12
            }
            Text {
                Layout.fillWidth: true
                wrapMode: Text.Wrap
                textFormat: Text.PlainText
                text: !bridge.connected ? qsTr("Core is disconnected")
                    : (page.judgeChecking ? qsTr("Checking the configured judge") : page.judgeHealth.reason)
                    + (page.judge.desktop ? "  ·  " + page.judge.desktop : "")
                    + (page.judgeHealth.last_check_ms ? "\n" + qsTr("Last checked %1")
                        .arg(new Date(page.judgeHealth.last_check_ms).toLocaleString()) : "")
                    + (page.judgeHealth.latency_ms >= 0 ? qsTr(" · %1 ms").arg(page.judgeHealth.latency_ms) : "")
                    + (page.judge.warning ? "\n" + page.judge.warning : "")
                color: ["offline", "unavailable", "configuration_error"].includes(page.judgeHealth.state)
                    ? Theme.danger : Theme.textMuted
                font.family: Theme.fontSans; font.pixelSize: 12
            }
            RowLayout {
                Layout.fillWidth: true; spacing: 8
                PolicyCombo { id: jProv; implicitWidth: 150; model: ["anthropic", "openai", "gemini", "openai_compatible", "codex_cli", "claude_cli"] }
                CindroTextField { id: jModel; Layout.fillWidth: true; placeholderText: qsTr("Model") }
            }
            CindroTextField {
                id: jUrl
                Layout.fillWidth: true
                visible: jProv.currentText === "openai_compatible"
                placeholderText: qsTr("API base URL, for example https://host/v1")
            }
            CindroTextField {
                id: jKey
                Layout.fillWidth: true
                visible: jUrl.visible
                echoMode: TextInput.Password
                placeholderText: qsTr("API key (optional, blank keeps this endpoint’s key)")
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                PolicyCombo {
                    id: judgeEffort
                    Accessible.name: qsTr("Judge reasoning effort")
                    visible: ["codex_cli", "claude_cli"].includes(jProv.currentText)
                        || (jProv.currentText === "openai" && /^(gpt-5|o[1-9])/.test(jModel.text.trim()))
                    model: ["low", "medium", "high"]
                    currentIndex: 1
                }
                Widgets.PillButton {
                    label: qsTr("Save judge")
                    enabledBtn: bridge.connected && jModel.text.trim().length > 0 && (!jUrl.visible || jUrl.text.trim().length > 0)
                    onClicked: {
                        const params = { profile: { provider: jProv.currentText, model: jModel.text.trim() } }
                        if (judgeEffort.visible)
                            params.profile.effort = judgeEffort.currentText
                        if (jUrl.visible) {
                            params.profile.base_url = jUrl.text.trim()
                            if (jKey.text.trim().length) params.api_key = jKey.text.trim()
                        }
                        bridge.policyCall("judge.profile.set", params)
                    }
                }
                Widgets.PillButton {
                    label: page.judgeChecking ? qsTr("Checking connection…") : qsTr("Check connection")
                    enabledBtn: bridge.connected && !!page.judge.profile && !page.judgeChecking
                    onClicked: {
                        page.judgeTestError = ""
                        page.judgeChecking = true
                        bridge.policyCall(page.judge.state ? "judge.check" : "judge.profile.test", {})
                    }
                }
                Widgets.PillButton { label: "Promote"; visible: page.judge.shadow !== false && !!page.judge.profile
                    onClicked: bridge.policyCall("judge.promote", {}) }
                Widgets.PillButton { label: "Back to shadow"; visible: page.judge.shadow === false
                    onClicked: bridge.policyCall("judge.demote", {}) }
            }
            Text {
                Layout.fillWidth: true; wrapMode: Text.Wrap
                text: qsTr("A new judge records decisions in shadow mode. Promotion requires a passing safety evaluation and fingerprint approval.")
                color: Theme.textFaint; font.family: Theme.fontSans; font.pixelSize: 11
            }
            Text {
                Layout.fillWidth: true; wrapMode: Text.Wrap
                visible: !!page.judgeTestError
                text: page.judgeTestError
                textFormat: Text.PlainText
                color: Theme.amber; font.family: Theme.fontSans; font.pixelSize: 12
            }

            // ---- E09.03 constitution ---------------------------------------------------
            Text { text: "CONSTITUTION"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
            Repeater {
                model: page.constitution
                delegate: RowLayout {
                    id: crow
                    required property var modelData
                    Layout.fillWidth: true; spacing: 8
                    Text { text: crow.modelData.kind === "hard" ? "HARD" : "PREF"; Layout.preferredWidth: 40
                           color: crow.modelData.kind === "hard" ? Theme.danger : Theme.textMuted
                           font.family: Theme.fontDisplay; font.pixelSize: 10 }
                    Text { Layout.fillWidth: true; text: crow.modelData.text; wrapMode: Text.Wrap
                           color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 12 }
                    Widgets.PillButton { label: "Remove"; onClicked: bridge.policyCall("constitution.remove", { "id": crow.modelData.id }) }
                }
            }
            RowLayout {
                Layout.fillWidth: true; spacing: 8
                PolicyCombo { id: cKind; model: ["preference", "hard"]; implicitWidth: 110 }
                CindroTextField { id: cText; Layout.fillWidth: true; placeholderText: "e.g. Never restart production VMs on weekends"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                Widgets.PillButton { label: "Add rule"; enabledBtn: bridge.connected && cText.text.trim().length > 0
                    onClicked: { bridge.policyCall("constitution.set", { "rule": { "id": "R" + Date.now().toString(36),
                                     "kind": cKind.currentText, "text": cText.text.trim() } }); cText.text = "" } }
            }

            // ---- E09.05 decisions: every decision explainable -------------------------
            Text { text: "RECENT DECISIONS"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
            Repeater {
                model: page.decisions
                delegate: Rectangle {
                    id: drow
                    required property var modelData
                    Layout.fillWidth: true
                    radius: Theme.radiusSm; color: Theme.panelSoft
                    border.width: 1
                    border.color: drow.modelData.decision === "deny" ? Theme.dangerDim
                                  : drow.modelData.decision === "ask" ? Theme.amberDim : Theme.hairlineSoft
                    implicitHeight: dcol.implicitHeight + 14
                    ColumnLayout {
                        id: dcol
                        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: 7
                        spacing: 2
                        Text {
                            Layout.fillWidth: true; elide: Text.ElideRight
                            text: ("" + drow.modelData.decision).toUpperCase() + "  " + drow.modelData.tool
                                  + (drow.modelData.target ? " → " + drow.modelData.target : "")
                                  + "   by " + (drow.modelData.actor || "?")
                            textFormat: Text.PlainText
                            color: Theme.text; font.family: Theme.fontMono; font.pixelSize: 11
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.Wrap
                            text: (drow.modelData.reason || "") + "  ·  rule " + ((drow.modelData.rule_ids || []).join(", ") || "—")
                                  + "  ·  " + drow.modelData.layer
                                  + (drow.modelData.judge ? ("  ·  judge (" + (drow.modelData.judge.shadow ? "shadow" : "live") + ", "
                                     + (drow.modelData.judge.verdict.model || "?") + "): " + drow.modelData.judge.verdict.verdict
                                     + " — " + drow.modelData.judge.verdict.reason) : "")
                            textFormat: Text.PlainText
                            color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 11
                        }
                        Text {
                            Layout.fillWidth: true; elide: Text.ElideRight
                            visible: !!(drow.modelData.card && drow.modelData.card.detail)
                            text: drow.modelData.card && drow.modelData.card.detail ? ("would change: " + ("" + drow.modelData.card.detail.text).replace(/\s+/g, " ").slice(0, 160)) : ""
                            textFormat: Text.PlainText
                            color: Theme.textFaint; font.family: Theme.fontMono; font.pixelSize: 10
                        }
                    }
                }
            }

            }

            // ---- E11.07 stop switches (no fingerprint to stop) ---------------------
            Text { text: "STOP SWITCHES"; color: Theme.danger; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
            Connections {
                target: bridge
                function onSecurityLoaded(switches, incidents, globalStop) { page.switches = switches; page.incidents = incidents }
            }
            Repeater {
                model: page.switches
                delegate: Rectangle {
                    id: swrow
                    required property var modelData
                    Layout.fillWidth: true
                    radius: Theme.radiusSm; color: Theme.panelSoft
                    border.width: 1; border.color: Theme.dangerDim
                    implicitHeight: 40
                    RowLayout {
                        anchors.fill: parent; anchors.margins: 8; spacing: 10
                        Text { text: ("" + swrow.modelData.scope).toUpperCase(); Layout.preferredWidth: 60
                               color: Theme.danger; font.family: Theme.fontDisplay; font.pixelSize: 11 }
                        Text { Layout.fillWidth: true; text: swrow.modelData.id + (swrow.modelData.reason ? "  ·  " + swrow.modelData.reason : "")
                               elide: Text.ElideRight; color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 12 }
                        Widgets.PillButton { label: "Turn back on"; onClicked: bridge.killSwitch(swrow.modelData.scope, swrow.modelData.id, false) }
                    }
                }
            }
            RowLayout {
                visible: page.advanced
                Layout.fillWidth: true; spacing: 8
                PolicyCombo { id: swScope; model: ["agent", "device", "tool", "domain"] }
                CindroTextField { id: swId; Layout.fillWidth: true; placeholderText: "agent name / device id / tool group (mail) / domain (school)"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                Widgets.PillButton { label: "Stop"; enabledBtn: bridge.connected && swId.text.trim().length > 0
                                     onClicked: { bridge.killSwitch(swScope.currentText, swId.text.trim(), true); swId.text = "" } }
            }

            // ---- grants ------------------------------------------------------------
            Text { text: qsTr("Standing permissions"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; font.weight: Font.DemiBold }
            Repeater {
                model: page.doc.standing || []
                delegate: Rectangle {
                    id: grow
                    required property var modelData
                    Layout.fillWidth: true
                    radius: Theme.radiusSm; color: Theme.panelSoft
                    border.width: 1; border.color: Theme.hairlineSoft
                    implicitHeight: grantRow.implicitHeight + 16
                    RowLayout {
                        id: grantRow
                        anchors.fill: parent; anchors.margins: 8; spacing: 10
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 4
                            Text {
                                Layout.fillWidth: true
                                text: grow.modelData.tool + (grow.modelData.target ? " · " + grow.modelData.target : "")
                                textFormat: Text.PlainText
                                color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
                            }
                            Text {
                                Layout.fillWidth: true
                                text: [grow.modelData.actor ? page.agentLabel(grow.modelData.actor) : qsTr("Legacy grant"),
                                       grow.modelData.task ? qsTr("For one task") : qsTr("Standing"),
                                       grow.modelData.until ? qsTr("Expires %1").arg(new Date(grow.modelData.until).toLocaleString()) : ""]
                                      .filter(Boolean).join(" · ")
                                textFormat: Text.PlainText
                                color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
                            }
                        }
                        Widgets.PillButton {
                            label: qsTr("Revoke"); enabledBtn: bridge.connected
                            onClicked: bridge.policyCall("grants.revoke", { "id": grow.modelData.id })
                        }
                    }
                }
            }
            Text {
                visible: (page.doc.standing || []).length === 0
                text: "No grants. “Always allow” on an approval card creates one; revoke it here."
                color: Theme.textFaint; font.family: Theme.fontSans; font.pixelSize: 12
            }
        }
    }
}
