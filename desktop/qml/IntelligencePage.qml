pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// E14.07 Intelligence Resource Center + E14.08 Brains & voice settings.
//   • usage by provider / bot (reported vs estimated vs unavailable), the
//     rate limits providers REPORTED, what is running, what was deferred and why
//   • capacity: per-provider caps (Claude's concurrency cap), the reserved
//     interactive slot, per-bot daily token budgets
//   • provider sign-in health (expired auth blocks only that provider's work)
//   • model profile cards per role and per bot: provider / model / effort,
//     unsupported combinations flagged, Test (one real turn), approved
//     fallbacks; the judge / escalation profiles need a fingerprint
// Agents can't write any of this (the daemon refuses); everything shown is
// server data.
Item {
    id: page

    property var usage: []
    property var usageByAgent: []
    property var rateLimits: ({})
    property var capacity: ({})
    property var admission: ({})
    property var auth: ({})
    property var profiles: []
    property var providers: []
    property var efforts: ({})
    property var roles: []
    property var caps: []
    property var bots: []
    property string error: ""
    property string notice: ""
    property var chatgpt: ({})       // E14.14 account/read
    property var chatgptLogin: ({})  // device code in flight
    property var chatgptLimits: ({})

    function refresh() {
        bridge.intelCall("usage.summary", { "by": "provider", "hours": 24 })
        bridge.intelCall("usage.by_agent", { "hours": 24 })
        bridge.intelCall("capacity.get", {})
        bridge.intelCall("admission.queue", {})
        bridge.intelCall("auth.health", {})
        bridge.intelCall("profile.list", {})
        bridge.intelCall("models.capabilities", {})
        bridge.teamCall("bots.list", {})
    }
    Component.onCompleted: if (bridge.connected) { refresh(); bridge.intelCall("auth.chatgpt.status", {}) }
    Timer { interval: 15000; running: page.visible && bridge.connected; repeat: true; onTriggered: page.refresh() }

    function botName(id) {
        for (var i = 0; i < page.bots.length; i++) if (page.bots[i].id === id) return page.bots[i].name
        return id === "exec" ? "Cindro" : (id || "—")
    }
    function modelsFor(provider) {
        var out = [""]
        for (var i = 0; i < page.caps.length; i++)
            if (page.caps[i].provider === provider) out.push(page.caps[i].id)
        return out
    }
    function capStatus(provider, model) {
        for (var i = 0; i < page.caps.length; i++)
            if (page.caps[i].provider === provider && page.caps[i].id === model) return page.caps[i].status
        return ""
    }

    Connections {
        target: bridge
        function onConnectedChanged() { if (bridge.connected) page.refresh() }
        function onIntelChanged() { page.refresh(); if (page.chatgptLogin.loginId) bridge.intelCall("auth.chatgpt.status", {}) }
        function onTeamResult(method, result, error) { if (method === "bots.list" && !error) page.bots = result.bots || [] }
        function onIntelResult(method, result, error) {
            if (error.length > 0) { page.error = method + ": " + error; return }
            if (method === "usage.summary") { page.usage = result.rows || []; page.rateLimits = result.rate_limits || {} }
            else if (method === "usage.by_agent") page.usageByAgent = result.rows || []
            else if (method === "capacity.get" || method === "capacity.set") page.capacity = result
            else if (method === "admission.queue") page.admission = result
            else if (method === "auth.health") page.auth = result
            else if (method === "auth.chatgpt.status") {
                page.chatgpt = result
                if (result.signed_in) { page.chatgptLogin = ({}); bridge.intelCall("auth.chatgpt.limits", {}) }
            }
            else if (method === "auth.chatgpt.login") page.chatgptLogin = result
            else if (method === "auth.chatgpt.limits") page.chatgptLimits = result.rateLimits || {}
            else if (method === "auth.chatgpt.logout") { page.chatgpt = ({}); page.chatgptLimits = ({}) }
            else if (method === "models.capabilities") page.caps = result.models || []
            else if (method === "profile.list") {
                page.profiles = result.profiles || []
                page.providers = result.providers || []
                page.efforts = result.efforts || {}
                page.roles = result.roles || []
            } else if (method === "profile.set") {
                page.error = ""
                page.notice = result.state === "needs_approval" ? "Approve the change with your fingerprint on the phone."
                                                                : (result.warning ? "Saved — " + result.warning : "Saved.")
                bridge.intelCall("profile.list", {})
            } else if (method === "profile.remove") bridge.intelCall("profile.list", {})
            else if (method === "profile.test") page.notice = "Testing… the result appears on the card."
        }
    }

    ScrollView {
        anchors.fill: parent
        contentWidth: availableWidth
        ColumnLayout {
            width: parent.width
            spacing: 14

            PageHeader {
                Layout.fillWidth: true
                Layout.margins: 18
                title: "Brains"
                subtitle: "Which model each bot thinks with, what it costs, and what's waiting for capacity."
            }
            Text { visible: page.error.length > 0; text: page.error; color: Theme.danger; font.pixelSize: 12; Layout.leftMargin: 18; wrapMode: Text.Wrap; Layout.fillWidth: true }
            Text { visible: page.notice.length > 0; text: page.notice; color: Theme.success; font.pixelSize: 12; Layout.leftMargin: 18 }

            // ---- E14.14: Sign in with ChatGPT (your plan, on this server) ----------
            Rectangle {
                Layout.fillWidth: true
                Layout.leftMargin: 18
                Layout.rightMargin: 18
                radius: Theme.radiusSm
                color: Theme.surfaceDeep
                border.width: 1
                border.color: Theme.hairlineSoft
                implicitHeight: gptCol.implicitHeight + 22
                ColumnLayout {
                    id: gptCol
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                    anchors.margins: 12
                    spacing: 6
                    Text { text: "CHATGPT PLAN"; color: Theme.accentBright; font.family: Theme.fontDisplay; font.pixelSize: 10; font.letterSpacing: Theme.trackWide }
                    Text {
                        Layout.fillWidth: true
                        wrapMode: Text.Wrap
                        color: Theme.text; font.pixelSize: 12
                        text: page.chatgpt.signed_in
                              ? "Signed in as " + (page.chatgpt.email || "?") + " · " + (page.chatgpt.plan || "plan") + ". ChatGPT-profile bots run on the official Codex app-server."
                              : "Not signed in. Bots on a ChatGPT profile need your ChatGPT plan (personal use, on your own server)."
                    }
                    Text {
                        visible: !!page.chatgptLogin.userCode
                        Layout.fillWidth: true
                        wrapMode: Text.Wrap
                        color: Theme.accent; font.family: Theme.fontMono; font.pixelSize: 13
                        text: "Open " + (page.chatgptLogin.verificationUrl || "") + " and enter  " + (page.chatgptLogin.userCode || "")
                    }
                    Text {
                        visible: !!page.chatgptLimits.primary
                        color: Theme.textMuted; font.pixelSize: 11
                        text: page.chatgptLimits.primary ? ("5-hour window " + page.chatgptLimits.primary.usedPercent + "% used"
                              + (page.chatgptLimits.secondary ? " · weekly " + page.chatgptLimits.secondary.usedPercent + "%" : "")) : ""
                    }
                    RowLayout {
                        Button {
                            visible: !page.chatgpt.signed_in
                            text: page.chatgptLogin.userCode ? "WAITING…" : "SIGN IN WITH CHATGPT"
                            onClicked: bridge.intelCall("auth.chatgpt.login", { "device": true })
                        }
                        Button {
                            visible: !!page.chatgptLogin.loginId && !page.chatgpt.signed_in
                            text: "CANCEL"
                            onClicked: { bridge.intelCall("auth.chatgpt.cancel", { "login_id": page.chatgptLogin.loginId }); page.chatgptLogin = ({}) }
                        }
                        Button { text: "REFRESH"; onClicked: bridge.intelCall("auth.chatgpt.status", {}) }
                        Button { visible: !!page.chatgpt.signed_in; text: "SIGN OUT"; onClicked: bridge.intelCall("auth.chatgpt.logout", {}) }
                    }
                    Text {
                        Layout.fillWidth: true; wrapMode: Text.Wrap
                        color: Theme.textFaint; font.pixelSize: 10
                        text: "Device-code sign-in must be enabled in ChatGPT → Settings → Security. Cindro never sees your password; the token stays on the server."
                    }
                }
            }

            // ---- sign-in health -------------------------------------------------
            Section {
                title: "SIGN-IN"
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    Repeater {
                        model: Object.keys(page.auth).filter(function (k) { return k.charAt(0) !== "_" })
                        delegate: Rectangle {
                            required property string modelData
                            readonly property var a: page.auth[modelData] || {}
                            radius: Theme.radiusXs
                            color: Theme.surfaceDeep
                            border.width: 1
                            border.color: a.ok === false ? Theme.danger : Theme.hairlineSoft
                            implicitWidth: authCol.implicitWidth + 20
                            implicitHeight: authCol.implicitHeight + 12
                            ColumnLayout {
                                id: authCol
                                anchors.centerIn: parent
                                spacing: 1
                                Text { text: modelData; color: Theme.text; font.family: Theme.fontMono; font.pixelSize: 11 }
                                Text { text: a.detail || ""; color: a.ok === false ? Theme.danger : Theme.textFaint; font.pixelSize: 10 }
                            }
                        }
                    }
                }
            }

            // ---- usage ---------------------------------------------------------
            Section {
                title: "LAST 24 HOURS"
                Repeater {
                    model: page.usage
                    delegate: RowLayout {
                        required property var modelData
                        spacing: 12
                        Text { text: modelData.provider || "—"; color: Theme.text; font.family: Theme.fontMono; font.pixelSize: 12; Layout.preferredWidth: 130 }
                        Text { text: (modelData.in_tokens + modelData.out_tokens).toLocaleString(Qt.locale(), "f", 0) + " tokens"; color: Theme.textMuted; font.pixelSize: 12; Layout.preferredWidth: 130 }
                        Text { text: modelData.turns + " turns"; color: Theme.textFaint; font.pixelSize: 11; Layout.preferredWidth: 70 }
                        Text { text: modelData.cost_est > 0 ? "≈ $" + modelData.cost_est.toFixed(2) : "subscription"; color: Theme.textFaint; font.pixelSize: 11; Layout.preferredWidth: 90 }
                        Text {
                            text: "reported " + modelData.reported + " · estimated " + modelData.estimated + " · unavailable " + modelData.unavailable
                            color: Theme.textFaint; font.pixelSize: 10
                        }
                    }
                }
                Text { visible: page.usage.length === 0; text: "No usage recorded yet."; color: Theme.textFaint; font.pixelSize: 12 }
                Repeater {
                    model: Object.keys(page.rateLimits)
                    delegate: Text {
                        required property string modelData
                        readonly property var r: page.rateLimits[modelData]
                        text: "⚠ " + modelData + " reported a " + (r.type || "") + " limit — resets " + new Date(r.resets_at).toLocaleString()
                        color: Theme.amber; font.pixelSize: 12
                    }
                }
                Text { visible: page.usageByAgent.length > 0; text: "BY BOT"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid; Layout.topMargin: 6 }
                Repeater {
                    model: page.usageByAgent
                    delegate: RowLayout {
                        required property var modelData
                        spacing: 12
                        Text { text: page.botName(modelData.agent); color: Theme.text; font.pixelSize: 12; Layout.preferredWidth: 130 }
                        Text { text: (modelData.in_tokens + modelData.out_tokens).toLocaleString(Qt.locale(), "f", 0) + " tokens"; color: Theme.textMuted; font.pixelSize: 12 }
                    }
                }
            }

            // ---- capacity + admission ----------------------------------------------
            Section {
                title: "CAPACITY"
                RowLayout {
                    spacing: 10
                    Text { text: "Slots kept for you (interactive)"; color: Theme.textMuted; font.pixelSize: 12 }
                    SpinBox {
                        id: reservedSpin
                        from: 0; to: 4
                        value: page.capacity.reserved_interactive !== undefined ? page.capacity.reserved_interactive : 1
                        onValueModified: bridge.intelCall("capacity.set", { "reserved_interactive": value })
                    }
                }
                Repeater {
                    model: Object.keys(page.capacity.provider_caps || {})
                    delegate: RowLayout {
                        required property string modelData
                        spacing: 10
                        Text { text: modelData; color: Theme.text; font.family: Theme.fontMono; font.pixelSize: 12; Layout.preferredWidth: 130 }
                        Text { text: "max at once"; color: Theme.textFaint; font.pixelSize: 11 }
                        SpinBox {
                            from: 1; to: 12
                            value: (page.capacity.provider_caps || {})[modelData] || 1
                            onValueModified: {
                                var c = Object.assign({}, page.capacity.provider_caps || {})
                                c[modelData] = value
                                bridge.intelCall("capacity.set", { "provider_caps": c })
                            }
                        }
                        Text {
                            text: "running " + (((page.admission.running || {})[modelData]) || 0)
                            color: Theme.textFaint; font.pixelSize: 11
                        }
                    }
                }
                Text { visible: (page.admission.deferred || []).length > 0; text: "WAITING"; color: Theme.accent; font.family: Theme.fontDisplay; font.pixelSize: 8; font.letterSpacing: Theme.trackMid; Layout.topMargin: 6 }
                Repeater {
                    model: (page.admission.deferred || []).slice(0, 8)
                    delegate: Text {
                        required property var modelData
                        text: (modelData.title || "work") + " — " + modelData.reason
                        color: Theme.textMuted; font.pixelSize: 11; wrapMode: Text.Wrap; Layout.fillWidth: true
                    }
                }
            }

            // ---- profile cards ---------------------------------------------------
            Section {
                title: "MODEL PROFILES"
                Text {
                    text: "A bot without its own profile uses its role's. Switching a bot's provider keeps its identity, memory and history."
                    color: Theme.textFaint; font.pixelSize: 11; wrapMode: Text.Wrap; Layout.fillWidth: true
                }
                Repeater {
                    model: {
                        var keys = page.roles.slice()
                        for (var i = 0; i < page.bots.length; i++) keys.push("agent:" + page.bots[i].id)
                        return keys
                    }
                    delegate: ProfileCard {
                        required property string modelData
                        Layout.fillWidth: true
                        roleKey: modelData
                        title: modelData.indexOf("agent:") === 0 ? page.botName(modelData.substring(6)) : modelData
                        profile: {
                            for (var i = 0; i < page.profiles.length; i++) if (page.profiles[i].role_key === modelData) return page.profiles[i]
                            return null
                        }
                        providers: page.providers
                        efforts: page.efforts
                        modelsFor: page.modelsFor
                        capStatus: page.capStatus
                        allRoles: page.roles
                    }
                }
            }
            Item { Layout.preferredHeight: 24 }
        }
    }

    component Section: ColumnLayout {
        property string title
        default property alias content: inner.data
        Layout.fillWidth: true
        Layout.leftMargin: 18
        Layout.rightMargin: 18
        spacing: 6
        Text { text: parent.title; color: Theme.accentBright; font.family: Theme.fontDisplay; font.pixelSize: 11; font.letterSpacing: Theme.trackWide }
        ColumnLayout { id: inner; Layout.fillWidth: true; spacing: 5 }
    }

    component ProfileCard: Rectangle {
        id: card
        property string roleKey
        property string title
        property var profile: null
        property var providers: []
        property var efforts: ({})
        property var modelsFor
        property var capStatus
        property var allRoles: []
        readonly property bool security: roleKey === "classifier" || roleKey === "escalation"
        radius: Theme.radiusSm
        color: Theme.surfaceDeep
        border.width: 1
        border.color: card.profile && card.profile.unsupported ? Theme.danger : Theme.hairlineSoft
        implicitHeight: pc.implicitHeight + 18
        ColumnLayout {
            id: pc
            anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
            anchors.margins: 10
            spacing: 6
            RowLayout {
                Text { text: card.title; color: Theme.text; font.pixelSize: 13; font.weight: Font.DemiBold }
                Text { visible: card.security; text: "FINGERPRINT"; color: Theme.amber; font.family: Theme.fontDisplay; font.pixelSize: 8 }
                Item { Layout.fillWidth: true }
                Text {
                    text: card.profile ? (card.capStatus(card.profile.provider, card.profile.model) || "") : "uses the default"
                    color: Theme.textFaint; font.pixelSize: 10
                }
            }
            RowLayout {
                spacing: 8
                ComboBox { id: prov; model: [""].concat(card.providers); currentIndex: Math.max(0, model.indexOf(card.profile ? card.profile.provider : "")); Layout.preferredWidth: 150 }
                ComboBox { id: mdl; model: card.modelsFor(prov.currentText); editable: true; editText: card.profile ? card.profile.model : ""; Layout.preferredWidth: 170 }
                ComboBox { id: eff; model: [""].concat(card.efforts[prov.currentText] || []); currentIndex: Math.max(0, model.indexOf(card.profile ? card.profile.effort : "")); Layout.preferredWidth: 100 }
                CheckBox { id: chatOnly; text: "chat-only"; checked: card.profile ? card.profile.chat_only === true : false }
                ComboBox {
                    id: fb
                    model: ["no fallback"].concat(card.allRoles.filter(function (r) { return r !== card.roleKey }))
                    currentIndex: card.profile && card.profile.fallback && card.profile.fallback.length ? Math.max(0, model.indexOf(card.profile.fallback[0])) : 0
                    Layout.preferredWidth: 130
                    ToolTip.visible: hovered
                    ToolTip.text: "Used only when this provider is rate-limited or signed out — never automatically otherwise"
                }
            }
            Text {
                visible: !!(card.profile && card.profile.unsupported)
                text: card.profile ? (card.profile.unsupported || "") : ""
                color: Theme.danger; font.pixelSize: 11; wrapMode: Text.Wrap; Layout.fillWidth: true
            }
            RowLayout {
                Button {
                    text: "SAVE"
                    enabled: prov.currentText.length > 0
                    onClicked: bridge.intelCall("profile.set", { "profile": {
                        "role_key": card.roleKey, "provider": prov.currentText, "model": mdl.editText,
                        "effort": eff.currentText, "chat_only": chatOnly.checked,
                        "fallback": fb.currentIndex > 0 ? [fb.currentText] : [] } })
                }
                Button {
                    text: "TEST"
                    enabled: prov.currentText.length > 0
                    onClicked: bridge.intelCall("profile.test", { "provider": prov.currentText, "model": mdl.editText })
                }
                Button {
                    visible: card.profile !== null && !card.security
                    text: "RESET"
                    onClicked: bridge.intelCall("profile.remove", { "role_key": card.roleKey })
                }
            }
        }
    }
}
