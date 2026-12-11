pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Effects
import CindroSidebar

// CommandPalette — M4 / E18.13: the prototype ⌘K palette that searches AND asks.
// The first row always asks Cindro the query (it lands in the executive's chat);
// below it, grouped results from what this desktop can see: pages, bots
// (bots.list), memories (memory.search, debounced), tasks (task.list) and chats
// (session.list). Results respect each bot's scope because the server filters
// them. Arrow keys move, Enter opens, Esc closes.
Item {
    id: palette
    anchors.fill: parent
    visible: open || fadeOut.running
    z: 9000

    property bool open: false
    // [{key,label,section,index}] — the rail's pages.
    property var pages: []
    signal navigate(int index)
    signal openSession(string sid)
    signal ask(string text)
    signal openBot(string id)

    ListModel { id: sessionModel }
    property var bots: []
    property var memories: []
    property var tasks: []

    function show() {
        open = true
        bridge.listSessions()
        if (bridge.connected) { bridge.teamCall("bots.list", {}); bridge.taskList() }
        searchField.text = ""
        memories = []
        results.currentIndex = 0
        searchField.forceActiveFocus()
    }
    function query(t) { searchField.text = t }
    function hide() { if (open) { open = false; fadeOut.restart() } }

    onOpenChanged: if (open) { introAnim.restart(); refresh() }

    Connections {
        target: bridge
        enabled: palette.open
        function onSessionsListed(list) {
            sessionModel.clear()
            for (var i = 0; i < list.length && i < 30; i++) {
                var s = list[i]
                if (s.standing_bot_id || s.parent_session_id)
                    continue
                sessionModel.append({
                    "sid": s.id !== undefined ? "" + s.id : "",
                    "title": (s.title !== undefined && ("" + s.title).length > 0) ? "" + s.title : "Untitled chat",
                    "brain": s.brain !== undefined ? "" + s.brain : ""
                })
            }
            palette.refresh()
        }
        function onTeamResult(method, result, error) {
            if (!error && method === "bots.list") { palette.bots = (result.bots || []).filter(function (b) { return b.kind !== "worker" }); palette.refresh() }
        }
        function onTasksListed(list) { palette.tasks = list; palette.refresh() }
        function onMemoriesListed(list, isSearch) { if (isSearch) { palette.memories = list; palette.refresh() } }
    }
    Timer { id: memDebounce; interval: 220; onTriggered: if (bridge.connected && searchField.text.trim().length >= 2) bridge.memorySearch(searchField.text.trim()) }

    function has(s, q) { return ("" + (s || "")).toLowerCase().indexOf(q) >= 0 }
    function buildResults() {
        var raw = searchField.text.trim(), q = raw.toLowerCase()
        var out = []
        if (raw.length) out.push({ kind: "ask", group: "Ask", label: "Ask Cindro: “" + raw + "”", sub: "Sends it to Cindro’s chat", src: "chat" })
        var n = 0
        for (var i = 0; i < pages.length && n < 5; i++) {
            var p = pages[i]
            if (q === "" || has(p.label, q)) { out.push({ kind: "page", group: "Pages", label: ("" + p.label).charAt(0) + ("" + p.label).slice(1).toLowerCase(), sub: ("" + (p.section || "")).toLowerCase(), index: p.index, src: "page" }); n++ }
        }
        n = 0
        for (var b = 0; b < bots.length && n < 4; b++) {
            var id = bots[b].identity || {}
            if (q.length && (has(id.name, q) || has(bots[b].personality, q))) { out.push({ kind: "bot", group: "Bots", label: id.name || bots[b].id, sub: bots[b].kind === "executive" ? "Executive" : "Specialist", id: bots[b].id, src: "bot" }); n++ }
        }
        for (var m = 0; m < memories.length && m < 4; m++)
            out.push({ kind: "memory", group: "Memories", label: memories[m].text || memories[m].content || "", sub: (memories[m].kind || "memory") + (memories[m].scope ? " · " + memories[m].scope : ""), src: "memory" })
        n = 0
        for (var t = 0; t < tasks.length && n < 4; t++)
            if (q.length && (has(tasks[t].title, q) || has(tasks[t].prompt, q))) { out.push({ kind: "task", group: "Tasks", label: tasks[t].title || tasks[t].prompt, sub: tasks[t].id + " · " + (tasks[t].status || ""), src: "task" }); n++ }
        n = 0
        for (var j = 0; j < sessionModel.count && n < 4; j++) {
            var s = sessionModel.get(j)
            if (q.length && has(s.title, q)) { out.push({ kind: "session", group: "Past transcripts", label: s.title, sub: s.brain, sid: s.sid, src: "chat" }); n++ }
        }
        // group headers as rows (a JS-array model has no section roles)
        var withHeads = [], last = ""
        for (var k = 0; k < out.length; k++) {
            if (out[k].group !== last) { withHeads.push({ kind: "header", label: out[k].group }); last = out[k].group }
            withHeads.push(out[k])
        }
        return withHeads
    }
    function step(d) {
        var i = results.currentIndex
        do { i += d } while (i >= 0 && i < resultList.length && resultList[i].kind === "header")
        if (i >= 0 && i < resultList.length) results.currentIndex = i
    }
    property var resultList: []
    function refresh() {
        resultList = buildResults()
        results.currentIndex = resultList.length > 1 ? 1 : 0   // first real row (index 0 is a header)
    }

    function activate(i) {
        if (i < 0 || i >= resultList.length) return
        var r = resultList[i]
        if (r.kind === "header") return
        palette.hide()
        if (r.kind === "ask") palette.ask(searchField.text.trim())
        else if (r.kind === "session") palette.openSession(r.sid)
        else if (r.kind === "bot") palette.openBot(r.id)
        else if (r.kind === "memory") palette.navigate(palette.pageIndex("memory"))
        else if (r.kind === "task") palette.navigate(palette.pageIndex("plans"))
        else palette.navigate(r.index)
    }
    function pageIndex(key) { for (var i = 0; i < pages.length; i++) if (pages[i].key === key) return pages[i].index; return 0 }

    // ---- .overlay: dim + blur backdrop ----
    Rectangle {
        anchors.fill: parent
        color: Qt.rgba(0, 0, 0, 0.6)
        opacity: palette.open ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(180) } }
        MouseArea { anchors.fill: parent; onClicked: palette.hide() }
    }
    NumberAnimation { id: fadeOut; target: card; property: "opacity"; to: 0; duration: Math.max(1, Theme.animatedDuration(140)) }

    // ---- .palette card ----
    Rectangle {
        id: card
        width: Math.min(parent.width - 48, 640)
        anchors.horizontalCenter: parent.horizontalCenter
        y: 70
        height: cardCol.implicitHeight
        radius: 18
        color: Tokens.s1
        border.color: Tokens.line2
        border.width: 1
        clip: true

        // pop: scale .96 -> 1 + fade, .18s
        transform: Scale { id: cardScale; origin.x: card.width / 2; origin.y: 0; xScale: 1; yScale: 1 }
        ParallelAnimation {
            id: introAnim
            NumberAnimation { target: cardScale; properties: "xScale,yScale"; from: 0.96; to: 1; duration: Theme.reducedMotion ? 0 : 180; easing.type: Easing.OutCubic }
            NumberAnimation { target: card; property: "opacity"; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : 180 }
        }

        ColumnLayout {
            id: cardCol
            width: parent.width
            spacing: 0

            CindroTextField {
                id: searchField
                Layout.fillWidth: true
                leftPadding: 18; rightPadding: 18; topPadding: 16; bottomPadding: 16
                placeholderText: "Search memories, tasks, chats, bots, pages… or ask"
                color: Tokens.fg
                placeholderTextColor: Tokens.faint
                font.family: Theme.fontSans
                font.pixelSize: 16
                background: Rectangle { color: "transparent"; Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Tokens.line } }
                onTextChanged: { palette.memories = []; palette.refresh(); memDebounce.restart() }
                Keys.onDownPressed: palette.step(1)
                Keys.onUpPressed: palette.step(-1)
                Keys.onReturnPressed: palette.activate(results.currentIndex)
                Keys.onEnterPressed: palette.activate(results.currentIndex)
                Keys.onEscapePressed: palette.hide()
            }

            Text {
                visible: searchField.text.trim().length === 0
                Layout.margins: 14
                Layout.fillWidth: true
                wrapMode: Text.Wrap
                text: "Type to search, or ask a question and press Enter. Results respect each bot’s scope."
                color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
            }

            ListView {
                id: results
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(440, contentHeight + 16)
                Layout.margins: 8
                clip: true
                model: palette.resultList
                currentIndex: 0
                boundsBehavior: Flickable.StopAtBounds
                highlightMoveDuration: 100
                highlight: Rectangle { radius: 12; color: Tokens.s3; visible: results.currentItem && !results.currentItem.head }

                delegate: Item {
                    id: row
                    required property int index
                    required property var modelData
                    width: results.width
                    readonly property bool head: modelData.kind === "header"
                    height: head ? 28 : 48
                    readonly property bool sel: results.currentIndex === index
                    Text {
                        visible: row.head
                        anchors.bottom: parent.bottom; anchors.bottomMargin: 4; x: 10
                        text: ("" + row.modelData.label).toUpperCase()
                        color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.weight: Font.Medium; font.letterSpacing: 0.8
                    }
                    RowLayout {
                        visible: !row.head
                        anchors.fill: parent; anchors.leftMargin: 10; anchors.rightMargin: 10; spacing: 12
                        Icon {
                            name: ({ ask: "spark", page: "right", bot: "chat", memory: "book", task: "flow", session: "chat" })[row.modelData.kind] || "right"
                            size: 15; color: row.sel ? Tokens.fg : Tokens.mut
                        }
                        ColumnLayout {
                            Layout.fillWidth: true; spacing: 1
                            Text { Layout.fillWidth: true; text: row.modelData.label; elide: Text.ElideRight; color: Tokens.fg
                                   font.family: Theme.fontSans; font.pixelSize: 13; font.weight: row.modelData.kind === "ask" ? Font.Medium : Font.Normal }
                            Text { Layout.fillWidth: true; visible: ("" + (row.modelData.sub || "")).length > 0; text: row.modelData.sub || ""; elide: Text.ElideRight
                                   color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                        }
                        Chip { text: row.modelData.src || "" }
                    }
                    MouseArea {
                        enabled: !row.head
                        anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onEntered: results.currentIndex = row.index
                        onClicked: palette.activate(row.index)
                    }
                }
            }

            Rectangle { Layout.fillWidth: true; height: 1; color: Tokens.line }
            RowLayout {
                Layout.fillWidth: true
                Layout.margins: 10
                Layout.leftMargin: 14; Layout.rightMargin: 14
                Text { text: bridge.connected ? "Searching cindro-core" : "cindro-core unreachable · pages and recent chats only"
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11 }
                Item { Layout.fillWidth: true }
                Text { text: "↑↓ move · ↵ open · esc close"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11 }
            }
        }
    }

    Connections { target: sessionModel; function onCountChanged() { palette.refresh() } }
}
