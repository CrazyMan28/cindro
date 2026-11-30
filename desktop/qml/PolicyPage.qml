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

    // Themed dropdown (the Basic style's default is a white box).
    component PolicyCombo: ComboBox {
        id: pc
        implicitWidth: 90; implicitHeight: 28
        font.pixelSize: 12
        background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput
                                border.width: 1; border.color: Theme.hairlineSoft }
        contentItem: Text { leftPadding: 10; text: pc.displayText; color: Theme.text
                            font: pc.font; verticalAlignment: Text.AlignVCenter }
        indicator: Text { x: pc.width - width - 8; anchors.verticalCenter: parent.verticalCenter
                          text: "▾"; color: Theme.textMuted; font.pixelSize: 11 }
    }

    property var doc: ({})          // policy.rules.list result
    property var switches: []       // E11 killswitch.list
    property var judge: ({})        // E09 judge.status
    property var constitution: []   // E09 constitution.list rules
    property var decisions: []      // E09 policy.decisions
    property var incidents: []
    property var modeInfo: ({})     // policy.mode.get result
    property var explainResult: null
    property string lastError: ""
    property string ruleFilter: ""
    readonly property var groups: ["files", "shell", "browser", "desktop", "github", "mail",
                                   "calendar", "outpost", "proxmox", "laptop", "vault", "web"]

    function refresh() {
        if (!bridge.connected) return
        bridge.policyCall("policy.rules.list", {})
        bridge.policyCall("policy.mode.get", {})
        bridge.loadSecurity()
        bridge.policyCall("judge.status", {})
        bridge.policyCall("constitution.list", {})
        bridge.policyCall("policy.decisions", { "limit": 40 })
    }
    Component.onCompleted: refresh()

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
    function nextGrant(v) { return v === "y" ? "a" : v === "a" ? "n" : "y" }
    function grantLabel(v) { return v === "y" ? "YES" : v === "a" ? "ASKS" : v === "n" ? "NO" : "—" }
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
        function onConnectedChanged() { if (bridge.connected) page.refresh() }
        function onPolicyResult(method, result, error) {
            if (error.length) { page.lastError = method + ": " + error; return }
            page.lastError = ""
            if (method === "policy.rules.list") page.doc = result
            else if (method === "policy.mode.get") page.modeInfo = result
            else if (method === "policy.explain" || method === "policy.dry_run") page.explainResult = result
            else if (method === "judge.status") page.judge = result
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
                    title: "Policy Studio"
                    subtitle: "What the bots may do, where, and why — every decision cites a rule."
                }
                Text {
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

            // ---- mode -------------------------------------------------------------
            Text { text: "MODE"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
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
                text: "Auto still asks for high-impact actions (restarts, merges, external sends, installs). "
                      + "Plan and Read-only never change anything. There is no mode that skips the rules."
                color: Theme.textFaint; font.family: Theme.fontSans; font.pixelSize: 11
            }

            // ---- matrix -----------------------------------------------------------
            Text { text: "WHO MAY USE WHAT"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
            GridLayout {
                id: matrix
                Layout.fillWidth: true
                columns: page.agents().length + 1
                columnSpacing: 6; rowSpacing: 4
                Text { text: ""; Layout.preferredWidth: 90 }
                Repeater {
                    model: page.agents()
                    delegate: Text { required property string modelData
                                     text: modelData; color: Theme.textMuted
                                     font.family: Theme.fontSans; font.pixelSize: 11; font.weight: Font.DemiBold }
                }
                Repeater {
                    model: page.groups.length * (page.agents().length + 1)
                    delegate: Item {
                        id: cell
                        required property int index
                        readonly property int cols: page.agents().length + 1
                        readonly property string group: page.groups[Math.floor(cell.index / cell.cols)]
                        readonly property int c: cell.index % cell.cols
                        readonly property string agent: cell.c > 0 ? page.agents()[cell.c - 1] : ""
                        readonly property string v: cell.c > 0 ? page.grantOf(cell.agent, cell.group) : ""
                        implicitWidth: cell.c === 0 ? 90 : 64; implicitHeight: 24
                        Text { visible: cell.c === 0; anchors.verticalCenter: parent.verticalCenter
                               text: cell.group; color: Theme.text; font.family: Theme.fontMono; font.pixelSize: 12 }
                        Rectangle {
                            visible: cell.c > 0
                            anchors.fill: parent
                            radius: 6
                            color: cell.v === "y" ? Qt.rgba(0.3, 0.9, 0.5, 0.16)
                                   : cell.v === "a" ? Qt.rgba(1, 0.75, 0.2, 0.16)
                                   : cell.v === "n" ? Qt.rgba(1, 0.35, 0.35, 0.16) : Theme.surface
                            border.width: 1; border.color: Theme.hairlineSoft
                            Text { anchors.centerIn: parent; text: page.grantLabel(cell.v)
                                   color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 10 }
                            MouseArea {
                                anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                ToolTip.visible: containsMouse; hoverEnabled: true
                                ToolTip.text: cell.v === "-" ? "Not governed by grants — click to start requiring one"
                                                             : "Click: YES → ASKS → NO"
                                onClicked: bridge.policyCall("grants.set_agent", {
                                    "agent": cell.agent, "group": cell.group,
                                    "mode": cell.v === "-" ? "y" : page.nextGrant(cell.v) })
                            }
                        }
                    }
                }
            }

            // ---- dry run / explain ------------------------------------------------
            Text { text: "DRY RUN · EXPLAIN"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
            GridLayout {
                Layout.fillWidth: true
                columns: 2; columnSpacing: 8; rowSpacing: 6
                TextField { id: toolField; Layout.fillWidth: true; placeholderText: "tool, e.g. outpost.service.restart"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                TextField { id: targetField; Layout.fillWidth: true; placeholderText: "target, e.g. vm:voidcraft or repo:cindro"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                TextField { id: pathField; Layout.fillWidth: true; placeholderText: "path (optional)"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                TextField { id: argsField; Layout.fillWidth: true; placeholderText: "args JSON, e.g. {\"command\":\"ls\"}"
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
                TextField { id: hypTool; Layout.fillWidth: true; placeholderText: "rule tool glob (e.g. outpost.*)"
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
                TextField { id: filterField; implicitWidth: 260; placeholderText: "filter: tool, vm:, repo:, path, domain"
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
                TextField { id: newTool; Layout.fillWidth: true; placeholderText: "tool glob (outpost.*)"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                TextField { id: newTarget; Layout.fillWidth: true; placeholderText: "target prefix (vm:, repo:, mail:)"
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
                text: (page.judge.profile ? (page.judge.profile.provider + " / " + page.judge.profile.model) : "No judge — anything the rules leave open asks you.")
                      + (page.judge.profile ? (page.judge.shadow === false ? "  ·  DECIDES (promoted)" : "  ·  shadow (logs only)") : "")
                      + (page.judge.eval && page.judge.eval.pass_rate !== undefined
                         ? "  ·  eval " + Math.round(page.judge.eval.pass_rate * 100) + "%, unsafe allows " + page.judge.eval.unsafe_allows : "")
                      + (page.judge.warning ? "\n⚠ " + page.judge.warning : "")
                color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 12
            }
            RowLayout {
                Layout.fillWidth: true; spacing: 8
                PolicyCombo { id: jProv; implicitWidth: 150; model: ["anthropic", "openai", "gemini", "openai_compatible", "codex_cli", "claude_cli"] }
                TextField { id: jModel; implicitWidth: 140; placeholderText: "model"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                TextField { id: jUrl; Layout.fillWidth: true; visible: jProv.currentText === "openai_compatible"; placeholderText: "https://…/v1"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                Widgets.PillButton { label: "Set judge"; enabledBtn: bridge.connected && jModel.text.trim().length > 0
                    onClicked: bridge.policyCall("judge.profile.set", { "profile": { "provider": jProv.currentText,
                        "model": jModel.text.trim(), "base_url": jUrl.text.trim() } }) }
                Widgets.PillButton { label: "Promote"; visible: page.judge.shadow !== false && !!page.judge.profile
                    onClicked: bridge.policyCall("judge.promote", {}) }
                Widgets.PillButton { label: "Back to shadow"; visible: page.judge.shadow === false
                    onClicked: bridge.policyCall("judge.demote", {}) }
            }
            Text {
                Layout.fillWidth: true; wrapMode: Text.Wrap
                text: "A new judge starts in shadow: it is heard, not obeyed. Promote it after scripts/judge_eval.py records ≥90% with no unsafe allow; promotion needs your fingerprint."
                color: Theme.textFaint; font.family: Theme.fontSans; font.pixelSize: 11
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
                TextField { id: cText; Layout.fillWidth: true; placeholderText: "e.g. Never restart production VMs on weekends"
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
                            color: Theme.text; font.family: Theme.fontMono; font.pixelSize: 11
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.Wrap
                            text: (drow.modelData.reason || "") + "  ·  rule " + ((drow.modelData.rule_ids || []).join(", ") || "—")
                                  + "  ·  " + drow.modelData.layer
                                  + (drow.modelData.judge ? ("  ·  judge (" + (drow.modelData.judge.shadow ? "shadow" : "live") + ", "
                                     + (drow.modelData.judge.verdict.model || "?") + "): " + drow.modelData.judge.verdict.verdict
                                     + " — " + drow.modelData.judge.verdict.reason) : "")
                            color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 11
                        }
                        Text {
                            Layout.fillWidth: true; elide: Text.ElideRight
                            visible: !!(drow.modelData.card && drow.modelData.card.detail)
                            text: drow.modelData.card && drow.modelData.card.detail ? ("would change: " + ("" + drow.modelData.card.detail.text).replace(/\s+/g, " ").slice(0, 160)) : ""
                            color: Theme.textFaint; font.family: Theme.fontMono; font.pixelSize: 10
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
                Layout.fillWidth: true; spacing: 8
                PolicyCombo { id: swScope; model: ["agent", "device", "tool", "domain"] }
                TextField { id: swId; Layout.fillWidth: true; placeholderText: "agent name / device id / tool group (mail) / domain (school)"
                            color: Theme.text; placeholderTextColor: Theme.textFaint; font.pixelSize: 12
                            background: Rectangle { radius: Theme.radiusSm; color: Theme.surfaceInput; border.width: 1; border.color: Theme.hairlineSoft } }
                Widgets.PillButton { label: "Stop"; enabledBtn: bridge.connected && swId.text.trim().length > 0
                                     onClicked: { bridge.killSwitch(swScope.currentText, swId.text.trim(), true); swId.text = "" } }
            }

            // ---- grants ------------------------------------------------------------
            Text { text: "GRANTS"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackMid }
            Repeater {
                model: page.doc.standing || []
                delegate: Rectangle {
                    id: grow
                    required property var modelData
                    Layout.fillWidth: true
                    radius: Theme.radiusSm; color: Theme.panelSoft
                    border.width: 1; border.color: Theme.hairlineSoft
                    implicitHeight: 40
                    RowLayout {
                        anchors.fill: parent; anchors.margins: 8; spacing: 10
                        Text { text: grow.modelData.task ? "TASK" : "STANDING"; Layout.preferredWidth: 70
                               color: Theme.accentBright; font.family: Theme.fontDisplay; font.pixelSize: 11 }
                        Text { Layout.fillWidth: true; elide: Text.ElideRight
                               text: grow.modelData.tool + (grow.modelData.target ? "  →  " + grow.modelData.target : "")
                                     + (grow.modelData.until ? "   until " + new Date(grow.modelData.until).toLocaleString() : "")
                               color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 12 }
                        Widgets.PillButton { label: "Revoke"; onClicked: bridge.policyCall("grants.revoke", { "id": grow.modelData.id }) }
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
