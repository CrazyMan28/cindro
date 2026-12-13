pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import "ModelSettings.js" as Models

Item {
    id: page
    property var snapshot: ({})
    property var account: ({})
    property var chatgptLimits: ({})
    property var login: ({})
    property bool loginFailed: false // the last ChatGPT code ended without signing in
    property var claudeLogin: ({})
    property string accountError: ""
    property string error: ""
    property string tab: "overview"
    property string providerId: ""
    property bool loading: false
    property bool accountLoading: false
    property bool allProviders: false
    property bool returnToReviewer: false
    signal openSecurity()

    readonly property bool ready: snapshot.bots !== undefined
    readonly property var bots: snapshot.bots || []
    readonly property var usage: snapshot.usage || ({})
    readonly property var admission: snapshot.admission || ({})
    readonly property var capacity: admission.capacity || ({})
    readonly property var running: admission.running || ({})
    readonly property var caps: capacity.provider_caps || ({})
    readonly property var providerIds: Models.order.filter((id, index) =>
        index < 4 || allProviders || ((snapshot.auth || {})[id] || {}).ok)
    readonly property int columns: content.width >= 1010 ? 4 : content.width >= 560 ? 2 : 1
    readonly property var statusHere: Models.status(providerId, snapshot, account, accountError)

    function refresh(force) {
        if (bridge.connected && !loading) {
            loading = true
            bridge.intelCall("models.overview", { refresh: !!force })
        }
    }
    function refreshAccount() {
        if (bridge.connected && !accountLoading) {
            accountLoading = true
            bridge.intelCall("auth.chatgpt.status", {})
        }
    }
    function refreshAll() { refresh(true); refreshAccount() }
    function usageFor(id) { return (usage.rows || []).find(row => row.provider === id) }
    function resetAt(id) { return ((usage.rate_limits || {})[id] || {}).resets_at || 0 }
    function known(id) { return Models.status(id, snapshot, account, accountError).tone === "good" }
    function queued() { return admission.queued !== undefined ? Models.number(admission.queued) : "—" }
    function changeTab(next) { if (tab !== next) { tab = next; scroll.contentItem.contentY = 0; showTab.restart() } }
    function roleEditor(key) {
        var own = Models.own(snapshot, key)
        editor.openFor(key, Models.roleTitle(key, bots), { profile: own, unsupported: own ? own.unsupported : "" }, {}, true, false)
    }
    function openProvider(id) {
        providerId = id;
        apiKey.clear();
        providerPopup.open();
        if (id === "chatgpt") refreshAccount();
    }

    Component.onCompleted: refreshAll()
    Timer { interval: 10000; repeat: true; running: page.visible && bridge.connected; onTriggered: page.refresh(false) }
    Timer {
        interval: 2000; repeat: true; running: page.visible && bridge.connected && !!page.login.loginId
        onTriggered: {
            // A code past its poll window is dead even if its end event was missed.
            if (Models.chatgptLoginExpired(page.login, Date.now())) {
                page.login = ({})
                page.loginFailed = true
                page.error = "That code expired. Press Get a new code."
            } else page.refreshAccount()
        }
    }

    Connections {
        target: bridge
        function onConnectedChanged() {
            page.loading = false
            page.accountLoading = false
            if (bridge.connected) page.refreshAll()
            else {
                page.snapshot = ({})
                page.account = ({})
                page.accountError = ""
                page.login = ({})
                page.loginFailed = false
                page.chatgptLimits = ({})
            }
        }
        function onTeamChanged() { if (page.visible) page.refresh(false) }
        function onIntelChanged() { if (page.visible) page.refresh(false) }
        function onSettingsSaved() { apiKey.clear(); page.refreshAll() }
        function onIntelResult(method, result, error) {
            if (method === "models.overview") {
                page.loading = false
                page.error = error
                if (!error) page.snapshot = result
            } else if (method === "auth.chatgpt.status") {
                page.accountLoading = false
                page.accountError = error
                if (!error) {
                    var wasConnected = page.account.signed_in === true
                    page.account = result
                    if (result.signed_in) {
                        page.login = ({})
                        page.loginFailed = false
                        if (!wasConnected || !page.chatgptLimits.primary)
                            bridge.intelCall("auth.chatgpt.limits", {})
                    } else page.chatgptLimits = ({})
                }
            } else if (method === "auth.chatgpt.login") {
                // Show only a code Codex still polls for (Models.chatgptLogin).
                const shown = page.login
                const next = Models.chatgptLogin(shown, result, error)
                page.login = next
                if (next.userCode) page.loginFailed = false
                else {
                    if (next !== shown) {
                        page.error = error || result.error || ""
                        page.loginFailed = !!page.error
                    }
                    if (!error) page.refreshAccount()
                }
            } else if (method === "auth.claude.login" || method === "auth.claude.status" || method === "auth.claude.code"
                       || method === "auth.claude.cancel") {
                if (error) page.error = error
                else {
                    page.claudeLogin = result.done ? ({}) : result
                    if (result.done) {
                        page.error = result.success ? "" : (result.detail || "Claude sign-in failed")
                        page.refreshAll()
                    }
                }
            } else if (method === "auth.chatgpt.logout" || method === "auth.chatgpt.cancel") {
                page.error = error
                if (!error) {
                    page.login = ({})
                    page.refreshAccount()
                }
            } else if ((method === "auth.chatgpt.limits" || method === "usage.chatgpt.limits") && !error) {
                page.chatgptLimits = result.rateLimits || ({})
            } else if (method === "capacity.set" && error) page.error = error
        }
    }

    ModelProfileSheet { id: editor; snapshot: page.snapshot }

    ScrollView {
        id: scroll
        anchors.fill: parent
        contentWidth: availableWidth
        clip: true
        Item {
            width: scroll.availableWidth
            implicitHeight: content.implicitHeight + 52
            ColumnLayout {
                id: content
                width: Math.max(0, Math.min(1200, parent.width - (parent.width < 570 ? 32 : 64)))
                x: (parent.width - width) / 2
                y: 26
                spacing: 24
                Btn { visible: page.returnToReviewer; text: qsTr("Back to reviewer"); icon: "left"; variant: "ghost"; onClicked: page.openSecurity() }
                ColumnLayout {
                    spacing: 10
                    Layout.fillWidth: true
                    RowLayout {
                        Layout.fillWidth: true
                        LabelText { text: "Models"; font.pixelSize: 31; font.weight: Font.DemiBold; font.letterSpacing: -0.9; Layout.fillWidth: true }
                        Btn { text: "Refresh"; icon: "refresh"; variant: "ghost"; enabledBtn: bridge.connected && !page.loading; onClicked: page.refreshAll() }
                    }
                    Copy { text: "Choose how your bots think and see what’s available to run."; font.pixelSize: 14 }
                    Seg {
                        options: [["overview", "Overview"], ["advanced", "Advanced"]]
                        value: page.tab
                        onPicked: v => page.changeTab(v)
                    }
                }

                Copy {
                    visible: !bridge.connected || !!page.error
                    text: bridge.connected ? page.error : "Connect to Cindro to see your bots and providers."
                    color: page.error ? Tokens.amber : Tokens.mut
                }
                ColumnLayout {
                    visible: bridge.connected && !page.ready && page.loading
                    Layout.fillWidth: true
                    spacing: 12
                    Copy { text: "Loading models and provider status…" }
                    Repeater {
                        model: 3
                        delegate: Rectangle {
                            Layout.fillWidth: true
                            Layout.preferredHeight: 74
                            radius: Tokens.radiusR2
                            color: Tokens.s2
                            opacity: 0.7
                            SequentialAnimation on opacity {
                                running: !Theme.reducedMotion && visible
                                loops: Animation.Infinite
                                NumberAnimation { from: 0.55; to: 0.95; duration: 750 }
                                NumberAnimation { from: 0.95; to: 0.55; duration: 750 }
                            }
                        }
                    }
                }

                ColumnLayout {
                    id: body
                    Layout.fillWidth: true
                    visible: page.ready
                    spacing: 24
                    NumberAnimation on opacity { id: showTab; running: false; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : Tokens.motionFast }

                    ColumnLayout {
                        visible: page.tab === "overview"
                        Layout.fillWidth: true
                        spacing: 24

                        Section {
                            heading: "Your bots"
                            subtitle: "Select a bot to change its model, reasoning and fallback."
                            Copy { visible: page.bots.length === 0; text: "No bots are available." }
                            GridLayout {
                                columns: content.width >= 1010 ? 3 : content.width >= 700 ? 2 : 1
                                rowSpacing: 9; columnSpacing: 9; Layout.fillWidth: true
                                Repeater {
                                    model: page.bots
                                    delegate: SurfaceButton {
                                        id: botTile
                                        required property var modelData
                                        readonly property var brain: modelData.brain_settings || ({})
                                        readonly property var liveFace: modelData.face || ({})
                                        Accessible.name: "Configure " + modelData.name + " model"
                                        onClicked: editor.openFor(brain.key, modelData.name, brain, liveFace, false, false)
                                        RowLayout {
                                            id: botRow
                                            anchors.fill: parent; anchors.margins: 14; spacing: 12
                                            Rectangle {
                                                Layout.preferredWidth: 54; Layout.preferredHeight: 54
                                                radius: Tokens.radiusR2; color: Tokens.s3
                                                BotFace {
                                                    anchors.centerIn: parent; size: 44
                                                    state: botTile.liveFace.state || "idle"
                                                    color: botTile.liveFace.colour || Tokens.fg
                                                    bodyName: botTile.liveFace.body || "blob"
                                                }
                                            }
                                            ColumnLayout {
                                                Layout.fillWidth: true; spacing: 4
                                                LabelText { text: botTile.modelData.name; font.pixelSize: 16; font.weight: Font.DemiBold; elide: Text.ElideRight }
                                                Copy { text: (botTile.modelData.kind === "executive" ? "Executive" : "Specialist") + " · " + (Models.botStates[botTile.liveFace.state] || "State unavailable") }
                                                Copy {
                                                    text: Models.name(botTile.brain.provider) + " · " + Models.modelLabel(botTile.brain.model)
                                                    color: botTile.brain.unsupported ? Tokens.amber : Tokens.fg
                                                    elide: Text.ElideRight; wrapMode: Text.NoWrap
                                                }
                                                Copy { text: Models.sourceLabel(botTile.brain); font.pixelSize: 11 }
                                            }
                                            Icon { name: "right"; size: 16; color: Tokens.mut }
                                        }
                                        implicitHeight: botRow.implicitHeight + 28
                                    }
                                }
                            }
                        }

                        Section {
                            heading: "AI providers"
                            subtitle: "See where each provider runs and manage its connection."
                            GridLayout {
                                columns: page.columns; rowSpacing: 10; columnSpacing: 10; Layout.fillWidth: true
                                Repeater {
                                    model: page.providerIds
                                    delegate: SurfaceButton {
                                        id: providerCard
                                        required property string modelData
                                        readonly property var meta: Models.providers[modelData]
                                        readonly property var health: Models.status(modelData, page.snapshot, page.account, page.accountError)
                                        readonly property var catalog: Models.models(page.snapshot, modelData)
                                        readonly property var totals: page.usageFor(modelData)
                                        Accessible.name: "Manage " + Models.name(modelData)
                                        implicitHeight: Math.max(168, providerBody.implicitHeight + 28)
                                        onClicked: { page.providerId = modelData; providerPopup.open(); if (modelData === "chatgpt") page.refreshAccount() }
                                        ColumnLayout {
                                            id: providerBody
                                            anchors.fill: parent; anchors.margins: 14; spacing: 8
                                            RowLayout {
                                                Layout.fillWidth: true; spacing: 9
                                                Rectangle {
                                                    Layout.preferredWidth: 34; Layout.preferredHeight: 34; radius: 10
                                                    color: Tokens.s3
                                                    Icon { anchors.centerIn: parent; name: providerCard.meta[2]; size: 18; color: providerCard.meta[3] }
                                                }
                                                ColumnLayout {
                                                    Layout.fillWidth: true; spacing: 3
                                                    LabelText { text: providerCard.meta[0]; font.pixelSize: 15; font.weight: Font.DemiBold; elide: Text.ElideRight }
                                                    Copy { text: [providerCard.meta[1], Models.location(providerCard.modelData, page.snapshot.host)].filter((v, i, a) => v && a.indexOf(v) === i).join(" · "); font.pixelSize: 11 }
                                                }
                                            }
                                            RowLayout {
                                                spacing: 6
                                                Rectangle {
                                                    width: 7; height: 7; radius: 4
                                                    color: providerCard.health.tone === "good" ? Tokens.green : providerCard.health.tone === "warn" ? Tokens.amber : Tokens.faint
                                                    Behavior on color { ColorAnimation { duration: Theme.reducedMotion ? 0 : Tokens.motionBase } }
                                                }
                                                LabelText { text: providerCard.health.label; font.pixelSize: 12 }
                                            }
                                            Copy {
                                                text: providerCard.catalog.length
                                                      ? providerCard.catalog.length + (providerCard.catalog.length === 1 ? " listed model" : " listed models")
                                                      : "Model catalog unavailable"
                                                font.pixelSize: 12
                                            }
                                            Copy {
                                                font.pixelSize: 12
                                                text: providerCard.totals && (providerCard.totals.reported || providerCard.totals.estimated)
                                                      ? Models.number(providerCard.totals.in_tokens + providerCard.totals.out_tokens) + " tokens in 24h"
                                                      : providerCard.modelData === "chatgpt" && page.chatgptLimits.primary
                                                        ? page.chatgptLimits.primary.usedPercent + "% of usage window used"
                                                        : "No usage data"
                                            }
                                            Item { Layout.fillHeight: true; Layout.minimumHeight: 2 }
                                            RowLayout {
                                                Layout.fillWidth: true
                                                LabelText { text: providerCard.health.tone === "warn" ? "Connect" : "Manage"; font.pixelSize: 12; color: Tokens.fg; Layout.fillWidth: true }
                                                Icon { name: "right"; size: 13; color: Tokens.mut }
                                            }
                                        }
                                    }
                                }
                            }
                            Btn {
                                visible: page.providerIds.length < Models.order.length || page.allProviders
                                variant: "ghost"; icon: page.allProviders ? "x" : "plus"
                                text: page.allProviders ? "Hide unconfigured APIs" : "Show more providers"
                                onClicked: page.allProviders = !page.allProviders
                            }
                        }

                        Section {
                            heading: "Usage and capacity"
                            subtitle: "Live execution capacity and usage over the last 24 hours."
                            GridLayout {
                                Layout.fillWidth: true; columns: page.columns >= 4 ? 4 : 2; columnSpacing: 8; rowSpacing: 8
                                Metric { name: "Active requests"; value: page.admission.running ? Models.number(Models.count(page.running)) : "—"; iconName: "bolt" }
                                Metric {
                                    name: "Open capped slots"
                                    value: Object.keys(page.caps).some(page.known) ? Models.number(Models.available(page.caps, page.running, page.known)) : "—"
                                    iconName: "gauge"
                                }
                                Metric { name: "Queued work"; value: page.queued(); iconName: "stack" }
                                Metric {
                                    name: "Reserved per provider"
                                    value: page.capacity.reserved_interactive === undefined ? "—" : Models.number(page.capacity.reserved_interactive)
                                    iconName: "lock"
                                }
                            }
                            Repeater {
                                model: Object.keys(page.usage.rate_limits || {})
                                delegate: Copy {
                                    required property string modelData
                                    readonly property string time: Models.resetTime(page.resetAt(modelData))
                                    text: Models.name(modelData) + " reported a usage limit" + (time ? " · resets " + time : "")
                                    color: Tokens.amber
                                }
                            }
                            Repeater {
                                model: [page.chatgptLimits.primary, page.chatgptLimits.secondary].filter(Boolean)
                                delegate: UsageBar {
                                    required property var modelData
                                    label: "ChatGPT · " + Models.windowName(modelData.windowDurationMins)
                                    used: typeof modelData.usedPercent === "number" ? modelData.usedPercent : -1
                                    reset: Models.resetTime((modelData.resetsAt || 0) * 1000)
                                }
                            }
                            Copy { visible: (page.usage.rows || []).length === 0 && !page.chatgptLimits.primary; text: "No provider usage has been recorded." }
                        }
                    }

                    ColumnLayout {
                        Layout.fillWidth: true; visible: page.tab === "advanced"; spacing: 14
                        Repeater {
                            model: Models.groups
                            delegate: Disclosure {
                                id: profileGroup
                                required property var modelData
                                title: modelData.title
                                subtitle: modelData.description
                                iconName: modelData.roles.includes("classifier") ? "fingerprint" : "layers"
                                Repeater {
                                    model: profileGroup.modelData.roles
                                    delegate: LineButton {
                                        required property string modelData
                                        readonly property var configured: Models.own(page.snapshot, modelData)
                                        title: Models.roleTitle(modelData, page.bots)
                                        subtitle: configured ? Models.name(configured.provider) + " · " + Models.modelLabel(configured.model) : "App defaults"
                                        onClicked: page.roleEditor(modelData)
                                    }
                                }
                            }
                        }
                        Disclosure {
                            title: "Independent security reviewer"; iconName: "shield"
                            subtitle: "Configure, test and activate the reviewer in Security & Permissions."
                            LineButton { title: "Open Security & Permissions"; subtitle: "One reviewer for every bot"; onClicked: page.openSecurity() }
                        }
                        Disclosure {
                            title: "Worker capacity"; iconName: "sliders"
                            subtitle: "Limit simultaneous work and set per-bot daily token budgets."
                            Repeater {
                                model: Object.keys(page.caps)
                                delegate: RowLayout {
                                    required property string modelData
                                    Layout.fillWidth: true
                                    Copy { text: Models.name(modelData); Layout.fillWidth: true }
                                    CindroSpinBox {
                                        from: 1; to: 12; value: page.caps[modelData]
                                        Accessible.name: "Concurrent requests for " + Models.name(modelData)
                                        onValueModified: bridge.intelCall("capacity.set", { provider_caps: { [modelData]: value }, merge: true })
                                    }
                                }
                            }
                            Repeater {
                                model: page.bots
                                delegate: RowLayout {
                                    required property var modelData
                                    Copy { text: modelData.name + " · daily tokens"; Layout.fillWidth: true }
                                    CindroTextField {
                                        id: budget
                                        Layout.preferredWidth: 104
                                        placeholderText: "Unlimited"
                                        text: ((page.capacity.agent_budgets || {})[modelData.id]) || ""
                                        validator: IntValidator { bottom: 0 }
                                        Accessible.name: modelData.name + " daily token budget"
                                    }
                                    Btn { text: "Apply"; enabledBtn: budget.acceptableInput || budget.text === ""
                                          onClicked: bridge.intelCall("capacity.set", { agent_budgets: { [modelData.id]: Number(budget.text || 0) }, merge: true }) }
                                }
                            }
                        }
                        Disclosure {
                            title: "Interactive reserves"; iconName: "bolt"
                            subtitle: "Keep slots available when you message a bot while background work is running."
                            RowLayout {
                                Copy { text: "Slots reserved per provider"; Layout.fillWidth: true }
                                CindroSpinBox {
                                    from: 0; to: 4; value: page.capacity.reserved_interactive || 0
                                    Accessible.name: "Slots reserved per provider"
                                    onValueModified: bridge.intelCall("capacity.set", { reserved_interactive: value })
                                }
                            }
                        }
                        Disclosure {
                            title: "Provider diagnostics"; iconName: "gauge"
                            subtitle: "Inspect recent usage, connection health and work held by capacity."
                            Repeater {
                                model: Models.order
                                delegate: LineButton {
                                    required property string modelData
                                    title: Models.name(modelData)
                                    subtitle: Models.status(modelData, page.snapshot, page.account, page.accountError).detail
                                    onClicked: { page.providerId = modelData; providerPopup.open() }
                                }
                            }
                            LabelText { text: "Usage by bot"; font.pixelSize: 14; font.weight: Font.DemiBold }
                            Copy { visible: (page.snapshot.by_bot || []).length === 0; text: "No bot usage recorded." }
                            Repeater {
                                model: page.snapshot.by_bot || []
                                delegate: Copy {
                                    required property var modelData
                                    text: Models.roleTitle("agent:" + modelData.agent, page.bots) + " · " + Models.number(modelData.in_tokens + modelData.out_tokens) + " tokens"
                                }
                            }
                            LabelText { text: "Recent deferrals"; font.pixelSize: 14; font.weight: Font.DemiBold }
                            Copy { visible: (page.admission.deferred || []).length === 0; text: "No recent deferrals." }
                            Repeater {
                                model: (page.admission.deferred || []).slice(0, 8)
                                delegate: Copy { required property var modelData; text: (modelData.title || "Work") + " · " + modelData.reason }
                            }
                        }
                    }
                }
            }
        }
    }

    CindroPopup {
        id: providerPopup
        parent: Overlay.overlay
        x: Math.round((parent.width - width) / 2); y: Math.round((parent.height - height) / 2)
        width: Math.max(240, Math.min(490, parent.width - 28))
        height: Math.min(providerForm.implicitHeight + 36, parent.height - 28)
        padding: 18; modal: true; focus: true
        background: Rectangle { color: Tokens.s1; border.color: Tokens.line2; radius: Tokens.radiusR3 }
        Overlay.modal: Rectangle { color: "#b0000000" }
        enter: Transition { NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : Tokens.motionFast } }
        onClosed: apiKey.clear()
        ScrollView {
            anchors.fill: parent
            contentWidth: availableWidth
            clip: true
            ColumnLayout {
                id: providerForm
                width: parent.width
                spacing: 12
                RowLayout {
                    Layout.fillWidth: true
                    LabelText { text: Models.name(page.providerId); font.pixelSize: 22; font.weight: Font.DemiBold; Layout.fillWidth: true }
                    CindroToolButton {
                        id: closeProvider
                        text: "×"; font.pixelSize: 20; palette.buttonText: Tokens.fg
                        Accessible.name: "Close provider"; onClicked: providerPopup.close()
                        background: Rectangle { color: closeProvider.hovered ? Tokens.s3 : Tokens.s2; radius: Tokens.radiusR1 }
                    }
                }
                Copy { text: page.statusHere.label + " · " + Models.location(page.providerId, page.snapshot.host) }
                Copy { visible: !!page.statusHere.detail; text: page.statusHere.detail }
                Copy { visible: !!page.statusHere.device; text: page.statusHere.device || "" }
                Copy {
                    visible: !!page.caps[page.providerId]
                    text: (page.running[page.providerId] || 0) + " of " + page.caps[page.providerId] + " concurrent slots in use"
                }
                LabelText { text: "Models"; font.pixelSize: 15; font.weight: Font.DemiBold }
                Copy {
                    text: Models.models(page.snapshot, page.providerId).map(m => m.id).join("   ·   ") || "No model catalog available."
                }
                Copy {
                    readonly property var row: page.usageFor(page.providerId)
                    visible: !!row
                    text: row ? ((row.reported || row.estimated) ? Models.number(row.in_tokens + row.out_tokens) + " tokens in 24h" : "Token counts unavailable")
                          + " · " + row.reported + " reported, " + row.estimated + " estimated, " + row.unavailable + " unavailable"
                          + (row.cost_est > 0 ? " · estimated $" + row.cost_est.toFixed(2) : "") : ""
                }
                Copy { visible: !!page.resetAt(page.providerId); text: "Reported limit resets " + Models.resetTime(page.resetAt(page.providerId)); color: Tokens.amber }
                Copy {
                    visible: page.providerId === "chatgpt" && !!page.login.userCode
                    text: "Enter this code in your browser: " + (page.login.userCode || "")
                    font.pixelSize: 16; color: Tokens.fg
                }
                Copy {
                    visible: page.providerId === "chatgpt" && !page.account.signed_in
                    text: "Enable device-code sign-in in ChatGPT → Settings → Security."
                }
                Copy {
                    visible: page.providerId === "server_claude" && !!page.claudeLogin.running
                    text: page.claudeLogin.url ? "Open the sign-in page, approve access with your Claude account, then paste the code it shows here."
                                               : "Starting Claude sign-in on Core…"
                }
                RowLayout {
                    Layout.fillWidth: true; spacing: 8
                    visible: page.providerId === "server_claude" && !!page.claudeLogin.awaiting_code
                    CindroTextField {
                        id: claudeCode
                        Layout.fillWidth: true
                        echoMode: TextInput.Password
                        placeholderText: "Code from the Claude sign-in page"
                        Accessible.name: "Claude sign-in code"
                    }
                    Btn {
                        text: "Finish sign-in"; variant: "pri"; enabledBtn: !!claudeCode.text.trim()
                        onClicked: { bridge.intelCall("auth.claude.code", { login_id: page.claudeLogin.login_id, code: claudeCode.text.trim() }); claudeCode.text = "" }
                    }
                }
                Copy { visible: !!page.error; text: page.error; color: Tokens.amber }
                CindroTextField {
                    id: apiKey
                    Layout.fillWidth: true
                    visible: page.providerId.indexOf("api:") === 0
                    echoMode: TextInput.Password
                    placeholderText: "API key"
                    Accessible.name: "API key"
                }
                Flow {
                    Layout.fillWidth: true; spacing: 8
                    Btn {
                        visible: page.providerId === "chatgpt" && page.account.signed_in === false && !page.login.loginId
                        text: page.loginFailed ? "Get a new code" : "Connect ChatGPT"; variant: "pri"
                        onClicked: { page.error = ""; bridge.intelCall("auth.chatgpt.login", { device: true, fresh: page.loginFailed }) }
                    }
                    Btn {
                        visible: page.providerId === "chatgpt" && !!Models.chatgptSignInUrl(page.login)
                        text: "Open sign-in"; variant: "pri"
                        onClicked: { const url = Models.chatgptSignInUrl(page.login); if (url) Qt.openUrlExternally(url) }
                    }
                    Btn {
                        // Cancels the shown code and starts a fresh one.
                        visible: page.providerId === "chatgpt" && !!page.login.loginId
                        text: "Get a new code"
                        onClicked: { page.error = ""; bridge.intelCall("auth.chatgpt.login", { device: true, fresh: true }) }
                    }
                    Btn {
                        visible: page.providerId === "chatgpt" && !!page.login.loginId
                        text: "Cancel"; onClicked: bridge.intelCall("auth.chatgpt.cancel", { login_id: page.login.loginId })
                    }
                    Btn {
                        visible: page.providerId === "chatgpt" && page.account.signed_in === true
                        text: "Sign out"; onClicked: bridge.intelCall("auth.chatgpt.logout", {})
                    }
                    Btn {
                        visible: page.providerId === "server_claude" && !page.claudeLogin.running
                        text: Models.status("server_claude", page.snapshot, page.account, page.accountError).tone === "good" ? "Sign in again" : "Sign in to Claude"; variant: "pri"
                        onClicked: { page.error = ""; bridge.intelCall("auth.claude.login", {}) }
                    }
                    Btn {
                        visible: page.providerId === "server_claude" && !!page.claudeLogin.url
                        text: "Open sign-in"; variant: "pri"
                        onClicked: { if (/^https:\/\//.test(page.claudeLogin.url)) Qt.openUrlExternally(page.claudeLogin.url) }
                    }
                    Btn {
                        visible: page.providerId === "server_claude" && !!page.claudeLogin.running
                        text: "Cancel"; onClicked: bridge.intelCall("auth.claude.cancel", {})
                    }
                    Btn {
                        visible: apiKey.visible
                        text: "Save API key"; variant: "pri"; enabledBtn: !!apiKey.text.trim()
                        onClicked: bridge.saveSettings({ api_keys: { [page.providerId.substring(4)]: apiKey.text.trim() } })
                    }
                    Btn { text: "Check connection"; icon: "refresh"; onClicked: page.refreshAll() }
                }
            }
        }
    }

    component LabelText: Text {
        Layout.fillWidth: true
        color: Tokens.fg; font.family: Tokens.fontSans; font.pixelSize: 13
        textFormat: Text.PlainText
    }
    component Copy: LabelText {
        font.pixelSize: 12
        color: Tokens.mut
        wrapMode: Text.Wrap
    }
    component Section: ColumnLayout {
        id: section
        property string heading
        property string subtitle
        default property alias contents: sectionBody.data
        Layout.fillWidth: true
        spacing: 10
        ColumnLayout {
            Layout.fillWidth: true; spacing: 4
            LabelText { text: section.heading; font.pixelSize: 20; font.weight: Font.DemiBold }
            Copy { text: section.subtitle; visible: !!text }
        }
        ColumnLayout { id: sectionBody; Layout.fillWidth: true; spacing: 8 }
    }
    component SurfaceButton: CindroButton {
        id: button
        Layout.fillWidth: true; Layout.preferredWidth: 1
        hoverEnabled: true
        background: Rectangle {
            radius: Tokens.radiusR2
            color: button.down ? Tokens.s3 : button.hovered ? Tokens.s2 : Tokens.s1
            border.color: button.activeFocus ? Tokens.blue : button.hovered ? Tokens.line2 : Tokens.line
            Behavior on color { ColorAnimation { duration: Theme.reducedMotion ? 0 : Tokens.motionFast } }
            Behavior on border.color { ColorAnimation { duration: Theme.reducedMotion ? 0 : Tokens.motionFast } }
        }
    }
    component Metric: Rectangle {
        id: metric
        property string name
        property string value
        property string iconName
        Layout.fillWidth: true; Layout.preferredWidth: 1
        implicitHeight: metricBody.implicitHeight + 22
        radius: Tokens.radiusR2; color: Tokens.s1; border.color: Tokens.line
        ColumnLayout {
            id: metricBody
            anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top; anchors.margins: 11
            spacing: 6
            Icon { name: metric.iconName; size: 16; color: Tokens.mut }
            LabelText {
                property real animatedValue: Number(metric.value.replace(/[^0-9]/g, ""))
                Behavior on animatedValue { NumberAnimation { duration: Theme.reducedMotion ? 0 : Tokens.motionBase } }
                text: metric.value === "—" ? "—" : Models.number(Math.round(animatedValue))
                font.pixelSize: 23; font.weight: Font.DemiBold
            }
            Copy { text: metric.name }
        }
    }
    component UsageBar: ColumnLayout {
        id: meter
        property string label
        property string reset
        property real used: -1
        Layout.fillWidth: true; spacing: 5
        RowLayout {
            Layout.fillWidth: true
            Copy { text: meter.label }
            LabelText { Layout.fillWidth: false; text: meter.used < 0 ? "Unavailable" : meter.used + "% used" }
        }
        Rectangle {
            visible: meter.used >= 0
            Layout.fillWidth: true; Layout.preferredHeight: 5
            radius: 3; color: Tokens.s3
            Rectangle {
                height: parent.height; width: parent.width * Math.max(0, Math.min(meter.used, 100)) / 100
                radius: parent.radius; color: meter.used >= 90 ? Tokens.amber : Tokens.green
                Behavior on width { NumberAnimation { duration: Theme.reducedMotion ? 0 : Tokens.motionBase } }
            }
        }
        Copy { visible: !!meter.reset; text: "Resets " + meter.reset }
    }
    component LineButton: SurfaceButton {
        id: item
        property string title
        property string subtitle
        Accessible.name: title
        implicitHeight: row.implicitHeight + 18
        RowLayout {
            id: row
            anchors.fill: parent; anchors.margins: 9
            ColumnLayout {
                Layout.fillWidth: true; spacing: 3
                LabelText { text: item.title; font.weight: Font.DemiBold }
                Copy { text: item.subtitle; visible: !!text }
            }
            Icon { name: "right"; size: 14; color: Tokens.mut }
        }
    }
    component Disclosure: Rectangle {
        id: disclosure
        property string title
        property string subtitle
        property string iconName
        property bool expanded: false
        default property alias items: drawer.data
        Layout.fillWidth: true
        implicitHeight: heading.implicitHeight + contentClip.height + (expanded ? 8 : 0)
        color: Tokens.s1; radius: Tokens.radiusR2; border.color: Tokens.line
        SurfaceButton {
            id: heading
            anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
            implicitHeight: disclosureHead.implicitHeight + 24
            Accessible.name: (disclosure.expanded ? "Collapse " : "Expand ") + disclosure.title
            onClicked: disclosure.expanded = !disclosure.expanded
            RowLayout {
                id: disclosureHead
                anchors.fill: parent; anchors.margins: 12
                Icon { name: disclosure.iconName; size: 17; color: Tokens.mut }
                ColumnLayout {
                    Layout.fillWidth: true; spacing: 3
                    LabelText { text: disclosure.title; font.pixelSize: 15; font.weight: Font.DemiBold }
                    Copy { text: disclosure.subtitle }
                }
                Icon {
                    name: "down"; size: 16; color: Tokens.mut
                    rotation: disclosure.expanded ? 180 : 0
                    Behavior on rotation { NumberAnimation { duration: Theme.reducedMotion ? 0 : Tokens.motionFast } }
                }
            }
        }
        Item {
            id: contentClip
            anchors.left: parent.left; anchors.right: parent.right; anchors.top: heading.bottom; anchors.margins: 8; anchors.topMargin: 0
            height: disclosure.expanded ? drawer.implicitHeight : 0
            visible: height > 0
            enabled: disclosure.expanded
            clip: true
            Behavior on height { NumberAnimation { duration: Theme.reducedMotion ? 0 : Tokens.motionFast; easing.type: Easing.OutCubic } }
            ColumnLayout { id: drawer; width: parent.width; spacing: 7 }
        }
    }
}
