pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// SCHEDULES page: list the daemon's cron jobs (schedule.list), create a new one
// (name + when|cron + prompt + brain/model), and enable / remove each. Fires due
// jobs as session.create+session.send daemon-side; this page only manages them.
// Degrades to a clean empty state when the daemon hasn't shipped schedule.* yet.
Item {
    id: page

    ListModel { id: schedModel }
    property bool composing: false
    property var availableBrains: ({})

    property var cadence: ({time: "09:00", days: "daily", tz: ""})
    property bool advanced: false

    function brainOptions() {
        var out = [{key: "", label: qsTr("Default model")}]
        if (page.availableBrains.codex === true) out.push({key: "codex", label: "Codex"})
        if (page.availableBrains.claude === true) out.push({key: "claude", label: "Claude"})
        out.push({key: "api", label: qsTr("Direct API")})
        return out
    }

    function describe(expression, zone) {
        const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5)$/.exec(expression)
        if (!match)
            return qsTr("Custom cadence")
        const label = match[3] === "*" ? qsTr("Daily at %1") : qsTr("Weekdays at %1")
        const clock = match[2].padStart(2, "0") + ":" + match[1].padStart(2, "0")
        return label.arg(clock) + (zone ? " · " + zone.replace(/_/g, " ") : "")
    }

    function refresh() { if (bridge.connected) bridge.scheduleList() }
    Component.onCompleted: {
        refresh()
        if (bridge.connected) bridge.loadSettings()
    }

    Connections {
        target: bridge
        function onConnectedChanged() { if (bridge.connected) { page.refresh(); bridge.loadSettings() } }
        function onSettingsLoaded(s) {
            page.availableBrains = s.available_brains !== undefined ? s.available_brains : ({})
        }
        function onSchedulesListed(schedules) {
            schedModel.clear()
            for (var i = 0; i < schedules.length; i++) {
                var s = schedules[i]
                schedModel.append({
                    "sid": s.id !== undefined ? ("" + s.id) : "",
                    "name": s.name !== undefined ? s.name : "(unnamed)",
                    "cron": s.cron !== undefined ? s.cron : (s.when !== undefined ? s.when : ""),
                    "timezone": s.tz || "",
                    "nextRun": s.next_run !== undefined ? ("" + s.next_run) : "",
                    "lastRun": s.last_run !== undefined ? ("" + s.last_run) : "",
                    "enabled": s.enabled !== undefined ? s.enabled : true
                })
            }
        }
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 18
        spacing: 14

        RowLayout {
            Layout.fillWidth: true
            PageHeader {
                Layout.fillWidth: true
                title: "Schedules"
                subtitle: qsTr("Set a time for recurring work and see what runs next.")
            }
            Widgets.PillButton {
                label: page.composing ? "Close" : "+ New"
                primary: !page.composing
                Layout.alignment: Qt.AlignTop
                onClicked: page.composing = !page.composing
            }
        }

        // ---- composer -------------------------------------------------------
        Widgets.SectionCard {
            Layout.fillWidth: true
            visible: page.composing

            Text {
                text: qsTr("New schedule")
                color: Theme.accent
                font.family: Theme.fontDisplay
                font.pixelSize: 11
                font.letterSpacing: Theme.trackMid
                font.weight: Font.DemiBold
            }

            RowLayout {
                Layout.fillWidth: true
                spacing: 10
                Widgets.StyledField {
                    id: nameField
                    Layout.fillWidth: true
                    placeholder: qsTr("Name, such as Morning briefing")
                }
            }
            ScheduleTime {
                Layout.fillWidth: true
                time: page.cadence.time
                days: page.cadence.days
                zone: page.cadence.tz
                onChanged: (key, value) => page.cadence = Object.assign({}, page.cadence, {[key]: value})
            }
            Btn {
                text: page.advanced ? qsTr("Hide advanced options") : qsTr("Advanced options")
                variant: "ghost"
                onClicked: page.advanced = !page.advanced
            }
            ColumnLayout {
                visible: page.advanced
                Layout.fillWidth: true
                Widgets.StyledField {
                    id: cronField
                    Layout.fillWidth: true
                    placeholder: qsTr("Custom schedule expression (optional)")
                }
                Widgets.StyledField {
                    id: whenField
                    Layout.fillWidth: true
                    placeholder: qsTr("Custom cadence, such as every 45 minutes (optional)")
                }
            }

            Rectangle {
                Layout.fillWidth: true
                Layout.preferredHeight: 90
                radius: Theme.radiusSm
                color: Theme.surfaceInput
                border.width: 1
                border.color: promptArea.activeFocus ? Theme.accent : Theme.hairlineSoft
                Behavior on border.color { ColorAnimation { duration: Theme.durFast } }
                ScrollView {
                    anchors.fill: parent
                    anchors.margins: 10
                    clip: true
                    CindroTextArea {
                        id: promptArea
                        placeholderText: qsTr("What should Cindro do each time?")
                        placeholderTextColor: Theme.textFaint
                        color: Theme.text
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                        wrapMode: TextArea.Wrap
                        selectByMouse: true
                        selectionColor: Theme.accentDim
                        background: null
                    }
                }
            }

            RowLayout {
                Layout.fillWidth: true
                spacing: 12

                ColumnLayout {
                    visible: page.advanced
                    spacing: 4
                    Text {
                        text: qsTr("Provider"); color: Theme.textFaint
                        font.family: Theme.fontDisplay; font.pixelSize: 9
                        font.letterSpacing: Theme.trackWide
                    }
                    Widgets.StyledCombo {
                        id: brainCombo
                        Layout.preferredWidth: 150
                        model: page.brainOptions()
                        textRole: "label"
                        valueRole: "key"
                    }
                }
                ColumnLayout {
                    visible: page.advanced
                    Layout.fillWidth: true
                    spacing: 4
                    Text {
                        text: qsTr("Override model (optional)"); color: Theme.textFaint
                        font.family: Theme.fontDisplay; font.pixelSize: 9
                        font.letterSpacing: Theme.trackWide
                    }
                    Widgets.StyledField {
                        id: modelField
                        Layout.fillWidth: true
                        placeholder: "default"
                    }
                }
                Widgets.PillButton {
                    label: "Create"
                    primary: true
                    Layout.alignment: Qt.AlignBottom
                    enabledBtn: bridge.connected
                                && nameField.text.trim().length > 0
                                && promptArea.text.trim().length > 0
                    onClicked: page.commit()
                }
            }
        }

        // ---- empty state ----------------------------------------------------
        Item {
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: schedModel.count === 0 && !page.composing
            ColumnLayout {
                anchors.centerIn: parent
                width: parent.width - 60
                spacing: 12
                BotFace { Layout.alignment: Qt.AlignHCenter; size: 84; state: "idle" }
                Text {
                    Layout.alignment: Qt.AlignHCenter
                    text: "NO SCHEDULES"
                    color: Theme.accentBright
                    font.family: Theme.fontDisplay; font.pixelSize: 15
                    font.weight: Font.DemiBold; font.letterSpacing: Theme.trackMid
                }
                Text {
                    Layout.fillWidth: true
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.WordWrap
                    text: qsTr("Create a schedule to have Cindro run a recurring task.")
                    color: Theme.textFaint
                    font.family: Theme.fontSans; font.pixelSize: 13; lineHeight: 1.3
                }
            }
        }

        // ---- schedule list --------------------------------------------------
        ListView {
            id: list
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: schedModel.count > 0
            clip: true
            spacing: 9
            model: schedModel
            boundsBehavior: Flickable.StopAtBounds

            ScrollBar.vertical: CindroScrollBar {
                policy: ScrollBar.AsNeeded
                width: 5
                background: Item {}
                contentItem: Rectangle { implicitWidth: 4; radius: 2; color: Theme.hairline; opacity: 0.5 }
            }

            delegate: Rectangle {
                id: row
                required property int index
                required property string sid
                required property string name
                required property string cron
                required property string timezone
                required property string nextRun
                required property string lastRun
                required property bool enabled

                width: ListView.view.width
                implicitHeight: rowCol.implicitHeight + 24
                radius: Theme.radius
                color: Theme.panelSoft
                border.color: rowMa.containsMouse ? Theme.accentDim : Theme.hairlineSoft
                border.width: 1
                opacity: row.enabled ? 1.0 : 0.62
                Behavior on border.color { ColorAnimation { duration: Theme.durFast } }

                Rectangle {
                    anchors.left: parent.left; anchors.top: parent.top; anchors.bottom: parent.bottom
                    anchors.margins: 1
                    width: 3; radius: 1.5
                    color: row.enabled ? Theme.accent : Theme.textFaint
                    opacity: 0.8
                }

                MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: true }

                RowLayout {
                    id: rowCol
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.leftMargin: 16
                    anchors.rightMargin: 14
                    spacing: 12

                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 5
                        Text {
                            text: row.name
                            color: Theme.text
                            font.family: Theme.fontSans
                            font.pixelSize: 14
                            font.weight: Font.Medium
                            elide: Text.ElideRight
                            Layout.fillWidth: true
                        }
                        RowLayout {
                            spacing: 10
                            Rectangle {
                                radius: 5
                                implicitWidth: cronTxt.implicitWidth + 14
                                implicitHeight: 18
                                color: "transparent"
                                border.width: 1
                                border.color: Theme.accentDim
                                Text {
                                    id: cronTxt
                                    anchors.centerIn: parent
                                    text: page.describe(row.cron, row.timezone)
                                    color: Theme.accent
                                    font.family: Theme.fontMono
                                    font.pixelSize: 10
                                }
                            }
                            Text {
                                text: row.nextRun.length ? ("next " + row.nextRun) : ""
                                visible: row.nextRun.length > 0
                                color: Theme.textFaint
                                font.family: Theme.fontMono
                                font.pixelSize: 10
                            }
                            Text {
                                text: row.lastRun.length ? ("last " + row.lastRun) : ""
                                visible: row.lastRun.length > 0
                                color: Theme.textFaint
                                font.family: Theme.fontMono
                                font.pixelSize: 10
                            }
                        }
                    }

                    Widgets.PillButton {
                        label: "Run"
                        opacity: rowMa.containsMouse ? 1.0 : 0.6
                        onClicked: bridge.scheduleRunNow(row.sid)
                    }
                    Widgets.StyledSwitch {
                        Layout.alignment: Qt.AlignVCenter
                        checked: row.enabled
                        onToggled: function(v) { bridge.scheduleSetEnabled(row.sid, v) }
                    }
                    Widgets.PillButton {
                        label: "Remove"
                        danger: true
                        opacity: rowMa.containsMouse ? 1.0 : 0.55
                        onClicked: bridge.scheduleRemove(row.sid)
                    }
                }
            }
        }
    }

    function commit() {
        var spec = {
            "name": nameField.text.trim(),
            "prompt": promptArea.text.trim(),
            "brain": page.advanced ? (brainCombo.currentValue || "") : "",
            "tz": page.cadence.tz,
            "enabled": true
        }
        if (page.advanced && cronField.text.trim().length > 0)
            spec["cron"] = cronField.text.trim()
        else if (page.advanced && whenField.text.trim().length > 0)
            spec["when"] = whenField.text.trim()
        else {
            const parts = page.cadence.time.split(":").map(Number)
            spec["cron"] = parts[1] + " " + parts[0] + " * * " + (page.cadence.days === "weekdays" ? "1-5" : "*")
        }
        if (page.advanced && modelField.text.trim().length > 0)
            spec["model"] = modelField.text.trim()
        bridge.scheduleCreate(spec)
        nameField.text = ""; cronField.text = ""; whenField.text = ""
        promptArea.text = ""; modelField.text = ""
        page.composing = false
        page.advanced = false
    }
}
