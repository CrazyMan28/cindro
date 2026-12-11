import QtQuick
import QtQuick.Layouts
import QtQuick.Controls
import CindroSidebar

// AppShell — the full multi-page application body. A slim left NavRail routes
// between the pages rendered in the content area on the right:
//   0 Home · 1 Chat · 2 Voice · 3 Computer · 4 Browser · 5 Canvas · 6 Widgets ·
//   7 Sessions · 8 Memory · 9 Skills · 10 Agents · 11 Schedules · 12 Activity ·
//   13 Graph · 14 Replay · 15 MCP · 16 Plugins · 17 Outpost · 18 Phone · 19 Settings.
//
// NOTE: this switch + NavRail.items MUST stay in lock-step (same order, same
// length). The page Repeater derives its count from rail.items.length so adding
// a page can never silently leave the LAST page unrenderable again (Settings
// was blank for anyone clicking it: 18 nav items, `model: 17`).
//
// This is the single shared content surface reparented between the floating
// window and the docked layer-shell surface (see Main.qml), so all page state
// (including the live chat transcript) survives dock/undock.
//
// All pages are kept instantiated; switching pages cross-fades + slides them so
// the Chat session and every page's loaded data persist across navigation.
Item {
    id: shell

    property int currentIndex: 0

    // ---- M4 / E18.05: keyed routing ------------------------------------------
    // The rail speaks keys (home · bots · inbox · settings, + search = palette);
    // every older page stays reachable by its key from the palette and Settings.
    // "bots" is the chat page until the Bots page lands (E18.07).
    readonly property var keyAlias: ({ "bots": "chat", "graph": "memgraph" })
    function indexOfKey(key) {
        var k = keyAlias[key] || key
        for (var i = 0; i < rail.items.length; i++) if (rail.items[i].key === k) return i
        return -1
    }
    readonly property string currentKey: {
        var k = currentIndex >= 0 && currentIndex < rail.items.length ? rail.items[currentIndex].key : ""
        return k === "chat" ? "bots" : k
    }
    function go(key) {
        if (key === "search") { openPalette(); return }
        var i = indexOfKey(key)
        if (i >= 0) currentIndex = i
    }
    property string setupSettingsSection: ""
    property var pendingReviewerDraft: null
    function openSettingsSection(section) {
        setupSettingsSection = ""
        setupSettingsSection = section
        go("settings")
    }
    function openReviewerProvider(provider, draft) {
        pendingReviewerDraft = draft || ({})
        openSettingsSection("models/" + encodeURIComponent(provider))
    }
    function openPalette() { cmdPalette.show() }
    // open a bot's standing chat (the Bots page listens)
    signal botRequested(string id, string message)
    function openBotChat(id, message) {
        if (id && id.length) {
            go("bots")
            botRequested(id, message || "")
        }
    }
    property int needsYouCount: 0
    // The NavRail/switch index of the Voice page (used by the --voice CLI flag in
    // Main.qml to boot straight onto it). Keep in sync with the page order in the
    // header comment above.
    readonly property int voiceIndex: 2
    // The Computer page's index (the chat peek's "⛶ Full" + Home's quick action).
    readonly property int computerIndex: 3
    // Design-QA bot-face gallery: one hidden page AFTER the NavRail pages (not in
    // the rail or the palette). Reached with `--page faces` (or `--page <this index>`).
    readonly property int faceGalleryIndex: rail.items.length

    // Drive hands-free voice capture by PAGE: start continuous listening the moment
    // the Voice page becomes active, stop it when leaving. This is the reliable
    // trigger (page cross-fade uses opacity, so a page's `visible` is unreliable).
    onCurrentIndexChanged: {
        if (currentIndex === voiceIndex) {
            if (bridge.connected) bridge.startConversation()
        } else {
            bridge.stopConversation()
        }
        updateWidgetViewing()
    }

    // Hold a live-widget viewer lease for the visible page so the engine only runs
    // a live widget while someone is watching it (battery). Chat -> the current
    // session's scope; Canvas/Widgets -> "all" (and replay so the tab isn't empty);
    // Voice -> the executive conversation; other pages release their viewer lease.
    function updateWidgetViewing() {
        if (!bridge)
            return
        if (currentIndex === 1) {                                    // Chat
            bridge.setPageViewing(bridge.sessionId, "chat")
        } else if (currentIndex === voiceIndex) {
            bridge.setPageViewing(bridge.voiceSessionId, "chat")
        } else if (currentIndex === 3) {                             // Computer (Full)
            // Watching the agent desktop = a viewer of this session, so the daemon's
            // idle-teardown keeps the nested desktop alive while it's on screen.
            bridge.setPageViewing(bridge.coworkerSessionId.length ? bridge.coworkerSessionId : bridge.sessionId,
                                  "mirror")
        } else if (currentIndex === 4) {                             // Browser
            bridge.setPageViewing(bridge.coworkerSessionId, "mirror")
        } else if (currentIndex === 0 || currentIndex === 5 || currentIndex === 6) { // Home / Canvas / Widgets
            bridge.setPageViewing("all", "canvas")
            bridge.replayAllWidgets()
        } else {
            bridge.setPageViewing("", "")
        }
    }

    Component.onCompleted: {
        // --page <n> (screenshots/testing): jump to a specific page on load.
        if (typeof startPage !== "undefined" && startPage >= 0 && startPage <= shell.faceGalleryIndex)
            shell.currentIndex = startPage
        if (typeof startPageName !== "undefined" && startPageName === "faces")
            shell.currentIndex = shell.faceGalleryIndex
        else if (typeof startPageName !== "undefined" && startPageName === "actions")
            shell.currentIndex = indexOfKey("inbox")
        else if (typeof startPageName !== "undefined" && startPageName.length && indexOfKey(startPageName) >= 0)
            shell.currentIndex = indexOfKey(startPageName)
        var pa = Qt.application.arguments.indexOf("--palette")
        if (pa >= 0) Qt.callLater(function () { cmdPalette.show(); cmdPalette.query(Qt.application.arguments[pa + 1] || "") })
        updateWidgetViewing()
    }

    // If the session changes while the Chat page is open, move the lease with it.
    Connections {
        target: bridge
        function onSessionIdChanged() {
            if (shell.currentIndex === 1 || shell.currentIndex === 3)
                shell.updateWidgetViewing()
        }
        function onCoworkerSessionIdChanged() {
            if (shell.currentIndex === 3 || shell.currentIndex === 4)
                shell.updateWidgetViewing()
        }
        function onVoiceSessionIdChanged() {
            if (shell.currentIndex === shell.voiceIndex)
                shell.updateWidgetViewing()
        }
    }

    // Set by the Chat loader so other pages (e.g. Skills /invoke) can inject into
    // the live transcript without coupling to load order.
    property var chatPanel: null
    // Set by the Replay loader so the Sessions page can drive it (open a session
    // into Mission Control Replay). The Replay page's index in the rail.
    property var replayPanel: null
    readonly property int replayIndex: 15   // keep in step with NavRail.items (TASKS at 8)

    // Singleton-style access to shared inline widgets (Widgets.PillButton, etc.).
    // QML resolves `Widgets` inside pages because it's in the same module.

    Rectangle {
        anchors.fill: parent
        color: Tokens.bg
    }

    function routeMotion(index) {
        switch (index) {
        case 1: return [12, 0, 1, 180]       // conversation enters along the rail
        case 2: return [0, 0, 0.97, 210]     // voice stage opens around its center
        case 3:
        case 4: return [0, 0, 0.985, 185]    // desktop surface settles in place
        case 5:
        case 6: return [0, 8, 0.985, 190]    // cards rise into the canvas
        case 9:
        case 14: return [-8, 0, 1, 170]      // keep search and explorer aligned
        case 13:
        case 23: return [0, -9, 1, 155]      // recent activity arrives from above
        case 22: return [10, 0, 1, 165]      // settings open beside their navigation
        default: return [0, 6, 1, 165]
        }
    }

    RowLayout {
        anchors.fill: parent
        spacing: 0

        // The prototype rail (visual). NavRail below is the route table only.
        Rail {
            Layout.fillHeight: true
            currentKey: shell.currentKey
            homeBadge: shell.needsYouCount
            onNavigate: function(key) { shell.go(key) }
            onSearch: shell.openPalette()
        }

        NavRail {
            id: rail
            visible: false
            Layout.preferredWidth: 0
            Layout.fillHeight: true
            currentIndex: shell.currentIndex
            // Surface the COMPUTER item whenever a live agent desktop exists — and
            // ALWAYS while the user is on the page (otherwise the rail highlight
            // lands on a hidden zero-height row and the user is "nowhere").
            computerAvailable: shell.currentIndex === shell.computerIndex
                               || bridge.hasAgentDesktop
                               || bridge.coworkerSessionId.length > 0
            onNavigate: function(i) { shell.currentIndex = i }
        }

        // ---- Right column: the page stack ---------------------------------
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            spacing: 8

        // ---- Content area --------------------------------------------------
        Item {
            id: content
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true

            // Each page is wrapped so we can animate opacity + a small x-slide.
            // Only the active page is interactive; the rest fade out behind it.
            Repeater {
                // One wrap per nav item — derived, never a hand-counted literal —
                // plus the hidden face gallery (faceGalleryIndex) at the end.
                model: rail.items.length + 1
                delegate: Item {
                    id: pageWrap
                    required property int index
                    anchors.fill: parent
                    readonly property bool active: shell.currentIndex === index
                    visible: opacity > 0.01
                    opacity: enterT
                    enabled: active
                    z: active ? 1 : 0

                    // Home (0, landing) + Chat (1, holds chatPanel that other pages
                    // inject into) preload; every other page loads on first visit,
                    // then stays warm. Cuts startup cost (was: all 15 built eagerly).
                    property bool loadedOnce: index === 0 || index === 1
                    onActiveChanged: if (active) loadedOnce = true

                    readonly property var motion: shell.routeMotion(index)
                    property real enterT: active ? 1 : 0
                    Behavior on enterT {
                        NumberAnimation {
                            duration: Theme.animatedDuration(pageWrap.active ? pageWrap.motion[3] : 95)
                            easing.type: Easing.OutCubic
                        }
                    }
                    transform: [
                        Translate {
                            x: (1 - pageWrap.enterT) * pageWrap.motion[0]
                            y: (1 - pageWrap.enterT) * pageWrap.motion[1]
                        },
                        Scale {
                            origin.x: pageWrap.width / 2; origin.y: pageWrap.height / 2
                            xScale: pageWrap.motion[2] + (1 - pageWrap.motion[2]) * pageWrap.enterT
                            yScale: xScale
                        }
                    ]

                    Loader {
                        anchors.fill: parent
                        // Lazy: load on first visit, then keep warm so data prefetched
                        // by a page survives later navigation.
                        active: pageWrap.loadedOnce
                        sourceComponent: {
                            // Index order MUST match NavRail.items (grouped sections).
                            switch (pageWrap.index) {
                            case 0: return homeComp
                            case 1: return chatComp
                            case 2: return voiceComp
                            case 3: return computerComp
                            case 4: return browserComp
                            case 5: return canvasComp
                            case 6: return widgetsComp
                            case 7: return sessionsComp
                            case 8: return tasksComp
                            case 9: return memoryComp
                            case 10: return skillsComp
                            case 11: return agentsComp
                            case 12: return schedulesComp
                            case 13: return activityComp
                            case 14: return memGraphComp
                            case 15: return replayComp
                            case 16: return mcpComp
                            case 17: return pluginsComp
                            case 18: return outpostComp
                            case 19: return policyComp
                            case 20: return brainsComp
                            case 21: return phoneComp
                            case 22: return settingsComp
                            case 23: return inboxComp
                            case 24: return plansComp
                            case 25: return filesComp
                            }
                            return pageWrap.index === shell.faceGalleryIndex ? faceGalleryComp : null
                        }
                    }
                }
            }
        }
        }
    }

    Rectangle {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        height: 2
        color: Tokens.accent
        visible: opacity > 0
        opacity: Theme.ambient ? 0.45 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(180) } }
    }

    // ---- ⌘K command palette (quick-switcher) ------------------------------
    function palettePages() {
        var out = []
        for (var i = 0; i < rail.items.length; i++)
            out.push({ key: rail.items[i].key, label: rail.items[i].label,
                       section: rail.items[i].section, index: i })
        return out
    }

    Shortcut {
        sequence: "Ctrl+K"
        onActivated: cmdPalette.show()
    }

    CommandPalette {
        id: cmdPalette
        pages: shell.palettePages()
        onNavigate: function(idx) { shell.currentIndex = idx }
        onOpenSession: function(sid) {
            shell.currentIndex = shell.replayIndex
            if (shell.replayPanel) shell.replayPanel.load(sid)
        }
        // E18.13: the palette asks too — the question lands in Cindro's chat
        onAsk: function (text) { shell.openBotChat("exec", text) }
        onOpenBot: function (id) { shell.go("bots"); shell.openBotChat(id) }
    }

    // ---- page components ---------------------------------------------------
    // Index 0: the Home dashboard (landing). Its quick actions + cards route into
    // the right pages without hiding any of them.
    Component {
        id: homeComp
        HomePage {
            onOpenSession: function(sid) {
                if (sid.length === 0) { shell.currentIndex = 7; return }  // "All sessions"
                shell.currentIndex = shell.replayIndex
                if (shell.replayPanel) shell.replayPanel.load(sid)
            }
            onNewChat: shell.openBotChat("exec")
            onGoCanvas: function() { shell.currentIndex = 5 }
            onGoComputer: function() { shell.currentIndex = shell.computerIndex }
            onGoVoice: function() { shell.currentIndex = 2 }
            // M4 / E18.06
            onTalk: shell.openBotChat("exec")
            onOpenBot: function(botId) { shell.openBotChat(botId) }
            onGo: function(key) { shell.go(key) }
            onNeedsYouChanged: shell.needsYouCount = needsYou
            Component.onCompleted: shell.needsYouCount = needsYou
        }
    }
    Component {
        id: chatComp
        // M4 / E18.07: Bots = pinned + chats | the chat | the bot panel. The
        // JarvisPanel inside is still THE chat (shell.chatPanel).
        BotsPage {
            id: botsPage
            Component.onCompleted: shell.chatPanel = botsPage.chat
            onRequestComputerPage: shell.currentIndex = shell.computerIndex
            onRequestVoice: shell.currentIndex = 2
            onRequestAgents: shell.currentIndex = 11
            onRequestSkills: shell.currentIndex = 10
            // Inbox / Files / palette: open a bot's standing chat
            active: shell.currentIndex === 1
            Connections { target: shell; function onBotRequested(id, message) { botsPage.pick(id, message) } }
        }
    }
    Component { id: voiceComp;    VoiceMode { activePage: shell.currentIndex === shell.voiceIndex } }
    Component { id: computerComp; ComputerPage { pageVisible: shell.currentIndex === 3 } }
    Component { id: browserComp;  BrowserPage {} }
    Component {
        id: canvasComp
        CanvasPage {
            // A CANVAS widget `button` with action {"send":"…"} drops the text
            // into the live Chat panel (creating a session if needed) and jumps to
            // the Chat page so the user sees it land — same path as /invoke skills.
            onSendChat: function(text) {
                if (shell.chatPanel) {
                    shell.chatPanel.injectUser(text)
                    shell.currentIndex = 1
                } else {
                    bridge.sendMessage(text)
                }
            }
        }
    }
    Component { id: schedulesComp; SchedulesPage {} }
    Component { id: activityComp; ActivityPage {} }
    Component { id: tasksComp; TasksPage {} }
    Component { id: outpostComp;  OutpostPage {} }
    Component { id: policyComp;   PolicyPage { onOpenProviderSettings: (provider, draft) => shell.openReviewerProvider(provider, draft) } }
    Component { id: brainsComp;   IntelligencePage { onOpenSecurity: shell.openSettingsSection("permissions/reviewer") } }
    Component { id: memoryComp;   MemoryPage {} }
    Component { id: memGraphComp; MemoryGraphPage {} }
    Component { id: replayComp;   ReplayPage { Component.onCompleted: shell.replayPanel = this } }
    Component {
        id: skillsComp
        SkillsPage {
            // Running a skill sends "/skill-name" into the chat; the model loads it
            // via the skill_load tool. Jump to Chat so the user sees it land.
            onRunSkill: function(name, message) {
                if (shell.chatPanel)
                    shell.chatPanel.sendSkillCommand(name)
                shell.currentIndex = 1
            }
        }
    }
    Component {
        id: agentsComp
        AgentsPage {
            // Dispatching an agent spawns a child session that reports back in Chat;
            // open the chat (the child opens via session.opened too) so the user sees it.
            onRunAgent: function(sessionId, agent) {
                if (sessionId.length > 0)
                    bridge.openSession(sessionId)
                shell.currentIndex = 1
            }
        }
    }
    Component {
        id: sessionsComp
        SessionsPage {
            onOpenBot: function(id) { shell.openBotChat(id) }
            onOpenStandaloneSession: function(sid, chooseProject) {
                bridge.openSession(sid)
                shell.currentIndex = 1
                if (chooseProject)
                    Qt.callLater(() => { if (shell.chatPanel) shell.chatPanel.openProjectSelection() })
            }
            // "▶ Replay" opens the session in Mission Control Replay (jarvis#66).
            onReplaySession: function(sid) {
                shell.currentIndex = shell.replayIndex
                if (shell.replayPanel) shell.replayPanel.load(sid)
            }
        }
    }
    Component { id: phoneComp;    PhonePage {} }
    Component { id: faceGalleryComp; FaceGallery {} }
    // E18.11: Grok-style Settings (17 panels; the old SettingsPage is "Server setup")
    Component {
        id: settingsComp
        SettingsShell {
            id: settingsPage
            function applyShellRoute() {
                const section = shell.setupSettingsSection
                if (!section) return
                if (section.indexOf("models/") === 0 && shell.pendingReviewerDraft !== null) {
                    const draft = shell.pendingReviewerDraft
                    shell.pendingReviewerDraft = null
                    openReviewerProvider(decodeURIComponent(section.substring(7)), draft)
                } else open(section)
            }
            Connections {
                target: shell
                function onSetupSettingsSectionChanged() {
                    settingsPage.applyShellRoute()
                }
            }
            Component.onCompleted: applyShellRoute()
        }
    }
    // E18.13: Inbox, Plans, Files
    Component {
        id: inboxComp
        InboxPage {
            tab: typeof startPageName !== "undefined" && startPageName === "actions" ? "actions" : "inbox"
            onOpenBot: function (id) { shell.openBotChat(id) }
            onGo: function (key) { shell.go(key) }
        }
    }
    Component { id: plansComp; PlansPage {} }
    Component {
        id: filesComp
        FilesPage {
            onAsk: function (botId, text) { shell.openBotChat(botId, text) }
        }
    }
    Component { id: mcpComp;      McpPage {} }
    Component { id: pluginsComp;  PluginsPage {} }
    Component {
        id: widgetsComp
        WidgetsPage {
            // "Render to chat" drops a saved widget into the live conversation and
            // jumps to Chat so the user sees it land.
            onRenderedToChat: function() { shell.currentIndex = 1 }
            // "Render to canvas" jumps to the Canvas page to show the result.
            onRenderedToCanvas: function() { shell.currentIndex = 5 }
        }
    }

    // ---- E11.07: the stop report (what stopped, and whether anything is left) ----
    Rectangle {
        id: stopReport
        property var rep: ({})
        property bool engaged: false
        visible: false
        z: 1000
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.top: parent.top
        anchors.topMargin: 48
        width: Math.min(parent.width - 32, 420)
        implicitHeight: srCol.implicitHeight + 24
        radius: Theme.radius
        color: Theme.panelSoft
        border.width: 1
        border.color: stopReport.engaged ? Theme.danger : Theme.hairlineSoft
        Connections {
            target: bridge
            function onEmergencyReport(report, engaged) {
                stopReport.rep = report || ({})
                stopReport.engaged = engaged
                stopReport.visible = true
            }
        }
        ColumnLayout {
            id: srCol
            anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
            anchors.margins: 12
            spacing: 6
            Text {
                text: stopReport.engaged ? "■ EVERYTHING STOPPED" : "RESUMED"
                color: stopReport.engaged ? Theme.danger : Theme.ok
                font.family: Theme.fontDisplay; font.pixelSize: 12; font.weight: Font.DemiBold
            }
            Text {
                Layout.fillWidth: true; wrapMode: Text.Wrap
                visible: stopReport.engaged
                property var rem: stopReport.rep.remaining || ({})
                text: (stopReport.rep.stopped_sessions || []).length + " session(s) stopped · "
                      + (stopReport.rep.agent_desktops_stopped || 0) + " agent desktop(s) closed · "
                      + (stopReport.rep.released_approvals || 0) + " approval(s) denied · "
                      + (stopReport.rep.temporary_grants_revoked || 0) + " temporary grant(s) revoked · schedules paused\n"
                      + (rem.clean === true ? "✓ Nothing is left running."
                                            : ("Still running: " + (rem.busy_sessions || 0) + " session(s), "
                                               + (rem.agent_desktops || 0) + " desktop(s)"))
                color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 12
            }
            RowLayout {
                spacing: 8
                Widgets.PillButton {
                    visible: stopReport.engaged
                    label: "Resume"
                    onClicked: bridge.emergencyResume()
                }
                Widgets.PillButton { label: "Close"; onClicked: stopReport.visible = false }
            }
        }
    }

    // Shared toasts (Theme.toast): above every page, inside the panel so they
    // follow it between the floating window and the dock.
    ToastHost { }
}
