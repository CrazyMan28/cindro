pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// MEMORY page: the long-term memory store Jarvis injects into every brain turn.
// A live search box (memory.search) over a full list (memory.list), an inline
// "remember…" composer (memory.add), and per-row remove (memory.remove).
// Wires Contract A v3 memory.* and degrades to an empty state when the daemon
// has not yet shipped the methods (Wave 6).
Item {
    id: page

    ListModel { id: memModel }
    property bool searching: false   // true while showing search results (scored)
    property string query: ""
    property bool loading: false
    property bool showBackup: false
    property var memories: []
    property var companions: []

    function ownerName(id) {
        return (companions.find(bot => bot.id === id || bot.name === id) || {}).name ||
            (id === "user" ? qsTr("My memories") : qsTr("Companion"))
    }

    function applyFilters() {
        memModel.clear()
        for (const memory of memories)
            if (visibleRow(memory.kind, memory.owner)) memModel.append(memory)
    }

    function refresh() {
        if (!bridge.connected) return
        loading = true
        if (page.query.trim().length > 0)
            bridge.memorySearch(page.query.trim())
        else
            bridge.memoryList()
    }
    Component.onCompleted: if (bridge.connected) { refresh(); reloadV2() }
    // Re-query every time the user NAVIGATES to this page (the page object is
    // built once, so memories added from chat after that wouldn't show without
    // this). Fixes the "MEMORY EMPTY" page even though memory.list has rows.
    onVisibleChanged: if (visible && bridge.connected) refresh()

    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) { page.refresh(); page.reloadV2() }
            else page.loading = false
        }
        function onTeamResult(method, result, error) {
            if (method === "bots.list" && !error) page.companions = result.bots || []
        }
        function onMemoriesListed(memories, isSearch) {
            if (isSearch !== (page.query.trim().length > 0)) return
            page.searching = isSearch
            page.loading = false
            const rows = []
            for (var i = 0; i < memories.length; i++) {
                var m = memories[i]
                var tags = m.tags !== undefined ? m.tags : []
                rows.push({
                    "mid": m.id !== undefined ? ("" + m.id) : "",
                    "text": m.text !== undefined ? m.text : "",
                    "tagsCsv": Array.isArray(tags) ? tags.join(", ") : ("" + tags),
                    "created": m.created !== undefined ? m.created : 0,
                    "score": (m.score !== undefined && m.score !== null) ? Number(m.score) : -1,
                    "kind": m.kind || "fact",
                    "provenance": m.provenance || "user",
                    "owner": m.owner || "",
                    "pinned": !!m.pinned,
                    "shared": m.shared === undefined ? true : !!m.shared,
                    "verified": !!m.verified
                })
            }
            page.memories = rows
            page.applyFilters()
        }
        // After add/remove the bridge re-queries memory.list; if a search is live,
        // re-run it so the view reflects the mutation in context.
        function onMemoryChanged() {
            if (page.query.trim().length > 0)
                bridge.memorySearch(page.query.trim())
        }
    }

    // ---- E16: tabs, filters, details -------------------------------------------
    property string tab: "memories"     // memories | timeline | settings
    property string kindFilter: ""
    property string ownerFilter: ""
    onKindFilterChanged: applyFilters()
    onOwnerFilterChanged: applyFilters()
    property string openId: ""          // row whose history is expanded
    property var revisions: []
    property var episodes: []
    property var owners: ({})
    property var memSettings: ({})
    property string note: ""
    function reloadV2() {
        if (!bridge.connected) return
        bridge.intelCall("memory.bots", {})
        bridge.teamCall("bots.list", {})
        if (tab === "timeline") bridge.intelCall("memory.timeline", { "limit": 80 })
        if (tab === "settings") bridge.intelCall("memory.settings.get", {})
    }
    onTabChanged: reloadV2()
    // hidden helper: QML has no clipboard API, a TextEdit does
    TextEdit { id: clip; visible: false }
    Connections {
        target: bridge
        function onIntelResult(method, result, error) {
            if (error && method.indexOf("memory.") === 0) { page.note = error; return }
            if (method === "memory.revisions") page.revisions = result.revisions || []
            else if (method === "memory.timeline") page.episodes = result.episodes || []
            else if (method === "memory.bots") page.owners = result.owners || ({})
            else if (method === "memory.settings.get" || method === "memory.settings.set") page.memSettings = result
            else if (method === "memory.export") {
                clip.text = JSON.stringify(result, null, 2)
                clip.selectAll(); clip.copy(); clip.text = ""
                page.note = "Exported " + (result.memories || []).length + " memories and "
                            + (result.episodes || []).length + " episodes — copied to the clipboard as JSON."
            }
            else if (method === "memory.pin" || method === "memory.supersede" || method === "memory.edit" || method === "memory.share") {
                page.note = ""
                page.refresh()
            }
        }
    }
    function visibleRow(kind, owner) {
        return (kindFilter === "" || kindFilter === kind) &&
               (ownerFilter === "" || (ownerFilter === "user" ? owner === "" : owner === ownerFilter))
    }

    function relTime(ms) {
        if (!ms || ms <= 0) return "—"
        // created may be epoch seconds or millis; normalize to millis.
        var t = ms < 1e12 ? ms * 1000 : ms
        var diff = Date.now() - t
        if (diff < 0) return "just now"
        if (diff < 60000) return "just now"
        if (diff < 3600000) return Math.floor(diff/60000) + "m ago"
        if (diff < 86400000) return Math.floor(diff/3600000) + "h ago"
        return Math.floor(diff/86400000) + "d ago"
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 18
        spacing: 14

        PageHeader {
            Layout.fillWidth: true
            title: "Memory"
            subtitle: "What each bot remembers, where it came from, and when it was used. Correct, pin or forget anything."
        }

        Seg {
            options: [["memories", qsTr("Memories")], ["timeline", qsTr("Timeline")], ["settings", qsTr("Settings")]]
            value: page.tab
            onPicked: value => page.tab = value
        }
        GridLayout {
            Layout.fillWidth: true
            visible: page.tab === "memories"
            columns: width >= 450 ? 2 : 1
            columnSpacing: 10
            ModelChoice {
                label: qsTr("Category")
                key: page.kindFilter
                options: [
                    {key: "", label: qsTr("All categories")}, {key: "fact", label: qsTr("Facts")},
                    {key: "preference", label: qsTr("Preferences")}, {key: "person", label: qsTr("People")},
                    {key: "project", label: qsTr("Projects")}, {key: "responsibility", label: qsTr("Responsibilities")},
                    {key: "deadline", label: qsTr("Deadlines")}, {key: "goal", label: qsTr("Goals")},
                    {key: "procedure", label: qsTr("Procedures")}, {key: "engineering", label: qsTr("Engineering")},
                    {key: "instruction", label: qsTr("Instructions")}
                ]
                onPicked: value => page.kindFilter = value
            }
            ModelChoice {
                label: qsTr("Remembered by")
                key: page.ownerFilter
                options: [{key: "", label: qsTr("Everyone")}].concat(
                    Object.keys(page.owners).map(id => ({key: id, label: page.ownerName(id)})))
                onPicked: value => page.ownerFilter = value
            }
        }
        Text {
            visible: page.note.length > 0
            Layout.fillWidth: true
            text: page.note
            color: Theme.warn
            font.family: Theme.fontSans
            font.pixelSize: 12
            wrapMode: Text.WordWrap
        }

        // ---- timeline (E16.03) ------------------------------------------------
        ListView {
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: page.tab === "timeline"
            clip: true
            spacing: 6
            model: page.episodes
            delegate: Rectangle {
                required property var modelData
                width: ListView.view.width
                implicitHeight: epCol.implicitHeight + 16
                radius: Theme.radius
                color: Theme.panelSoft
                ColumnLayout {
                    id: epCol
                    anchors.fill: parent
                    anchors.margins: 8
                    spacing: 2
                    Text {
                        text: modelData.kind.toUpperCase() + " · " + page.relTime(modelData.ts) + (modelData.bot ? " · " + modelData.bot : "")
                        color: modelData.kind === "decision" ? Theme.accent : (modelData.kind === "mistake" ? Theme.warn : Theme.textFaint)
                        font.family: Theme.fontMono
                        font.pixelSize: 10
                    }
                    Text { Layout.fillWidth: true; text: modelData.title; color: Theme.text; font.pixelSize: 13; wrapMode: Text.WordWrap }
                    Text {
                        Layout.fillWidth: true
                        visible: modelData.summary && modelData.summary.length > 0
                        text: modelData.summary
                        color: Theme.textFaint; font.pixelSize: 11; wrapMode: Text.WordWrap; maximumLineCount: 3; elide: Text.ElideRight
                    }
                    Text {
                        visible: (modelData.evidence || []).length > 0
                        text: "evidence: " + (modelData.evidence || []).map(function (e) { return e.type + " " + e.ref }).join(", ")
                        color: Theme.violet; font.family: Theme.fontMono; font.pixelSize: 10
                    }
                }
            }
        }

        // ---- settings (E16.10): retention, never-store, embeddings, export ----------
        ColumnLayout {
            Layout.fillWidth: true
            visible: page.tab === "settings"
            spacing: 10
            CindroSwitch {
                text: qsTr("Find related memories even if the words differ")
                checked: !!page.memSettings.embeddings
                onToggled: bridge.intelCall("memory.settings.set", { "embeddings": checked })
            }
            RowLayout {
                Text { text: "Forget machine-captured memories after"; color: Theme.text; font.pixelSize: 13 }
                CindroSpinBox {
                    from: 0; to: 3650
                    value: page.memSettings.retention_days || 0
                    onValueModified: bridge.intelCall("memory.settings.set", { "retention_days": value })
                }
                Text { text: "days (0 = keep). What you told Cindro and pinned items never expire."; color: Theme.textFaint; font.pixelSize: 11 }
            }
            Text { text: "Never store anything about:"; color: Theme.text; font.pixelSize: 13 }
            Widgets.StyledField {
                Layout.fillWidth: true
                text: (page.memSettings.never_store || []).join(", ")
                placeholder: "e.g. my health, salary"
                onAccepted: bridge.intelCall("memory.settings.set", {
                    "never_store": text.split(",").map(function (x) { return x.trim() }).filter(function (x) { return x.length > 0 }) })
            }
            Btn {
                text: page.showBackup ? qsTr("Hide backup options") : qsTr("Backup options")
                variant: "ghost"
                onClicked: page.showBackup = !page.showBackup
            }
            Btn {
                visible: page.showBackup
                text: qsTr("Copy memory backup")
                enabledBtn: bridge.connected
                onClicked: bridge.intelCall("memory.export", {})
            }
            Item { Layout.fillHeight: true }
        }

        // ---- search + add composer ----------------------------------------
        ColumnLayout {
            visible: page.tab === "memories"
            Layout.fillWidth: true
            spacing: 10

            // search row
            RowLayout {
                Layout.fillWidth: true
                spacing: 10

                Widgets.StyledField {
                    id: searchField
                    Layout.fillWidth: true
                    placeholder: "Search memory…"
                    onTextChanged: {
                        page.query = text
                        searchDebounce.restart()
                    }
                    onAccepted: { searchDebounce.stop(); page.refresh() }
                }
                Widgets.PillButton {
                    label: page.query.trim().length > 0 ? "Clear" : "Refresh"
                    onClicked: {
                        if (page.query.trim().length > 0) {
                            searchField.text = ""
                            page.query = ""
                        }
                        page.refresh()
                    }
                }
            }

            Timer {
                id: searchDebounce
                interval: 220
                onTriggered: page.refresh()
            }

            // add row
            RowLayout {
                Layout.fillWidth: true
                spacing: 10

                Widgets.StyledField {
                    id: addField
                    Layout.fillWidth: true
                    placeholder: qsTr("What should Cindro remember?")
                    onAccepted: page.commitAdd()
                }
                Widgets.PillButton {
                    label: "+ Remember"
                    primary: true
                    enabledBtn: bridge.connected && addField.text.trim().length > 0
                    onClicked: page.commitAdd()
                }
            }
        }

        Item {
            id: memorySkeleton
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: page.loading && memModel.count === 0 && page.tab === "memories"
            Accessible.name: qsTr("Searching memory")
            Column {
                width: parent.width
                spacing: 8
                Repeater {
                    model: [0.68, 0.82, 0.47]
                    delegate: Rectangle {
                        required property real modelData
                        width: memorySkeleton.width * modelData
                        height: 46
                        radius: 10
                        color: Tokens.s2
                    }
                }
            }
        }
        EmptyState {
            visible: !page.loading && memModel.count === 0 && page.tab === "memories"
            icon: page.query.trim() ? "search" : "book"
            title: page.query.trim() || page.kindFilter || page.ownerFilter ? qsTr("No matches") : qsTr("Nothing remembered yet")
            message: page.query.trim() || page.kindFilter || page.ownerFilter ? qsTr("Try another search or category.")
                : qsTr("Save a fact or preference and Cindro can use it in future conversations.")
        }

        // ---- memory list ---------------------------------------------------
        ListView {
            id: list
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: memModel.count > 0 && page.tab === "memories"
            clip: true
            spacing: 9
            model: memModel
            boundsBehavior: Flickable.StopAtBounds
            displaced: Transition {
                NumberAnimation { properties: "y"; duration: Theme.animatedDuration(170); easing.type: Easing.OutCubic }
            }

            ScrollBar.vertical: CindroScrollBar {
                policy: ScrollBar.AsNeeded
                width: 5
                background: Item {}
                contentItem: Rectangle { implicitWidth: 4; radius: 2; color: Theme.hairline; opacity: 0.5 }
            }

            delegate: Rectangle {
                id: row
                required property int index
                required property string mid
                required property string text
                required property string tagsCsv
                required property real created
                required property real score
                required property string kind
                required property string provenance
                required property string owner
                required property bool pinned
                required property bool shared
                required property bool verified
                visible: page.visibleRow(kind, owner)
                height: visible ? implicitHeight : 0

                width: ListView.view.width
                implicitHeight: content.implicitHeight + 24
                radius: Theme.radius
                color: Theme.panelSoft
                border.color: rowMa.containsMouse ? Theme.accentDim : Theme.hairlineSoft
                border.width: 1
                Behavior on border.color { ColorAnimation { duration: Theme.durFast } }

                // glowing left seam — the "memory node" marker
                Rectangle {
                    anchors.left: parent.left; anchors.top: parent.top; anchors.bottom: parent.bottom
                    anchors.margins: 1
                    width: 3; radius: 1.5
                    color: Theme.violet
                    opacity: 0.7
                }

                MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: true }

                ColumnLayout {
                    id: content
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.leftMargin: 16
                    anchors.rightMargin: 14
                    anchors.topMargin: 12
                    spacing: 8

                    Text {
                        Layout.fillWidth: true
                        text: [
                            row.pinned ? qsTr("Pinned") : "",
                            row.kind.replace(/_/g, " ").replace(/^./, letter => letter.toUpperCase()),
                            row.owner ? page.ownerName(row.owner) : qsTr("You"),
                            row.owner ? (row.shared ? qsTr("Shared") : qsTr("Private")) : "",
                            Theme.detailedChat ? row.provenance : ""
                        ].filter(Boolean).join(" · ")
                        color: row.pinned ? Theme.accent : Theme.textFaint
                        font.family: Theme.fontSans
                        font.pixelSize: 11
                        wrapMode: Text.Wrap
                    }
                    Text {
                        Layout.fillWidth: true
                        text: row.text
                        color: Theme.text
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                        lineHeight: 1.3
                        wrapMode: Text.WordWrap
                    }

                    // history + correct (E16.02 / E16.23)
                    ColumnLayout {
                        Layout.fillWidth: true
                        visible: page.openId === row.mid
                        spacing: 4
                        Repeater {
                            model: page.openId === row.mid ? page.revisions : []
                            delegate: Text {
                                required property var modelData
                                Layout.fillWidth: true
                                text: "was: “" + modelData.text + "” · " + page.relTime(modelData.at)
                                      + (modelData.reason ? " · " + modelData.reason : "")
                                color: Theme.textFaint; font.pixelSize: 11; wrapMode: Text.WordWrap
                            }
                        }
                        Text {
                            visible: page.openId === row.mid && page.revisions.length === 0
                            text: "No earlier versions."
                            color: Theme.textFaint; font.pixelSize: 11
                        }
                        RowLayout {
                            Layout.fillWidth: true
                            Widgets.StyledField { id: fixField; Layout.fillWidth: true; placeholder: "Correct it: the right fact is…" }
                            Widgets.PillButton {
                                label: "Correct"
                                enabledBtn: fixField.text.trim().length > 0
                                onClicked: {
                                    bridge.intelCall("memory.supersede", { "id": row.mid, "text": fixField.text.trim(), "reason": "corrected by you" })
                                    fixField.text = ""
                                    page.openId = ""
                                }
                            }
                        }
                    }

                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8

                        // tag chips
                        Flow {
                            Layout.fillWidth: true
                            spacing: 6
                            Repeater {
                                model: row.tagsCsv.length > 0
                                       ? row.tagsCsv.split(",").map(function(s){ return s.trim() }).filter(function(s){ return s.length>0 })
                                       : []
                                delegate: Rectangle {
                                    required property string modelData
                                    radius: 6
                                    implicitWidth: tagTxt.implicitWidth + 14
                                    implicitHeight: 18
                                    color: "transparent"
                                    border.width: 1
                                    border.color: Qt.rgba(0.694, 0.294, 1.0, 0.45)   // violet
                                    Text {
                                        id: tagTxt
                                        anchors.centerIn: parent
                                        text: "#" + parent.modelData.replace(/^#/, "")
                                        color: Theme.violet
                                        font.family: Theme.fontMono
                                        font.pixelSize: 10
                                    }
                                }
                            }
                        }

                        // score (search) or relative time
                        Text {
                            visible: Theme.detailedChat && page.searching && row.score >= 0
                            text: "score " + row.score.toFixed(2)
                            color: Theme.accent
                            font.family: Theme.fontMono
                            font.pixelSize: 10
                        }
                        Text {
                            visible: !(Theme.detailedChat && page.searching && row.score >= 0)
                            text: page.relTime(row.created)
                            color: Theme.textFaint
                            font.family: Theme.fontMono
                            font.pixelSize: 10
                        }

                        Widgets.PillButton {
                            label: row.pinned ? "Unpin" : "Pin"
                            opacity: rowMa.containsMouse ? 1.0 : 0.55
                            onClicked: bridge.intelCall("memory.pin", { "id": row.mid, "pinned": !row.pinned })
                        }
                        Widgets.PillButton {
                            visible: row.owner !== ""
                            label: row.shared ? "Make private" : "Share"
                            opacity: rowMa.containsMouse ? 1.0 : 0.55
                            onClicked: bridge.intelCall("memory.share", { "id": row.mid, "shared": !row.shared })
                        }
                        Widgets.PillButton {
                            label: page.openId === row.mid ? "Close" : "History"
                            opacity: rowMa.containsMouse ? 1.0 : 0.55
                            onClicked: {
                                if (page.openId === row.mid) { page.openId = ""; return }
                                page.openId = row.mid
                                page.revisions = []
                                bridge.intelCall("memory.revisions", { "id": row.mid })
                            }
                        }
                        Widgets.PillButton {
                            label: "Forget"
                            danger: true
                            opacity: rowMa.containsMouse ? 1.0 : 0.55
                            onClicked: bridge.memoryRemove(row.mid)
                        }
                    }
                }
            }
        }
    }

    // ---- actions -----------------------------------------------------------
    // Parse "#tag" tokens out of the add field, send the remainder as the memory
    // text plus a tags array.
    function commitAdd() {
        var raw = addField.text.trim()
        if (raw.length === 0 || !bridge.connected)
            return
        var tags = []
        var m = raw.match(/#[\w-]+/g)
        if (m) {
            for (var i = 0; i < m.length; i++)
                tags.push(m[i].substring(1))
            raw = raw.replace(/#[\w-]+/g, "").replace(/\s+/g, " ").trim()
        }
        if (raw.length === 0)
            return
        bridge.memoryAdd(raw, tags)
        addField.text = ""
    }
}
