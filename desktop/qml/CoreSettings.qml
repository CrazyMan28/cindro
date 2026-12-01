pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

Flickable {
    id: page
    required property string section
    property bool narrow: false
    signal openSection(string name)

    property var activeMode: ({})
    property var modes: []
    property string chosenMode: ""
    property string duration: "60"
    property bool changingMode: false
    property var stopStatus: null
    property var integrity: null
    property bool verifying: false
    property var snapshots: null
    property string statusError: ""
    property string listError: ""
    property string actionError: ""
    readonly property string loadError: actionError || statusError || listError

    clip: true
    contentHeight: content.y + content.implicitHeight + 20
    boundsBehavior: Flickable.StopAtBounds
    ScrollBar.vertical: CindroScrollBar {}

    function refresh() {
        if (!bridge.connected) return
        statusError = ""
        listError = ""
        actionError = ""
        if (section === "modes") {
            bridge.intelCall("mode.list", {})
            bridge.intelCall("mode.get_active", {})
        } else if (section === "security") {
            bridge.intelCall("emergency.status", {})
        } else {
            bridge.intelCall("snapshot.list", {limit: 50})
        }
    }

    function modeName(id) {
        const mode = modes.find(entry => entry.name === id)
        return mode ? mode.label : id === "normal" ? qsTr("Normal") : qsTr("Current mode")
    }

    function modeTiming() {
        if (activeMode.source === "manual") {
            return activeMode.until > 0
                ? qsTr("Chosen until %1").arg(timeLabel(activeMode.until))
                : qsTr("Chosen until you switch back to automatic modes")
        }
        if (activeMode.next_transition > 0)
            return qsTr("Next change at %1").arg(timeLabel(activeMode.next_transition))
        return qsTr("Following automatic modes")
    }

    function changeMode(automatic) {
        if (!bridge.connected || changingMode || (!automatic && !chosenMode)) return
        actionError = ""
        changingMode = true
        if (automatic)
            bridge.intelCall("mode.clear_override", {})
        else
            bridge.intelCall("mode.set_override", {mode: chosenMode, minutes: Number(duration)})
    }

    function verifyHistory() {
        if (!bridge.connected || verifying) return
        actionError = ""
        integrity = null
        verifying = true
        bridge.intelCall("audit.verify", {})
    }

    function timeLabel(timestamp) {
        return new Date(timestamp).toLocaleString(Qt.locale(), Locale.ShortFormat)
    }

    function fileSize(bytes) {
        if (bytes >= 1024 * 1024) return qsTr("%1 MiB").arg((bytes / (1024 * 1024)).toLocaleString(Qt.locale(), 'f', 1))
        if (bytes >= 1024) return qsTr("%1 KiB").arg((bytes / 1024).toLocaleString(Qt.locale(), 'f', 1))
        return bytes === 1 ? qsTr("1 byte") : qsTr("%1 bytes").arg(bytes)
    }

    function revealFocus(item) {
        for (let owner = item; owner; owner = owner.parent) {
            if (owner !== content) continue
            const top = item.mapToItem(contentItem, 0, 0).y
            if (top < contentY)
                contentY = top
            else if (top + item.height > contentY + height)
                contentY = top + item.height - height
            return
        }
    }

    Component.onCompleted: refresh()

    Timer {
        interval: 30000
        repeat: true
        running: page.visible && bridge.connected && page.section !== "backups"
        onTriggered: bridge.intelCall(page.section === "modes" ? "mode.get_active" : "emergency.status", {})
    }

    Connections {
        target: page.Window.window
        function onActiveFocusItemChanged() { page.revealFocus(page.Window.window.activeFocusItem) }
    }

    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected) {
                page.refresh()
            } else {
                page.activeMode = ({})
                page.modes = []
                page.chosenMode = ""
                page.changingMode = false
                page.stopStatus = null
                page.integrity = null
                page.verifying = false
                page.snapshots = null
                page.statusError = ""
                page.listError = ""
                page.actionError = ""
            }
        }
        function onIntelChanged() {
            if (page.section === "modes" && bridge.connected)
                bridge.intelCall("mode.get_active", {})
        }
        function onEmergencyReport() {
            if (page.section === "security" && bridge.connected)
                bridge.intelCall("emergency.status", {})
        }
        function onIntelResult(method, result, error) {
            if (!bridge.connected) return
            if (page.section === "modes" && ["mode.list", "mode.get_active", "mode.set_override", "mode.clear_override"].includes(method)) {
                const mutation = method === "mode.set_override" || method === "mode.clear_override"
                if (mutation) {
                    page.changingMode = false
                    page.actionError = error
                } else if (method === "mode.list") {
                    page.listError = error
                } else {
                    page.statusError = error
                    if (error) page.activeMode = ({})
                }
                if (error) return
                if (method === "mode.list") {
                    page.modes = result.modes || []
                    if (!page.modes.some(mode => mode.name === page.chosenMode))
                        page.chosenMode = page.modes.find(mode => mode.name !== "normal")?.name || ""
                } else {
                    page.activeMode = result
                }
            } else if (page.section === "security" && method === "emergency.status") {
                page.statusError = error
                page.stopStatus = error ? null : result
            } else if (page.section === "security" && method === "audit.verify") {
                page.verifying = false
                page.actionError = error
                if (!error) page.integrity = result
            } else if (page.section === "backups" && method === "snapshot.list") {
                page.listError = error
                page.snapshots = error ? null : (result.snapshots || []).filter(copy => copy.path && copy.at > 0)
            }
        }
    }

    ColumnLayout {
        id: content
        x: page.narrow ? 14 : 32
        width: Math.min(780, parent.width - 2 * x)
        spacing: 12

        PanelText {
            visible: !bridge.connected
            text: qsTr("Connect to Cindro Core to use these settings.")
        }
        PanelText {
            visible: bridge.connected && page.loadError.length > 0
            color: Tokens.red
            text: Theme.detailedChat ? page.loadError : qsTr("Cindro couldn’t complete this action. Try again.")
        }
        Loader {
            Layout.fillWidth: true
            visible: bridge.connected
            active: visible
            sourceComponent: page.section === "modes" ? modesPanel
                : page.section === "security" ? securityPanel : snapshotsPanel
        }
        Btn {
            visible: bridge.connected && page.loadError.length > 0 && page.section !== "backups"
            text: qsTr("Refresh")
            onClicked: page.refresh()
        }
    }

    component PanelText: Text {
        Layout.fillWidth: true
        wrapMode: Text.Wrap
        textFormat: Text.PlainText
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
    }

    Component {
        id: modesPanel
        ColumnLayout {
            spacing: 12
            Card {
                Layout.fillWidth: true
                title: qsTr("Active mode")
                PanelText {
                    text: page.activeMode.mode ? (page.activeMode.label || page.modeName(page.activeMode.mode))
                        : page.statusError ? qsTr("Current mode unavailable") : qsTr("Loading active mode…")
                    color: Tokens.fg
                    font.pixelSize: 18
                    font.weight: Font.DemiBold
                }
                PanelText { visible: !!page.activeMode.mode; text: page.modeTiming() }
            }
            Card {
                Layout.fillWidth: true
                title: qsTr("Choose a mode temporarily")
                ModelChoice {
                    label: qsTr("Mode")
                    key: page.chosenMode
                    enabled: !page.changingMode
                    options: page.modes.map(mode => ({key: mode.name, label: mode.label || qsTr("Unnamed mode")}))
                    onPicked: value => page.chosenMode = value
                }
                ModelChoice {
                    label: qsTr("Duration")
                    key: page.duration
                    enabled: !page.changingMode
                    options: [{key: "15", label: qsTr("15 minutes")}, {key: "30", label: qsTr("30 minutes")},
                        {key: "60", label: qsTr("1 hour")}, {key: "120", label: qsTr("2 hours")}]
                    onPicked: value => page.duration = value
                }
                Flow {
                    Layout.fillWidth: true
                    Layout.topMargin: 6
                    spacing: 8
                    Btn {
                        text: page.changingMode ? qsTr("Updating…") : qsTr("Apply mode")
                        variant: "pri"
                        enabledBtn: !!page.chosenMode && !page.changingMode
                        onClicked: page.changeMode(false)
                    }
                    Btn {
                        text: qsTr("Use automatic modes")
                        enabledBtn: page.activeMode.source === "manual" && !page.changingMode
                        onClicked: page.changeMode(true)
                    }
                }
            }
        }
    }

    Component {
        id: securityPanel
        ColumnLayout {
            spacing: 12
            Card {
                Layout.fillWidth: true
                title: qsTr("Emergency stop")
                PanelText {
                    text: !page.stopStatus ? (page.statusError ? qsTr("Stop status unavailable") : qsTr("Checking stop status…"))
                        : page.stopStatus.engaged ? qsTr("Companion work is paused") : qsTr("Emergency stop is off")
                    color: page.stopStatus?.engaged ? Tokens.red : Tokens.fg
                    font.pixelSize: 16
                    font.weight: Font.DemiBold
                }
                PanelText { text: qsTr("Use Stop in the title bar to pause companion work quickly.") }
            }
            Card {
                Layout.fillWidth: true
                title: qsTr("Activity history integrity")
                PanelText {
                    text: !page.integrity ? qsTr("Check the integrity of the activity history stored by Core.")
                        : page.integrity.ok ? qsTr("History verified (%1 records)").arg(page.integrity.rows)
                                            : qsTr("The integrity check found a problem.")
                    color: page.integrity && !page.integrity.ok ? Tokens.red : Tokens.mut
                    Accessible.role: Accessible.StaticText
                }
                PanelText {
                    visible: Theme.detailedChat && page.integrity?.ok === false && !!page.integrity.reason
                    text: page.integrity?.reason || ""
                }
                Btn {
                    text: page.verifying ? qsTr("Verifying…") : qsTr("Verify activity history")
                    enabledBtn: !page.verifying
                    onClicked: page.verifyHistory()
                }
            }
            Card {
                Layout.fillWidth: true
                title: qsTr("Manage access")
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    Btn { text: qsTr("Review permissions"); onClicked: page.openSection("permissions") }
                    Btn { text: qsTr("Review devices"); onClicked: page.openSection("devices") }
                }
            }
        }
    }

    Component {
        id: snapshotsPanel
        Card {
            title: qsTr("File snapshots")
            actionText: qsTr("Refresh")
            onAction: page.refresh()
            PanelText { text: qsTr("Browse saved copies that Core kept before changes to individual files.") }
            PanelText {
                visible: !page.loadError && (page.snapshots === null || page.snapshots.length === 0)
                text: page.snapshots === null ? qsTr("Loading saved copies…") : qsTr("No saved file copies yet.")
            }
            Repeater {
                model: page.snapshots || []
                delegate: ColumnLayout {
                    id: snapshotRow
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 3
                    Rectangle { Layout.fillWidth: true; Layout.topMargin: 8; implicitHeight: 1; color: Tokens.line }
                    PanelText {
                        text: snapshotRow.modelData.path.split(/[\\/]/).pop()
                        color: Tokens.fg
                        font.weight: Font.DemiBold
                    }
                    PanelText {
                        text: qsTr("%1 · %2")
                            .arg(page.timeLabel(snapshotRow.modelData.at))
                            .arg(page.fileSize(snapshotRow.modelData.size || 0))
                    }
                    PanelText { visible: Theme.detailedChat; text: snapshotRow.modelData.path }
                }
            }
        }
    }
}
