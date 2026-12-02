pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

ColumnLayout {
    id: review
    spacing: 10

    property var roots: []
    property string activeRoot: ""
    property var report: ({})
    property var sync: ({})
    property string notice: ""
    property string noticeDetails: ""
    property bool loading: false
    property bool browsing: false
    property string directory: ""
    property int revision: 0
    readonly property string instance: "workspace-review/" + Date.now() + "/" + Math.random()
    readonly property var conflicts: report.conflicts || []
    readonly property var history: report.history || []
    readonly property string health: conflicts.length > 0 ? "conflict" : sync.error ? "error" : sync.health || ""

    function send(action, method, params) {
        bridge.workspaceReviewCall(method, params, instance + "/" + revision + "/" + action)
    }

    function loadRoots() {
        if (!enabled || !bridge.connected)
            return
        revision++
        notice = ""
        noticeDetails = ""
        loading = true
        reloadDeadline.restart()
        send("roots", "workspace.list", {})
    }

    function loadRoot(id, preserveLocation) {
        if (!preserveLocation) {
            browsing = false
            directory = ""
        }
        activeRoot = id
        report = ({})
        sync = ({})
        loading = id.length > 0
        revision++
        if (loading) {
            reloadDeadline.restart()
            loadConflicts(directory, "")
            send("status", "workspace.sync_status", { root_id: id })
        }
    }

    function loadConflicts(path, after) {
        directory = path
        loading = true
        reloadDeadline.restart()
        send(after.length ? "more" : "conflicts", "workspace.conflicts",
             { root_id: activeRoot, browse: browsing, directory: path, after: after })
    }

    function compare(row) {
        if (detail.busy)
            return
        detail.copyPath = row.copy
        detail.pair = ({})
        detail.editing = false
        compareScroll.contentY = 0
        detail.open()
        reloadPair()
    }

    function reloadPair() {
        detail.busy = true
        detail.message = ""
        detail.messageDetails = ""
        send("compare/" + ++detail.requestId, "workspace.conflict.inspect", { root_id: activeRoot, copy: detail.copyPath })
    }

    function resolve(choice) {
        const pair = detail.pair
        const params = { root_id: activeRoot, copy: pair.copy_path, choice: choice,
                         original_revision: pair.original.revision, copy_revision: pair.copy.revision }
        if (choice === "save_merge") {
            const folder = pair.path.slice(0, pair.path.lastIndexOf("/") + 1)
            params.path = folder + outputName.text.trim()
            params.text = mergedText.text
        }
        detail.busy = true
        detail.message = ""
        detail.messageDetails = ""
        send("resolve/" + ++detail.requestId, "workspace.resolve_conflict", params)
    }

    Component.onCompleted: loadRoots()
    Timer {
        id: reloadDeadline
        interval: 15000
        onTriggered: {
            review.loading = false
            review.notice = qsTr("Workspace review took too long. Try refreshing.")
            review.revision++
        }
    }
    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) {
                review.loadRoots()
            } else {
                review.roots = []
                review.notice = ""
                review.noticeDetails = ""
                review.loadRoot("")
                reloadDeadline.stop()
                detail.close()
            }
        }
        function onWorkspaceReviewResult(tag, result, error) {
            const prefix = review.instance + "/" + review.revision + "/"
            if (!tag.startsWith(prefix)) return
            let action = tag.slice(prefix.length)
            if (action.includes("/")) {
                const parts = action.split("/")
                if (!detail.visible || Number(parts[1]) !== detail.requestId) return
                action = parts[0]
            }
            switch (action) {
            case "roots":
                review.loading = false
                reloadDeadline.stop()
                if (error) {
                    review.notice = qsTr("Couldn’t load your workspaces. Try refreshing.")
                    review.noticeDetails = error
                    return
                }
                review.roots = result.roots || []
                const index = review.roots.findIndex(function(root) { return root.id === review.activeRoot })
                rootChoice.currentIndex = index < 0 ? 0 : index
                review.loadRoot(rootChoice.currentValue || "")
                break
            case "status":
                review.sync = error ? { error: error } : result
                break
            case "conflicts":
            case "more":
                review.loading = false
                reloadDeadline.stop()
                if (!error)
                    review.report = action === "more" ? Object.assign({}, result, {
                        conflicts: review.conflicts.concat(result.conflicts || []),
                        folders: (review.report.folders || []).concat(result.folders || [])
                    }) : result
                if (error) {
                    review.notice = qsTr("Couldn’t load the conflicts. Try refreshing.")
                    review.noticeDetails = error
                }
                break
            case "compare":
                detail.busy = false
                if (!error) detail.pair = result
                if (error) {
                    detail.message = qsTr("Couldn’t load both versions. Try comparing again.")
                    detail.messageDetails = error
                }
                break
            case "resolve":
                detail.busy = false
                if (error) {
                    detail.message = qsTr("Couldn’t save the review. Compare the versions again before retrying.")
                    detail.messageDetails = error
                    return
                }
                detail.close()
                review.noticeDetails = ""
                review.notice = result.saved_path
                    ? (result.resolved ? qsTr("Saved %1").arg(result.saved_path)
                                       : qsTr("Saved %1. The review history could not be updated.").arg(result.saved_path))
                    : qsTr("Both versions kept")
                review.loadRoot(review.activeRoot, true)
                break
            }
        }
    }

    RowLayout {
        Layout.fillWidth: true
        Text {
            Layout.fillWidth: true
            text: qsTr("Workspace sync")
            textFormat: Text.PlainText
            color: Theme.text
            font.family: Theme.fontSans
            font.pixelSize: 15
            font.weight: Font.DemiBold
        }
        CindroButton {
            text: qsTr("Refresh")
            enabled: bridge.connected && !review.loading
            onClicked: review.loadRoots()
        }
    }
    CindroComboBox {
        id: rootChoice
        Layout.fillWidth: true
        model: review.roots
        textRole: "name"
        valueRole: "id"
        enabled: bridge.connected && count > 0 && !review.loading
        Accessible.name: qsTr("Workspace")
        onActivated: {
            review.notice = ""
            review.noticeDetails = ""
            review.loadRoot(currentValue)
        }
    }
    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        wrapMode: Text.Wrap
        textFormat: Text.PlainText
        text: {
            if (!bridge.connected) return qsTr("Cindro Core is offline")
            if (review.loading) return qsTr("Checking workspace…")
            if (!review.activeRoot) return qsTr("No workspaces available")
            switch (review.health) {
            case "conflict": return review.conflicts.length === 1 ? qsTr("1 conflict to review")
                                      : qsTr("%1 conflicts to review").arg(review.conflicts.length)
            case "synced": return qsTr("Synced")
            case "syncing": return qsTr("Syncing")
            case "offline": return qsTr("Sync peer is offline")
            case "error": return Theme.detailedChat && review.sync.error ? review.sync.error : qsTr("Sync status is unavailable")
            default:
                if (review.sync.transport !== "native") return ""
                const root = review.roots.find(function(row) { return row.id === review.activeRoot })
                const mapped = root && review.activeRoot === "primary-" + root.owner && bridge.botFolders[root.owner]
                return mapped ? (bridge.syncStatus[root.owner] || {}).text || qsTr("Waiting for the laptop folder sync")
                              : qsTr("No sync mapping for this workspace on this computer")
            }
        }
        color: review.health === "error" || review.health === "conflict" ? Theme.amber : Theme.textMuted
        font.family: Theme.fontSans
        font.pixelSize: 13
    }
    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        wrapMode: Text.Wrap
        textFormat: Text.PlainText
        text: {
            const parts = []
            if (review.sync.pending !== undefined)
                parts.push(qsTr("%L1 pending · %L2 bytes").arg(review.sync.pending).arg(review.sync.pending_bytes || 0))
            if (review.sync.last_verified_sync_ms)
                parts.push(qsTr("Last verified sync %1").arg(new Date(review.sync.last_verified_sync_ms).toLocaleString(Qt.locale(), Locale.ShortFormat)))
            return parts.join(" · ")
        }
        color: Theme.textFaint
        font.family: Theme.fontSans
        font.pixelSize: 12
    }
    RowLayout {
        Layout.fillWidth: true
        visible: review.report.truncated === true || review.browsing
        CindroButton {
            text: review.browsing ? qsTr("All folders") : qsTr("Browse folders")
            enabled: !review.loading
            onClicked: {
                review.browsing = !review.browsing
                review.loadConflicts("", "")
            }
        }
        CindroButton {
            text: qsTr("Up")
            visible: review.browsing && review.directory.length > 0
            enabled: !review.loading
            onClicked: review.loadConflicts(review.directory.substring(0, review.directory.lastIndexOf("/")), "")
        }
        Text {
            Layout.fillWidth: true
            visible: review.browsing
            text: review.directory || qsTr("Workspace root")
            textFormat: Text.PlainText
            elide: Text.ElideMiddle
            color: Theme.textMuted
            font.family: Theme.fontSans
        }
    }
    Repeater {
        model: review.browsing ? review.report.folders || [] : []
        CindroButton {
            required property string modelData
            Layout.fillWidth: true
            text: modelData
            enabled: !review.loading
            onClicked: review.loadConflicts(review.directory ? review.directory + "/" + modelData : modelData, "")
        }
    }
    Repeater {
        model: review.conflicts
        delegate: RowLayout {
            required property var modelData
            Layout.fillWidth: true
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 3
                Text { Layout.fillWidth: true; text: modelData.path; textFormat: Text.PlainText; elide: Text.ElideMiddle; color: Theme.text; font.family: Theme.fontSans }
                Text { Layout.fillWidth: true; text: modelData.copy; textFormat: Text.PlainText; elide: Text.ElideMiddle; color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 12 }
            }
            CindroButton { text: qsTr("Compare"); enabled: !review.loading; onClicked: review.compare(modelData) }
        }
    }
    CindroButton {
        visible: review.browsing && !!review.report.next
        enabled: !review.loading
        text: qsTr("Show more")
        onClicked: review.loadConflicts(review.directory, review.report.next)
    }
    Text {
        Layout.fillWidth: true
        visible: review.notice.length > 0 || review.report.truncated === true
        text: Theme.detailedChat && review.noticeDetails ? review.noticeDetails
              : review.notice || qsTr("This workspace has more entries than can be shown in one review.")
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        color: Theme.textMuted
        font.family: Theme.fontSans
        font.pixelSize: 12
    }
    RowLayout {
        Layout.fillWidth: true
        visible: review.history.length > 0
        CindroButton {
            id: historyButton
            text: checked ? qsTr("Hide review history") : qsTr("Review history")
            checkable: true
        }
    }
    Repeater {
        model: historyButton.checked ? review.history : []
        delegate: Text {
            required property var modelData
            Layout.fillWidth: true
            text: modelData.saved_path ? qsTr("%1 · Saved %2").arg(modelData.path).arg(modelData.saved_path)
                                       : qsTr("%1 · Kept both versions").arg(modelData.path)
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
            color: Theme.textMuted
            font.family: Theme.fontSans
            font.pixelSize: 12
        }
    }

    CindroPopup {
        id: detail
        anchors.centerIn: Overlay.overlay
        width: Math.max(260, Math.min(760, Overlay.overlay.width - 32))
        height: Math.min(Overlay.overlay.height - 40, 660, Math.max(220,
            2 * padding + compareTitle.implicitHeight + compareBody.implicitHeight + compareActions.implicitHeight
            + (compareMessage.visible ? compareMessage.implicitHeight + 10 : 0) + 24))
        padding: width < 510 ? 14 : 20
        modal: true
        focus: true
        closePolicy: Popup.CloseOnEscape
        property string copyPath: ""
        property var pair: ({})
        property bool busy: false
        property bool editing: false
        property string message: ""
        property string messageDetails: ""
        property int requestId: 0
        readonly property bool compared: pair.copy !== undefined
        onClosed: {
            requestId++
            busy = false
            copyPath = ""
            pair = ({})
            outputName.text = ""
            mergedText.text = ""
        }

        contentItem: ColumnLayout {
            spacing: 10
            Text {
                id: compareTitle
                Layout.fillWidth: true
                text: detail.pair.path || detail.copyPath
                textFormat: Text.PlainText
                elide: Text.ElideMiddle
                color: Theme.text
                font.family: Theme.fontSans
                font.pixelSize: 16
                font.weight: Font.DemiBold
            }
            Flickable {
                id: compareScroll
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                contentWidth: width
                contentHeight: compareBody.implicitHeight
                ScrollBar.vertical: CindroScrollBar {}

                function reveal(control, extra = 0) {
                    const top = control.mapToItem(contentItem, 0, 0).y
                    const bottom = top + Math.min(height, control.height + extra)
                    const next = Math.min(top, Math.max(contentY, bottom - height))
                    contentY = Math.max(0, Math.min(next, contentHeight - height))
                }

                ColumnLayout {
                    id: compareBody
                    width: Math.max(0, compareScroll.width - 10)
                    spacing: 10
                    Text {
                        visible: detail.busy && !detail.compared
                        text: qsTr("Loading both versions…")
                        color: Theme.textMuted
                        font.family: Theme.fontSans
                    }
                    GridLayout {
                        id: versionsGrid
                        Layout.fillWidth: true
                        visible: detail.compared
                        columns: detail.width < 510 ? 1 : 2
                        uniformCellHeights: columns === 2
                        Repeater {
                            model: detail.compared ? [detail.pair.original, detail.pair.copy] : []
                            delegate: ColumnLayout {
                                required property int index
                                required property var modelData
                                Layout.fillWidth: true
                                Layout.alignment: Qt.AlignTop
                                Layout.preferredWidth: 280
                                Text {
                                    text: index === 0 ? qsTr("Current file") : qsTr("Conflict copy")
                                    color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 13
                                }
                                CindroTextArea {
                                    id: versionText
                                    Layout.fillWidth: true
                                    Layout.fillHeight: versionsGrid.columns === 2
                                    readOnly: true
                                    selectByMouse: true
                                    wrapMode: TextEdit.Wrap
                                    textFormat: TextEdit.PlainText
                                    text: !modelData.present ? qsTr("This version was removed") : modelData.text !== undefined
                                        ? modelData.text : qsTr("Preview unavailable · %L1 bytes").arg(modelData.size)
                                    font.family: Theme.fontMono
                                    onActiveFocusChanged: if (activeFocus) compareScroll.reveal(versionText)
                                }
                                CindroButton {
                                    id: draftButton
                                    visible: detail.editing && modelData.text !== undefined
                                    text: qsTr("Use as draft")
                                    onClicked: mergedText.text = modelData.text
                                    onActiveFocusChanged: if (activeFocus) compareScroll.reveal(draftButton)
                                }
                            }
                        }
                    }
                    Text {
                        Layout.fillWidth: true
                        visible: detail.editing
                        text: qsTr("Both originals stay in the workspace. Save the merge as a new file.")
                        color: Theme.textMuted
                        font.family: Theme.fontSans
                        wrapMode: Text.Wrap
                    }
                    CindroTextField {
                        id: outputName
                        Layout.fillWidth: true
                        visible: detail.editing
                        placeholderText: qsTr("New filename")
                        Accessible.name: placeholderText
                        onActiveFocusChanged: if (activeFocus) compareScroll.reveal(outputName)
                    }
                    CindroTextArea {
                        id: mergedText
                        Layout.fillWidth: true
                        Layout.minimumHeight: detail.editing ? 120 : 0
                        visible: detail.editing
                        wrapMode: TextEdit.Wrap
                        textFormat: TextEdit.PlainText
                        placeholderText: qsTr("Merged contents")
                        Accessible.name: placeholderText
                        KeyNavigation.priority: KeyNavigation.BeforeItem
                        KeyNavigation.tab: saveMerge
                        KeyNavigation.backtab: outputName
                        onActiveFocusChanged: if (activeFocus) compareScroll.reveal(mergedText)
                    }
                }
            }
            Text {
                id: compareMessage
                Layout.fillWidth: true
                visible: detail.message.length > 0
                text: Theme.detailedChat && detail.messageDetails ? detail.messageDetails : detail.message
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                color: Theme.amber
                font.family: Theme.fontSans
            }
            Flow {
                id: compareActions
                Layout.fillWidth: true
                spacing: 8
                CindroButton { text: qsTr("Close"); onClicked: detail.close() }
                CindroButton {
                    visible: detail.message.length > 0
                    enabled: !detail.busy
                    text: qsTr("Compare again")
                    onClicked: review.reloadPair()
                }
                CindroButton {
                    text: qsTr("Keep both")
                    visible: detail.compared && !detail.editing
                    enabled: !detail.busy
                    onClicked: review.resolve("keep_both")
                }
                CindroButton {
                    id: saveMerge
                    text: detail.editing ? qsTr("Save merged copy") : qsTr("Write a merged copy")
                    highlighted: true
                    visible: detail.compared && review.report.can_save_merge === true &&
                        (detail.pair.original.text !== undefined || detail.pair.copy.text !== undefined)
                    enabled: !detail.busy && (!detail.editing || outputName.text.trim().length > 0)
                    onClicked: {
                        if (detail.editing) {
                            review.resolve("save_merge")
                        } else {
                            const leaf = detail.pair.path.split("/").pop()
                            const dot = leaf.lastIndexOf(".")
                            outputName.text = dot > 0 ? leaf.slice(0, dot) + " merged" + leaf.slice(dot) : leaf + " merged"
                            mergedText.text = ""
                            detail.editing = true
                            Qt.callLater(function () {
                                if (detail.opened && detail.editing) {
                                    outputName.forceActiveFocus()
                                    compareScroll.reveal(outputName, 120)
                                }
                            })
                        }
                    }
                }
            }
        }
    }
}
