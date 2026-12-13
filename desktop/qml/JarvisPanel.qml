import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import QtQuick.Effects
import QtQuick.Dialogs
import CindroSidebar
import "Lists.js" as Lists
import "WidgetState.js" as WidgetState

// The full Jarvis content panel: model picker + chat transcript + composer.
// Instantiated ONCE in Main.qml and reparented between the floating window and
// the docked layer-shell surface, so chat state is preserved across mode toggles.
// All Bridge (Contract A) calls and Contract B event rendering live here.
Item {
    id: panel
    property bool conversationReady: true
    property bool serverEcho: false
    signal requestBotConversation(string id)
    // A CLI coding job's card / status line asks the host for its big view.
    signal openCodingJob(string jobId)
    signal returnToBotConversation()


    // chat transcript model fed from bridge.sessionEvent
    ListModel { id: chatModel }
    // Timestamp of the last row append -- the delegate entrance animation is gated on
    // it so only a genuinely new row fades in (see ChatDelegate.animateIn).
    property double lastAppendMs: 0
    Connections {
        target: chatModel
        function onCountChanged() { panel.lastAppendMs = Date.now() }
    }

    // recent sessions for the in-chat "Switch" picker (bridge.sessionsListed)
    ListModel { id: sessionModel }

    property bool thinking: false
    // Set to a generated id while a "thinking" (reasoning) block is actively
    // accumulating chunks for the CURRENT turn segment; "" when none is active.
    // Mirrors the tool-call merge idiom below: the row it points at lives in
    // chatModel (kind "thinking") with a JSON-envelope `text` role {t,s,e}.
    property string thinkingRowId: ""
    // True while the model's turn is in flight (between a sent message / first live
    // event and the turn's "final"/"error"). Drives the composer's Stop button.
    property bool busy: false
    onBusyChanged: if (busy) busySince = Date.now()
    property double busySince: 0
    // Suggested replies (send_message): shown under the message row whose callId
    // is suggestionsKey, until anything is sent.
    property var suggestions: []
    property string suggestionsKey: ""
    function clearSuggestions() { suggestions = []; suggestionsKey = "" }
    // E46: where a message Cindro sent on its own came from ("Email · Dana Lee",
    // "Morning brief"). "" for an ordinary reply.
    function proactiveSource(ev) {
        if (!ev) return ""
        if (ev.briefing) return ev.briefing.kind === "morning" ? qsTr("Morning brief") : qsTr("Brief")
        var p = ev.proactive
        var items = p ? Lists.toArray(p.items) : []
        if (!items.length) return ""
        var it = items[0]
        var names = { "gmail": qsTr("Email"), "calendar": qsTr("Calendar"), "github": qsTr("GitHub"), "job": qsTr("Job") }
        var src = names[it.source] || qsTr("Heads-up")
        if (items.length > 1) return qsTr("%1 and %2 more").arg(src).arg(items.length - 1)
        var who = it.source === "gmail" ? ("" + (it.sender || "")).replace(/<.*>/, "").replace(/"/g, "").trim() : ""
        return who.length ? src + " · " + who : src
    }
    function suggestionReplies(ev) {
        // Lists from Bridge are Qt wrappers, not JS Arrays (Lists.js).
        return Lists.suggestedReplies(ev)
    }
    // Talker jobs for this chat (jobs.list + job.changed), for the status line.
    property var chatJobs: []
    // The job the status line opened (expanded in Detailed mode).
    property string openJobId: ""
    // Expanded job cards by id. Lives here, not on the card, so a card keeps its
    // state across job.changed updates and the status line can open one.
    property var expandedJobs: ({})
    function setJobExpanded(id, open) {
        var m = Object.assign({}, panel.expandedJobs)
        if (open) m[id] = true
        else delete m[id]
        panel.expandedJobs = m
    }
    // One row per job id, updated in place, so JobCard delegates survive
    // job.changed (a fresh chatJobs array would rebuild every card).
    ListModel { id: jobCardsModel }
    onChatJobsChanged: {
        var ids = panel.chatJobs.map(j => j.id)
        for (var i = jobCardsModel.count - 1; i >= 0; --i)
            if (ids.indexOf(jobCardsModel.get(i).jobId) < 0) jobCardsModel.remove(i)
        for (var k = 0; k < ids.length; ++k) {
            var found = false
            for (var r = 0; r < jobCardsModel.count; ++r)
                if (jobCardsModel.get(r).jobId === ids[k]) { found = true; break }
            if (!found) jobCardsModel.append({ "jobId": ids[k] })
        }
    }
    function jobById(id) { return panel.chatJobs.find(j => j.id === id) || ({}) }
    // The running turn's latest tool status (classic bots) for the status line.
    property string turnStatus: ""
    function refreshJobs() {
        // Drop the old chat's jobs first: Stop cancels every id in chatJobs.
        panel.chatJobs = []
        panel.openJobId = ""
        panel.expandedJobs = ({})
        // Only the reply to the latest request counts: an older snapshot
        // arriving late must not replace a newer one.
        panel.jobListGen++
        panel.jobChangesInFlight = []
        if (panel.chatSessionId.length && bridge.connected) {
            panel.jobListWaiting = true
            bridge.jobsCall("jobs.list", { "session_id": panel.chatSessionId, "active_only": true,
                                           "_tag": panel.jobListTag() })
        } else {
            panel.jobListWaiting = false
        }
    }
    // job.changed rows seen while the latest jobs.list is in flight are newer
    // than its snapshot, so they are replayed on top of it rather than lost.
    property int jobListGen: 0
    property bool jobListWaiting: false
    property var jobChangesInFlight: []
    readonly property string jobListId: Math.random().toString(36).slice(2)
    function jobListTag() { return "chat:" + panel.jobListId + ":" + panel.jobListGen }
    function applyJobChange(jobs, job) {
        if (!job || job.session_id !== panel.chatSessionId) return jobs
        var rest = jobs.filter(j => j.id !== job.id)
        return job.active ? rest.concat([job]) : rest
    }
    Connections {
        target: bridge
        function onJobsResult(method, result, error) {
            // Other views tag their own calls; a superseded request of ours is dropped.
            if (method !== "jobs.list" || !result || result._tag !== panel.jobListTag() || !panel.jobListWaiting)
                return
            var jobs = error ? [] : (result.jobs || []).filter(j => j.session_id === panel.chatSessionId && j.active)
            for (var i = 0; i < panel.jobChangesInFlight.length; ++i)
                jobs = panel.applyJobChange(jobs, panel.jobChangesInFlight[i])
            panel.chatJobs = jobs
            panel.jobListWaiting = false
            panel.jobChangesInFlight = []
        }
        function onConnectedChanged() {
            // job.changed events missed while offline: re-list on reconnect.
            panel.refreshJobs()
        }
        function onJobChanged(job) {
            if (!job || job.session_id !== panel.chatSessionId) return
            if (panel.jobListWaiting)
                panel.jobChangesInFlight = panel.jobChangesInFlight.concat([job])
            panel.chatJobs = panel.applyJobChange(panel.chatJobs, job)
        }
    }
    property bool loadingConversation: false
    // Bound to the next explicit composer send, never to another session or a
    // later queued message. Core discards old task authorization only on send.
    property bool replaceTaskScope: false
    property var projectScope: ({})
    property string projectNotice: ""
    property bool projectSaving: false
    property bool projectPickerRequested: false
    property string projectApprovalId: ""
    readonly property string projectSupportGuidance: Qt.platform.os === "windows" && !bridge.remoteConfigured
        && panel.projectScope.supported === false
        ? qsTr("Local project editing is unavailable on this Windows installation. Connect this app to a Linux Core to work on projects.") : ""
    property string pendingPartial: ""
    property var widgetDrafts: ({})
    property var widgetStates: ({})
    property string openConnectorCardId: ""
    property string pendingConnectorResizeId: ""
    onChatSessionIdChanged: {
        clearSuggestions()
        refreshJobs()
        turnStatus = ""
        replaceTaskScope = false
        projectScope = ({})
        projectNotice = ""
        projectSaving = false
        projectPickerRequested = false
        projectApprovalId = ""
        projectDialog.close()
        panel.loadProjectScope()
        widgetDrafts = ({})
        widgetStates = ({})
        openConnectorCardId = ""
        pendingConnectorResizeId = ""
        pendingPartial = ""
    }
    function loadProjectScope() {
        if (bridge.connected && bridge.sessionId && !bridge.remoteConfigured)
            bridge.policyCall("session.workspace.get", {session_id:bridge.sessionId})
    }
    function openProjectSelection() {
        if (!bridge.connected || bridge.remoteConfigured || panel.busy) return
        if (panel.projectScope.supported === true) {
            panel.projectPickerRequested = false
            projectPath.text = panel.projectScope.cwd || ""
            panel.projectNotice = ""
            projectDialog.open()
        } else {
            panel.projectPickerRequested = true
            panel.loadProjectScope()
        }
    }
    FolderDialog {
        id: projectFolderPicker
        title: qsTr("Choose the project folder for this conversation")
        currentFolder: bridge.folderUrl(projectPath.text || "")
        onAccepted: projectPath.text = bridge.localPath(selectedFolder.toString())
    }
    CindroDialog {
        id: projectDialog
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(540, parent ? parent.width - 32 : 540)
        height: Math.min(parent ? parent.height - 32 : 600,
            projectBody.implicitHeight + topPadding + bottomPadding + implicitHeaderHeight + spacing * 2)
        title: qsTr("Choose a project workspace")
        modal: true
        contentItem: ScrollView {
            id: projectScroll
            contentWidth: availableWidth
            ColumnLayout {
                id: projectBody
                width: projectScroll.availableWidth
                spacing: 14
                Text {
                    Layout.fillWidth: true
                    text: qsTr("Choose the exact project folder on this computer. This conversation gains access only to that project. Home, credentials and Cindro state cannot be selected.")
                    textFormat: Text.PlainText; wrapMode: Text.WordWrap
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                }
                CindroTextField {
                    id: projectPath
                    objectName: "projectWorkspacePath"
                    Layout.fillWidth: true
                    placeholderText: qsTr("Absolute project folder")
                    Accessible.name: placeholderText
                }
                Text {
                    Layout.fillWidth: true
                    text: qsTr("Changing projects ends the previous task's authorization. After selecting it, restate the complete work you want done.")
                    textFormat: Text.PlainText; wrapMode: Text.WordWrap
                    color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12
                }
                Flow {
                    Layout.fillWidth: true; spacing: 8
                    Btn { text: qsTr("Browse this computer"); onClicked: projectFolderPicker.open() }
                    Btn {
                        objectName: "authorizeProjectWorkspace"
                        text: panel.projectSaving ? qsTr("Requesting…") : qsTr("Use this project")
                        variant: "pri"
                        enabledBtn: bridge.connected && !panel.projectSaving && !panel.busy && !bridge.remoteConfigured && !!projectPath.text.trim()
                        onClicked: {
                            panel.projectSaving = true
                            bridge.policyCall("session.workspace.set", {session_id:bridge.sessionId,cwd:bridge.localPath(projectPath.text.trim())})
                        }
                    }
                    Btn { text: qsTr("Cancel"); enabledBtn: !panel.projectSaving; onClicked: projectDialog.close() }
                }
                Text {
                    Layout.fillWidth: true
                    visible: !!panel.projectNotice
                    text: panel.projectNotice
                    textFormat: Text.PlainText; wrapMode: Text.WordWrap
                    color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12
                }
            }
        }
    }
    Connections {
        target: bridge
        function onConnectedChanged() { if (bridge.connected) panel.loadProjectScope() }
        function onPolicyResult(method, result, error) {
            if (!method.startsWith("session.workspace.")) return
            if (result.session_id && result.session_id !== bridge.sessionId) return
            if (method === "session.workspace.set") panel.projectSaving = false
            if (error) { panel.projectPickerRequested = false; panel.projectNotice = error; return }
            if (result.pending_approval && result.applied === false) {
                panel.projectApprovalId = result.approval_id || ""
                panel.projectNotice = qsTr("Project access is waiting for your independent authorization. Current access has not changed.")
                projectDialog.close()
            } else {
                panel.projectScope = result
                if (method === "session.workspace.get" && panel.projectPickerRequested) {
                    panel.projectPickerRequested = false
                    if (result.supported === true) panel.openProjectSelection()
                    else panel.projectNotice = qsTr("Project selection is unavailable for this conversation. Use registered folders in Security & Permissions.")
                }
                if (method === "session.workspace.set") {
                    panel.projectNotice = qsTr("Project workspace selected. Describe the complete task to authorize work in this folder.")
                    panel.replaceTaskScope = true
                    projectDialog.close()
                }
            }
        }
        function onSecurityConfigurationApplied(method, ok, error, approvalId) {
            if (method !== "session.workspace.set") return
            if (!panel.projectApprovalId || approvalId !== panel.projectApprovalId) {
                panel.loadProjectScope()
                return
            }
            panel.projectApprovalId = ""
            panel.projectSaving = false
            panel.projectNotice = error || (ok ? qsTr("Project workspace authorized. Describe the complete new task.") : qsTr("Project access was not changed."))
            if (ok) { panel.replaceTaskScope = true; panel.loadProjectScope() }
        }
    }
    Timer {
        id: partialCommit
        interval: 46
        onTriggered: panel.flushPartial()
    }

    function rowWithId(kind, id) {
        if (!id) return -1
        for (var i = chatModel.count - 1; i >= 0; --i) {
            const row = chatModel.get(i)
            if (row.kind === kind && row.callId === id) return i
        }
        return -1
    }
    function flushPartial() {
        if (!pendingPartial) return
        const index = rowWithId("message", "__partial__")
        if (index < 0)
            chatModel.append({kind: "message", role: "assistant", text: pendingPartial,
                              callId: "__partial__", toolName: "", approvalId: "", risk: "",
                              ok: true, streaming: true})
        else
            chatModel.setProperty(index, "text", pendingPartial)
        Qt.callLater(panel.followTail)
    }
    function finishPartial() {
        const index = rowWithId("message", "__partial__")
        pendingPartial = ""
        if (index < 0) return
        chatModel.setProperty(index, "streaming", false)
        chatModel.setProperty(index, "callId", "")
    }
    // Whether the transcript should follow new output. True while the user is at
    // (or near) the bottom; scrolling up (wheel, drag, flick, scrollbar) clears it
    // so live tool calls / streamed text stop yanking the view back down. Scrolling
    // back to the bottom, sending a message, or opening a session re-pins it.
    property bool chatPinned: true

    // Re-evaluate chatPinned from the CURRENT scroll position. Only called after a
    // user-driven scroll, never after content growth, so a burst of new rows can't
    // un-pin a user who is following along.
    function updateChatPinned() {
        var bottom = chatView.originY + chatView.contentHeight - chatView.height
        panel.chatPinned = chatView.contentHeight <= chatView.height
                           || chatView.contentY >= bottom - 48
    }
    // Auto-scroll for content the user didn't ask for (agent events, widgets,
    // errors): only when pinned.
    function followTail() {
        if (panel.chatPinned)
            chatView.positionViewAtEnd()
    }
    // Explicit jump to the bottom (user sent a message / opened a session).
    function scrollChatToEnd() {
        panel.chatPinned = true
        chatView.positionViewAtEnd()
    }
    function updateConnectorViewport(cardId) {
        if (cardId !== panel.pendingConnectorResizeId)
            return
        panel.pendingConnectorResizeId = ""
        chatView.forceLayout()
        if (!panel.openConnectorCardId) {
            panel.updateChatPinned()
            return
        }
        const row = panel.rowWithId("chat_card", cardId)
        if (row >= 0)
            chatView.positionViewAtIndex(row, ListView.Contain)
    }

    // In-chat right-side panel: the model's PLAN/checklist (top) stacked ON TOP of
    // a live view of the nested agent desktop / chrome tab (below). It auto-opens
    // ONLY when there's something to show — a TODO/plan was created, OR an agent
    // desktop is actually in use (real-screen take-over / an explicit co-work) —
    // NOT merely because a session lazily provisioned a desktop (that fired on the
    // first message, which the user found too eager). The manual "▣ Watch" button
    // still opens it anytime to watch the desktop.
    readonly property bool agentDeskActive: bridge.driving || bridge.coworkerSessionId.length > 0
    // Whether the live agent-desktop view should render at all (a desktop exists).
    readonly property bool showDesktop: bridge.hasAgentDesktop || bridge.driving
                                        || bridge.coworkerSessionId.length > 0
    property bool peekOpen: false
    // M4 BotsPage: the page draws the bot header, so drop the status/detail/context pills
    property bool compact: false
    // M4 / E18.09: the bot this chat is with (face + name on its messages)
    property string botName: "Cindro"
    property string botBody: "blob"
    property string botColour: "#f4f4f5"
    property real peekWidth: 320      // user-resizable (drag the left edge)
    property bool peekResizing: false
    property bool chatSearchOpen: false
    // The model's live plan/checklist (todo_write). Routed to the right-side panel
    // (PLAN card on top of the desktop view) instead of cluttering the transcript.
    property string todoSpec: ""
    property bool todoOpen: true
    // The session the current plan BELONGS to. hasPlan is true only when a plan
    // exists AND it's this session's — so a plan NEVER shows on a fresh/other
    // chat no matter how it got set (new chat, session switch, app reopen, widget
    // replay). This is the robust fix for "old chat's plan showed on a new chat".
    property string todoSpecSession: ""
    readonly property bool hasPlan: panel.todoSpec.length > 0
                                    && panel.todoSpecSession === ("" + bridge.sessionId)
    // The model's live PLAN DOCUMENT (present_plan's full "# title\n\nmarkdown"
    // text) -- shown read-only, Markdown-rendered, in the peek panel BELOW the
    // todo checklist so it's readable at full panel width with room to scroll,
    // instead of squeezed into a chat bubble. The Approve & Build / Request
    // Changes DECISION still only happens in the interactive chat card
    // (ChatDelegate's questionComp) -- this is purely a nicer copy to read.
    // Same session-scoping pattern as todoSpec/todoSpecSession above (guards
    // against a stale plan from a previous chat bleeding into a freshly
    // switched-to one).
    property string planDocText: ""
    property bool planDocOpen: true
    property string planDocSession: ""
    readonly property bool hasPlanDoc: panel.planDocText.length > 0
                                       && panel.planDocSession === ("" + bridge.sessionId)
    // Live subagents (child sessions of THIS chat) — filled from the sub-agent tree.
    // Each: {id,title,agent,status}. Click one to open it + watch its tool calls.
    property var subagents: []
    readonly property bool hasSubagents: panel.subagents.length > 0
    // The helpers still running, minus talker job workers (their job already counts).
    // Simple mode lists none of them, so the status line counts these and Stop
    // reaches them (session.cancel on this chat stops its running children).
    readonly property var runningHelpers: {
        var jobWorkers = panel.chatJobs.map(function (j) { return "" + (j.worker_session_id || "") })
        return panel.subagents.filter(function (k) {
            return (k.status === "running" || k.status === "starting") && jobWorkers.indexOf(k.id) < 0
        })
    }
    // Anything the composer's Stop can end: the bot's turn, its jobs, its helpers.
    readonly property bool workRunning: panel.busy || panel.chatJobs.length > 0 || panel.runningHelpers.length > 0
    // If the CURRENT session is itself a subagent (has a parent), this holds the
    // parent id so we can show a "← Main agent" button to jump back.
    property string currentParentId: ""
    // Auto-open the panel on a new plan, a dispatched subagent, or an active
    // desktop — but an explicit dismissal (✕ / "▣ Hide") STICKS for that session
    // until the user reopens it ("▣ Watch"). Auto-opening from level signals with
    // no snooze is what made the panel pop back open endlessly (jarvis#72).
    // hasSubagents deliberately does NOT auto-open: it flickers false→true on
    // every session switch (subagents=[] then reload), which re-popped the panel.
    property string peekSnoozedSession: "__none__"
    function autoOpenPeek() {
        if (("" + bridge.sessionId) !== peekSnoozedSession)
            peekOpen = true
    }
    onHasPlanChanged: if (hasPlan) autoOpenPeek()
    onHasPlanDocChanged: if (hasPlanDoc) autoOpenPeek()
    onAgentDeskActiveChanged: if (agentDeskActive) autoOpenPeek()
    function refreshSubagents() { if (bridge.connected) bridge.loadSubAgentTree() }
    signal requestComputerPage()   // peek "Full" -> Computer page (AppShell wires it)
    // Slash-command navigation requests (AppShell wires these to page switches).
    signal requestVoice()
    signal requestAgents()
    signal requestSkills()

    property var searchMatches: []
    property int searchIndex: 0
    function runChatSearch(q) {
        var ql = ("" + q).toLowerCase().trim()
        var m = []
        if (ql.length >= 2)
            for (var i = 0; i < chatModel.count; i++)
                if (("" + chatModel.get(i).text).toLowerCase().indexOf(ql) >= 0) m.push(i)
        panel.searchMatches = m
        panel.searchIndex = 0
        if (m.length > 0) chatView.positionViewAtIndex(m[0], ListView.Center)
    }
    function chatSearchNext() {
        if (panel.searchMatches.length === 0) return
        panel.searchIndex = (panel.searchIndex + 1) % panel.searchMatches.length
        chatView.positionViewAtIndex(panel.searchMatches[panel.searchIndex], ListView.Center)
    }
    function closeChatSearch() { panel.chatSearchOpen = false; panel.searchMatches = []; panel.searchIndex = 0 }

    // The session id the transcript currently represents. The chat transcript is a
    // STRICT FUNCTION of this: the reconciler (onSessionIdChanged) wipes the
    // transcript whenever bridge.sessionId changes to anything else — + New, opening
    // another session, deleting the current one, a coworker/voice session taking
    // over, or the daemon assigning a fresh id. This is the single source of truth
    // that previously kept drifting (old/Chrome content lingering under a different
    // or empty session, "+ New" not clearing). Handlers that legitimately (re)load a
    // session set this themselves right after wiping.
    property string chatSessionId: ""

    // Set true between "user sent the first message of a fresh chat" and the daemon
    // assigning that new session its id. In that window the transcript already holds
    // the user's just-typed message FOR the session being born, so the reconciler
    // must ADOPT the incoming id rather than wipe (else the user's own message
    // vanishes the instant the session.create reply lands — the "it removes what I
    // said" bug). Any OTHER session change still wipes.
    property bool pendingNewSession: false

    // Poll the sub-agent tree while the right panel is open so dispatched subagents
    // (and their status) stay live in the pop-out. Cheap (session.list). Runs while
    // a turn is in flight too, so a subagent the MODEL dispatches (agent_start, via
    // MCP — the desktop never sees that call) is detected and auto-opens the panel.
    Timer {
        interval: 2500; repeat: true
        running: bridge.connected && (panel.busy || panel.peekOpen || panel.hasSubagents)
        onTriggered: panel.refreshSubagents()
        // Kick an immediate refresh whenever it starts (e.g. a turn begins).
        onRunningChanged: if (running) panel.refreshSubagents()
    }
    // Model list is populated dynamically from the daemon (onModelsListed). The empty
    // initializer is replaced as soon as the bridge responds to bridge.listModels().
    property var modelOptions: []
    property string selectedModel: modelOptions.length > 0 ? modelOptions[0] : ""

    // Which brain (engine) backs the next session: "codex" (default) or "claude".
    // Changing it re-queries model.list so the model picker shows THAT brain's
    // models. The session.create call passes this as the `brain` param.
    //
    // _availableBrains is populated from settings.get (onSettingsLoaded below).
    // brainOptions is a reactive binding so the brain picker auto-updates.
    property var _availableBrains: ({})
    readonly property var brainOptions: {
        var out = []
        if (_availableBrains.codex === true) out.push("codex")
        if (_availableBrains.claude === true) out.push("claude")
        out.push("api")
        return out.length > 1 ? out : ["codex", "claude", "api"]
    }
    property string selectedBrain: "codex"

    // Repopulate the model list for the chosen brain. onModelsListed only adopts a
    // reply whose brain matches selectedBrain, so stale replies from a quick
    // switch are ignored.
    function selectBrain(brain) {
        if (brain === panel.selectedBrain)
            return
        panel.selectedBrain = brain
        if (bridge.connected)
            bridge.listModels(brain)
    }

    // On startup (and reconnect) fetch settings (brain preference + availability)
    // and the default brain's model list.
    Component.onCompleted: {
        if (Qt.application.arguments.indexOf("--demo") !== -1)
            seedDemo()
        if (bridge.connected) {
            bridge.loadSettings()
            bridge.listModels(panel.selectedBrain)
        }
        if (typeof startPeek !== "undefined" && startPeek)
            panel.peekOpen = true
    }

    // Design preview: set JARVIS_DEMO=1 to seed sample transcript content so the
    // bubbles / chips / diff / approval styling can be reviewed without a daemon.
    // No effect in normal runs. (See Component.onCompleted above.)
    function seedDemo() {
        chatModel.append({ "kind":"message","role":"user","text":"Refactor the auth module and add tests.","callId":"","toolName":"","approvalId":"","risk":"","ok":true,"streaming":false })
        chatModel.append({ "kind":"message","role":"assistant","text":"On it. I'll inspect the current auth flow, extract the token logic into a service, then add coverage. Starting with a quick scan.","callId":"","toolName":"","approvalId":"","risk":"","ok":true,"streaming":false })
        // the unified tool row the live path builds (label from the daemon's ToolLabeler)
        // (I4) Detailed mode reads each as a sentence from desktop/qml/ToolWords.js.
        chatModel.append({ "kind":"tool","role":"tool","text":JSON.stringify({ i: "{\n  \"shell\": \"powershell\",\n  \"command\": \"Get-ChildItem C:\\\\Users\\\\me\\\\src\"\n}", o: "    Directory: C:\\Users\\me\\src\n\nMode  LastWriteTime  Name\nd----  12/13/2026     auth", d: true, l: "Listing the project folder", s: "cindro_gateway" }),"callId":"c0","toolName":"mcp__cindro_gateway__office_pc__shell_run","approvalId":"","risk":"","ok":true,"streaming":false })
        chatModel.append({ "kind":"tool","role":"tool","text":JSON.stringify({ i: "{\"app\":\"chrome\"}", o: "Chrome is open on the agent desktop.", d: true, l: "Opening an app" }),"callId":"c3","toolName":"computer_use__app_launch","approvalId":"","risk":"","ok":true,"streaming":false })
        chatModel.append({ "kind":"tool","role":"tool","text":JSON.stringify({ i: "{\"file_path\":\"/home/me/src/README.md\"}", o: "# Auth service\nIssues and verifies session tokens.", d: true, l: "Reading a file" }),"callId":"c4","toolName":"Read","approvalId":"","risk":"","ok":true,"streaming":false })
        chatModel.append({ "kind":"tool","role":"tool","text":JSON.stringify({ i: "{\"cmd\":\"rg -n 'token' src/auth\"}", o: "src/auth/login.ts:42  const token = sign(user)\nsrc/auth/mw.ts:11   verify(token)", d: true, l: "Searching the code" }),"callId":"c1","toolName":"shell","approvalId":"","risk":"","ok":true,"streaming":false })
        chatModel.append({ "kind":"tool","role":"tool","text":JSON.stringify({ i: "{\"text\":\"Token logic now lives in src/auth/token.ts\"}", o: "ok", d: true, l: "" }),"callId":"c5","toolName":"mcp__cindro__notes_append","approvalId":"","risk":"","ok":true,"streaming":false })
        chatModel.append({ "kind":"tool","role":"tool","text":JSON.stringify({ i: "{\"path\":\"src/auth/token.ts\"}", o: "", d: false, l: "Editing src/auth/token.ts" }),"callId":"c2","toolName":"write_file","approvalId":"","risk":"","ok":true,"streaming":false })
        chatModel.append({ "kind":"diff","role":"tool","text":"--- a/src/auth/token.ts\n+++ b/src/auth/token.ts\n+export function sign(user) {\n+  return jwt(user, KEY)\n-  // old inline impl\n }","callId":"","toolName":"src/auth/token.ts","approvalId":"","risk":"","ok":true,"streaming":false })
        chatModel.append({ "kind":"approval","role":"system","text":"Run the test suite with network access enabled?","callId":"","toolName":"","approvalId":"a1","risk":"medium","ok":true,"streaming":false })
        // a talker aside (Detailed only) and a send_message reply with chips
        chatModel.append({ "kind":"message","role":"assistant","text":"Checking the job before answering.","callId":"","toolName":"","approvalId":"","risk":"aside","ok":true,"streaming":false })
        chatModel.append({ "kind":"message","role":"assistant","text":"The tests are running on your laptop now. Want me to open a pull request when they pass?","callId":"sugg-demo","toolName":"","approvalId":"","risk":"","ok":true,"streaming":false })
        panel.suggestions = ["Yes, open it", "Just tell me the result", "Stop the job"]
        panel.suggestionsKey = "sugg-demo"
        // --demo-helper: a running helper (a classic bot's subagent) instead of a job
        if (Qt.application.arguments.indexOf("--demo-helper") !== -1) {
            panel.subagents = [{ "id": "demo-helper", "title": "Comparing flight prices", "agent": "researcher",
                                 "status": "running", "updated": Date.now() }]
            return
        }
        // one running job for the status line
        panel.chatJobs = [{ "id": "job_demo", "title": "Run the auth tests", "status": "Running the test suite",
                            "state": "running", "active": true, "started": Date.now() - 83000, "status_at": Date.now() }]
    }

    // Freeze the in-flight "thinking" row (if any) at a turn-segment boundary:
    // stamp its end timestamp (the ChatDelegate ticking label reads a falsy `e`
    // as still-active) and clear the ref so the next thinking chunk starts a
    // fresh row rather than appending to this now-closed one.
    function freezeThinkingRow() {
        if (panel.thinkingRowId === "")
            return
        for (var fi = chatModel.count - 1; fi >= 0; fi--) {
            var frow = chatModel.get(fi)
            if (frow.kind === "thinking" && frow.callId === panel.thinkingRowId) {
                var fd = { t: "", s: 0, e: 0 }
                try { fd = JSON.parse(frow.text) } catch (e) {}
                fd.e = Date.now()
                chatModel.setProperty(fi, "text", JSON.stringify(fd))
                break
            }
        }
        panel.thinkingRowId = ""
    }

    // Append a normalized brain event (Contract B) to the transcript. Shared by
    // live session events and replayed history. `live` distinguishes the two: live
    // assistant messages stream in character-by-character (typewriter), while history
    // replay shows full text at once. `live` also drives the turn-in-flight `busy`
    // flag (Stop button) — only real-time events start/clear it.
    function appendEvent(ev, live) {
        var kind = ev.kind !== undefined ? ev.kind : ""
        // Any live event other than the turn terminators means the model is working.
        if (live && ["turn_started", "thinking", "message_delta", "tool_call"].includes(kind))
            panel.busy = true
        switch (kind) {
        case "turn_started":
            panel.finishPartial()
            if (live) panel.turnStatus = ""
            break
        case "message_delta":
            panel.freezeThinkingRow()
            panel.thinking = false
            if (live && typeof ev.text === "string") {
                panel.pendingPartial = (panel.pendingPartial + ev.text).slice(0, 12000)
                if (!partialCommit.running) partialCommit.start()
            }
            break
        case "thinking": {
            panel.thinking = true
            var thinkChunk = ev.text !== undefined ? ("" + ev.text) : ""
            if (panel.thinkingRowId === "") {
                // First chunk of a fresh reasoning stretch: start a new row (same
                // JSON-envelope-in-text idiom as the tool-call merge below, keyed
                // by a generated callId so later chunks can find + extend it).
                var tid = "think-" + Date.now() + "-" + Math.floor(Math.random() * 100000)
                panel.thinkingRowId = tid
                chatModel.append({
                    "kind": "thinking", "role": "tool",
                    "text": JSON.stringify({ t: thinkChunk, s: Date.now(), e: 0 }),
                    "callId": tid, "toolName": "", "approvalId": "", "risk": "", "ok": true,
                    "streaming": false
                })
            } else {
                // Same turn's reasoning continues: append to the existing row.
                for (var thi = chatModel.count - 1; thi >= 0; thi--) {
                    var thRow = chatModel.get(thi)
                    if (thRow.kind === "thinking" && thRow.callId === panel.thinkingRowId) {
                        var thd = { t: "", s: Date.now(), e: 0 }
                        try { thd = JSON.parse(thRow.text) } catch (e) {}
                        thd.t = ("" + thd.t) + thinkChunk
                        chatModel.setProperty(thi, "text", JSON.stringify(thd))
                        break
                    }
                }
            }
            break
        }
        case "message":
            var msgRole = ev.role !== undefined ? ev.role : "assistant"
            var standaloneMessage = msgRole === "teammate" || ev.source === "reminder"
            if (!standaloneMessage) {
                panel.freezeThinkingRow()
                panel.thinking = false
            }
            var turnReply = msgRole === "assistant" && !standaloneMessage
            var partialIndex = turnReply ? panel.rowWithId("message", "__partial__") : -1
            if (turnReply) panel.pendingPartial = ""
            if (partialIndex >= 0) {
                chatModel.setProperty(partialIndex, "text", ev.text || "")
                panel.finishPartial()
                // The streamed reply keeps its chips too (finishPartial cleared its id).
                var streamedReplies = panel.suggestionReplies(ev)
                if (streamedReplies.length) {
                    var streamedKey = "sugg-" + Date.now() + "-" + partialIndex
                    chatModel.setProperty(partialIndex, "callId", streamedKey)
                    panel.suggestions = streamedReplies
                    panel.suggestionsKey = streamedKey
                } else if (ev.aside !== true) panel.clearSuggestions()
                break
            }
            if (msgRole === "user") panel.clearSuggestions()
            var replies = msgRole === "assistant" ? panel.suggestionReplies(ev) : []
            var suggKey = replies.length ? "sugg-" + Date.now() + "-" + chatModel.count : ""
            chatModel.append({
                "kind": "message",
                "role": msgRole,
                "text": ev.text !== undefined ? ev.text : "",
                "callId": suggKey, "toolName": msgRole === "teammate" ? (ev.sender_name || "")
                    : msgRole === "assistant" ? panel.proactiveSource(ev) : "",
                "approvalId": "", "risk": ev.aside === true ? "aside" : "", "ok": true,
                "streaming": false
            })
            if (replies.length) { panel.suggestions = replies; panel.suggestionsKey = suggKey }
            else if (turnReply && ev.aside !== true) panel.clearSuggestions()
            break
        case "tool_call":
            panel.freezeThinkingRow()
            panel.thinking = false
            // ONE unified "tool" row per call. `text` carries a JSON envelope
            // {i:input, o:output, d:done, s:server} so the delegate can show a
            // collapsed card (spinner while running) that expands to input+output —
            // no new model roles needed. The matching tool_result merges in below.
            chatModel.append({
                "kind": "tool", "role": "tool",
                "text": JSON.stringify({
                    i: ev.args !== undefined ? JSON.stringify(ev.args, null, 2) : "",
                    o: "", d: false, s: ev.server !== undefined ? ("" + ev.server) : "",
                    l: ev.label !== undefined ? ("" + ev.label) : ""
                }),
                "callId": ev.call_id !== undefined ? ev.call_id : "",
                "toolName": ev.name !== undefined ? ev.name : "tool",
                "approvalId": "", "risk": "", "ok": true, "streaming": false
            })
            if (live) panel.turnStatus = ("" + (ev.status || ev.label || "")).trim()
            break
        case "tool_result": {
            var cid = ev.call_id !== undefined ? ev.call_id : ""
            var outp = ev.output !== undefined ? ("" + ev.output) : ""
            var okv = ev.ok !== false
            // The result may ALSO carry the call's input/name/server (codex reports a
            // completed call as one item), so the card can show input + name + output.
            var inp = ev.args !== undefined ? JSON.stringify(ev.args, null, 2) : ""
            var nm = (ev.name !== undefined && ("" + ev.name).length > 0) ? ("" + ev.name) : ""
            var srv = ev.server !== undefined ? ("" + ev.server) : ""
            var merged = false
            if (cid.length > 0) {
                for (var ti = chatModel.count - 1; ti >= 0; ti--) {
                    var row = chatModel.get(ti)
                    if (row.kind === "tool" && row.callId === cid) {
                        var d = { i: "", o: "", d: false, s: "" }
                        try { d = JSON.parse(row.text) } catch (e) {}
                        d.o = outp; d.d = true
                        if ((!d.i || d.i.length === 0) && inp.length > 0) d.i = inp
                        if ((!d.s || d.s.length === 0) && srv.length > 0) d.s = srv
                        if (ev.detail !== undefined) d.x = ev.detail
                        if ((!d.l || d.l.length === 0) && ev.label !== undefined) d.l = "" + ev.label
                        chatModel.setProperty(ti, "text", JSON.stringify(d))
                        chatModel.setProperty(ti, "ok", okv)
                        if (nm.length > 0 && (row.toolName === "" || row.toolName === "tool"))
                            chatModel.setProperty(ti, "toolName", nm)
                        merged = true
                        break
                    }
                }
            }
            if (!merged) {
                chatModel.append({
                    "kind": "tool", "role": "tool",
                    "text": JSON.stringify({ i: inp, o: outp, d: true, s: srv,
                                             l: ev.label !== undefined ? "" + ev.label : "",
                                             x: ev.detail !== undefined ? ev.detail : null }),
                    "callId": cid, "toolName": nm.length > 0 ? nm : "result",
                    "approvalId": "", "risk": "", "ok": okv, "streaming": false
                })
            }
            break
        }
        case "chat_card":
            panel.freezeThinkingRow()
            if (ev.card_type === "widget" && ev.card_id && ev.spec) {
                const at = panel.rowWithId("generated_widget", ev.card_id)
                const spec = JSON.stringify(ev.spec)
                if (at >= 0) {
                    if (widgetStates[ev.card_id]) {
                        const previous = JSON.parse(chatModel.get(at).text)
                        const current = WidgetState.keepUnchangedBindings(previous, ev.spec, widgetStates[ev.card_id])
                        widgetStates = Object.assign({}, widgetStates, {[ev.card_id]: current})
                    }
                    chatModel.setProperty(at, "text", spec)
                    chatModel.setProperty(at, "toolName", ev.title || "")
                } else {
                    chatModel.append({kind: "generated_widget", role: "tool", text: spec,
                                      callId: ev.card_id, toolName: ev.title || "",
                                      approvalId: "", risk: "", ok: true, streaming: false})
                }
                break
            }
            const existingApproval = ev.card_type === "approval" ? panel.rowWithId("chat_card", ev.card_id) : -1
            if (existingApproval >= 0) {
                chatModel.setProperty(existingApproval, "text", JSON.stringify(ev))
                break
            }
            chatModel.append({
                "kind": "chat_card", "role": "system", "text": JSON.stringify(ev),
                "callId": "" + ev.card_id, "toolName": "", "approvalId": "" + ev.card_id,
                "risk": "", "ok": true, "streaming": false
            })
            break
        case "attachment":
            if (ev.file_id && panel.rowWithId("attachment", ev.file_id) < 0)
                chatModel.append({kind: "attachment", role: "tool", text: JSON.stringify(ev),
                                  callId: ev.file_id, toolName: "", approvalId: "",
                                  risk: "", ok: true, streaming: false})
            break
        case "approval":
            panel.freezeThinkingRow()
            panel.thinking = false
            chatModel.append({
                "kind": "approval", "role": "system",
                "text": ev.summary !== undefined ? ev.summary : "Approval requested",
                "callId": "", "toolName": "",
                "approvalId": ev.approval_id !== undefined ? ev.approval_id : "",
                "risk": ev.risk !== undefined ? ("" + ev.risk) : "", "ok": true,
                "streaming": false
            })
            break
        case "diff":
            panel.freezeThinkingRow()
            chatModel.append({
                "kind": "diff", "role": "tool",
                "text": ev.patch !== undefined ? ev.patch : "",
                "callId": "", "toolName": ev.path !== undefined ? ev.path : "diff",
                "approvalId": "", "risk": "", "ok": true, "streaming": false
            })
            break
        case "error":
            panel.finishPartial()
            panel.freezeThinkingRow()
            panel.thinking = false
            panel.busy = false
            chatModel.append({
                "kind": "error", "role": "system",
                "text": ev.message !== undefined ? ev.message : "error",
                "callId": "", "toolName": "", "approvalId": "", "risk": "", "ok": true,
                "streaming": false
            })
            break
        case "final":
            panel.finishPartial()
            panel.freezeThinkingRow()
            panel.thinking = false
            panel.busy = false
            break
        default:
            break
        }
    }

    // ---- Windowed history (fast session open) ------------------------------
    // Fold one page of stored events into ListModel rows in PLAIN JS (no model
    // reads/writes per event), so a page lands in the transcript as a single
    // batch. Mirrors appendEvent(ev, false) row-for-row. Returns
    // {rows, running, openThinkId}: `running` = a turn_started with no final yet.
    function foldHistory(events) {
        var rows = []
        var byCall = Object.create(null)
        var byWidget = Object.create(null)
        var byApproval = Object.create(null)
        var byAttachment = Object.create(null)
        var thinkIdx = -1          // open thinking row
        var thinkData = null
        var running = false
        var suggest = null         // the last send_message's suggested replies, until a reply
        function mk(kind, role, text, extra) {
            var r = { "kind": kind, "role": role, "text": text, "callId": "",
                      "toolName": "", "approvalId": "", "risk": "", "ok": true,
                      "streaming": false }
            if (extra) for (var k in extra) r[k] = extra[k]
            return r
        }
        function tsOf(ev) { return (ev.ts !== undefined && ev.ts > 0) ? Number(ev.ts) : Date.now() }
        function closeThink(ts) {
            if (thinkIdx < 0) return
            thinkData.e = Math.max(ts, thinkData.s + 1)
            rows[thinkIdx].text = JSON.stringify(thinkData)
            thinkIdx = -1; thinkData = null
        }
        function cut(ev, txt) {
            return ev.truncated === true
                ? txt + "\n… (" + (ev.full_chars !== undefined ? ev.full_chars : "many")
                      + " chars total — truncated for display)"
                : txt
        }
        for (var i = 0; i < events.length; i++) {
            var ev = events[i]
            var kind = ev.kind !== undefined ? "" + ev.kind : ""
            var ts = tsOf(ev)
            switch (kind) {
            case "turn_started": running = true; break
            case "final": closeThink(ts); running = false; break
            case "thinking": {
                var chunk = ev.text !== undefined ? "" + ev.text : ""
                if (thinkIdx >= 0) { thinkData.t += chunk; break }
                thinkData = { t: chunk, s: ts, e: 0 }
                rows.push(mk("thinking", "tool", "", { "callId": "think-h" + i + "-" + ts }))
                thinkIdx = rows.length - 1
                break
            }
            case "message":
                if (ev.role !== "teammate" && ev.source !== "reminder") closeThink(ts)
                var hRole = ev.role !== undefined ? "" + ev.role : "assistant"
                var hReplies = hRole === "assistant" ? panel.suggestionReplies(ev) : []
                var hKey = hReplies.length ? "sugg-h" + i + "-" + ts : ""
                rows.push(mk("message", hRole,
                             cut(ev, ev.text !== undefined ? "" + ev.text : ""),
                             { toolName: ev.role === "teammate" ? (ev.sender_name || "")
                                   : hRole === "assistant" ? panel.proactiveSource(ev) : "",
                               risk: ev.aside === true ? "aside" : "", callId: hKey }))
                if (hReplies.length) suggest = { "key": hKey, "replies": hReplies }
                else if (hRole === "user" || (hRole === "assistant" && ev.aside !== true)) suggest = null
                break
            case "tool_call": {
                closeThink(ts)
                var cid = ev.call_id !== undefined ? "" + ev.call_id : ""
                rows.push(mk("tool", "tool", JSON.stringify({
                    i: ev.args !== undefined ? JSON.stringify(ev.args, null, 2) : "",
                    o: "", d: false, s: ev.server !== undefined ? "" + ev.server : "",
                    l: ev.label !== undefined ? "" + ev.label : "" }),
                    { "callId": cid, "toolName": ev.name !== undefined ? "" + ev.name : "tool" }))
                if (cid.length > 0) byCall[cid] = rows.length - 1
                break
            }
            case "tool_result": {
                closeThink(ts)
                var rcid = ev.call_id !== undefined ? "" + ev.call_id : ""
                var outp = cut(ev, ev.output !== undefined ? "" + ev.output : "")
                var inp = ev.args !== undefined ? JSON.stringify(ev.args, null, 2) : ""
                var nm = (ev.name !== undefined && ("" + ev.name).length > 0) ? "" + ev.name : ""
                var srv = ev.server !== undefined ? "" + ev.server : ""
                var at = (rcid.length > 0 && byCall[rcid] !== undefined) ? byCall[rcid] : -1
                if (at >= 0) {
                    var d = { i: "", o: "", d: false, s: "" }
                    try { d = JSON.parse(rows[at].text) } catch (e) {}
                    d.o = outp; d.d = true
                    if ((!d.i || d.i.length === 0) && inp.length > 0) d.i = inp
                    if ((!d.s || d.s.length === 0) && srv.length > 0) d.s = srv
                    if (ev.detail !== undefined) d.x = ev.detail
                    if ((!d.l || d.l.length === 0) && ev.label !== undefined) d.l = "" + ev.label
                    rows[at].text = JSON.stringify(d)
                    rows[at].ok = ev.ok !== false
                    if (nm.length > 0 && (rows[at].toolName === "" || rows[at].toolName === "tool"))
                        rows[at].toolName = nm
                } else {
                    rows.push(mk("tool", "tool", JSON.stringify({ i: inp, o: outp, d: true, s: srv,
                                                                  l: ev.label !== undefined ? "" + ev.label : "",
                                                                  x: ev.detail !== undefined ? ev.detail : null }),
                                 { "callId": rcid, "toolName": nm.length > 0 ? nm : "result",
                                   "ok": ev.ok !== false }))
                }
                break
            }
            case "chat_card":
                closeThink(ts)
                if (ev.card_type === "widget" && ev.card_id && ev.spec) {
                    const row = mk("generated_widget", "tool", JSON.stringify(ev.spec),
                                   {callId: ev.card_id, toolName: ev.title || ""})
                    const at = byWidget[ev.card_id]
                    if (at !== undefined)
                        rows[at] = row
                    else {
                        byWidget[ev.card_id] = rows.length
                        rows.push(row)
                    }
                    break
                }
                if (ev.card_type === "approval") {
                    const at = byApproval[ev.card_id]
                    if (at !== undefined) {
                        rows[at].text = JSON.stringify(ev)
                        break
                    }
                    byApproval[ev.card_id] = rows.length
                }
                rows.push(mk("chat_card", "system", JSON.stringify(ev),
                             { "callId": "" + ev.card_id, "approvalId": "" + ev.card_id }))
                break
            case "attachment":
                if (ev.file_id && byAttachment[ev.file_id] === undefined) {
                    byAttachment[ev.file_id] = rows.length
                    rows.push(mk("attachment", "tool", JSON.stringify(ev), {callId: ev.file_id}))
                }
                break
            case "approval":
                closeThink(ts)
                rows.push(mk("approval", "system",
                             ev.summary !== undefined ? "" + ev.summary : "Approval requested",
                             { "approvalId": ev.approval_id !== undefined ? "" + ev.approval_id : "",
                               "risk": ev.risk !== undefined ? "" + ev.risk : "" }))
                break
            case "diff":
                closeThink(ts)
                rows.push(mk("diff", "tool", cut(ev, ev.patch !== undefined ? "" + ev.patch : ""),
                             { "toolName": ev.path !== undefined ? "" + ev.path : "diff" }))
                break
            case "error":
                closeThink(ts)
                running = false
                rows.push(mk("error", "system", ev.message !== undefined ? "" + ev.message : "error"))
                break
            default:
                break
            }
        }
        // A reasoning block still open at the end of the page: if the turn is live
        // it's still being written (leave e=0); otherwise stamp it closed.
        var openThinkId = ""
        if (thinkIdx >= 0) {
            if (running) {
                rows[thinkIdx].text = JSON.stringify(thinkData)
                openThinkId = rows[thinkIdx].callId
            } else {
                closeThink(thinkData.s + 1)
            }
        }
        return { "rows": rows, "running": running, "openThinkId": openThinkId, "suggest": suggest }
    }

    // An older page's tool CALL whose result is already on screen (as an orphan
    // "result" card at the top of the newer page): fold the call's input/name
    // into that card instead of showing two halves. Returns true when merged.
    function mergeOlderCall(r) {
        var n = Math.min(chatModel.count, 80)
        for (var i = 0; i < n; i++) {
            var row = chatModel.get(i)
            if (row.kind !== "tool" || row.callId !== r.callId)
                continue
            var cur = { i: "", o: "", d: true, s: "" }, old = { i: "", s: "" }
            try { cur = JSON.parse(row.text) } catch (e) {}
            try { old = JSON.parse(r.text) } catch (e2) {}
            if ((!cur.i || cur.i.length === 0) && old.i) cur.i = old.i
            if ((!cur.s || cur.s.length === 0) && old.s) cur.s = old.s
            chatModel.setProperty(i, "text", JSON.stringify(cur))
            if (row.toolName === "result" || row.toolName === "tool" || row.toolName === "")
                chatModel.setProperty(i, "toolName", r.toolName)
            return true
        }
        return false
    }

    // Pull the next older page when the transcript is scrolled to (near) its top.
    function maybeLoadOlder() {
        if (!bridge.historyHasMore || bridge.historyLoadingOlder || chatModel.count === 0)
            return
        if (chatView.contentY - chatView.originY > 600)
            return
        bridge.loadOlderHistory()
    }

    // Show the OPEN session's brain/model in the pickers (it's fixed per session).
    function adoptSessionModel() {
        var b = "" + bridge.sessionBrain
        var m = "" + bridge.sessionModel
        if (b.length === 0)
            return
        if (b !== panel.selectedBrain) {
            panel.selectedBrain = b
            // Show the session's model right away; onModelsListed then fills in
            // the rest of that brain's catalog and keeps it selected.
            if (m.length > 0) {
                panel.modelOptions = [m]
                panel.selectedModel = m
            }
            if (bridge.connected)
                bridge.listModels(b)
            return
        }
        if (m.length > 0) {
            if (panel.modelOptions.indexOf(m) < 0) {
                var o = panel.modelOptions.slice()
                o.unshift(m)
                panel.modelOptions = o
            }
            panel.selectedModel = m
        }
    }

    // ---- Bridge wiring (Contract A client + Contract B rendering) ----------
    Connections {
        target: bridge

        // Sub-agent tree arrived: keep only the children of THIS chat as the live
        // subagents shown in the right-side pop-out.
        function onSubAgentTree(rows) {
            var kids = []
            var pid = ""
            for (var i = 0; i < rows.length; i++) {
                var r = rows[i]
                var rid = "" + (r.id !== undefined ? r.id : "")
                var rparent = "" + (r.parent !== undefined ? r.parent : "")
                // A child needs a REAL parent match. Without the length guard, a
                // fresh chat (sessionId "") matched every root session ("" == "")
                // and listed ALL chats as subagents (jarvis#72).
                if (rparent.length > 0 && rparent === ("" + bridge.sessionId)) {
                    var raw = "" + (r.status !== undefined ? r.status : "")
                    // Core helpers report worker_* states: map them so a running,
                    // failed or finished helper shows instead of vanishing.
                    var rstatus = raw === "waiting_action" ? "running" : raw === "worker_failed" ? "error"
                                : raw === "worker_complete" ? "done" : raw
                    var updated = Number(r.updated || 0)
                    if (updated > 0 && updated < 1e12) updated *= 1000
                    var recent = updated > 0 && Date.now() - updated < 30 * 60000
                    if (rstatus === "running" || rstatus === "starting" || rstatus === "error" || recent)
                        kids.push({
                            "id": rid,
                            "title": "" + (r.title !== undefined ? r.title : ""),
                            "agent": "" + (r.agent !== undefined ? r.agent : (r.brain !== undefined ? r.brain : "")),
                            "status": rstatus,
                            "updated": updated
                        })
                }
                // Is the CURRENT session itself a child? remember its parent.
                if (rid === ("" + bridge.sessionId) && rparent.length > 0)
                    pid = rparent
            }
            panel.subagents = kids
            panel.currentParentId = pid
        }
        // A subagent was dispatched (by the user via the palette OR by the model):
        // open the panel (unless the user dismissed it for this session) + refresh
        // the list so it shows up immediately.
        function onAgentDispatched(sessionId, agent) {
            // Simple mode: one chat per bot. The status line shows the helper; the
            // side panel (with its Workers list) is Detailed-only.
            if (Theme.detailedChat)
                panel.autoOpenPeek()
            panel.refreshSubagents()
        }

        function onModelsListed(brain, models) {
            // Ignore replies for a brain the user is no longer on (e.g. a stale
            // reply after a quick codex<->claude switch). Empty brain = legacy
            // reply with no brain field; accept it for the current selection.
            if (brain && brain.length > 0 && brain !== panel.selectedBrain)
                return
            if (models && models.length > 0) {
                // Prefer the OPEN session's stored model (it's fixed per session),
                // then the user's current pick, then the brain's default (first).
                var opts = models.slice()
                var want = ""
                if (bridge.sessionModel.length > 0 && bridge.sessionBrain === panel.selectedBrain)
                    want = bridge.sessionModel
                else if (opts.indexOf(panel.selectedModel) >= 0)
                    want = panel.selectedModel
                if (want.length > 0 && opts.indexOf(want) < 0)
                    opts.unshift(want)   // a model the catalog no longer lists: still show it
                panel.modelOptions = opts
                panel.selectedModel = want.length > 0 ? want : opts[0]
            }
        }

        // The open session's brain/model arrived with its history: show THAT in the
        // pickers (the session runs on it regardless of what the picker says).
        function onSessionMetaChanged() {
            panel.adoptSessionModel()
        }

        // When the daemon connects after the panel loaded, fetch settings (to pick
        // up default_brain / available_brains) then fetch that brain's model list.
        function onConnectedChanged() {
            if (bridge.connected) {
                bridge.loadSettings()
                bridge.listModels(panel.selectedBrain)
            }
        }

        // settings.get response: update available brains and honour stored default.
        function onSettingsLoaded(s) {
            panel._availableBrains = s.available_brains !== undefined ? s.available_brains : ({})
            var db = s.default_brain !== undefined ? ("" + s.default_brain) : ""
            // An opened session pins its own brain — don't flip the picker back to
            // the default brain under it (settings reload on every reconnect).
            if (bridge.sessionBrain.length > 0)
                return
            if (db.length > 0 && db !== panel.selectedBrain)
                panel.selectBrain(db)   // updates selectedBrain + re-queries model list
        }

        // Launch / toggle-to-visible: land in a FRESH chat, never an old/Chrome
        // session. Skipped only if a turn is actively generating (don't kill it).
        function onNewChatRequested() {
            if (panel.compact) return
            if (!panel.busy)
                panel.startNewChat()
        }

        // THE reconciler. The transcript belongs to exactly ONE session
        // (panel.chatSessionId). The moment the live session changes out from under
        // it — via ANY path (+ New clears it, opening another session, deleting the
        // current one, a coworker/voice session, the daemon minting a fresh id) — wipe
        // the transcript so content from the old session can never linger under a
        // different (or empty) session. Every m_sessionId transition emits
        // sessionIdChanged, so this one handler closes all the leaks the per-path
        // fixes kept missing. onSessionHistory/onSessionEvent re-stamp chatSessionId
        // when they legitimately (re)populate the transcript.
        function onSessionIdChanged() {
            // Drop the old session's subagents + reload this session's children.
            panel.subagents = []
            panel.refreshSubagents()
            if (bridge.sessionId === panel.chatSessionId)
                return
            // Our own fresh chat just got its daemon id: the transcript already holds
            // the user's first message for THIS session — adopt, don't wipe.
            if (panel.pendingNewSession && bridge.sessionId.length > 0) {
                panel.pendingNewSession = false
                panel.chatSessionId = bridge.sessionId
                return
            }
            // Genuine switch (open another / delete current / + New / coworker /
            // voice / cleared): the transcript no longer belongs here — wipe it,
            // INCLUDING the old session's PLAN card (it's per-session; a stale
            // plan haunting a fresh chat was part of the jarvis#72 leak).
            chatModel.clear()
            panel.todoSpec = ""
            // Clear the plan's OWNING session too (matching startNewChat()'s explicit
            // double-clear — otherwise todoSpecSession lingers pointing at the old chat
            // and could resurrect the old plan under the new session) AND the plan-doc
            // fields: planDocText/planDocSession (PR #132) were added as siblings to
            // todoSpec/todoSpecSession but never wired into this reset, so reopening a
            // session that once had a plan doc re-showed the stale doc.
            panel.todoSpecSession = ""
            panel.planDocText = ""
            panel.planDocSession = ""
            panel.thinking = false
            panel.thinkingRowId = ""
            panel.busy = false
            panel.pendingNewSession = false
            panel.chatSessionId = bridge.sessionId
        }

        // Opening a stored session from the Sessions page: clear + replay.
        function onSessionOpened(sessionId) {
            chatModel.clear()
            panel.loadingConversation = true
            panel.thinking = false
            panel.thinkingRowId = ""
            panel.busy = false
        }
        function onSessionHistory(sessionId, events) {
            // Guard against a stale async reply: if + New (or opening another
            // session) changed the current session while this history fetch was
            // in flight, replaying it would paint the old session's content into
            // a chat that no longer owns it. Only replay for the CURRENT session.
            if (sessionId !== bridge.sessionId)
                return
            panel.thinkingRowId = ""
            panel.thinking = false
            panel.loadingConversation = false
            panel.chatSessionId = sessionId   // the transcript now represents this session
            // History replay (windowed): fold the page into rows in plain JS, then
            // hand the ListModel ONE batch. The old path appended event-by-event,
            // each tool_result/thinking chunk re-scanning + JSON round-tripping rows
            // through the live model — O(n²) on long chats (the ~40 s open).
            var fold = panel.foldHistory(events)
            chatModel.clear()
            if (fold.rows.length > 0)
                chatModel.append(fold.rows)
            if (fold.suggest) { panel.suggestions = fold.suggest.replies; panel.suggestionsKey = fold.suggest.key }
            else panel.clearSuggestions()
            // A turn still running on the daemon (turn_started with no final yet):
            // show Stop so it can be interrupted from here.
            panel.busy = fold.running
            if (fold.openThinkId.length > 0) {
                panel.thinkingRowId = fold.openThinkId   // live chunks keep extending it
                panel.thinking = true
            }
            // Restore the widgets THIS session rendered (they live on a separate bus,
            // not in the event history) so reopening a session brings them back.
            bridge.replaySessionWidgets(sessionId)
            // The history has no question cards (they are not transcript events):
            // bring back this chat's open ask_user questions.
            bridge.surfaceQuestions()
            panel.scrollChatToEnd()
            if (panel.visible) chatSwitchAnim.restart()
            // A short page that doesn't fill the view: keep pulling older ones.
            Qt.callLater(panel.maybeLoadOlder)
        }
        // An OLDER page (scrolled to the top / "Load earlier"): prepend it above the
        // current rows. ListView keeps the visible rows anchored, so no jump.
        function onSessionHistoryOlder(sessionId, events) {
            if (sessionId !== bridge.sessionId)
                return
            var fold = panel.foldHistory(events)
            // Pair a call in this older page with its result already shown as an
            // orphan card in the newer page (the page boundary split them).
            var keep = []
            for (var i = 0; i < fold.rows.length; i++) {
                var r = fold.rows[i]
                if (r.kind === "tool" && r.callId.length > 0 && panel.mergeOlderCall(r))
                    continue
                if (r.kind === "generated_widget" || r.kind === "attachment" || r.kind === "chat_card") {
                    const at = panel.rowWithId(r.kind, r.callId)
                    if (at >= 0) {
                        const latest = chatModel.get(at)
                        r.text = latest.text
                        r.toolName = latest.toolName
                        chatModel.remove(at)
                    }
                }
                keep.push(r)
            }
            for (var k = keep.length - 1; k >= 0; k--)
                chatModel.insert(0, keep[k])
            Qt.callLater(panel.maybeLoadOlder)
        }
        // Fill the in-chat session switcher's list (bridge.listSessions()).
        function onSessionsListed(list) {
            sessionModel.clear()
            for (var i = 0; i < list.length && i < 40; i++) {
                var s = list[i]
                sessionModel.append({
                    "sid":   s.id !== undefined ? "" + s.id : "",
                    "title": (s.title !== undefined && ("" + s.title).length > 0)
                             ? "" + s.title : "Untitled session",
                    "brain": s.brain !== undefined ? "" + s.brain : ""
                })
            }
        }

        function onErrorOccurred(message) {
            appendError(message, "")
        }

        function onConnectionErrorOccurred(message, trustFailure) {
            appendError(message, trustFailure ? "connection-trust" : "connection")
        }

        function appendError(message, category) {
            panel.loadingConversation = false
            panel.freezeThinkingRow()
            panel.busy = false
            const lastIndex = chatModel.count - 1
            if (category.length && lastIndex >= 0) {
                const last = chatModel.get(lastIndex)
                if (last.kind === "error" && last.toolName === category) {
                    if (last.text.length < 1400 && !last.text.includes(message))
                        chatModel.setProperty(lastIndex, "text", last.text + "\n" + message)
                    return
                }
            }
            chatModel.append({
                "kind": "error", "role": "system", "text": message,
                "callId": "", "toolName": category, "approvalId": "", "risk": "", "ok": true,
                "streaming": false
            })
            panel.followTail()
        }

        // The model called ask_user (or present_plan, which is ask_user under the
        // hood): show a tappable question card in the chat. The question +
        // options + kind are packed as a JSON envelope in `text`; the delegate
        // parses it and answerQuestion() sends the choice back. `kind` is
        // ask_bus.ask()'s caller-supplied tag ("plan" for present_plan, empty
        // for a plain ask_user question) -- code review (PR #132): this used to
        // be re-derived by string-matching the exact "Approve & Build"/
        // "Request Changes" option labels independently in both this file and
        // ChatDelegate.qml; a single explicit tag from the source of truth is
        // more robust against a future relabeling.
        // `title` is the job a worker's or helper's card is for ("For <job>").
        function onAgentQuestion(id, question, options, kind, title) {
            // Idempotent: a re-surfaced daemon question (reconnect, history reload)
            // must not stack a second card.
            for (var qi = 0; qi < chatModel.count; qi++) {
                var qr = chatModel.get(qi)
                if (qr.kind === "question" && qr.approvalId === id)
                    return
            }
            chatModel.append({
                "kind": "question", "role": "system",
                "text": JSON.stringify({ "q": question, "options": options || [],
                                         "kind": kind || "", "for": title || "" }),
                "callId": "", "toolName": "", "approvalId": id, "risk": "", "ok": true,
                "streaming": false
            })
            panel.followTail()
            // Mirror the plan text into the read-only peek-panel doc card (see
            // planDocText above); the chat card above remains the ONLY place
            // the Approve & Build / Request Changes decision is actually made.
            if (kind === "plan") {
                panel.planDocText = question
                panel.planDocSession = "" + bridge.sessionId
                panel.planDocOpen = true
            }
        }

        // A daemon question (talker / job worker ask_user) was answered on another
        // app, or its asker ended: drop the card. An answer given here keeps its
        // row (it shows the chosen option).
        function onQuestionResolved(id) {
            for (var i = chatModel.count - 1; i >= 0; i--) {
                var r = chatModel.get(i)
                if (r.kind === "question" && r.approvalId === id) {
                    chatModel.remove(i)
                    break
                }
            }
        }

        // The model rendered a widget (render_widget). It now lands INLINE in the
        // transcript — right where the model produced it, reading like a tool
        // result — instead of floating on top of the chat. The model still owns
        // WHEN (it calls render_widget); this only fixes WHERE it shows. The spec
        // is stored as a JSON STRING (a ListModel var role mangles nested
        // children/ops arrays so the renderer would draw only the title). Re-render
        // with the same id updates that row in place; a new id appends a new card.
        function onWidgetRendered(w) {
            if (!w || w.spec === undefined)
                return
            // The model's plan/checklist (id "__todo__:<session>") goes to the
            // dedicated PLAN panel, NOT the transcript — scoped to this session.
            var twid = (w.id !== undefined) ? ("" + w.id) : ""
            if (twid.indexOf("__todo__") === 0) {
                var tsid = (w.session_id !== undefined) ? ("" + w.session_id) : ""
                var curSid = ("" + bridge.sessionId)
                // A plan MUST belong to the current session. On Windows v1 there is no
                // per-session engine, so the shared global :8794 engine stamps an EMPTY
                // session_id — a LIVE plan for whatever chat is active. Replayed/foreign
                // plans ALWAYS carry a non-empty id (replaySessionWidgets only re-emits
                // records whose session_id matches), so an empty id is unambiguously a
                // live plan: adopt it into the active chat, and reject only a non-empty
                // MISMATCH. A sessionless chat (curSid "") still owns no plan.
                if (curSid.length === 0) return
                if (tsid.length > 0 && tsid !== curSid) return
                panel.todoSpec = JSON.stringify(w.spec)
                panel.todoSpecSession = tsid.length > 0 ? tsid : curSid
                panel.todoOpen = true
                return
            }
            // GATING: a widget only enters the chat transcript when the model asked
            // for it there (target "chat"/"both"). "canvas" (default) stays on the
            // Canvas tab; "voice" pops near the orb. Keeps the chat uncluttered.
            var target = (w.target !== undefined) ? ("" + w.target) : "canvas"
            if (target !== "chat" && target !== "both")
                return
            // Scope to THIS session: a widget another session rendered must not leak
            // into the chat being viewed (empty session_id = legacy/global -> allow).
            var sid = (w.session_id !== undefined) ? ("" + w.session_id) : ""
            if (sid.length > 0 && sid !== bridge.sessionId)
                return
            var wid = (w.id !== undefined && ("" + w.id).length > 0) ? ("" + w.id) : ""
            var title = (w.title !== undefined) ? ("" + w.title) : ""
            var specStr = JSON.stringify(w.spec)
            if (wid.length > 0) {
                for (var i = chatModel.count - 1; i >= 0; i--) {
                    var row = chatModel.get(i)
                    if (row.kind === "widget" && row.callId === wid) {
                        chatModel.setProperty(i, "text", specStr)
                        chatModel.setProperty(i, "toolName", title)
                        return
                    }
                }
            }
            chatModel.append({
                "kind": "widget", "role": "tool", "text": specStr,
                "callId": wid, "toolName": title,
                "approvalId": "", "risk": "", "ok": true, "streaming": false
            })
            panel.followTail()
        }

        // A canvas was deleted / all cleared — drop any inline copy in the chat too.
        function onWidgetRemoved(id) {
            if (("" + id).indexOf("__todo__") === 0) { panel.todoSpec = ""; return }
            for (var i = chatModel.count - 1; i >= 0; i--) {
                var row = chatModel.get(i)
                if (row.kind === "widget" && row.callId === id) { chatModel.remove(i); break }
            }
        }
        function onWidgetsCleared() {
            for (var i = chatModel.count - 1; i >= 0; i--)
                if (chatModel.get(i).kind === "widget") chatModel.remove(i)
        }

        function onSessionEvent(ev) {
            // Belt-and-suspenders with the Bridge-side filter: ONLY render events for
            // this chat's current session. A Chrome/phone session (different id) must
            // never leak into the chat the user is looking at.
            if (ev.session_id !== undefined && ev.session_id !== bridge.sessionId)
                return
            if (ev.kind === "widget_state" && ev.card_id && ev.values) {
                panel.widgetStates = Object.assign({}, panel.widgetStates, {[ev.card_id]: ev.values})
                return
            }
            // This live turn belongs to the current session; the transcript now
            // represents it (covers the type-on-fresh-chat create-then-stream path).
            panel.chatSessionId = bridge.sessionId
            // Live event from the ongoing turn -> stream assistant text + track busy.
            panel.appendEvent(ev, true)
            panel.followTail()
            // optional TTS read-back of the assistant's final message
            if (panel.ttsReadback && ev.kind === "message"
                && ev.source !== "reminder"
                && (ev.role === undefined || ev.role === "assistant")
                && ev.text !== undefined && ("" + ev.text).trim().length > 0)
                bridge.voiceSpeak(ev.text)
        }

        // voice dictation: drop the transcript into the input (don't auto-send).
        function onVoiceTranscribed(text) {
            if (text && text.length > 0) {
                if (inputArea.text.trim().length > 0)
                    inputArea.text = inputArea.text + " " + text
                else
                    inputArea.text = text
                inputArea.cursorPosition = inputArea.text.length
                inputArea.forceActiveFocus()
            }
        }
    }

    // TTS read-back toggle (Mistral voice.tts on assistant finals).
    property bool ttsReadback: false

    ColumnLayout {
        id: chatColumn
        anchors.fill: parent
        anchors.leftMargin: 16
        // Shrink to make room for the agent peek panel (a root-level sibling overlay
        // anchored to the right). Reliable here at the root, unlike inside the transcript panel.
        anchors.rightMargin: 16 + (panel.peekOpen ? panel.peekWidth + 22 : 0)
        Behavior on anchors.rightMargin {
            NumberAnimation { duration: Theme.animatedDuration(220); easing.type: Easing.OutCubic }
        }
        anchors.topMargin: 6
        anchors.bottomMargin: 16
        spacing: 12

        // ===== Offline banner (the prototype's .offline) ======================
        Rectangle {
            Layout.fillWidth: true
            implicitHeight: offlineText.implicitHeight + 16
            visible: !bridge.connected
            z: 2    // above the transcript: a scrolled-off face (layered while offline) must not paint over it
            radius: 10
            color: Tokens.redDim
            Rectangle {
                anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
                height: 1
                color: Qt.rgba(Tokens.red.r, Tokens.red.g, Tokens.red.b, 0.3)
            }
            Text {
                id: offlineText
                anchors.verticalCenter: parent.verticalCenter
                anchors.left: parent.left; anchors.right: parent.right
                anchors.leftMargin: 16; anchors.rightMargin: 16
                text: qsTr("Can't reach Cindro core. You can send messages again once it's back.")
                color: Tokens.light ? Tokens.red : "#ffc2c4"
                font.family: Theme.fontSans
                font.pixelSize: 13
                wrapMode: Text.Wrap
            }
            Accessible.role: Accessible.AlertMessage
            Accessible.name: offlineText.text
        }

        // ===== Sub-header: status line + model picker ========================
        RowLayout {
            Layout.fillWidth: true
            // Bots page: session switching is one standing chat per bot, the brain
            // lives in the bot's settings, the computer in the panel / BigView.
            visible: !panel.compact
            // never let the pill row widen the whole chat column (it overflowed in narrow layouts)
            Layout.minimumWidth: 0
            Layout.maximumWidth: chatColumn.width
            clip: true
            spacing: 10

            // status pill
            Rectangle {
                visible: !panel.compact
                Layout.alignment: Qt.AlignVCenter
                radius: Theme.radiusXs
                implicitWidth: statusRow.implicitWidth + 18
                implicitHeight: 26
                color: Theme.surfaceDeep
                border.width: 1
                border.color: bridge.connected ? Theme.accentDim : Theme.hairlineSoft
                Row {
                    id: statusRow
                    anchors.centerIn: parent
                    spacing: 7
                    Rectangle {
                        anchors.verticalCenter: parent.verticalCenter
                        width: 6; height: 6; radius: 3
                        color: bridge.connected ? Theme.success : Theme.amber
                    }
                    Text {
                        anchors.verticalCenter: parent.verticalCenter
                        text: bridge.connected
                              ? (bridge.sessionId.length > 0 ? "SESSION ACTIVE" : "ONLINE // READY")
                              : "CONNECTING…"
                        color: bridge.connected ? Theme.textMuted : Theme.textFaint
                        font.family: Theme.fontDisplay
                        font.pixelSize: 9
                        font.letterSpacing: Theme.trackMid
                    }
                }
            }

            // (The "working" indicator — spinning Jarvis orb + rotating funny phrase —
            // now lives in the chat transcript footer, beside where the reply appears.)

            // E13.10 Simple / Detailed: Detailed shows tool names and each tool's
            // policy, route, time, model, tokens and evidence.
            Rectangle {
                visible: !panel.compact
                Layout.alignment: Qt.AlignVCenter
                radius: Theme.radiusXs
                implicitWidth: detLbl.implicitWidth + 18
                implicitHeight: 26
                color: Theme.detailedChat ? Theme.accentDim : Theme.surfaceDeep
                border.width: 1
                border.color: Theme.detailedChat ? Theme.accent : Theme.hairlineSoft
                Text {
                    id: detLbl
                    anchors.centerIn: parent
                    text: Theme.detailedChat ? "DETAILED" : "SIMPLE"
                    color: Theme.detailedChat ? Theme.accentBright : Theme.textMuted
                    font.family: Theme.fontDisplay
                    font.pixelSize: 9
                    font.letterSpacing: Theme.trackMid
                }
                MouseArea {
                    anchors.fill: parent
                    cursorShape: Qt.PointingHandCursor
                    onClicked: bridge.setUiPrefs({ "detail": Theme.detailedChat ? "simple" : "detailed" })
                }
            }

            // E16.05 context meter + "why did it know that?"
            ContextMeter { visible: !panel.compact; Layout.alignment: Qt.AlignVCenter }

            Item { Layout.fillWidth: true }

            // Switch session — pick a recent conversation WITHOUT leaving the chat
            // (the old flow forced a trip to the Sessions page and back).
            Item {
                id: switchAnchor
                Layout.alignment: Qt.AlignVCenter
                implicitWidth: switchBtn.implicitWidth
                implicitHeight: switchBtn.implicitHeight

                Widgets.PillButton {
                    id: switchBtn
                    label: "⌄ Switch"
                    onClicked: {
                        if (sessionPicker.opened) { sessionPicker.close(); return }
                        bridge.listSessions()
                        sessionPicker.open()
                    }
                }

                CindroPopup {
                    id: sessionPicker
                    y: switchBtn.height + 8
                    x: 0
                    width: 300
                    padding: 6
                    modal: false
                    background: Rectangle {
                        color: Theme.panel
                        radius: Theme.radiusSm
                        border.width: 1
                        border.color: Theme.accentDim
                    }
                    contentItem: ColumnLayout {
                        spacing: 4
                        Text {
                            Layout.leftMargin: 6
                            Layout.topMargin: 2
                            text: "SWITCH SESSION"
                            color: Theme.textFaint
                            font.family: Theme.fontDisplay
                            font.pixelSize: 8
                            font.letterSpacing: 1.8
                            font.weight: Font.DemiBold
                        }
                        ListView {
                            id: sessList
                            Layout.preferredWidth: 288
                            Layout.preferredHeight: Math.min(340, Math.max(40, contentHeight))
                            clip: true
                            model: sessionModel
                            delegate: Rectangle {
                                required property int index
                                required property var model
                                width: ListView.view.width
                                height: 42
                                radius: Theme.radiusXs
                                readonly property bool current: model.sid === bridge.sessionId
                                color: current ? Theme.accentFaint
                                       : (rowMa.containsMouse ? Theme.surfaceInput : "transparent")
                                Column {
                                    anchors.verticalCenter: parent.verticalCenter
                                    anchors.left: parent.left
                                    anchors.right: parent.right
                                    anchors.leftMargin: 10
                                    anchors.rightMargin: 10
                                    spacing: 1
                                    Text {
                                        width: parent.width
                                        text: model.title
                                        color: current ? Theme.accentBright : Theme.text
                                        font.family: Theme.fontDisplay
                                        font.pixelSize: 12
                                        font.weight: current ? Font.DemiBold : Font.Medium
                                        elide: Text.ElideRight
                                    }
                                    Text {
                                        text: (model.brain || "").toUpperCase()
                                        color: Theme.textFaint
                                        font.family: Theme.fontDisplay
                                        font.pixelSize: 8
                                        font.letterSpacing: 1.2
                                    }
                                }
                                MouseArea {
                                    id: rowMa
                                    anchors.fill: parent
                                    hoverEnabled: true
                                    cursorShape: Qt.PointingHandCursor
                                    onClicked: {
                                        if (model.sid.length > 0 && model.sid !== bridge.sessionId)
                                            bridge.openSession(model.sid)
                                        sessionPicker.close()
                                    }
                                }
                            }
                        }
                        Text {
                            visible: sessionModel.count === 0
                            Layout.leftMargin: 6
                            Layout.bottomMargin: 4
                            text: "No other sessions yet."
                            color: Theme.textFaint
                            font.family: Theme.fontDisplay
                            font.pixelSize: 10
                        }
                    }
                }
            }

            // Search this chat (pops the search bar above the transcript).
            Widgets.PillButton {
                label: "⌕"
                Layout.alignment: Qt.AlignVCenter
                onClicked: panel.chatSearchOpen = !panel.chatSearchOpen
            }

            // Watch the agent's desktop / chrome tab inline (the peek panel).
            // Opening by hand clears the snooze; hiding snoozes this session.
            Widgets.PillButton {
                label: panel.peekOpen ? "▣ Hide" : "▣ Watch"
                Layout.alignment: Qt.AlignVCenter
                onClicked: {
                    if (panel.peekOpen) {
                        panel.peekOpen = false
                        panel.peekSnoozedSession = "" + bridge.sessionId
                    } else {
                        panel.peekSnoozedSession = "__none__"
                        panel.peekOpen = true
                    }
                }
            }

            // End this session's isolated agent desktop (sandbox/nested compositor)
            // without deleting the chat. The regular send button only turns into a
            // Stop control while a turn is in flight (see sendWrap below) -- an
            // operator asking to release an IDLE session's desktop (e.g. after a
            // multi-turn co-work conversation finishes) had no way to do that short
            // of deleting the whole session. Reuses the same session.cancel path the
            // in-flight Stop button already uses (it always tears down the agent
            // desktop as part of cancelling); only shown when there's actually a
            // desktop to release.
            Widgets.PillButton {
                label: "⏻ End Desktop"
                danger: true
                visible: bridge.hasAgentDesktop
                Layout.alignment: Qt.AlignVCenter
                onClicked: bridge.cancelSession()
            }

            // + New chat — wipe the transcript and drop the current session so the
            // next message spins up a fresh one (same path AppShell uses for the
            // Sessions-page "New chat").
            Widgets.PillButton {
                label: "+ New"
                visible: !panel.compact
                Layout.alignment: Qt.AlignVCenter
                onClicked: panel.startNewChat()
            }

            // TTS read-back toggle (speaker icon)
            Item {
                Layout.alignment: Qt.AlignVCenter
                width: 30; height: 26
                Rectangle {
                    anchors.fill: parent
                    radius: Theme.radiusXs
                    color: panel.ttsReadback ? Theme.accentFaint : "transparent"
                    border.width: 1
                    border.color: panel.ttsReadback ? Theme.accentDim
                                  : (ttsMa.containsMouse ? Theme.hairlineSoft : "transparent")
                    Behavior on border.color { ColorAnimation { duration: Theme.durFast } }
                }
                Canvas {
                    anchors.centerIn: parent
                    width: 16; height: 16
                    property color ink: panel.ttsReadback ? Theme.accent : Theme.textMuted
                    onInkChanged: requestPaint()
                    onPaint: {
                        var ctx = getContext("2d"); ctx.reset()
                        ctx.strokeStyle = ink; ctx.fillStyle = ink
                        ctx.lineWidth = 1.3; ctx.lineCap = "round"; ctx.lineJoin = "round"
                        // speaker body
                        ctx.beginPath()
                        ctx.moveTo(3, 6); ctx.lineTo(6, 6); ctx.lineTo(9, 3)
                        ctx.lineTo(9, 13); ctx.lineTo(6, 10); ctx.lineTo(3, 10); ctx.closePath()
                        ctx.fill()
                        // waves only when on
                        if (panel.ttsReadback) {
                            ctx.beginPath(); ctx.arc(9, 8, 3.4, -0.9, 0.9); ctx.stroke()
                            ctx.beginPath(); ctx.arc(9, 8, 5.6, -0.8, 0.8); ctx.stroke()
                        }
                    }
                }
                MouseArea {
                    id: ttsMa
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: panel.ttsReadback = !panel.ttsReadback
                }
            }

            Text {
                text: "BRAIN"
                color: Theme.textFaint
                font.family: Theme.fontDisplay
                font.pixelSize: 9
                font.letterSpacing: Theme.trackWide
                Layout.alignment: Qt.AlignVCenter
            }

            // brain picker — codex / claude. Changing it re-queries model.list so
            // the model picker repopulates with that brain's models.
            CindroComboBox {
                id: brainPicker
                Layout.preferredWidth: 108
                Layout.preferredHeight: 32
                model: panel.brainOptions
                currentIndex: Math.max(0, panel.brainOptions.indexOf(panel.selectedBrain))
                Connections {
                    target: panel
                    function onSelectedBrainChanged() {
                        brainPicker.currentIndex = Math.max(0, panel.brainOptions.indexOf(panel.selectedBrain))
                    }
                }
                onActivated: panel.selectBrain(currentText)

                background: Rectangle {
                    radius: Theme.radiusSm
                    color: brainPicker.pressed ? Theme.surfaceStrong : Theme.surfaceInput
                    border.color: brainPicker.activeFocus || brainPicker.hovered
                                  ? Theme.accent : Theme.hairlineSoft
                    border.width: 1
                    Behavior on border.color { ColorAnimation { duration: 120 } }
                }
                contentItem: Text {
                    leftPadding: 12
                    rightPadding: 28
                    text: brainPicker.displayText
                    color: Theme.text
                    font.pixelSize: 12
                    font.family: Theme.fontSans
                    verticalAlignment: Text.AlignVCenter
                    elide: Text.ElideRight
                }
                indicator: Canvas {
                    x: brainPicker.width - 20
                    y: (brainPicker.height - 6) / 2
                    width: 10; height: 6
                    onPaint: {
                        var ctx = getContext("2d")
                        ctx.reset()
                        ctx.strokeStyle = Theme.accent
                        ctx.lineWidth = 1.4
                        ctx.lineCap = "round"; ctx.lineJoin = "round"
                        ctx.beginPath(); ctx.moveTo(1,1); ctx.lineTo(5,5); ctx.lineTo(9,1); ctx.stroke()
                    }
                }
                popup: CindroPopup {
                    y: brainPicker.height + 6
                    width: brainPicker.width
                    implicitHeight: Math.min(contentItem.implicitHeight + 10, 300)
                    padding: 5
                    background: Rectangle {
                        radius: Theme.radiusSm
                        color: Qt.rgba(0.039, 0.071, 0.110, 0.97)
                        border.color: Theme.accentDim
                        border.width: 1
                    }
                    contentItem: ListView {
                        clip: true
                        implicitHeight: contentHeight
                        model: brainPicker.popup.visible ? brainPicker.delegateModel : null
                        spacing: 2
                        ScrollIndicator.vertical: ScrollIndicator {}
                    }
                }
                delegate: CindroItemDelegate {
                    required property var modelData
                    required property int index
                    width: brainPicker.width - 10
                    height: 30
                    contentItem: Text {
                        text: modelData
                        color: highlighted ? Theme.accentBright : Theme.text
                        font.pixelSize: 12
                        font.family: Theme.fontSans
                        verticalAlignment: Text.AlignVCenter
                        leftPadding: 6
                    }
                    highlighted: brainPicker.highlightedIndex === index
                    background: Rectangle {
                        radius: Theme.radiusXs
                        color: highlighted ? Theme.accentFaint : "transparent"
                    }
                }
            }

            Text {
                text: "MODEL"
                color: Theme.textFaint
                font.family: Theme.fontDisplay
                font.pixelSize: 9
                font.letterSpacing: Theme.trackWide
                Layout.alignment: Qt.AlignVCenter
            }

            // model picker — fully restyled ComboBox (no default Qt look)
            CindroComboBox {
                id: modelPicker
                Layout.preferredWidth: 188
                Layout.preferredHeight: 32
                model: panel.modelOptions
                // Follow selectedModel (session open / brain switch / "/model"). The
                // picker had NO currentIndex binding, so it always showed entry 0 —
                // why a reopened Sonnet chat displayed the default brain's gpt-5.5.
                // A Connections re-sync (not a binding) because a user pick breaks
                // a currentIndex binding inside ComboBox.
                currentIndex: Math.max(0, panel.modelOptions.indexOf(panel.selectedModel))
                Connections {
                    target: panel
                    function onSelectedModelChanged() {
                        modelPicker.currentIndex = Math.max(0, panel.modelOptions.indexOf(panel.selectedModel))
                    }
                    function onModelOptionsChanged() {
                        modelPicker.currentIndex = Math.max(0, panel.modelOptions.indexOf(panel.selectedModel))
                    }
                }
                onActivated: panel.selectedModel = currentText

                background: Rectangle {
                    radius: Theme.radiusSm
                    color: modelPicker.pressed ? Theme.surfaceStrong : Theme.surfaceInput
                    border.color: modelPicker.activeFocus || modelPicker.hovered
                                  ? Theme.accent : Theme.hairlineSoft
                    border.width: 1
                    Behavior on border.color { ColorAnimation { duration: 120 } }
                }
                contentItem: Text {
                    leftPadding: 12
                    rightPadding: 28
                    text: modelPicker.displayText
                    color: Theme.text
                    font.pixelSize: 12
                    font.family: Theme.fontSans
                    verticalAlignment: Text.AlignVCenter
                    elide: Text.ElideRight
                }
                indicator: Canvas {
                    x: modelPicker.width - 20
                    y: (modelPicker.height - 6) / 2
                    width: 10; height: 6
                    onPaint: {
                        var ctx = getContext("2d")
                        ctx.reset()
                        ctx.strokeStyle = Theme.accent
                        ctx.lineWidth = 1.4
                        ctx.lineCap = "round"; ctx.lineJoin = "round"
                        ctx.beginPath(); ctx.moveTo(1,1); ctx.lineTo(5,5); ctx.lineTo(9,1); ctx.stroke()
                    }
                }
                popup: CindroPopup {
                    y: modelPicker.height + 6
                    width: modelPicker.width
                    implicitHeight: Math.min(contentItem.implicitHeight + 10, 300)
                    padding: 5
                    background: Rectangle {
                        radius: Theme.radiusSm
                        color: Qt.rgba(0.039, 0.071, 0.110, 0.97)
                        border.color: Theme.accentDim
                        border.width: 1
                    }
                    contentItem: ListView {
                        clip: true
                        implicitHeight: contentHeight
                        model: modelPicker.popup.visible ? modelPicker.delegateModel : null
                        spacing: 2
                        ScrollIndicator.vertical: ScrollIndicator {}
                    }
                }
                delegate: CindroItemDelegate {
                    required property var modelData
                    required property int index
                    width: modelPicker.width - 10
                    height: 30
                    contentItem: Text {
                        text: modelData
                        color: highlighted ? Theme.accentBright : Theme.text
                        font.pixelSize: 12
                        font.family: Theme.fontSans
                        verticalAlignment: Text.AlignVCenter
                        leftPadding: 6
                    }
                    highlighted: modelPicker.highlightedIndex === index
                    background: Rectangle {
                        radius: Theme.radiusXs
                        color: highlighted ? Theme.accentFaint : "transparent"
                    }
                }
            }
        }

        // ===== Transcript search (slides down above the transcript) ==========
        Rectangle {
            Layout.fillWidth: true
            Layout.preferredHeight: panel.chatSearchOpen ? 38 : 0
            visible: Layout.preferredHeight > 1
            clip: true
            radius: Theme.radiusSm
            color: Theme.surfaceDeep
            border.width: 1
            border.color: Theme.accentDim
            Behavior on Layout.preferredHeight { NumberAnimation { duration: 180; easing.type: Easing.OutCubic } }
            onVisibleChanged: if (visible) searchField.forceActiveFocus()
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 12
                anchors.rightMargin: 8
                spacing: 8
                Text { text: "⌕"; color: Theme.accent; font.pixelSize: 15 }
                CindroTextField {
                    id: searchField
                    Layout.fillWidth: true
                    placeholderText: "Search this chat…  (Enter = next, Esc = close)"
                    color: Theme.text
                    font.pixelSize: 13
                    background: Item {}
                    onTextChanged: panel.runChatSearch(text)
                    Keys.onEscapePressed: { text = ""; panel.closeChatSearch() }
                    Keys.onReturnPressed: panel.chatSearchNext()
                }
                Text { visible: panel.searchMatches.length > 0
                    text: (panel.searchIndex + 1) + "/" + panel.searchMatches.length
                    color: Theme.textMuted; font.pixelSize: 11 }
                Text { text: "✕"; color: Theme.textMuted; font.pixelSize: 13
                    MouseArea { anchors.fill: parent; anchors.margins: -6
                        cursorShape: Qt.PointingHandCursor
                        onClicked: { searchField.text = ""; panel.closeChatSearch() } } }
            }
        }

        // ===== Chat transcript (plain panel) ==================================
        Rectangle {
            // plain black-first panel (was HudFrame)
            Layout.fillWidth: true
            Layout.fillHeight: true
            // M4 / E18.09: in the Bots page the thread sits on the page (the
            // prototype .thread: no box, 18px between messages)
            color: panel.compact ? "transparent" : Tokens.s2
            radius: Tokens.radiusR2
            border.width: panel.compact ? 0 : 1
            border.color: Tokens.line2

            ListView {
                id: chatView
                anchors.fill: parent
                anchors.margins: panel.compact ? 0 : 14
                anchors.topMargin: panel.compact ? 12 : 14
                clip: true
                // Rows carry their own 18px gap (ChatDelegate.rowGap) so rows hidden in
                // Simple mode take no space at all.
                spacing: 0
                model: chatModel
                // Animated session switch: fade + slide the transcript in when the
                // session changes (e.g. opening a subagent or jumping back).
                transform: Translate { id: chatSlide; y: 0 }
                SequentialAnimation {
                    id: chatSwitchAnim
                    ParallelAnimation {
                        NumberAnimation { target: chatView; property: "opacity"; from: 0.55; to: 1.0; duration: Theme.animatedDuration(165); easing.type: Easing.OutCubic }
                        NumberAnimation { target: chatSlide; property: "y"; from: 8; to: 0; duration: Theme.animatedDuration(205); easing.type: Easing.OutCubic }
                    }
                }
                // Keep a smaller off-screen buffer so a long transcript doesn't keep
                // dozens of heavy chat delegates (tool output, diffs) alive at once —
                // the main cause of lag past ~95 messages. ~2 screens is plenty.
                cacheBuffer: 300
                reuseItems: true
                boundsBehavior: Flickable.StopAtBounds
                // Windowed history: reaching the top pulls the next older page.
                // callLater = evaluate after the open's positionViewAtEnd(), so a
                // fresh open doesn't immediately fetch a page it doesn't need.
                onContentYChanged: {
                    Qt.callLater(panel.maybeLoadOlder)
                    // A user drag / flick / scrollbar drag moves contentY too; track
                    // whether they've left the bottom. Programmatic jumps don't count.
                    if (chatView.moving || chatScrollBar.pressed)
                        panel.updateChatPinned()
                }
                onMovementEnded: panel.updateChatPinned()

                header: Item {
                    width: chatView.width
                    height: (bridge.historyHasMore || bridge.historyLoadingOlder) ? 34 : 0
                    visible: height > 0
                    Text {
                        anchors.centerIn: parent
                        text: bridge.historyLoadingOlder ? "Loading earlier messages…"
                                                         : "↑ Load earlier messages"
                        color: olderMa.containsMouse ? Theme.accentBright : Theme.textFaint
                        font.family: Theme.fontDisplay
                        font.pixelSize: 10
                        font.letterSpacing: Theme.trackMid
                        MouseArea {
                            id: olderMa
                            anchors.fill: parent
                            anchors.margins: -6
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: bridge.loadOlderHistory()
                        }
                    }
                }

                // Mouse-wheel / trackpad scrolling. The old handler multiplied
                // angleDelta by a fixed 2.0 (≈240px per mouse notch, but applied that
                // same factor to fine-grained trackpad pixel deltas) and clamped against
                // `contentHeight - height` — which for a ListView of variable-height,
                // reused delegates is only an ESTIMATE, so it overshot past the last
                // message and never reliably hit the true top/bottom. Instead: pick the
                // step per device, and snap to the authoritative ends via the ListView
                // positioning APIs rather than an estimated clamp.
                WheelHandler {
                    acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
                    onWheel: function(ev) {
                        // Trackpads report smooth pixelDelta; mice report angleDelta in
                        // 120-unit notches. Use pixels when present, else ~15% of a
                        // viewport per notch (consistent feel, framerate-independent).
                        var dy = (ev.pixelDelta.y !== 0)
                                 ? ev.pixelDelta.y
                                 : (ev.angleDelta.y / 120) * (chatView.height * 0.15)
                        // ListView's content does NOT start at y=0: with variable-height
                        // delegates (and pages prepended above) originY drifts, often
                        // negative. The old `target <= 0` / `contentHeight - height`
                        // bounds ignored it, so once originY moved, EVERY wheel notch hit
                        // a bound and snapped to the top/bottom — mouse scrolling "did
                        // nothing". Bound against [originY, originY+contentHeight-height].
                        var minY = chatView.originY
                        var maxY = Math.max(minY, chatView.originY + chatView.contentHeight - chatView.height)
                        var target = chatView.contentY - dy
                        if (target <= minY) {
                            chatView.positionViewAtBeginning()   // exact top, no under-scroll
                            panel.maybeLoadOlder()
                        } else if (target >= maxY) {
                            chatView.positionViewAtEnd()          // exact bottom, no over-scroll past last msg
                        } else {
                            chatView.contentY = target
                        }
                        panel.updateChatPinned()
                        ev.accepted = true
                    }
                }

                ScrollBar.vertical: CindroScrollBar {
                    id: chatScrollBar
                    policy: ScrollBar.AsNeeded
                    onPressedChanged: if (!pressed) panel.updateChatPinned()
                    width: 5
                    background: Item {}
                    contentItem: Rectangle {
                        implicitWidth: 4; radius: 2
                        color: Theme.hairline
                        opacity: parent.pressed ? 0.9 : 0.5
                    }
                }

                // empty-state hint — the large bot face centerpiece
                Item {
                    anchors.fill: parent
                    visible: chatModel.count === 0 && !panel.loadingConversation
                    ColumnLayout {
                        anchors.centerIn: parent
                        width: parent.width - 50
                        spacing: 20

                        BotFace {
                            Layout.alignment: Qt.AlignHCenter
                            size: 80
                            bodyName: panel.botBody
                            color: Qt.color(panel.botColour)
                            state: bridge.connected ? "idle" : "offline"
                        }
                        Text {
                            Layout.fillWidth: true
                            horizontalAlignment: Text.AlignHCenter
                            text: bridge.connected ? qsTr("How can I help?") : qsTr("Connecting to Cindro")
                            color: Tokens.fg
                            font.family: Theme.fontSans
                            font.pixelSize: Tokens.typeH2Size
                            font.weight: Font.DemiBold
                        }
                        Text {
                            Layout.fillWidth: true
                            horizontalAlignment: Text.AlignHCenter
                            wrapMode: Text.WordWrap
                            text: bridge.connected
                                  ? qsTr("Send a message to start a conversation.")
                                  : qsTr("Your conversation will be available when the connection returns.")
                            color: Tokens.mut
                            font.family: Theme.fontSans
                            font.pixelSize: 13
                            lineHeight: 1.35
                        }
                        // starter chips (.sugg), same component as a talker's replies
                        SuggestedReplies {
                            Layout.fillWidth: true
                            visible: bridge.connected
                            replies: [qsTr("What can you do?"), qsTr("What's on my plate today?"), qsTr("Check my devices")]
                            onPicked: function(text) { panel.submitText(text) }
                        }

                        // TODAY // BRIEFING — skills.today digest, refreshed on connect.
                        TodayBriefing {
                            Layout.fillWidth: true
                            Layout.topMargin: 6
                            visible: bridge.connected
                        }
                    }
                }

                Column {
                    anchors.top: parent.top
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.margins: 16
                    spacing: 23
                    visible: panel.loadingConversation && chatModel.count === 0
                    Accessible.name: qsTr("Loading conversation")
                    Repeater {
                        model: 4
                        delegate: Row {
                            required property int index
                            width: parent.width
                            spacing: 12
                            Rectangle { width: 30; height: 30; radius: 12; color: Tokens.s2; clip: true; Shimmer {} }
                            Column {
                                width: parent.width - 52
                                spacing: 8
                                Rectangle { width: 82; height: 10; radius: 5; color: Tokens.s2; clip: true; Shimmer {} }
                                Rectangle {
                                    width: parent.width * (index % 2 ? 0.61 : 0.8)
                                    height: 12; radius: 6; color: Tokens.s2; clip: true
                                    Shimmer {}
                                }
                            }
                        }
                    }
                }

                delegate: ChatDelegate {
                    id: chatRow
                    width: chatView.width
                    botName: panel.botName
                    botBody: panel.botBody
                    botColour: panel.botColour
                    sessionId: panel.chatSessionId
                    presentationActive: panel.visible && y + height > chatView.contentY
                                         && y < chatView.contentY + chatView.height
                    suggestions: callId && callId === panel.suggestionsKey ? panel.suggestions : []
                    onSuggestionPicked: function(text) { panel.submitText(text) }
                    widgetDraft: callId ? (panel.widgetDrafts[callId] || {}) : ({})
                    widgetState: callId ? (panel.widgetStates[callId] || {}) : ({})
                    connectorOpen: kind === "chat_card" && !!callId && panel.openConnectorCardId === callId
                    onConnectorToggled: function(open) {
                        panel.pendingConnectorResizeId = callId
                        panel.openConnectorCardId = open ? callId : ""
                        // Keep later model output from pulling the view away from the form.
                        if (open)
                            panel.chatPinned = false
                    }
                    // The Loader's contents are measured in the next layout pass.
                    // Positioning at click time still sees the previous row height.
                    onHeightChanged: if (callId && callId === panel.pendingConnectorResizeId)
                        Qt.callLater(panel.updateConnectorViewport, callId)
                    onWidgetDraftEdited: function(values) {
                        panel.widgetDrafts = Object.assign({}, panel.widgetDrafts, {[callId]: values})
                    }
                    // Entrance fade only for the row appended a moment ago -- never for
                    // delegates recreated by scrolling / re-pinning to the bottom.
                    animateIn: index === chatView.count - 1
                               && (Date.now() - panel.lastAppendMs) < 600
                    onAllow: function(approvalId) { bridge.respondApproval(approvalId, "allow") }
                    onDeny:  function(approvalId) { bridge.respondApproval(approvalId, "deny") }
                    onAlways: function(approvalId) { bridge.respondApproval(approvalId, "always") }
                    // A button inside an inline render_widget fired its action.
                    onWidgetAction: function(action) { panel.handleWidgetAction(action) }
                    // Attachment and widget contents can resize after the row renders.
                    onGrew: {
                        if (panel.chatPinned)
                            Qt.callLater(panel.followTail)  // coalesce per-tick relayouts
                    }
                }

                // thinking indicator (footer): the spinning Jarvis orb with a rotating
                // funny phrase right beside it, shown as the pending reply at the BOTTOM
                // of the conversation while the model works — where the answer appears,
                // not pinned to the composer. Visible the whole turn (busy), giving way
                // to the streamed reply when it arrives.
            }
        }

        // ---- Detailed: one card per running job (Duet's Tasks tab, inline) ----
        // Simple mode still shows a CLI coding job's card while it waits for an
        // Allow / Deny (docs/CODING_WORKERS.md): that prompt has no other place.
        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: panel.compact ? 0 : 14
            Layout.rightMargin: panel.compact ? 0 : 14
            spacing: 6
            visible: panel.chatJobs.length > 0
                     && (Theme.detailedChat || panel.chatJobs.some(j => !!j.agent && !!j.permission))
            Repeater {
                model: Theme.detailedChat || panel.chatJobs.some(j => !!j.agent) ? jobCardsModel : null
                delegate: JobCard {
                    required property string jobId
                    Layout.fillWidth: true
                    visible: Theme.detailedChat || (!!job.agent && !!job.permission)
                    job: panel.jobById(jobId)
                    botName: panel.botName
                    expanded: !!panel.expandedJobs[jobId]
                    onToggleRequested: panel.setJobExpanded(jobId, !expanded)
                    onStopRequested: function(id) { bridge.jobsCall("jobs.cancel", { "id": id }) }
                    onOpenRequested: function(id) { panel.openCodingJob(id) }
                }
            }
        }

        // ---- the status line (docs/TALKER_WORKER.md › UI) ---------------------
        // One live row while anything runs: the chat's talker jobs, or the classic
        // turn's latest tool status. Tapping a job opens Detailed mode.
        StatusLine {
            objectName: "chatStatusLine"
            Layout.fillWidth: true
            Layout.leftMargin: panel.compact ? 0 : 14
            Layout.rightMargin: panel.compact ? 0 : 14
            jobs: panel.chatJobs
            helpers: panel.runningHelpers
            busy: panel.busy
            label: panel.turnStatus
            since: panel.busySince
            botBody: panel.botBody
            botColour: Qt.color(panel.botColour)
            onOpened: function(jobId) {
                if (jobId && panel.jobById(jobId).agent) { panel.openCodingJob(jobId); return }
                panel.openJobId = jobId || ""
                if (jobId) panel.setJobExpanded(jobId, true)
                if (!Theme.detailedChat) bridge.setUiPrefs({ "detail": "detailed" })
            }
        }

        // ---- pending image attachments (jarvis#76 bonus) --------------------
        // Ctrl+V thumbnails waiting to ride the next send; ✕ removes one.
        Flow {
            Layout.fillWidth: true
            Layout.leftMargin: 2
            spacing: 8
            visible: panel.pendingImages.length > 0
            Repeater {
                model: panel.pendingImages
                delegate: Rectangle {
                    width: 52; height: 52
                    radius: 8
                    color: Theme.surfaceInput
                    border.color: Theme.accentDim
                    border.width: 1
                    Image {
                        anchors.fill: parent
                        anchors.margins: 2
                        source: modelData.preview
                        fillMode: Image.PreserveAspectCrop
                        asynchronous: true
                    }
                    Rectangle {
                        anchors.top: parent.top; anchors.right: parent.right
                        anchors.margins: -5
                        width: 18; height: 18; radius: 9
                        color: Theme.danger
                        Text {
                            anchors.centerIn: parent
                            text: "\u00d7"; color: "white"
                            font.pixelSize: 12; font.bold: true
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: panel.removePendingImage(index)
                        }
                    }
                }
            }
        }

        RowLayout {
            visible: bridge.sessionId.length > 0 && panel.conversationReady
            Layout.fillWidth: true
            Text {
                Layout.fillWidth: true
                text: panel.replaceTaskScope ? qsTr("Next message starts a new task") : ""
                color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
            Btn {
                objectName: "chooseProject"
                small: true; variant: "ghost"; text: qsTr("Project…")
                enabledBtn: bridge.connected && !panel.busy && !bridge.remoteConfigured && panel.projectScope.supported === true
                Accessible.description: bridge.remoteConfigured
                    ? qsTr("For Core conversations, manage registered folders in Security & Permissions, Access, Folders.")
                    : panel.projectSupportGuidance || qsTr("Choose the exact local project folder this standalone coding conversation may use.")
                HoverHandler { id: projectHover }
                ToolTip.visible: projectHover.hovered
                ToolTip.text: bridge.remoteConfigured
                    ? qsTr("For Core conversations, use registered folders in Security & Permissions → Access → Folders.")
                    : panel.projectSupportGuidance || (panel.projectScope.supported !== true ? qsTr("Project selection applies to standalone coding conversations. Permanent bots use registered workspaces.")
                    : panel.projectScope.name || panel.projectScope.cwd || qsTr("Choose a project folder")
                    )
                onClicked: panel.openProjectSelection()
            }
            Btn {
                objectName: "startNewTask"
                small: true; variant: "ghost"
                text: panel.replaceTaskScope ? qsTr("Cancel new task") : qsTr("Start a new task")
                enabledBtn: bridge.connected && !panel.busy
                onClicked: {
                    panel.replaceTaskScope = !panel.replaceTaskScope
                    slashPalette.hide()
                    inputArea.forceActiveFocus()
                }
            }
        }
        Text {
            visible: panel.replaceTaskScope
            Layout.fillWidth: true
            text: qsTr("Restate your full new request. Sending it replaces the previous task's authorization; resource access stays the same.")
            textFormat: Text.PlainText; wrapMode: Text.WordWrap
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
        }
        Text {
            visible: !!panel.projectNotice
            Layout.fillWidth: true
            text: panel.projectNotice
            textFormat: Text.PlainText; wrapMode: Text.WordWrap
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
        }
        Text {
            visible: !!panel.projectSupportGuidance
            Layout.fillWidth: true
            text: panel.projectSupportGuidance
            textFormat: Text.PlainText; wrapMode: Text.WordWrap
            color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12
        }

        // ===== Composer ======================================================
        Rectangle {
            id: composer
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(Math.max(54, inputArea.implicitHeight + 20), 168)
            // the prototype .composer: s1, line2, 20px corners
            radius: 20
            color: Tokens.s1
            border.color: inputArea.activeFocus ? Tokens.faint : Tokens.line2
            border.width: 1
            Behavior on border.color { ColorAnimation { duration: 140 } }

            // ---- "/" command palette (rises above the composer) -------------
            SlashPalette {
                id: slashPalette
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.top
                anchors.bottomMargin: 8
                height: Math.min(340, panel.height - 120)
                cardWidth: width
                onPick: function(item) { panel.onSlashPick(item) }
            }

            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 16
                anchors.rightMargin: 10
                anchors.topMargin: 6
                anchors.bottomMargin: 6
                spacing: 10

                ScrollView {
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true

                    CindroTextArea {
                        id: inputArea
                        placeholderText: panel.replaceTaskScope ? qsTr("Describe the complete new task…") : bridge.sessionId.length > 0
                                         ? "Message " + panel.botName
                                         : "Message " + panel.botName
                        placeholderTextColor: Tokens.faint
                        color: Theme.text
                        font.pixelSize: 14
                        font.family: Theme.fontSans
                        wrapMode: TextArea.Wrap
                        selectByMouse: true
                        selectionColor: Theme.accentDim
                        background: null
                        verticalAlignment: TextArea.AlignVCenter

                        onTextChanged: {
                            if (panel.replaceTaskScope) slashPalette.hide()
                            else panel.updateSlash()
                        }

                        // While the "/" palette is open, Up/Down move the selection,
                        // Tab/Enter accept it, Esc closes it — handled here so the
                        // TextArea keeps focus (and keeps filtering as you type). We
                        // only accept the keys we use, so normal editing is intact
                        // when the palette is closed.
                        Keys.onPressed: function(event) {
                            // Ctrl+V with an IMAGE on the clipboard attaches it
                            // (jarvis#76 bonus). Text pastes are untouched — we
                            // only intercept when a raster image is present.
                            if ((event.modifiers & Qt.ControlModifier)
                                    && event.key === Qt.Key_V
                                    && bridge.clipboardHasImage()) {
                                panel.pasteImageFromClipboard()
                                event.accepted = true
                                return
                            }
                            if (!slashPalette.open)
                                return
                            if (event.key === Qt.Key_Down) { slashPalette.moveDown(); event.accepted = true }
                            else if (event.key === Qt.Key_Up) { slashPalette.moveUp(); event.accepted = true }
                            else if (event.key === Qt.Key_Tab) { slashPalette.accept(); event.accepted = true }
                            else if (event.key === Qt.Key_Escape) { slashPalette.hide(); event.accepted = true }
                        }

                        Keys.onReturnPressed: function(event) {
                            if (event.modifiers & Qt.ShiftModifier) {
                                event.accepted = false  // newline
                            } else if (!panel.replaceTaskScope && slashPalette.open && slashPalette.resultList.length > 0) {
                                event.accepted = true
                                slashPalette.accept()   // pick the highlighted entry
                            } else {
                                event.accepted = true
                                panel.submit()
                            }
                        }
                    }
                }

                // mic button (push-to-dictate; ~6s capture via pw-record -> voice.stt)
                Item {
                    id: micWrap
                    Layout.alignment: Qt.AlignBottom
                    Layout.bottomMargin: 2
                    width: 34; height: 34
                    readonly property bool recording: bridge.recordingState === "recording"
                    readonly property bool transcribing: bridge.recordingState === "transcribing"
                    visible: bridge.voiceAvailable()

                    // recording pulse halo
                    Rectangle {
                        anchors.centerIn: parent
                        width: 44; height: 44; radius: 22
                        color: "transparent"
                        border.color: Theme.danger
                        border.width: 2
                        opacity: micWrap.recording ? 0.6 : 0.0
                        SequentialAnimation on scale {
                            running: micWrap.recording
                            loops: Animation.Infinite
                            NumberAnimation { from: 0.9; to: 1.15; duration: 700; easing.type: Easing.InOutSine }
                            NumberAnimation { from: 1.15; to: 0.9; duration: 700; easing.type: Easing.InOutSine }
                        }
                    }
                    Rectangle {
                        anchors.fill: parent
                        radius: 17
                        // the prototype's ghost mic: no fill or border at rest
                        color: micWrap.recording ? Theme.dangerDim
                               : (micMa.containsMouse ? Tokens.s3 : "transparent")
                        border.width: micWrap.recording || micWrap.transcribing ? 1 : 0
                        border.color: micWrap.recording ? Theme.danger : Theme.accent
                        Behavior on border.color { ColorAnimation { duration: Theme.durFast } }

                        // transcribing spinner ring
                        Rectangle {
                            anchors.centerIn: parent
                            width: 22; height: 22; radius: 11
                            visible: micWrap.transcribing
                            color: "transparent"
                            border.width: 2
                            border.color: Theme.accent
                            opacity: 0.4
                            RotationAnimation on rotation {
                                running: micWrap.transcribing
                                loops: Animation.Infinite
                                from: 0; to: 360; duration: 900
                            }
                        }

                        Canvas {
                            anchors.centerIn: parent
                            width: 16; height: 16
                            property color ink: micWrap.recording ? Theme.danger
                                                : micWrap.transcribing ? Theme.accent
                                                : Theme.textMuted
                            onInkChanged: requestPaint()
                            onPaint: {
                                var ctx = getContext("2d"); ctx.reset()
                                ctx.strokeStyle = ink; ctx.fillStyle = ink
                                ctx.lineWidth = 1.4; ctx.lineCap = "round"; ctx.lineJoin = "round"
                                // mic capsule (rounded top + bottom)
                                ctx.beginPath()
                                ctx.moveTo(6, 4); ctx.arc(8, 4, 2, Math.PI, 0)
                                ctx.lineTo(10, 8); ctx.arc(8, 8, 2, 0, Math.PI)
                                ctx.closePath(); ctx.stroke()
                                // stand
                                ctx.beginPath(); ctx.arc(8, 9, 4, 0.2, Math.PI - 0.2); ctx.stroke()
                                ctx.beginPath(); ctx.moveTo(8, 13); ctx.lineTo(8, 15); ctx.stroke()
                                ctx.beginPath(); ctx.moveTo(5.5, 15); ctx.lineTo(10.5, 15); ctx.stroke()
                            }
                        }
                        MouseArea {
                            id: micMa
                            anchors.fill: parent
                            hoverEnabled: true
                            enabled: bridge.connected && !micWrap.transcribing
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                if (micWrap.recording) bridge.voiceDictateStop()
                                else bridge.voiceDictate(6)
                            }
                        }
                    }
                }

                // Mid-turn STOP while the user is typing a follow-up (the send button
                // itself is busy sending then). Same stopTurn() path.
                Rectangle {
                    Layout.alignment: Qt.AlignBottom
                    Layout.bottomMargin: 6
                    visible: panel.workRunning && !sendWrap.stop
                    Layout.preferredWidth: 32; Layout.preferredHeight: 32; radius: 16
                    color: stopMa.containsMouse ? Theme.danger : "transparent"
                    border.width: 1
                    border.color: Theme.danger
                    Rectangle {
                        anchors.centerIn: parent
                        width: 11; height: 11; radius: 2
                        color: stopMa.containsMouse ? Theme.inkOnAccent : Theme.danger
                    }
                    MouseArea {
                        id: stopMa
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        onClicked: panel.stopTurn()
                    }
                    ToolTip.visible: stopMa.containsMouse
                    ToolTip.text: panel.chatJobs.length || panel.runningHelpers.length ? qsTr("Stop the running work")
                                                                                       : qsTr("Stop the current turn")
                }

                // glowing circular send button — becomes a red STOP button while the
                // model's turn is in flight (panel.busy), so the user can cancel.
                Item {
                    id: sendWrap
                    objectName: "sendButton"
                    Layout.alignment: Qt.AlignBottom
                    Layout.bottomMargin: 2
                    width: 34; height: 34
                    // Busy with an EMPTY composer -> the button stops the turn. Busy with
                    // text typed -> it SENDS (the daemon queues it behind the running
                    // turn), and the separate stop button beside it stays available.
                    readonly property bool stop: panel.workRunning && inputArea.text.trim().length === 0
                                                 && panel.pendingImages.length === 0
                    property bool ready: stop || (bridge.connected && inputArea.text.trim().length > 0)

                    Rectangle {  // halo (only while Stop is available)
                        visible: sendWrap.stop
                        anchors.centerIn: parent
                        width: 42; height: 42; radius: 21
                        color: "transparent"
                        border.color: Theme.danger
                        border.width: 4
                        opacity: sendWrap.ready ? 0.22 : 0.0
                        Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(200) } }
                    }
                    Rectangle {
                        id: sendCircle
                        anchors.fill: parent
                        radius: 17
                        // the prototype .send: a white disc, s4 when there's nothing to send
                        color: sendWrap.stop ? Tokens.red : (sendWrap.ready ? Tokens.fg : Tokens.s4)
                        border.width: 0
                        scale: sendMa.pressed && sendWrap.ready ? 0.92 : 1.0
                        Behavior on scale { NumberAnimation { duration: 90 } }
                        Behavior on color { ColorAnimation { duration: 140 } }

                        // STOP square (shown while busy)
                        Rectangle {
                            anchors.centerIn: parent
                            width: 13; height: 13; radius: 2
                            color: Theme.inkOnAccent
                            visible: sendWrap.stop
                        }

                        Canvas {  // paper-plane / send arrow (hidden while busy)
                            anchors.centerIn: parent
                            width: 18; height: 18
                            visible: !sendWrap.stop
                            property color ink: sendWrap.ready ? "#000000" : Tokens.faint
                            onInkChanged: requestPaint()
                            onPaint: {
                                var ctx = getContext("2d")
                                ctx.reset()
                                ctx.fillStyle = ink
                                ctx.beginPath()
                                ctx.moveTo(2, 9)
                                ctx.lineTo(16, 2)
                                ctx.lineTo(11, 9)
                                ctx.lineTo(16, 16)
                                ctx.closePath()
                                ctx.fill()
                            }
                        }
                        MouseArea {
                            id: sendMa
                            anchors.fill: parent
                            enabled: sendWrap.ready
                            cursorShape: sendWrap.ready ? Qt.PointingHandCursor : Qt.ArrowCursor
                            onClicked: {
                                if (sendWrap.stop) panel.stopTurn()
                                else panel.submit()
                            }
                        }
                    }
                }
            }
        }
        // the prototype's hint under the composer: where this chat runs
        Text {
            Layout.fillWidth: true
            Layout.leftMargin: 16
            visible: !panel.compact && bridge.connected && text.length > 0
            text: bridge.serverLabel.length ? qsTr("Runs on %1 · Enter to send, Shift+Enter for a new line").arg(bridge.serverLabel) : ""
            color: Tokens.faint
            font.family: Theme.fontSans
            font.pixelSize: 12
            elide: Text.ElideRight
        }
    }

    // ---- "Back to <bot>" pill: shown when viewing a helper's session, jumps back
    // to the bot's own chat. Floats at the top-left of the transcript.
    Rectangle {
        id: backToParentPill
        visible: panel.currentParentId.length > 0
        anchors.left: parent.left; anchors.top: parent.top
        anchors.leftMargin: 18; anchors.topMargin: 10
        z: 60
        implicitWidth: backRow.implicitWidth + 22
        height: 28; radius: 14
        color: backMa.containsMouse ? Theme.surfaceStrong : Theme.surface
        border.width: 1; border.color: Qt.rgba(0.694, 0.294, 1.0, 0.45)
        Behavior on color { ColorAnimation { duration: Theme.durFast } }
        // entrance
        opacity: visible ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: 180 } }
        Row {
            id: backRow; anchors.centerIn: parent; spacing: 6
            Text { anchors.verticalCenter: parent.verticalCenter; text: "←"; color: Theme.violet; font.pixelSize: 13 }
            Text { objectName: "backToBot"; anchors.verticalCenter: parent.verticalCenter
                text: qsTr("Back to %1").arg(panel.botName); textFormat: Text.PlainText
                color: Theme.violet; font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium }
        }
        MouseArea {
            id: backMa; anchors.fill: parent; hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: if (panel.currentParentId.length > 0) bridge.openSession(panel.currentParentId)
        }
    }

    // ---- agent peek panel (live view of the nested desktop / chrome tab) -------
    // A root-level sibling anchored to the right; the chat column shrinks to make
    // room. Slides in when Jarvis is driving (or you tap Watch). Replaces Browser.
    Rectangle {
        id: peekPanel
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.bottom: parent.bottom
        anchors.topMargin: 6
        anchors.bottomMargin: 16
        anchors.rightMargin: 16
        width: panel.peekOpen ? panel.peekWidth : 0
        visible: width > 4
        clip: false
        color: "transparent"
        // Don't animate width while the user is dragging the edge (instant follow).
        Behavior on width { enabled: !panel.peekResizing; NumberAnimation { duration: 220; easing.type: Easing.OutCubic } }

        // ---- drag-to-resize handle (left edge) ----------------------------
        Rectangle {
            anchors.left: parent.left
            anchors.leftMargin: -10
            anchors.top: parent.top
            anchors.bottom: parent.bottom
            width: 8
            radius: 4
            visible: panel.peekOpen
            color: (rsMa.containsMouse || rsMa.pressed) ? Theme.accentDim : "transparent"
            Behavior on color { ColorAnimation { duration: 120 } }
            // grip dots
            Column {
                anchors.centerIn: parent
                spacing: 3
                visible: rsMa.containsMouse || rsMa.pressed
                Repeater { model: 3; delegate: Rectangle { width: 2; height: 2; radius: 1; color: Theme.accent } }
            }
            MouseArea {
                id: rsMa
                anchors.fill: parent
                anchors.margins: -4
                hoverEnabled: true
                cursorShape: Qt.SizeHorCursor
                property real lastX: 0
                // Track the cursor in SCENE coords (mapToItem(null,…)) so the handle
                // moving as the panel resizes doesn't feed back into the delta.
                onPressed: function(m) { panel.peekResizing = true; lastX = mapToItem(null, m.x, m.y).x }
                onReleased: panel.peekResizing = false
                onCanceled: panel.peekResizing = false
                onPositionChanged: function(m) {
                    if (!pressed) return
                    var px = mapToItem(null, m.x, m.y).x
                    var dx = lastX - px          // drag LEFT → wider
                    panel.peekWidth = Math.max(240, Math.min(panel.width - 360, panel.peekWidth + dx))
                    lastX = px
                }
            }
        }

        ColumnLayout {
            anchors.fill: parent
            spacing: 9
            RowLayout {
                Layout.fillWidth: true
                spacing: 7
                Rectangle { Layout.alignment: Qt.AlignVCenter; width: 6; height: 6; radius: 3
                    color: bridge.driving ? Theme.danger
                           : (panel.showDesktop ? Theme.success : Theme.accent) }
                Text { objectName: "peekTitle"
                       text: bridge.driving ? "Cindro is driving"
                             : (panel.showDesktop ? "Agent desktop"
                                : (panel.hasSubagents && !panel.hasPlan && Theme.detailedChat ? qsTr("Workers") : "Plan"))
                    color: Theme.text; font.family: Theme.fontDisplay; font.pixelSize: 11; font.weight: Font.DemiBold }
                Item { Layout.fillWidth: true }
                Text { text: "✕"; color: Theme.textMuted; font.pixelSize: 13
                    MouseArea { anchors.fill: parent; anchors.margins: -6
                        cursorShape: Qt.PointingHandCursor
                        // Dismissal sticks: snooze auto-open for this session (jarvis#72).
                        onClicked: {
                            panel.peekOpen = false
                            panel.peekSnoozedSession = "" + bridge.sessionId
                        } } }
            }

            // ---- PLAN card (the model's live todo/checklist) — ON TOP --------
            Rectangle {
                id: planCard
                Layout.fillWidth: true
                visible: panel.hasPlan
                implicitHeight: panel.todoOpen ? (planCol.implicitHeight + 18) : 32
                radius: Theme.radius
                color: Theme.surface
                border.width: 1; border.color: Theme.accentDim
                clip: true
                Behavior on implicitHeight { NumberAnimation { duration: 200; easing.type: Easing.OutCubic } }
                ColumnLayout {
                    id: planCol
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                    anchors.margins: 9
                    spacing: 6
                    RowLayout {
                        Layout.fillWidth: true
                        Text { text: "📋  PLAN"; color: Theme.accentBright; font.family: Theme.fontDisplay
                            font.pixelSize: 10; font.letterSpacing: 1.4; font.weight: Font.DemiBold }
                        Item { Layout.fillWidth: true }
                        // collapse / expand the checklist (keeps the card header)
                        Text { text: "▸"; color: Theme.textMuted; font.pixelSize: 13
                            rotation: panel.todoOpen ? 90 : 0
                            Behavior on rotation { NumberAnimation { duration: 150 } }
                            MouseArea { anchors.fill: parent; anchors.margins: -6; cursorShape: Qt.PointingHandCursor
                                onClicked: panel.todoOpen = !panel.todoOpen } }
                        Text { text: "✕"; color: Theme.textMuted; font.pixelSize: 12; Layout.leftMargin: 8
                            MouseArea { anchors.fill: parent; anchors.margins: -6; cursorShape: Qt.PointingHandCursor
                                onClicked: panel.todoSpec = "" } }       // dismiss the plan
                    }
                    WidgetRenderer {
                        Layout.fillWidth: true
                        visible: panel.todoOpen
                        node: { try { return JSON.parse(panel.todoSpec) } catch (e) { return ({}) } }
                    }
                }
            }

            // ---- PLAN DOC card (present_plan's full markdown, read-only) —
            // BELOW the checklist. Rendered as real Markdown at full panel width
            // with its own scroll, instead of squeezed into a chat bubble. The
            // Approve & Build / Request Changes decision only happens in the
            // chat card (ChatDelegate) — this is purely a comfortable copy to
            // read the whole plan.
            Rectangle {
                id: planDocCard
                Layout.fillWidth: true
                visible: panel.hasPlanDoc
                implicitHeight: panel.planDocOpen ? (docCol.implicitHeight + 18) : 32
                radius: Theme.radius
                color: Theme.surface
                border.width: 1; border.color: Theme.accentDim
                clip: true
                Behavior on implicitHeight { NumberAnimation { duration: 200; easing.type: Easing.OutCubic } }
                ColumnLayout {
                    id: docCol
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                    anchors.margins: 9
                    spacing: 6
                    RowLayout {
                        Layout.fillWidth: true
                        Text { text: "📝  PLAN DOC"; color: Theme.accentBright; font.family: Theme.fontDisplay
                            font.pixelSize: 10; font.letterSpacing: 1.4; font.weight: Font.DemiBold }
                        Item { Layout.fillWidth: true }
                        // collapse / expand the doc (keeps the card header)
                        Text { text: "▸"; color: Theme.textMuted; font.pixelSize: 13
                            rotation: panel.planDocOpen ? 90 : 0
                            Behavior on rotation { NumberAnimation { duration: 150 } }
                            MouseArea { anchors.fill: parent; anchors.margins: -6; cursorShape: Qt.PointingHandCursor
                                onClicked: panel.planDocOpen = !panel.planDocOpen } }
                        Text { text: "✕"; color: Theme.textMuted; font.pixelSize: 12; Layout.leftMargin: 8
                            MouseArea { anchors.fill: parent; anchors.margins: -6; cursorShape: Qt.PointingHandCursor
                                onClicked: panel.planDocText = "" } }       // dismiss the doc
                    }
                    Flickable {
                        Layout.fillWidth: true
                        // Grows with the text up to a cap, then scrolls (drag/wheel) —
                        // long plans don't push the subagents/desktop cards off-panel.
                        Layout.preferredHeight: panel.planDocOpen ? Math.min(docText.implicitHeight, 380) : 0
                        visible: panel.planDocOpen
                        clip: true
                        contentWidth: width
                        contentHeight: docText.implicitHeight
                        boundsBehavior: Flickable.StopAtBounds
                        ScrollBar.vertical: CindroScrollBar { policy: ScrollBar.AsNeeded }
                        Text {
                            id: docText
                            width: parent.width
                            text: panel.planDocText
                            textFormat: Text.MarkdownText
                            color: Theme.text
                            wrapMode: Text.Wrap
                            font.family: Theme.fontSans
                            font.pixelSize: 12
                            lineHeight: 1.4
                        }
                    }
                }
            }

            // ---- Workers card (live child sessions), Detailed only — click to watch one ----
            Rectangle {
                objectName: "workersCard"
                Layout.fillWidth: true
                visible: panel.hasSubagents && Theme.detailedChat   // Simple: one chat per bot
                implicitHeight: subCol.implicitHeight + 16
                radius: Theme.radius
                color: Theme.surface
                border.width: 1; border.color: Qt.rgba(0.694, 0.294, 1.0, 0.30)
                clip: true
                ColumnLayout {
                    id: subCol
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                    anchors.margins: 9
                    spacing: 6
                    RowLayout {
                        Layout.fillWidth: true
                        Text { text: qsTr("Workers"); color: Theme.violet; font.family: Theme.fontSans
                            font.pixelSize: 12; font.weight: Font.Medium }
                        Item { Layout.fillWidth: true }
                        Rectangle { radius: 5; implicitWidth: subN.implicitWidth + 12; implicitHeight: 16
                            color: Qt.rgba(0.694, 0.294, 1.0, 0.14)
                            Text { id: subN; anchors.centerIn: parent; text: "" + panel.subagents.length; textFormat: Text.PlainText
                                color: Theme.violet; font.family: Theme.fontDisplay; font.pixelSize: 9 } }
                    }
                    Repeater {
                        model: panel.subagents
                        delegate: Rectangle {
                            required property var modelData
                            Layout.fillWidth: true
                            implicitHeight: 34
                            radius: Theme.radiusSm
                            color: subMa.containsMouse ? Theme.navActive : "transparent"
                            border.width: 1
                            border.color: subMa.containsMouse ? Theme.accentDim : Theme.hairlineSoft
                            Behavior on color { ColorAnimation { duration: Theme.durFast } }
                            RowLayout {
                                anchors.fill: parent
                                anchors.leftMargin: 9; anchors.rightMargin: 9
                                spacing: 8
                                // status dot: pulse while running
                                Rectangle {
                                    id: workerDot
                                    Layout.alignment: Qt.AlignVCenter
                                    width: 7; height: 7; radius: 3.5
                                    readonly property bool running: modelData.status === "running" || modelData.status === "starting"
                                    color: running ? Theme.success : (modelData.status === "error" ? Theme.danger : Theme.textFaint)
                                    SequentialAnimation on opacity {
                                        running: workerDot.running; loops: Animation.Infinite
                                        NumberAnimation { from: 1.0; to: 0.35; duration: 700; easing.type: Easing.InOutSine }
                                        NumberAnimation { from: 0.35; to: 1.0; duration: 700; easing.type: Easing.InOutSine }
                                    }
                                }
                                // A model names helpers: PlainText, or an <img src> fetches a URL.
                                Text {
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    text: (modelData.agent && modelData.agent.length ? modelData.agent + " · " : "") +
                                          (modelData.title && modelData.title.length ? modelData.title : modelData.id)
                                    color: Theme.text
                                    font.family: Theme.fontSans; font.pixelSize: 12
                                    elide: Text.ElideRight
                                }
                                // Status badge: RUNNING (pulsing) while the turn is in
                                // flight, DONE once it posts its summary (state→idle),
                                // ERROR on failure. This is what "shows as done" means.
                                Rectangle {
                                    readonly property bool isRunning: modelData.status === "running" || modelData.status === "starting"
                                    readonly property bool isError: modelData.status === "error"
                                    Layout.alignment: Qt.AlignVCenter
                                    radius: 4
                                    implicitWidth: badge.implicitWidth + 12
                                    implicitHeight: 16
                                    color: isError ? Qt.rgba(1.0, 0.30, 0.30, 0.16)
                                           : isRunning ? Qt.rgba(0.694, 0.294, 1.0, 0.16)
                                           : Qt.rgba(0.30, 0.85, 0.45, 0.16)
                                    Text {
                                        id: badge
                                        anchors.centerIn: parent
                                        textFormat: Text.PlainText
                                        text: parent.isError ? "ERROR" : parent.isRunning ? "RUNNING" : "DONE"
                                        color: parent.isError ? Theme.danger
                                               : parent.isRunning ? Theme.violet : Theme.success
                                        font.family: Theme.fontDisplay; font.pixelSize: 8
                                        font.letterSpacing: 1.0; font.weight: Font.DemiBold
                                    }
                                }
                                Text { text: "↗"; color: Theme.accent; font.pixelSize: 12 }
                            }
                            MouseArea {
                                id: subMa
                                anchors.fill: parent
                                hoverEnabled: true
                                cursorShape: Qt.PointingHandCursor
                                // Open the subagent's session -> its full transcript (tool calls + all).
                                onClicked: bridge.openSession(modelData.id)
                            }
                        }
                    }
                }
            }

            // ---- live agent-desktop view (BELOW the plan/subagents) ---------
            AgentPeek {
                Layout.fillWidth: true; Layout.fillHeight: true
                visible: panel.showDesktop
            }
            // When there's no desktop (plan-only), keep the plan pinned to the top.
            Item { Layout.fillWidth: true; Layout.fillHeight: true; visible: !panel.showDesktop }

            RowLayout {
                spacing: 8
                visible: panel.showDesktop
                Widgets.PillButton { label: "⛶ Full"; onClicked: panel.requestComputerPage() }
                Widgets.PillButton { visible: bridge.driving; label: "■ Stop"
                    onClicked: bridge.takeOverCancel() }
            }
        }
    }

    // (The PLAN card now lives INSIDE the right-side peek panel, stacked on top of
    // the agent-desktop view — see peekPanel above.)

    // Inject a plain user message into the transcript and send it (e.g. a CANVAS
    // widget `button` whose action is {"send":"…"}). Creates a session first if
    // none is active, just like submit(). The text becomes the next model input.
    function injectUser(message) {
        var t = ("" + message).trim()
        if (t.length === 0 || !bridge.connected || !panel.conversationReady)
            return
        if (bridge.sessionId.length === 0) {
            panel.pendingNewSession = true
            bridge.createSession("coder", panel.selectedBrain, panel.selectedModel)
        }
        if (!panel.serverEcho) chatModel.append({
            "kind": "message", "role": "user", "text": t,
            "callId": "", "toolName": "", "approvalId": "", "risk": "", "ok": true,
            "streaming": false
        })
        panel.busy = true
        panel.thinkingRowId = ""   // starting a fresh turn: any prior ref is stale
        bridge.sendMessage(t)
        panel.scrollChatToEnd()
    }

    // A button inside an inline widget (render_widget) fired an action. Same fixed
    // allow-set as CanvasPage.handleAction: send -> inject a user turn; skill ->
    // invoke a skill. Unknown keys do nothing; nothing is ever eval'd.
    function handleWidgetAction(action) {
        if (!action || typeof action !== "object")
            return
        if (typeof action.send === "string" && action.send.length > 0)
            panel.injectUser(action.send)
        else if (typeof action.skill === "string" && action.skill.length > 0)
            // Send "/skill" into chat; the model loads it via skill_load.
            panel.sendSkillCommand(action.skill +
                ((typeof action.args === "string" && action.args.length > 0) ? " " + action.args : ""))
    }

    // Inject a rendered skill (from the Skills page /invoke) into the transcript
    // as a user turn and send it. Creates a session first if none is active, just
    // like submit(). The skill text becomes the next model input.
    // Invoking a skill = sending the user turn "/skill-name" (that's all that shows
    // in chat). The MODEL then calls the skill_load tool itself (per the system
    // prompt) to load + apply it — we do NOT dump the skill body or fake a tool call.
    function sendSkillCommand(name) {
        if (!bridge.connected || !panel.conversationReady)
            return
        var cmd = "/" + ("" + name).replace(/^\/+/, "")
        if (bridge.sessionId.length === 0) {
            panel.pendingNewSession = true
            bridge.createSession("coder", panel.selectedBrain, panel.selectedModel)
        }
        if (!panel.serverEcho) chatModel.append({
            "kind": "message", "role": "user", "text": cmd,
            "callId": "", "toolName": "", "approvalId": "", "risk": "", "ok": true,
            "streaming": false
        })
        panel.busy = true
        panel.thinkingRowId = ""   // starting a fresh turn: any prior ref is stale
        bridge.sendMessage(cmd)
        panel.scrollChatToEnd()
    }

    // ---- Slash commands ("/" palette) --------------------------------------
    // Recompute the palette state as the user types. Open it only while typing a
    // command WORD (text starts with "/" and has no space yet); a space means the
    // user moved on to args, so close it.
    function updateSlash() {
        var t = inputArea.text
        if (t.length > 0 && t.charAt(0) === "/" && t.indexOf(" ") === -1) {
            if (!slashPalette.open) slashPalette.refresh()
            slashPalette.query = t.substring(1)
            slashPalette.open = true
        } else {
            slashPalette.open = false
        }
    }

    // The palette emitted pick(item): a command runs; a skill RUNS now; an agent
    // fills the input (it needs a task typed after it).
    function onSlashPick(item) {
        if (!item) return
        if (item.kind === "command") {
            panel.runSlashCommand(item.value)
        } else if (item.kind === "skill") {
            // Send "/skill-name" as the user turn — the model loads it via the
            // skill_load tool. To pass args, type "/<name> args" and press Enter.
            inputArea.text = ""
            slashPalette.open = false
            panel.sendSkillCommand(item.name)
        } else {
            // agent -> "/dispatch <name> " — the user types the task, then Enter.
            inputArea.text = item.value
            inputArea.cursorPosition = inputArea.text.length
            inputArea.forceActiveFocus()
            slashPalette.open = false
        }
    }

    // A built-in command picked from the palette: immediate ones run now; ones that
    // take an argument get their prefix dropped into the input for the user.
    function runSlashCommand(value) {
        var v = ("" + value).trim()
        var cmd = v.split(/\s+/)[0]
        if (cmd === "/new" || cmd === "/clear") { if (!panel.compact) panel.startNewChat(); slashPalette.open = false; return }
        if (cmd === "/voice")  { panel.requestVoice();  inputArea.text = ""; slashPalette.open = false; return }
        if (cmd === "/agents") { panel.requestAgents(); inputArea.text = ""; slashPalette.open = false; return }
        if (cmd === "/skills") { panel.requestSkills(); inputArea.text = ""; slashPalette.open = false; return }
        if (cmd === "/help")   { inputArea.text = "/"; inputArea.cursorPosition = 1; slashPalette.refresh(); slashPalette.query = ""; slashPalette.open = true; return }
        // /model /brain /dispatch /agent /resume — need an argument: prefill prefix.
        inputArea.text = cmd + " "
        inputArea.cursorPosition = inputArea.text.length
        inputArea.forceActiveFocus()
        slashPalette.open = false
    }

    // Handle a submitted "/..." line. Returns true if it was a slash command (so
    // submit() doesn't also send it as chat text). Unknown "/word" => invoke a skill.
    function handleSlashSubmit(t) {
        var parts = t.split(/\s+/)
        var cmd = parts[0]
        var rest = t.substring(cmd.length).trim()
        switch (cmd) {
        case "/new": case "/clear": if (!panel.compact) panel.startNewChat(); return true
        case "/voice":  panel.requestVoice();  return true
        case "/agents": panel.requestAgents(); return true
        case "/skills": panel.requestSkills(); return true
        case "/help":   inputArea.text = "/"; slashPalette.refresh(); slashPalette.query = ""; slashPalette.open = true; return true
        case "/model":
            if (rest.length > 0 && panel.compact && bridge.sessionBrain)
                bridge.intelCall("session.switch_brain", {session_id: bridge.sessionId, brain: bridge.sessionBrain, model: rest})
            else if (rest.length > 0)
                panel.selectedModel = rest
            return true
        case "/brain":
            if (rest.length > 0 && panel.compact)
                bridge.intelCall("session.switch_brain", {session_id: bridge.sessionId, brain: rest})
            else if (rest.length > 0)
                panel.selectBrain(rest)
            return true
        case "/resume": if (rest.length > 0) bridge.openSession(rest); return true
        case "/agent":
            if (parts.length > 1 && parts[1].length > 0) {
                if (panel.compact)
                    panel.requestBotConversation(parts[1])
                else {
                    panel.pendingNewSession = true
                    bridge.startAgentChat(parts[1])
                }
            }
            return true
        case "/dispatch": {
            var a = parts.length > 1 ? parts[1] : ""
            var task = rest.substring(a.length).trim()
            if (a.length > 0 && task.length > 0)
                bridge.agentDispatch(a, task)
            return true
        }
        default:
            // Not a builtin -> a skill invocation. Let it go through as a NORMAL
            // user message ("/skill-name args"): the model loads it via skill_load.
            // (return false so submit() sends the text as-is, showing just "/name".)
            return false
        }
    }

    // ---- Actions -----------------------------------------------------------
    // Clipboard image attachments awaiting send (jarvis#76 bonus):
    // [{mime, b64, preview}] — preview is a data: URL for the chip thumbnail.
    property var pendingImages: []

    // Ctrl+V (or the composer's paperclip) with an image on the clipboard.
    // Vision-gated with a FRIENDLY inline notice — never a silent drop.
    function pasteImageFromClipboard() {
        if (!bridge.supportsVision(panel.selectedBrain, panel.selectedModel)) {
            chatModel.append({
                "kind": "error", "role": "system",
                "text": "This model (" + panel.selectedModel + " on " + panel.selectedBrain
                        + ") can't see images. Switch the brain to codex or claude — or pick a"
                        + " vision model like gpt-5.5, gemini-2.5-flash or pixtral — then paste again.",
                "callId": "", "toolName": "", "approvalId": "", "risk": "", "ok": false,
                "streaming": false
            })
            panel.scrollChatToEnd()
            return
        }
        var img = bridge.pasteImage()
        if (!img.ok)
            return
        var arr = panel.pendingImages.slice()
        arr.push(img)
        panel.pendingImages = arr
    }

    function removePendingImage(idx) {
        var arr = panel.pendingImages.slice()
        arr.splice(idx, 1)
        panel.pendingImages = arr
    }

    function submit() {
        var t = inputArea.text.trim()
        if ((t.length === 0 && panel.pendingImages.length === 0) || !bridge.connected)
            return
        if (!panel.conversationReady) {
            panel.returnToBotConversation()
            return
        }

        // Slash command? Consume it (run / navigate / invoke skill) and stop.
        if (!panel.replaceTaskScope && t.charAt(0) === "/" && panel.handleSlashSubmit(t)) {
            inputArea.text = ""
            slashPalette.open = false
            return
        }

        // First message creates a session (coder profile, selected brain + model).
        // Flag the create so the reconciler ADOPTS the new id instead of wiping the
        // user message we're about to echo.
        if (bridge.sessionId.length === 0) {
            panel.pendingNewSession = true
            bridge.createSession("coder", panel.selectedBrain, panel.selectedModel)
        }

        panel.clearSuggestions()
        panel.turnStatus = ""
        var echo = t
        if (panel.pendingImages.length > 0)
            echo = (t.length > 0 ? t + "\n" : "")
                   + "\ud83d\udcce " + panel.pendingImages.length
                   + (panel.pendingImages.length === 1 ? " image attached" : " images attached")
        if (!panel.serverEcho) chatModel.append({
            "kind": "message", "role": "user", "text": echo,
            "callId": "", "toolName": "", "approvalId": "", "risk": "", "ok": true,
            "streaming": false
        })
        // Mark the turn in flight so the composer shows Stop until the model's
        // "final"/"error" event clears it.
        panel.busy = true
        panel.thinkingRowId = ""   // starting a fresh turn: any prior ref is stale
        if (panel.replaceTaskScope) {
            bridge.sendMessageWithTaskScope(t, panel.pendingImages, true)
            panel.replaceTaskScope = false
            panel.pendingImages = []
        } else if (panel.pendingImages.length > 0) {
            bridge.sendMessageWithImages(t, panel.pendingImages)
            panel.pendingImages = []
        } else {
            bridge.sendMessage(t)
        }
        inputArea.text = ""
        panel.scrollChatToEnd()
    }

    // Send a chip's text as its own message: the draft and pending images in the
    // composer are left alone. Returns false when nothing was sent.
    function submitText(text) {
        var t = ("" + text).trim()
        if (!t.length || !bridge.connected)
            return false
        if (!panel.conversationReady) {
            panel.returnToBotConversation()
            return false
        }
        if (bridge.sessionId.length === 0) {
            panel.pendingNewSession = true
            bridge.createSession("coder", panel.selectedBrain, panel.selectedModel)
        }
        panel.clearSuggestions()
        panel.turnStatus = ""
        if (!panel.serverEcho) chatModel.append({
            "kind": "message", "role": "user", "text": t,
            "callId": "", "toolName": "", "approvalId": "", "risk": "", "ok": true,
            "streaming": false
        })
        panel.busy = true
        panel.thinkingRowId = ""
        bridge.sendMessage(t)
        panel.scrollChatToEnd()
        return true
    }

    // Cancel the model mid-turn (Stop button). Sends session.cancel and clears the
    // in-flight state locally so the composer flips back to the send arrow at once.
    function stopTurn() {
        // Stop also ends this chat's running jobs (a talker's workers) and its
        // helpers: session.cancel on this chat stops its running children too, so
        // it goes out whenever helpers run, even while the bot itself is idle.
        for (var i = 0; i < panel.chatJobs.length; ++i)
            bridge.jobsCall("jobs.cancel", { "id": panel.chatJobs[i].id })
        if (panel.busy || !panel.chatJobs.length || panel.runningHelpers.length) bridge.cancelSession()
        panel.freezeThinkingRow()
        panel.busy = false
        panel.thinking = false
    }

    // Start a fresh conversation: wipe the transcript and DROP the current session
    // so the next send (submit()) creates a brand-new session via createSession().
    // bridge.newSession() clears Bridge::m_sessionId without a daemon round-trip,
    // reproducing the "no current session yet" state the composer relies on.
    function startNewChat() {
        // Drop any half-started create and forget which session the transcript held,
        // so the reconciler can't later "adopt" into this wipe. newSession() emits
        // sessionIdChanged only when a session was actually set; clear explicitly too
        // so a fresh-on-fresh + New still resets everything.
        panel.pendingNewSession = false
        panel.chatSessionId = ""
        bridge.newSession()
        chatModel.clear()
        // A fresh chat starts with a BLANK plan + no subagents. newSession() may
        // not emit sessionIdChanged (a fresh-on-fresh + New leaves the id already
        // empty), so the onSessionIdChanged cleanup never runs — clear the
        // per-session PLAN card / subagents / snooze here too, else an old chat's
        // plan haunts the new one (reported: "new chat had an old chat's plan").
        panel.todoSpec = ""
        panel.todoSpecSession = ""
        panel.planDocText = ""
        panel.planDocSession = ""
        panel.subagents = []
        panel.peekSnoozedSession = "__none__"
        panel.peekOpen = false
        panel.busy = false
        panel.thinking = false
        panel.thinkingRowId = ""
        inputArea.text = ""
        inputArea.forceActiveFocus()
    }
}
