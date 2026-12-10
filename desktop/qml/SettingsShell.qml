import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 / E18.11: Grok-style Settings, the prototype LSettings. One black list of
// plain rows (icon, title, one-line description); each opens a focused panel.
// Settings links to existing feature pages and provides dedicated panels for
// preferences that belong to the current Core.
Item {
    id: set
    property string cur: "appearance"
    property string pendingProvider: ""
    property string securityTarget: ""
    property bool returnToReviewer: false
    property var reviewerDraft: ({})
    property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected

    readonly property var sets: [
        ["appearance", "sliders", "Appearance", "Theme, text size and animation"],
        ["connections", "link", "Connections", "Accounts and companion access"],
        ["bots", "spark", "Bot Studio", "Looks and personalities"],
        ["models", "brain", "Models", "Who thinks with what, where"],
        ["permissions", "shield", "Security & Permissions", "Approval modes, rules, access and activity"],
        ["devices", "wifi", "Devices", "Server, laptop, phone over Tailscale"],
        ["desktops", "desk", "Bot desktops", "Own desktop per bot, caps, profiles"],
        ["files", "folder", "Files & sync", "Folders each bot can use"],
        ["computer", "laptop", "This computer", "What bots may use here"],
        ["memory", "book", "Memory", "What your bots remember"],
        ["skills", "layers", "Skill Studio", "Shared with Claude Code"],
        ["mcp", "grid", "Tools & MCP", "One gateway for every bot"],
        ["usage", "gauge", "Usage", "Limits, budgets, reserves"],
        ["modes", "moon", "Focus & quiet hours", "Notification timing and personal schedules"],
        ["automations", "flow", "Automations", "Triggers, rules, workflows"],
        ["phone", "phone", "Phone tools", "What the phone lets bots do"],
        ["backups", "backup", "Backups & recovery", "Find saved file copies on your Core"],
        ["server", "server", "Server setup", "The cindro-core VM"]
    ]
    // E18.15: pages the server declares in ui.manifest that the desktop has no
    // hand-built page for show up here and render through ManifestPage.
    readonly property var desktopPages: ["home", "chat", "voice", "computer", "browser", "canvas", "widgets", "phone", "sessions",
                                         "memory", "memorygraph", "skills", "agents", "schedules", "activity", "mcp", "plugins",
                                         "outpost", "policy", "brains", "settings", "replay", "tasks", "inbox", "plans", "files"]
    readonly property var manifestPages: ((bridge.uiManifest || {}).pages || []).filter(function (pg) {
        return pg.kind !== "bespoke" && desktopPages.indexOf(pg.id) < 0
    })
    function manifestPage(id) { for (var i = 0; i < manifestPages.length; i++) if ("m:" + manifestPages[i].id === id) return manifestPages[i]; return null }
    function meta(id) {
        for (var i = 0; i < sets.length; i++) if (sets[i][0] === id) return sets[i]
        var mp = manifestPage(id)
        if (mp) return [id, "grid", mp.title || mp.id, mp.source === "custom" ? "A custom page from the server" : "From the server’s manifest"]
        return sets[0]
    }
    function applyTarget() {
        if (!paneLoader.item) return;
        if (cur === "models" && pendingProvider && paneLoader.item.openProvider) {
            paneLoader.item.openProvider(pendingProvider);
            pendingProvider = "";
        } else if (cur === "permissions") {
            if (securityTarget === "reviewer") paneLoader.item.openReviewer();
            else if (securityTarget === "approval-methods") paneLoader.item.openApprovalMethods();
            else if (securityTarget === "pair-phone") paneLoader.item.openPairPhone();
            securityTarget = "";
            reviewerDraft = ({});
        }
    }
    function openReviewerProvider(provider, draft) {
        reviewerDraft = draft || ({});
        returnToReviewer = true;
        open("models/" + encodeURIComponent(provider));
    }
    function open(id) {
        if (id.indexOf("models/") === 0) { pendingProvider = decodeURIComponent(id.substring(7)); id = "models"; }
        if (id.indexOf("permissions/") === 0) { securityTarget = id.substring(12); id = "permissions"; }
        if (id === "security") id = "permissions";
        if (id !== cur) { cur = id; paneT.t = 0; paneIn.restart(); }
        else Qt.callLater(applyTarget);
    }
    function revealControl(viewport, control) {
        const top = control.mapToItem(viewport.contentItem, 0, 0).y
        if (top < viewport.contentY)
            viewport.contentY = top
        else if (top + control.height > viewport.contentY + viewport.height)
            viewport.contentY = top + control.height - viewport.height
    }
    Component.onCompleted: {
        var a = Qt.application.arguments, i = a.indexOf("--settings")
        if (i >= 0 && i + 1 < a.length) cur = a[i + 1] === "security" ? "permissions" : a[i + 1]
        if (bridge.connected && !(bridge.uiManifest || {}).pages) bridge.loadUiManifest()
    }

    readonly property bool narrow: width < 620

    component SectionButton: AbstractButton {
        id: sectionButton
        required property string title
        required property string summary
        required property string glyph
        required property bool current
        required property Flickable viewport
        implicitHeight: 52
        leftPadding: 12
        rightPadding: 12
        topPadding: 0
        bottomPadding: 0
        hoverEnabled: true
        focusPolicy: Qt.StrongFocus
        Accessible.name: title
        Accessible.description: summary
        Accessible.checkable: true
        Accessible.checked: current
        Keys.onReturnPressed: clicked()
        onActiveFocusChanged: if (activeFocus) set.revealControl(viewport, sectionButton)
        HoverHandler { cursorShape: Qt.PointingHandCursor }
        background: Rectangle {
            radius: 12
            color: sectionButton.current ? Tokens.s3 : sectionButton.hovered ? Tokens.s2 : "transparent"
            border.width: sectionButton.activeFocus ? 1 : 0
            border.color: Tokens.blue
            Behavior on color { ColorAnimation { duration: Theme.animatedDuration(150) } }
        }
        contentItem: RowLayout {
            spacing: 12
            Rectangle {
                Layout.preferredWidth: 30
                Layout.preferredHeight: 30
                radius: 9
                color: Tokens.s2
                border.width: 1
                border.color: Tokens.line
                Icon { anchors.centerIn: parent; name: sectionButton.glyph; size: 15; color: Tokens.mut }
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 1
                Text {
                    Layout.fillWidth: true
                    text: sectionButton.title
                    color: Tokens.fg
                    elide: Text.ElideRight
                    font.family: Theme.fontSans
                    font.pixelSize: 13
                    font.weight: Font.Medium
                }
                Text {
                    Layout.fillWidth: true
                    text: sectionButton.summary
                    color: Tokens.faint
                    elide: Text.ElideRight
                    font.family: Theme.fontSans
                    font.pixelSize: 12
                }
            }
        }
    }

    ModelChoice {
        id: compactSettings
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.margins: 12
        visible: set.narrow
        label: qsTr("Settings section")
        key: set.cur
        options: set.sets.map(row => ({key: row[0], label: row[2]})).concat(
            set.manifestPages.map(page => ({key: "m:" + page.id, label: page.title})))
        onPicked: value => set.open(value)
    }

    RowLayout {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: set.narrow ? compactSettings.bottom : parent.top
        anchors.bottom: parent.bottom
        spacing: 0

        // ---- .set-list ----
        Rectangle {
            visible: !set.narrow
            Layout.preferredWidth: Math.max(150, Math.min(260, set.width * 0.3))
            Layout.fillHeight: true
            color: Tokens.bg
            Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Tokens.line }
            Flickable {
                id: sectionList
                anchors.fill: parent
                anchors.rightMargin: 1
                contentHeight: list.implicitHeight + 36
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                ColumnLayout {
                    id: list
                    x: 10; y: 18
                    width: parent.width - 20
                    spacing: 0
                    Text { Layout.leftMargin: 12; Layout.bottomMargin: 14; Layout.topMargin: 4; text: "Settings"; color: Tokens.fg
                           font.family: Theme.fontSans; font.pixelSize: 20; font.weight: Font.DemiBold; font.letterSpacing: -0.4 }
                    Repeater {
                        model: set.sets
                        delegate: SectionButton {
                            required property var modelData
                            Layout.fillWidth: true
                            title: modelData[2]
                            summary: modelData[3]
                            glyph: modelData[1]
                            current: set.cur === modelData[0]
                            viewport: sectionList
                            onClicked: set.open(modelData[0])
                        }
                    }
                    Text { visible: set.manifestPages.length > 0; Layout.leftMargin: 12; Layout.topMargin: 16; Layout.bottomMargin: 6
                           text: qsTr("ADDITIONAL PAGES"); color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.weight: Font.Medium; font.letterSpacing: 0.8 }
                    Repeater {
                        model: set.manifestPages
                        delegate: SectionButton {
                            required property var modelData
                            Layout.fillWidth: true
                            title: modelData.title || modelData.id
                            summary: modelData.source === "custom" ? qsTr("Custom page") : qsTr("Added by your server")
                            glyph: "grid"
                            current: set.cur === "m:" + modelData.id
                            viewport: sectionList
                            onClicked: set.open("m:" + modelData.id)
                        }
                    }
                }
            }
        }

        // ---- .set-pane ----
        Item {
            id: paneT
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            property real t: 1
            opacity: t
            transform: Translate { y: (1 - paneT.t) * 10 }
            NumberAnimation { id: paneIn; target: paneT; property: "t"; to: 1; duration: Theme.animatedDuration(210)
                              easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }

            // header — only for native panels; hosted pages bring their own
            readonly property bool hosted: ["models", "usage", "permissions", "devices", "memory", "skills", "mcp", "automations", "phone", "server"].indexOf(set.cur) >= 0
            ColumnLayout {
                id: head
                visible: !paneT.hosted
                height: visible ? implicitHeight : 0
                x: set.narrow ? 14 : 32; y: paneT.hosted ? 0 : 20
                width: Math.min(780, parent.width - 2 * x)
                spacing: 2
                Text { text: set.meta(set.cur)[2]; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 24
                       font.weight: Font.DemiBold; font.letterSpacing: -0.6 }
                Text { text: set.meta(set.cur)[3]; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13 }
            }
            Loader {
                id: paneLoader
                onLoaded: set.applyTarget()
                anchors.top: head.bottom
                anchors.topMargin: paneT.hosted ? 0 : 16
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                sourceComponent: {
                    switch (set.cur) {
                    case "appearance": return appearanceComp
                    case "connections": return connectedAccountsComp
                    case "bots": return botStudioComp
                    case "desktops": return desktopsComp
                    case "models":
                    case "usage": return brainsPage
                    case "permissions": return policyPage
                    case "devices": return outpostPage
                    case "memory": return memoryPage
                    case "skills": return skillsPage
                    case "mcp": return mcpPage
                    case "automations": return schedulesPage
                    case "modes": return modesComp
                    case "security": return policyPage
                    case "backups": return backupsComp
                    case "phone": return phonePage
                    case "server": return serverPage
                    case "files": return filesComp
                    case "computer": return computerComp
                    default: return set.cur.indexOf("m:") === 0 ? manifestComp : appearanceComp
                    }
                }
            }
        }
    }

    // ---- shared bits: the prototype .opt row ----
    component Opt: Rectangle {
        default property alias control: slot.data
        property string title: ""
        property string desc: ""
        Layout.fillWidth: true
        implicitHeight: Math.max(64, optBody.implicitHeight + 20)
        color: "transparent"
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Tokens.line }
        GridLayout {
            id: optBody
            anchors.fill: parent
            anchors.topMargin: 8
            anchors.bottomMargin: 8
            columns: width < 435 ? 1 : 2
            rowSpacing: 6
            columnSpacing: 14
            ColumnLayout {
                id: optCol
                Layout.fillWidth: true; spacing: 3
                Text { text: title; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.Medium }
                Text { Layout.fillWidth: true; visible: desc.length > 0; text: desc; color: Tokens.faint; wrapMode: Text.Wrap
                       font.family: Theme.fontSans; font.pixelSize: 12; lineHeight: 1.35 }
            }
            Item { id: slot; implicitWidth: childrenRect.width; implicitHeight: childrenRect.height }
        }
    }
    component Toggle: CindroSwitch {
        id: toggle
        property bool on: false
        property string label: ""
        checked: on
        Accessible.name: label
        padding: 0
        implicitWidth: 44
        implicitHeight: 30
        indicator: Rectangle {
            x: 0; y: (toggle.height - height) / 2
            width: 44; height: 26; radius: 13
            color: toggle.checked ? Tokens.accent : Tokens.s4
            border.color: toggle.activeFocus ? Tokens.blue : Tokens.line2
            Behavior on color { ColorAnimation { duration: Theme.animatedDuration(160) } }
            Rectangle {
                width: 18; height: 18; radius: 9; y: 4
                x: toggle.checked ? 22 : 4
                color: toggle.checked ? Theme.inkOnAccent : Tokens.mut
                Behavior on x { NumberAnimation { duration: Theme.animatedDuration(170); easing.type: Easing.OutCubic } }
            }
        }
    }

    Component {
        id: connectedAccountsComp
        ScrollView {
            clip: true
            contentWidth: availableWidth
            ColumnLayout {
                width: Math.max(0, Math.min(780, parent.width - 48))
                x: 24
                ConnectionsCard { Layout.fillWidth: true }
            }
        }
    }

    // ---- Appearance (ui.prefs, synced to every device) ----
    Component {
        id: appearanceComp
        Flickable {
            id: appearance
            contentHeight: apCol.implicitHeight + 40
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            readonly property var prefs: bridge.uiPrefs || ({})
            readonly property bool dirty: Object.keys(Tokens.preview).length > 0
            function change(key, value) {
                Tokens.preview = Object.assign({}, Tokens.preview, {[key]: value})
            }
            Component.onDestruction: Tokens.preview = ({})
            onVisibleChanged: if (!visible) Tokens.preview = ({})
            ColumnLayout {
                id: apCol
                x: set.narrow ? 14 : 32
                width: Math.min(780, parent.width - 2 * x)
                spacing: 0
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    Btn {
                        text: qsTr("Save appearance")
                        variant: "pri"
                        enabledBtn: appearance.dirty && bridge.connected
                        onClicked: {
                            bridge.setUiPrefs(Tokens.preview)
                            Tokens.preview = ({})
                        }
                    }
                    Btn {
                        text: qsTr("Discard preview")
                        variant: "ghost"
                        enabledBtn: appearance.dirty
                        onClicked: Tokens.preview = ({})
                    }
                }
                Flow {
                    Layout.fillWidth: true
                    Layout.topMargin: 10
                    spacing: 8
                    Repeater {
                        model: [
                            [qsTr("Obsidian"), "dark", ""],
                            [qsTr("Dawn"), "light", "#315da8"],
                            [qsTr("Deep sea"), "dark", "#70d5ad"]
                        ]
                        delegate: Btn {
                            required property var modelData
                            text: modelData[0]
                            onClicked: Tokens.preview = Object.assign({}, Tokens.preview,
                                {theme: modelData[1], accent: modelData[2]})
                        }
                    }
                }
                Opt {
                    title: qsTr("Theme")
                    desc: qsTr("Use a light or dark palette, or follow this computer.")
                    Seg {
                        small: true
                        options: [["light", qsTr("Light")], ["dark", qsTr("Dark")], ["system", qsTr("System")]]
                        value: Theme.preference("theme", "dark")
                        onPicked: value => appearance.change("theme", value)
                    }
                }
                ColorSwatches {
                    Layout.fillWidth: true
                    Layout.topMargin: 12
                    Layout.bottomMargin: 8
                    title: qsTr("Accent color")
                    allowDefault: true
                    value: Theme.preference("accent", "")
                    onControlFocused: control => set.revealControl(appearance, control)
                    onPicked: value => appearance.change("accent", value)
                }
                Opt {
                    title: qsTr("Layout spacing")
                    Seg {
                        small: true
                        options: [["compact", qsTr("Compact")], ["comfortable", qsTr("Standard")], ["spacious", qsTr("Roomy")]]
                        value: Theme.preference("density", "comfortable")
                        onPicked: value => appearance.change("density", value)
                    }
                }
                Opt {
                    title: qsTr("Chat text size")
                    desc: qsTr("Preview the text size here before saving.")
                    RowLayout {
                        CindroSlider {
                            from: 85; to: 140; stepSize: 5
                            value: Theme.preference("chat_scale", 100)
                            implicitWidth: 112
                            Accessible.name: qsTr("Chat text size")
                            onMoved: appearance.change("chat_scale", value)
                        }
                        Text {
                            text: qsTr("%1%").arg(Theme.preference("chat_scale", 100))
                            color: Tokens.fg
                            font.family: Theme.fontSans
                            font.pixelSize: Math.round(13 * Theme.chatScale)
                        }
                    }
                }
                Opt {
                    title: qsTr("Animation intensity")
                    desc: qsTr("Set the duration of interface motion.")
                    RowLayout {
                        CindroSlider {
                            from: 50; to: 100; stepSize: 10
                            value: Theme.preference("animation_intensity", 100)
                            implicitWidth: 112
                            Accessible.name: qsTr("Animation intensity")
                            enabled: !Theme.reducedMotion
                            onMoved: appearance.change("animation_intensity", value)
                        }
                        Text { text: qsTr("%1%").arg(Theme.preference("animation_intensity", 100)); color: Tokens.fg }
                    }
                }
                Opt {
                    title: qsTr("Ambient effects")
                    desc: qsTr("Add a quiet accent to the edges of your workspace.")
                    Toggle { label: qsTr("Ambient effects"); on: Theme.ambient; onToggled: appearance.change("ambient", checked) }
                }
                Opt {
                    title: "Detail level"
                    desc: "Simple shows faces and plain updates. Detailed adds tool calls, workers, policy decisions and logs. Approvals and failures always show. Saved for you on every device."
                    Seg { small: true; options: [["simple", "Simple"], ["detailed", "Detailed"]]; value: (bridge.uiPrefs || {}).detail || "simple"
                          onPicked: function (v) { bridge.setUiPrefs({ "detail": v }) } }
                }
                Opt {
                    title: "Start-up animation"
                    desc: "Black screen, the bot wakes up, the team checks in."
                    Toggle { label: qsTr("Start-up animation"); on: (bridge.uiPrefs || {}).boot !== false; onToggled: bridge.setUiPrefs({"boot": checked}) }
                }
                Opt {
                    title: "Faces follow your pointer"
                    desc: "Desktop only."
                    Toggle { label: qsTr("Faces follow your pointer"); on: (bridge.uiPrefs || {}).track !== false; onToggled: bridge.setUiPrefs({"track": checked}) }
                }
                Opt {
                    title: "Motion"
                    desc: "Reduced keeps state changes but drops idle animation."
                    Seg { small: true; options: [["full", "Full"], ["reduced", "Reduced"]]; value: Theme.preference("motion", "full")
                          onPicked: value => appearance.change("motion", value) }
                }
                Opt {
                    title: "Replay start-up"
                    desc: "See the wake-up sequence again."
                    Btn { small: true; text: "Replay"; onClicked: Theme.bootReplays++ }
                }
                // E21.07: both idempotent — re-running never duplicates bots, schedules or pairings
                Opt {
                    title: "Executive setup"
                    desc: "Continue configuring Cindro in your executive conversation."
                    Btn { small: true; text: "Open"; onClicked: Theme.onboardingReplays++ }
                }
                Opt {
                    title: "Run server setup again"
                    desc: "The connection and server checks from the first launch."
                    Btn { small: true; text: "Start"; onClicked: Theme.connectReplays++ }
                }
                Opt {
                    title: "Connect this computer to a server"
                    desc: "Find cindro-core on your tailnet, pair, and choose what bots may use here."
                    Btn { small: true; text: "Start"; onClicked: Theme.connectReplays++ }
                }
            }
        }
    }

    // ---- Bot Studio (bots.identity.set) ----
    Component {
        id: botStudioComp
        Flickable {
            id: bs
            contentHeight: bsCol.implicitHeight + 40
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            property var bots: set.demo ? [
                { id: "exec", identity: { name: "Cindro", body: "blob", colour: "#f4f4f5", personality: "Calm & direct" } },
                { id: "forge", identity: { name: "Forge", body: "cloud", colour: "#ff9f1c", personality: "Dry & funny" } },
                { id: "sage", identity: { name: "Sage", body: "circle", colour: "#3b82f6", personality: "Warm & encouraging" } },
                { id: "ledger", identity: { name: "Ledger", body: "drop", colour: "#2dd4bf", personality: "Strict coach" } }] : []
            property string sel: bots.length ? bots[0].id : ""
            property bool newOpen: false
            property bool creating: false
            property string createError: ""
            function createBot() {
                var name = newBotName.text.trim()
                if (!name.length || creating) return
                creating = true; createError = ""
                bridge.teamCall("bots.hire", { "bot": { "name": name, "stage": "inherit",
                    "identity": { "name": name, "personality": newBotPersonality.text.trim(), "body": "blob" } } })
            }
            readonly property var b: { for (var i = 0; i < bots.length; i++) if (bots[i].id === sel) return bots[i].identity || {}; return {} }
            function setId(patch) {
                // optimistic locally, then the server (which broadcasts bots.changed)
                var copy = bots.slice()
                for (var i = 0; i < copy.length; i++) if (copy[i].id === sel) {
                    var id = Object.assign({}, copy[i].identity || {}, patch)
                    copy[i] = Object.assign({}, copy[i], { identity: id })
                }
                bots = copy
                if (bridge.connected) bridge.teamCall("bots.identity.set", { "id": sel, "identity": patch })
            }
            Component.onCompleted: if (bridge.connected) bridge.teamCall("bots.list", {})
            Connections {
                target: bridge
                function onTeamResult(method, result, error) {
                    if (!error && method === "bots.list") {
                        bs.bots = (result.bots || []).filter(function (x) { return x.kind !== "worker" })
                        if (!bs.sel.length && bs.bots.length) bs.sel = bs.bots[0].id
                    } else if (method === "bots.hire") {
                        bs.creating = false
                        bs.createError = error ? (error.message || error) : ""
                        if (!error && result.bot && result.bot.id) {
                            bs.sel = result.bot.id
                            bs.newOpen = false
                            newBotName.text = ""; newBotPersonality.text = ""
                        }
                        bridge.teamCall("bots.list", {})
                    }
                }
                function onTeamChanged() { bridge.teamCall("bots.list", {}) }
            }
            ColumnLayout {
                id: bsCol
                x: set.narrow ? 14 : 32
                width: Math.min(780, parent.width - 2 * x)
                spacing: 16
                Text { visible: bs.bots.length === 0; text: bridge.connected ? "Loading your team…" : "Bot Studio needs cindro-core. It isn’t reachable right now."
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                Flow {
                    Layout.fillWidth: true; spacing: 8
                    Repeater {
                        model: bs.bots
                        delegate: AbstractButton {
                            id: companionButton
                            required property var modelData
                            readonly property var identity: modelData.identity || ({})
                            readonly property bool current: bs.sel === modelData.id
                            width: 56
                            height: 56
                            hoverEnabled: true
                            focusPolicy: Qt.StrongFocus
                            Accessible.name: identity.name || qsTr("Companion")
                            Accessible.checkable: true
                            Accessible.checked: current
                            Keys.onReturnPressed: clicked()
                            onClicked: bs.sel = modelData.id
                            HoverHandler { cursorShape: Qt.PointingHandCursor }
                            background: Rectangle {
                                radius: 14
                                color: companionButton.current ? Tokens.s3 : companionButton.hovered ? Tokens.s2 : "transparent"
                                border.width: companionButton.current || companionButton.activeFocus ? 1 : 0
                                border.color: companionButton.activeFocus ? Tokens.blue : Tokens.line2
                            }
                            BotFace {
                                anchors.centerIn: parent
                                size: 40
                                bodyName: companionButton.identity.body || "blob"
                                color: companionButton.identity.colour || "#f4f4f5"
                                still: true
                                reducedMotion: true
                                Accessible.ignored: true
                            }
                        }
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    visible: bridge.connected && !bs.newOpen
                    Btn { text: qsTr("New bot"); icon: "plus"; variant: "pri"; onClicked: { bs.newOpen = true; newBotName.forceActiveFocus() } }
                    Item { Layout.fillWidth: true }
                }
                Rectangle {
                    visible: bs.newOpen
                    Layout.fillWidth: true
                    implicitHeight: newBotCol.implicitHeight + 36
                    radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                    ColumnLayout {
                        id: newBotCol
                        x: 18; y: 18; width: parent.width - 36
                        spacing: 10
                        Text { text: qsTr("New bot"); color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; font.weight: Font.DemiBold }
                        Text { text: qsTr("It starts with your current permissions. Pick its model in Models and its look below once it exists.")
                               color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.WordWrap; Layout.fillWidth: true }
                        CindroTextField {
                            id: newBotName
                            Layout.fillWidth: true
                            placeholderText: qsTr("Name")
                            Accessible.name: qsTr("New bot name")
                            color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14
                            background: Rectangle { radius: 10; color: Tokens.s2; border.color: newBotName.activeFocus ? Tokens.blue : Tokens.line2 }
                            onAccepted: bs.createBot()
                        }
                        CindroTextField {
                            id: newBotPersonality
                            Layout.fillWidth: true
                            placeholderText: qsTr("What it is for or how it talks (optional)")
                            Accessible.name: qsTr("New bot personality")
                            color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14
                            background: Rectangle { radius: 10; color: Tokens.s2; border.color: newBotPersonality.activeFocus ? Tokens.blue : Tokens.line2 }
                            onAccepted: bs.createBot()
                        }
                        Text { visible: bs.createError.length > 0; text: bs.createError; color: Tokens.amber
                               font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.WordWrap; Layout.fillWidth: true }
                        RowLayout {
                            Btn { text: bs.creating ? qsTr("Creating…") : qsTr("Create bot"); variant: "pri"
                                  enabledBtn: newBotName.text.trim().length > 0 && !bs.creating; onClicked: bs.createBot() }
                            Btn { text: qsTr("Cancel"); variant: "ghost"; onClicked: { bs.newOpen = false; bs.createError = "" } }
                        }
                    }
                }
                Rectangle {
                    visible: bs.bots.length > 0
                    Layout.fillWidth: true
                    implicitHeight: card.implicitHeight + 36
                    radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                    ColumnLayout {
                        id: card
                        x: 18; y: 18; width: parent.width - 36
                        spacing: 16
                        CindroTextField {
                            id: companionName
                            Layout.fillWidth: true
                            text: bs.b.name || ""
                            Accessible.name: qsTr("Companion name")
                            color: Tokens.fg
                            font.family: Theme.fontSans
                            font.pixelSize: 15
                            background: Rectangle { radius: 10; color: Tokens.s2; border.color: companionName.activeFocus ? Tokens.blue : Tokens.line2 }
                            onEditingFinished: if (text.trim().length && text.trim() !== bs.b.name) bs.setId({name: text.trim()})
                        }
                        BotAppearance {
                            viewport: bs
                            Layout.fillWidth: true
                            name: bs.b.name || ""
                            body: bs.b.body || "blob"
                            colour: bs.b.colour || "#f4f4f5"
                            personality: bs.b.personality || ""
                            onEdited: (key, value) => bs.setId({[key]: value})
                        }
                        // E21.09: the bot's folder on this laptop, synced both ways with its server workspace
                        Text { text: "FOLDER ON THIS LAPTOP"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.letterSpacing: 0.8 }
                        BotFolderRow { Layout.fillWidth: true; botId: bs.sel; botName: bs.b.name || "Bot" }
                    }
                }
            }
        }
    }

    // ---- Bot desktops: every bot's own computer, live (E18.04 slots) ----
    Component {
        id: desktopsComp
        Flickable {
            id: dk
            contentHeight: dkCol.implicitHeight + 40
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            property var bots: set.demo ? [
                { id: "exec", identity: { name: "Cindro", body: "blob", colour: "#f4f4f5" } },
                { id: "forge", identity: { name: "Forge", body: "cloud", colour: "#ff9f1c" } },
                { id: "sage", identity: { name: "Sage", body: "circle", colour: "#3b82f6" } }] : []
            property var budget: ({})
            property var usage: ({})
            property string budgetError: ""
            property bool savingBudget: false
            property bool loadingBudget: false

            function refresh() {
                if (!bridge.connected)
                    return
                loadingBudget = true
                budgetError = ""
                bridge.teamCall("bots.list", {})
                bridge.desktopBudgetCall("desktop.budget.get", {})
                bridge.desktopBudgetCall("desktop.list", {})
            }

            function usageLabel(botId) {
                const row = usage[botId]
                if (!row || !row.budget_enforced)
                    return ""
                const ram = row.memory_bytes === undefined ? "RAM unavailable"
                    : (row.memory_bytes / 1073741824).toFixed(2) + " GiB"
                const cpu = row.cpu_percent === undefined ? "" : " · " + Math.round(row.cpu_percent) + "% CPU"
                return ram + cpu
            }

            Component.onCompleted: refresh()
            Timer {
                interval: 3000
                repeat: true
                running: dk.visible && bridge.connected
                onTriggered: bridge.desktopBudgetCall("desktop.list", {})
            }
            Connections {
                target: bridge
                function onConnectedChanged() {
                    if (bridge.connected) {
                        dk.refresh()
                    } else {
                        dk.bots = []
                        dk.budget = ({})
                        dk.usage = ({})
                        dk.budgetError = ""
                        dk.savingBudget = false
                        dk.loadingBudget = false
                    }
                }
                function onTeamResult(method, result, error) {
                    if (bridge.connected && !error && method === "bots.list")
                        dk.bots = (result.bots || []).filter(function (x) { return x.kind !== "worker" })
                }
                function onDesktopBudgetResult(method, result, error) {
                    if (!bridge.connected) return
                    if (method === "desktop.list") {
                        if (error) return
                        const map = ({})
                        for (const row of result.desktops || [])
                            if (row.bot_id) map[row.bot_id] = row
                        dk.usage = map
                        return
                    }
                    dk.savingBudget = false
                    dk.loadingBudget = false
                    dk.budgetError = error
                    if (!error) {
                        dk.budget = result
                        cpuBudget.value = result.cpu_percent
                        memBudget.value = result.memory_mib
                        activeBudget.value = result.active_cap
                    }
                }
            }
            ColumnLayout {
                id: dkCol
                x: set.narrow ? 14 : 32
                width: Math.min(780, parent.width - 2 * x)
                spacing: 14
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                       text: qsTr("Each bot has its own desktop on Cindro Core. Open the bot’s Computer view to watch it full size.") }
                Text {
                    Layout.fillWidth: true
                    visible: bridge.connected && (dk.loadingBudget || dk.budget.enforced === false)
                    text: dk.loadingBudget ? qsTr("Loading desktop limits…") : qsTr("This Core does not enforce desktop limits.")
                    wrapMode: Text.Wrap
                    color: Tokens.faint
                    font.family: Theme.fontSans
                }
                RowLayout {
                    Layout.fillWidth: true
                    visible: dk.budget.enforced === true
                    Text {
                        Layout.fillWidth: true
                        text: qsTr("Maximum active desktops")
                        wrapMode: Text.Wrap
                        color: Tokens.fg
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                    }
                    CindroSpinBox {
                        id: activeBudget; from: 1; to: 3; stepSize: 1; editable: true
                        enabled: !dk.savingBudget
                        Accessible.name: qsTr("Maximum active desktops")
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    visible: dk.budget.enforced === true
                    Text {
                        Layout.fillWidth: true
                        text: qsTr("CPU budget per desktop (%)")
                        wrapMode: Text.Wrap
                        color: Tokens.fg
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                    }
                    CindroSpinBox {
                        id: cpuBudget
                        from: 25; to: 100; stepSize: 5; editable: true
                        enabled: !dk.savingBudget
                        Accessible.name: qsTr("CPU budget per desktop, percent")
                        onActiveFocusChanged: if (activeFocus) set.revealControl(dk, cpuBudget)
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    visible: dk.budget.enforced === true
                    Text {
                        Layout.fillWidth: true
                        text: qsTr("Memory budget per desktop (MiB)")
                        wrapMode: Text.Wrap
                        color: Tokens.fg
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                    }
                    CindroSpinBox {
                        id: memBudget
                        from: 512; to: 4096; stepSize: 128; editable: true
                        enabled: !dk.savingBudget
                        Accessible.name: qsTr("Memory budget per desktop, mebibytes")
                        onActiveFocusChanged: if (activeFocus) set.revealControl(dk, memBudget)
                    }
                }
                CindroButton {
                    id: saveBudget
                    Layout.alignment: Qt.AlignRight
                    visible: dk.budget.enforced === true
                    highlighted: true
                    text: dk.savingBudget ? qsTr("Saving…") : qsTr("Save limits")
                    enabled: !dk.savingBudget && bridge.connected &&
                        (cpuBudget.value !== dk.budget.cpu_percent || memBudget.value !== dk.budget.memory_mib || activeBudget.value !== dk.budget.active_cap)
                    onActiveFocusChanged: if (activeFocus) set.revealControl(dk, saveBudget)
                    onClicked: {
                        dk.budgetError = ""
                        dk.savingBudget = true
                        bridge.desktopBudgetCall("desktop.budget.set",
                            { cpu_percent: cpuBudget.value, memory_mib: memBudget.value, active_cap: activeBudget.value })
                    }
                }
                Text {
                    Layout.fillWidth: true
                    visible: dk.budgetError !== ""
                    text: Theme.detailedChat ? dk.budgetError : dk.budget.enforced === true
                        ? qsTr("Couldn’t save the desktop limits. Try again.")
                        : qsTr("Couldn’t load the desktop limits. Try again.")
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                    color: Tokens.faint
                    font.family: Theme.fontSans
                }
                CindroButton {
                    visible: dk.budgetError !== "" && dk.budget.enforced !== true
                    text: qsTr("Reload limits")
                    onClicked: dk.refresh()
                }
                Text { visible: dk.bots.length === 0; text: bridge.connected ? "Loading your team…" : "cindro-core isn’t reachable, so no desktops can stream."
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                GridLayout {
                    Layout.fillWidth: true
                    columns: Math.max(1, Math.floor(dkCol.width / 250))
                    columnSpacing: 12; rowSpacing: 12
                    Repeater {
                        model: dk.bots
                        delegate: Rectangle {
                            required property var modelData
                            readonly property var idn: modelData.identity || {}
                            Layout.fillWidth: true
                            implicitHeight: 186
                            radius: 16; color: Tokens.s1; border.width: 1; border.color: dkMa.containsMouse ? Tokens.line2 : Tokens.line
                            ColumnLayout {
                                anchors.fill: parent; anchors.margins: 10; spacing: 8
                                BotDeskThumb { id: th; Layout.fillWidth: true; Layout.fillHeight: true; botId: modelData.id }
                                RowLayout {
                                    spacing: 8
                                    BotFace { size: 20; bodyName: idn.body || "blob"; color: idn.colour || "#f4f4f5" }
                                    Text { text: idn.name || modelData.id; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                                    Item { Layout.fillWidth: true }
                                    Chip { text: th.live ? "Live" : (dk.usage[modelData.id] || {}).state || "No preview"; kind: th.live ? "ok" : "" }
                                }
                                Text {
                                    Layout.fillWidth: true
                                    visible: text !== ""
                                    text: dk.usageLabel(modelData.id)
                                    color: Tokens.mut
                                    font.family: Theme.fontSans
                                    font.pixelSize: 12
                                }
                            }
                            MouseArea { id: dkMa; anchors.fill: parent; hoverEnabled: true }
                        }
                    }
                }
            }
        }
    }

    // ---- E18.15: a page that exists only in the server's manifest ----
    Component {
        id: manifestComp
        ManifestPage {
            page: set.manifestPage(set.cur) || ({})
            onSendChat: function (text) { var p = set.parent; while (p && p.chatPanel === undefined) p = p.parent; if (p) { p.go("bots"); if (p.chatPanel) p.chatPanel.injectUser(text) } }
            onNavigate: function (target) { var p = set.parent; while (p && p.go === undefined) p = p.parent; if (p) p.go(target) }
        }
    }

    // ---- panels hosted from the pages that already exist ----
    Component { id: brainsPage; IntelligencePage { returnToReviewer: set.returnToReviewer; onOpenSecurity: set.open("permissions/reviewer") } }
    Component {
        id: policyPage
        PolicyPage {
            initialReviewerDraft: set.reviewerDraft
            onOpenProviderSettings: (provider, draft) => {
                set.openReviewerProvider(provider, draft);
            }
        }
    }
    Component { id: outpostPage; OutpostPage {} }
    Component { id: memoryPage; MemoryPage {} }
    Component { id: skillsPage; SkillsPage {} }
    Component { id: mcpPage; McpPage {} }
    Component { id: schedulesPage; SchedulesPage {} }
    Component { id: phonePage; PhonePage {} }
    Component { id: serverPage; SettingsPage { onOpenSecurity: target => set.open(target ? "permissions/" + target : "permissions") } }

    // ---- This computer (E22.02): what bots may use here, while it's on ----
    Component {
        id: computerComp
        Flickable {
            id: tc
            contentHeight: tcCol.implicitHeight + 40
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            property var lend: set.demo ? { files: true, desktop: true, claude: true, real: "ask" } : ({})
            property string msg: ""
            // Windows shares its tools the same way in both modes: with a Core it
            // lends them to Core; standalone, this computer's own Cindro hosts them.
            readonly property bool windowsLending: Qt.platform.os === "windows" && !set.demo
            Component.onCompleted: if (bridge.remoteConfigured && !tc.windowsLending) bridge.loadThisLend()
            Connections {
                target: bridge
                function onThisLendLoaded(l) { tc.lend = l }
                function onLendSaved(ok, error) { tc.msg = ok ? "Saved." : error }
            }
            function flip(k) {
                var patch = {}
                patch[k] = k === "real" ? (tc.lend.real === "never" ? "ask" : "never") : !(tc.lend[k] === true)
                tc.lend = Object.assign({}, tc.lend, patch)
                if (!set.demo) bridge.setThisLend(patch)
            }
            ColumnLayout {
                id: tcCol
                x: set.narrow ? 14 : 32
                width: Math.min(780, parent.width - 2 * x)
                spacing: 10
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                       text: bridge.remoteConfigured || set.demo
                             ? "Bots run on your server. While this computer is on, the server can borrow these, only as you allow. When it’s off, bots keep working."
                             : tc.windowsLending
                               ? "Cindro runs locally on this computer. Choose what your bots may use here: desktop, Chrome, PowerShell and files. Every action still follows Security & Permissions."
                               : "This computer is the server: bots run here. Pair it with another server (Appearance › Connect this computer to a server) to make it a client that lends tools." }
                // Where Cindro runs (Windows): locally, or on a Cindro Core.
                Rectangle {
                    visible: Qt.platform.os === "windows" && !set.demo
                    Layout.fillWidth: true; implicitHeight: modeRow.implicitHeight + 24; radius: 16; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                    property bool confirm: false
                    property string modeErr: ""
                    id: modeCard
                    RowLayout {
                        id: modeRow
                        anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: 14 }
                        spacing: 10
                        ColumnLayout { Layout.fillWidth: true; spacing: 2
                            Text { Layout.fillWidth: true; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14
                                   text: bridge.remoteConfigured ? "Cindro runs on your Core" : "Cindro runs on this computer" }
                            Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: modeCard.modeErr ? Tokens.amber : Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                                   text: modeCard.modeErr ? modeCard.modeErr
                                         : modeCard.confirm ? "Cindro will restart. Conversations, settings and your Core pairing are kept on this computer."
                                         : bridge.remoteConfigured ? "Bots, conversations and models live on the Core; this PC lends its tools."
                                         : "Bots, conversations and models live here." } }
                        Btn { small: true; visible: modeCard.confirm; text: "Cancel"; onClicked: modeCard.confirm = false }
                        Btn { small: true; variant: modeCard.confirm ? "pri" : ""
                              text: modeCard.confirm ? "Restart and switch"
                                    : bridge.remoteConfigured ? "Run on this computer instead"
                                    : (bridge.hasParkedCore() ? "Reconnect to Core" : "Connect to a Core")
                              onClicked: {
                                  if (!modeCard.confirm) { modeCard.confirm = true; modeCard.modeErr = ""; return }
                                  modeCard.confirm = false
                                  if (!bridge.remoteConfigured && !bridge.hasParkedCore()) { Theme.connectReplays++; return }
                                  modeCard.modeErr = bridge.switchInstallMode(bridge.remoteConfigured ? "standalone" : "client")
                              } }
                    }
                }
                Loader { Layout.fillWidth: true; Layout.minimumWidth: 0; Layout.maximumWidth: tcCol.width
                    active: tc.windowsLending; sourceComponent: Component { WindowsSharing {} } }
                Rectangle {
                    visible: (bridge.remoteConfigured || set.demo) && !tc.windowsLending
                    Layout.fillWidth: true; implicitHeight: lc.implicitHeight + 12; radius: 16; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                    ColumnLayout {
                        id: lc
                        anchors { left: parent.left; right: parent.right; top: parent.top; margins: 6 }
                        spacing: 0
                        Repeater {
                            model: [["files", "Your files", "Folders you pick, synced both ways"],
                                    ["desktop", "Apps on this computer", "In an isolated desktop, not your screen"],
                                    ["claude", "Claude Code", "Runs here only, never on the server"],
                                    ["real", "Your real screen", "Only if you ask in words, then you approve"]]
                                   .filter(option => !tc.windowsLending || !["desktop", "real"].includes(option[0]))
                            delegate: RowLayout {
                                required property var modelData
                                readonly property bool isReal: modelData[0] === "real"
                                readonly property bool on: isReal ? tc.lend.real !== "never" : tc.lend[modelData[0]] === true
                                Layout.fillWidth: true; Layout.margins: 8; spacing: 10
                                ColumnLayout { Layout.fillWidth: true; spacing: 1
                                    Text { Layout.fillWidth: true; text: modelData[1]; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14 }
                                    Text { Layout.fillWidth: true; text: modelData[2]; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 } }
                                Btn { small: true; variant: parent.on ? "pri" : ""
                                      text: parent.isReal ? (parent.on ? "Ask" : "Never") : (parent.on ? "On" : "Off")
                                      onClicked: tc.flip(modelData[0]) }
                            }
                        }
                    }
                }
                Text { visible: tc.msg.length > 0; text: tc.msg; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
            }
        }
    }

    // ---- Files & sync ----
    Component {
        id: filesComp
        Flickable {
            id: fs
            contentHeight: fsCol.implicitHeight + 40
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            property var bots: set.demo ? [{ id: "exec", name: "Cindro" }, { id: "forge", name: "Forge" }, { id: "sage", name: "Sage" }] : []
            Component.onCompleted: if (bridge.connected) bridge.teamCall("bots.list", {})
            Connections {
                target: bridge
                function onTeamResult(method, result, error) {
                    if (!error && method === "bots.list")
                        fs.bots = (result.bots || []).filter(function (x) { return x.kind !== "worker" })
                }
            }
            ColumnLayout {
                id: fsCol
                x: set.narrow ? 14 : 32
                width: Math.min(780, parent.width - 2 * x)
                spacing: 10
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                       text: "Each bot works in its own workspace on cindro-core. Give it a folder here and the two stay in sync both ways: what you drop in shows up for the bot, what it makes shows up here. Edited on both sides? Both copies are kept." }
                Text { visible: fs.bots.length === 0; text: bridge.connected ? "Loading your team…" : "Files & sync needs cindro-core. It isn’t reachable right now."
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                Repeater {
                    model: fs.bots
                    delegate: ColumnLayout {
                        required property var modelData
                        Layout.fillWidth: true; spacing: 6
                        Text { text: modelData.name || (modelData.identity || {}).name || modelData.id; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold }
                        BotFolderRow { Layout.fillWidth: true; botId: modelData.id; botName: modelData.name || (modelData.identity || {}).name || "Bot" }
                    }
                }
                WorkspaceSyncReview { Layout.fillWidth: true; enabled: !set.demo }
            }
        }
    }

    Component {
        id: modesComp
        CoreSettings { section: "modes"; narrow: set.narrow }
    }
    Component {
        id: securityComp
        CoreSettings { section: "security"; narrow: set.narrow; onOpenSection: name => set.open(name) }
    }
    Component {
        id: backupsComp
        CoreSettings { section: "backups"; narrow: set.narrow }
    }
}
