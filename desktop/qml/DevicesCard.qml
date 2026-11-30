pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// Devices card (E04.07): cindro-core + each paired laptop / phone, online or not,
// the tools each lends right now (on / asks / off / paused) and how much work is
// waiting for it. Fed by devices.overview and refreshed live on devices.changed.
// The lend switches here are the lend UI for every desktop app — Linux and the
// Windows PC alike (E04.08): what this device lends is set by the user, never
// by a bot (devices.lend.set is admin-only on the server).
Rectangle {
    id: card
    radius: Theme.radius
    color: Theme.surface
    border.width: 1; border.color: Theme.hairlineSoft
    implicitHeight: col.implicitHeight + 26

    property var overview: ({})
    property string expanded: ""   // device id whose lend switches are open

    function refresh() { if (bridge.connected) bridge.devicesOverview() }
    Component.onCompleted: refresh()
    Connections {
        target: bridge
        function onConnectedChanged() { card.refresh() }
        function onDevicesOverviewLoaded(ov) { card.overview = ov }
        function onDevicesChanged() { card.refresh() }
    }

    function rows() {
        var out = []
        var s = overview.server
        if (s) out.push({ id: "server", name: s.name || "cindro-core", kind: "server", online: true,
                          tools: [], waiting: overview.work_waiting || 0, lend: null,
                          detail: (s.tasks_running || 0) + " running" + (s.emergency_stop ? " · STOPPED" : "") })
        var ds = overview.devices || []
        for (var i = 0; i < ds.length; i++) {
            var d = ds[i]
            out.push({ id: d.id, name: d.name, kind: d.kind, online: !!d.online, tools: d.tools || [],
                       waiting: d.work_waiting || 0, lend: d.lend || null,
                       detail: (d.platform || "") + (d.lend && d.lend.paused ? " · lending paused" : "") })
        }
        return out
    }
    function toolsLabel(r) {
        if (r.kind === "server") return "The bots' own desktops"
        if (!r.online) return "Offline — tools paused"
        if (r.lend && r.lend.paused) return "Lending paused"
        if (!r.tools.length) return "Lends nothing"
        var parts = []
        for (var i = 0; i < r.tools.length; i++)
            parts.push(r.tools[i].tool.replace(/^laptop\./, "").replace(/^phone\./, "")
                       + (r.tools[i].mode === "asks" ? " (asks)" : ""))
        return parts.join(" · ")
    }

    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: 14
        spacing: 10

        RowLayout {
            Layout.fillWidth: true
            Text { text: "DEVICES"; color: Theme.textFaint; font.family: Theme.fontDisplay
                   font.pixelSize: 10; font.letterSpacing: Theme.trackWide; Layout.fillWidth: true }
            Text {
                visible: (card.overview.work_waiting || 0) > 0
                text: (card.overview.work_waiting || 0) + " waiting for a device"
                color: Theme.amber; font.family: Theme.fontSans; font.pixelSize: 11
            }
        }

        Repeater {
            model: card.rows()
            delegate: ColumnLayout {
                id: drow
                required property var modelData
                Layout.fillWidth: true
                spacing: 6
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 10
                    Rectangle { width: 8; height: 8; radius: 4
                                color: drow.modelData.online ? Theme.success : Theme.textFaint }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 1
                        Text { text: drow.modelData.name + "  ·  " + drow.modelData.kind
                               color: Theme.text; font.family: Theme.fontSans; font.pixelSize: 13
                               font.weight: Font.Medium; elide: Text.ElideRight; Layout.fillWidth: true }
                        Text { text: card.toolsLabel(drow.modelData)
                                     + (drow.modelData.waiting > 0 && drow.modelData.kind !== "server"
                                        ? "  ·  " + drow.modelData.waiting + " waiting" : "")
                               color: Theme.textMuted; font.family: Theme.fontSans; font.pixelSize: 11
                               elide: Text.ElideRight; Layout.fillWidth: true }
                    }
                    Widgets.PillButton {
                        visible: drow.modelData.lend !== null
                        label: card.expanded === drow.modelData.id ? "Done" : "Lend…"
                        onClicked: card.expanded = card.expanded === drow.modelData.id ? "" : drow.modelData.id
                    }
                }
                // per-device lend switches (user only; the server refuses a bot)
                Flow {
                    Layout.fillWidth: true
                    Layout.leftMargin: 18
                    spacing: 8
                    visible: card.expanded === drow.modelData.id && drow.modelData.lend !== null
                    Repeater {
                        model: drow.modelData.kind === "phone"
                               ? [{ k: "paused", l: "Pause lending" }]
                               : [{ k: "files", l: "Files" }, { k: "desktop", l: "Isolated desktop" },
                                  { k: "claude", l: "Claude Code" }, { k: "exec", l: "Shell" },
                                  { k: "real", l: "Real screen (asks)" }, { k: "paused", l: "Pause all" }]
                        delegate: Rectangle {
                            id: sw
                            required property var modelData
                            // lend is null for a device that has never lent anything
                            readonly property var lend: drow.modelData.lend || ({})
                            readonly property bool on: sw.modelData.k === "real"
                                                       ? sw.lend.real === "ask"
                                                       : !!sw.lend[sw.modelData.k]
                            radius: Theme.radiusSm
                            implicitWidth: swt.implicitWidth + 22; implicitHeight: 26
                            color: sw.on ? Theme.accentFaint : Theme.surfaceDeep
                            border.width: 1; border.color: sw.on ? Theme.accent : Theme.hairlineSoft
                            Text { id: swt; anchors.centerIn: parent
                                   text: (sw.on ? "● " : "○ ") + sw.modelData.l
                                   color: sw.on ? Theme.text : Theme.textMuted
                                   font.family: Theme.fontSans; font.pixelSize: 11 }
                            MouseArea {
                                anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                onClicked: {
                                    var patch = {}
                                    if (sw.modelData.k === "real") patch.real = sw.on ? "never" : "ask"
                                    else patch[sw.modelData.k] = !sw.on
                                    bridge.lendSet(drow.modelData.id, patch)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
