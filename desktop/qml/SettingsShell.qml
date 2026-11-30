import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 / E18.11: Grok-style Settings, the prototype LSettings. One black list of
// plain rows (icon, title, one-line description); each opens a focused panel.
// Appearance and Bot Studio are native here; panels whose page already exists
// host that page; the rest say plainly what isn't available yet (E18.16).
Item {
    id: set
    property string cur: "appearance"
    property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected

    readonly property var sets: [
        ["appearance", "sliders", "Appearance", "Simple or detailed, motion, start-up"],
        ["bots", "spark", "Bot Studio", "Looks and personalities"],
        ["models", "brain", "Models", "Who thinks with what, where"],
        ["permissions", "shield", "Permissions", "Auto mode, your rules, the security judge"],
        ["devices", "wifi", "Devices", "Server, laptop, phone over Tailscale"],
        ["desktops", "desk", "Bot desktops", "Own desktop per bot, caps, profiles"],
        ["files", "folder", "Files & sync", "Folders each bot can use"],
        ["computer", "laptop", "This computer", "What bots may use here"],
        ["memory", "book", "Memory", "What your bots remember"],
        ["skills", "layers", "Skill Studio", "Shared with Claude Code"],
        ["mcp", "grid", "Tools & MCP", "One gateway for every bot"],
        ["usage", "gauge", "Usage", "Limits, budgets, reserves"],
        ["modes", "moon", "Modes", "School, Competition, Family…"],
        ["automations", "flow", "Automations", "Triggers, rules, workflows"],
        ["phone", "phone", "Phone tools", "What the phone lets bots do"],
        ["security", "lock", "Security center", "Audit, revoke, emergency stop"],
        ["backups", "backup", "Backups & recovery", "Snapshots, restore tests, upgrades"],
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
    function open(id) { if (id !== cur) { cur = id; paneT.t = 0; paneIn.restart() } }
    Component.onCompleted: {
        var a = Qt.application.arguments, i = a.indexOf("--settings")
        if (i >= 0 && i + 1 < a.length) cur = a[i + 1]
        if (bridge.connected && !(bridge.uiManifest || {}).pages) bridge.loadUiManifest()
    }

    RowLayout {
        anchors.fill: parent
        spacing: 0

        // ---- .set-list ----
        Rectangle {
            Layout.preferredWidth: 300
            Layout.fillHeight: true
            color: Tokens.bg
            Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Tokens.line }
            Flickable {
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
                        delegate: Rectangle {
                            required property var modelData
                            readonly property bool on: set.cur === modelData[0]
                            Layout.fillWidth: true
                            implicitHeight: 52
                            radius: 12
                            color: on ? Tokens.s3 : (rowMa.containsMouse ? Tokens.s2 : "transparent")
                            Behavior on color { ColorAnimation { duration: 150 } }
                            RowLayout {
                                anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 12; spacing: 12
                                Rectangle {
                                    width: 30; height: 30; radius: 9
                                    color: Tokens.s2; border.width: 1; border.color: Tokens.line
                                    Icon { anchors.centerIn: parent; name: modelData[1]; size: 15; color: Tokens.mut }
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true; spacing: 1
                                    Text { text: modelData[2]; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                                    Text { Layout.fillWidth: true; text: modelData[3]; color: Tokens.faint; elide: Text.ElideRight
                                           font.family: Theme.fontSans; font.pixelSize: 12 }
                                }
                            }
                            MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                        onClicked: set.open(modelData[0]) }
                        }
                    }
                    Text { visible: set.manifestPages.length > 0; Layout.leftMargin: 12; Layout.topMargin: 16; Layout.bottomMargin: 6
                           text: "FROM THE SERVER"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.weight: Font.Medium; font.letterSpacing: 0.8 }
                    Repeater {
                        model: set.manifestPages
                        delegate: Rectangle {
                            required property var modelData
                            readonly property bool on: set.cur === "m:" + modelData.id
                            Layout.fillWidth: true
                            implicitHeight: 52
                            radius: 12
                            color: on ? Tokens.s3 : (mRowMa.containsMouse ? Tokens.s2 : "transparent")
                            RowLayout {
                                anchors.fill: parent; anchors.leftMargin: 12; anchors.rightMargin: 12; spacing: 12
                                Rectangle { width: 30; height: 30; radius: 9; color: Tokens.s2; border.width: 1; border.color: Tokens.line
                                    Icon { anchors.centerIn: parent; name: "grid"; size: 15; color: Tokens.mut } }
                                ColumnLayout { Layout.fillWidth: true; spacing: 1
                                    Text { text: modelData.title || modelData.id; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium }
                                    Text { text: modelData.source === "custom" ? "Custom page" : "From the manifest"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                                }
                            }
                            MouseArea { id: mRowMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                        onClicked: set.open("m:" + modelData.id) }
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
            NumberAnimation { id: paneIn; target: paneT; property: "t"; to: 1; duration: Theme.reducedMotion ? 0 : 420
                              easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }

            // header — only for native panels; hosted pages bring their own
            readonly property bool hosted: ["models", "usage", "permissions", "devices", "memory", "skills", "mcp", "automations", "phone", "server"].indexOf(set.cur) >= 0
            ColumnLayout {
                id: head
                visible: !paneT.hosted
                height: visible ? implicitHeight : 0
                x: 36; y: paneT.hosted ? 0 : 28
                width: Math.min(780, parent.width - 72)
                spacing: 2
                Text { text: set.meta(set.cur)[2]; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 24
                       font.weight: Font.DemiBold; font.letterSpacing: -0.6 }
                Text { text: set.meta(set.cur)[3]; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13 }
            }
            Loader {
                id: paneLoader
                anchors.top: head.bottom
                anchors.topMargin: paneT.hosted ? 0 : 16
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                sourceComponent: {
                    switch (set.cur) {
                    case "appearance": return appearanceComp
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
                    case "phone": return phonePage
                    case "server": return serverPage
                    case "files": return filesComp
                    case "computer": return computerComp
                    default: return set.cur.indexOf("m:") === 0 ? manifestComp : notYetComp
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
        implicitHeight: Math.max(64, optCol.implicitHeight + 28)
        color: "transparent"
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Tokens.line }
        RowLayout {
            anchors.fill: parent; spacing: 18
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
    component Toggle: Rectangle {
        property bool on: false
        signal toggled(bool v)
        width: 40; height: 24; radius: 12
        color: on ? Tokens.fg : Tokens.s4
        Behavior on color { ColorAnimation { duration: 180 } }
        Rectangle {
            width: 18; height: 18; radius: 9; y: 3
            x: parent.on ? 19 : 3
            color: parent.on ? "#000000" : Tokens.mut
            Behavior on x { NumberAnimation { duration: Theme.reducedMotion ? 0 : 220; easing.type: Easing.BezierSpline; easing.bezierCurve: [0.34, 1.56, 0.64, 1, 1, 1] } }
        }
        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: parent.toggled(!parent.on) }
    }

    // ---- Appearance (ui.prefs, synced to every device) ----
    Component {
        id: appearanceComp
        Flickable {
            contentHeight: apCol.implicitHeight + 40
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            readonly property var prefs: bridge.uiPrefs || ({})
            ColumnLayout {
                id: apCol
                x: 36
                width: Math.min(780, parent.width - 72)
                spacing: 0
                Opt {
                    title: "Detail level"
                    desc: "Simple shows faces and plain updates. Detailed adds tool calls, workers, policy decisions and logs. Approvals and failures always show. Saved for you on every device."
                    Seg { small: true; options: [["simple", "Simple"], ["detailed", "Detailed"]]; value: (bridge.uiPrefs || {}).detail || "simple"
                          onPicked: function (v) { bridge.setUiPrefs({ "detail": v }) } }
                }
                Opt {
                    title: "Start-up animation"
                    desc: "Black screen, the bot wakes up, the team checks in."
                    Toggle { on: (bridge.uiPrefs || {}).boot !== false; onToggled: function (v) { bridge.setUiPrefs({ "boot": v }) } }
                }
                Opt {
                    title: "Faces follow your pointer"
                    desc: "Desktop only."
                    Toggle { on: (bridge.uiPrefs || {}).track !== false; onToggled: function (v) { bridge.setUiPrefs({ "track": v }) } }
                }
                Opt {
                    title: "Motion"
                    desc: "Reduced keeps state changes but drops idle animation."
                    Seg { small: true; options: [["full", "Full"], ["reduced", "Reduced"]]; value: (bridge.uiPrefs || {}).motion || "full"
                          onPicked: function (v) { bridge.setUiPrefs({ "motion": v }) } }
                }
                Opt {
                    title: "Replay start-up"
                    desc: "See the wake-up sequence again."
                    Btn { small: true; text: "Replay"; onClicked: Theme.bootReplays++ }
                }
                // E21.07: both idempotent — re-running never duplicates bots, schedules or pairings
                Opt {
                    title: "Run the first-run chat again"
                    desc: "Your bot asks the setup questions again. What you set stays until you answer differently."
                    Btn { small: true; text: "Start"; onClicked: Theme.onboardingReplays++ }
                }
                Opt {
                    title: "Run server setup again"
                    desc: "The connection and server checks from the first launch."
                    Btn { small: true; text: "Start"; onClicked: Theme.setupReplays++ }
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
            readonly property var b: { for (var i = 0; i < bots.length; i++) if (bots[i].id === sel) return bots[i].identity || {}; return {} }
            readonly property var shapes: ["blob", "cloud", "star", "clover", "flower", "drop", "circle"]
            readonly property var colours: ["#f4f4f5", "#ff9f1c", "#3b82f6", "#a855f7", "#22c55e", "#2dd4bf", "#c0763a", "#ef4444", "#facc15", "#f472b6"]
            readonly property var vibes: ["Calm & direct", "Warm & encouraging", "Dry & funny", "Strict coach", "Shy & careful", "Big & dramatic", "Curious"]
            readonly property var states: [["idle", "Idle"], ["listening", "Listening"], ["thinking", "Thinking"], ["talking", "Talking"], ["working", "Working"],
                                           ["happy", "Done"], ["surprised", "Surprised"], ["blocked", "Needs you"], ["alert", "Urgent"], ["sleeping", "Paused"], ["offline", "Offline"]]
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
                    }
                }
                function onTeamChanged() { bridge.teamCall("bots.list", {}) }
            }
            ColumnLayout {
                id: bsCol
                x: 36
                width: Math.min(780, parent.width - 72)
                spacing: 16
                Text { visible: bs.bots.length === 0; text: bridge.connected ? "Loading your team…" : "Bot Studio needs cindro-core. It isn’t reachable right now."
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                Flow {
                    Layout.fillWidth: true; spacing: 8
                    Repeater {
                        model: bs.bots
                        delegate: Rectangle {
                            required property var modelData
                            width: 56; height: 56; radius: 14
                            color: bs.sel === modelData.id ? Tokens.s3 : (pkMa.containsMouse ? Tokens.s2 : "transparent")
                            border.width: bs.sel === modelData.id ? 1 : 0; border.color: Tokens.line2
                            BotFace { anchors.centerIn: parent; size: 40; bodyName: (modelData.identity || {}).body || "blob"; color: (modelData.identity || {}).colour || "#f4f4f5" }
                            MouseArea { id: pkMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: bs.sel = modelData.id }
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
                        RowLayout {
                            spacing: 18
                            BotFace { size: 104; track: true; bodyName: bs.b.body || "blob"; color: bs.b.colour || "#f4f4f5" }
                            ColumnLayout {
                                Layout.fillWidth: true; spacing: 8
                                TextField {
                                    Layout.fillWidth: true
                                    text: bs.b.name || ""
                                    color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15
                                    background: Rectangle { radius: 10; color: Tokens.s2; border.width: 1; border.color: parent.activeFocus ? Tokens.faint : Tokens.line2 }
                                    onEditingFinished: if (text.trim().length && text.trim() !== bs.b.name) bs.setId({ "name": text.trim() })
                                }
                                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                                       text: (bs.b.name || "It") + " moves on its own: how it blinks, glances, hops and reacts comes from its personality, and it acts out whatever it’s doing right now." }
                            }
                        }
                        Text { text: "SHAPE"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.letterSpacing: 0.8 }
                        Flow {
                            Layout.fillWidth: true; spacing: 6
                            Repeater {
                                model: bs.shapes
                                delegate: Rectangle {
                                    required property string modelData
                                    width: 62; height: 66; radius: 12
                                    color: (bs.b.body || "blob") === modelData ? Tokens.s3 : "transparent"
                                    border.width: (bs.b.body || "blob") === modelData ? 1 : 0; border.color: Tokens.line2
                                    Column {
                                        anchors.centerIn: parent; spacing: 2
                                        BotFace { anchors.horizontalCenter: parent.horizontalCenter; size: 38; bodyName: modelData; color: bs.b.colour || "#f4f4f5" }
                                        Text { anchors.horizontalCenter: parent.horizontalCenter; text: modelData; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 10 }
                                    }
                                    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: bs.setId({ "body": modelData }) }
                                }
                            }
                        }
                        Text { text: "COLOUR"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.letterSpacing: 0.8 }
                        Flow {
                            Layout.fillWidth: true; spacing: 8
                            Repeater {
                                model: bs.colours
                                delegate: Rectangle {
                                    required property string modelData
                                    width: 28; height: 28; radius: 14; color: modelData
                                    border.width: (bs.b.colour || "") === modelData ? 2 : 0; border.color: Tokens.fg
                                    scale: swMa.containsMouse ? 1.12 : 1
                                    Behavior on scale { NumberAnimation { duration: 160; easing.type: Easing.OutBack } }
                                    MouseArea { id: swMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: bs.setId({ "colour": modelData }) }
                                }
                            }
                        }
                        Text { text: "PERSONALITY"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.letterSpacing: 0.8 }
                        Flow {
                            Layout.fillWidth: true; spacing: 6
                            Repeater {
                                model: bs.vibes
                                delegate: Btn { required property string modelData; small: true; text: modelData
                                                variant: (bs.b.personality || "") === modelData ? "pri" : ""
                                                onClicked: bs.setId({ "personality": modelData }) }
                            }
                        }
                        // E21.09: the bot's folder on this laptop, synced both ways with its server workspace
                        Text { text: "FOLDER ON THIS LAPTOP"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.letterSpacing: 0.8 }
                        BotFolderRow { Layout.fillWidth: true; botId: bs.sel; botName: bs.b.name || "Bot" }
                        Text { text: "WHAT IT DOES IN EACH MOMENT"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.letterSpacing: 0.8 }
                        Flow {
                            Layout.fillWidth: true; spacing: 14
                            Repeater {
                                model: bs.states
                                delegate: Column {
                                    required property var modelData
                                    spacing: 4
                                    BotFace { anchors.horizontalCenter: parent.horizontalCenter; size: 50; bodyName: bs.b.body || "blob"; color: bs.b.colour || "#f4f4f5"; state: modelData[0] }
                                    Text { anchors.horizontalCenter: parent.horizontalCenter; text: modelData[1]; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11 }
                                }
                            }
                        }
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
            Component.onCompleted: if (bridge.connected) bridge.teamCall("bots.list", {})
            Connections {
                target: bridge
                function onTeamResult(method, result, error) {
                    if (!error && method === "bots.list")
                        dk.bots = (result.bots || []).filter(function (x) { return x.kind !== "worker" })
                }
            }
            ColumnLayout {
                id: dkCol
                x: 36
                width: Math.min(780, parent.width - 72)
                spacing: 14
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                       text: "Each bot has its own desktop on cindro-core. It sleeps until a task needs it, then streams here and in the bot’s panel. Open one to watch it full size." }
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
                                    Chip { text: th.live ? "streaming" : "asleep"; kind: th.live ? "ok" : "" }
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
    Component { id: brainsPage; IntelligencePage { onOpenSecurity: set.open("permissions") } }
    Component { id: policyPage; PolicyPage {} }
    Component { id: outpostPage; OutpostPage {} }
    Component { id: memoryPage; MemoryPage {} }
    Component { id: skillsPage; SkillsPage {} }
    Component { id: mcpPage; McpPage {} }
    Component { id: schedulesPage; SchedulesPage {} }
    Component { id: phonePage; PhonePage {} }
    Component { id: serverPage; SettingsPage {} }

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
            Component.onCompleted: if (bridge.remoteConfigured) bridge.loadThisLend()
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
                x: 36
                width: Math.min(780, parent.width - 72)
                spacing: 10
                Text { Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                       text: bridge.remoteConfigured || set.demo
                             ? "Bots run on your server. While this computer is on, the server can borrow these, only as you allow. When it’s off, bots keep working."
                             : "This computer is the server: bots run here. Pair it with another server (Appearance › Connect this computer to a server) to make it a client that lends tools." }
                Rectangle {
                    visible: bridge.remoteConfigured || set.demo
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

    // ---- Files & sync (E21.09): each bot's folder on this laptop ----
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
                x: 36
                width: Math.min(780, parent.width - 72)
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
            }
        }
    }

    // ---- honest "not available yet" (E18.16) ----
    Component {
        id: notYetComp
        Item {
            ColumnLayout {
                x: 36
                width: Math.min(780, parent.width - 72)
                spacing: 10
                NotYet {
                    icon: set.meta(set.cur)[1]
                    text: ({
                                usage: "Usage limits are enforced on the server; this panel for budgets and reserves isn't built yet.",
                                modes: "Modes work from the mode chip; this panel for editing them isn't built yet.",
                                security: "Emergency stop works from the title bar; the audit and revoke views aren't built yet.",
                                backups: "Snapshots and restore tests aren't wired into the app yet."
                            })[set.cur] || "This panel isn't built yet."
                }
            }
        }
    }
}
