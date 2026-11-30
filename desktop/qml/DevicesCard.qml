pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// M4 / E18.03: the prototype Devices card, fed ONLY by devices.overview (E04;
// no second aggregate) and refreshed live on devices.changed. Rows: icon tile
// (green when online) · name · dot · online/down · one line · tool chips
// (on / · asks / · off, paused while the device is down). "Lend…" opens the
// lend switches — the one lend UI on every desktop (Linux and Windows); the
// server refuses a bot (devices.lend.set is the user's).
Rectangle {
    id: card
    property bool demo: false
    property var overview: ({})
    property string expanded: ""

    implicitHeight: col.implicitHeight + 32
    radius: 18
    color: Tokens.s1
    border.width: 1
    border.color: Tokens.line

    function refresh() { if (bridge.connected) bridge.devicesOverview() }
    Component.onCompleted: refresh()
    Connections {
        target: bridge
        function onConnectedChanged() { card.refresh() }
        function onDevicesOverviewLoaded(ov) { card.overview = ov }
        function onDevicesChanged() { card.refresh() }
    }

    function rows() {
        if (card.demo)
            return [{ id: "server", name: "cindro-core", kind: "server", online: true, line: "R710 · Proxmox VM 104 · 5 desktops live", tools: [], lend: null },
                    { id: "laptop", name: "Victus laptop", kind: "laptop", online: true, line: "Streaming · 18 ms", lend: null,
                      tools: [["Files", "on"], ["Claude Code", "on"], ["Real screen", "ask"], ["Shell", "off"]] },
                    { id: "phone", name: "Galaxy", kind: "phone", online: true, line: "Approvals · notifications", lend: null,
                      tools: [["Notifications", "on"], ["Location", "ask"]] }]
        var out = []
        var s = overview.server
        if (s) out.push({ id: "server", name: s.name || "cindro-core", kind: "server", online: true, tools: [], lend: null,
                          line: (s.tasks_running || 0) + " running" + (overview.work_waiting ? " · " + overview.work_waiting + " waiting" : "")
                                + (s.emergency_stop ? " · STOPPED" : "") })
        var ds = overview.devices || []
        for (var i = 0; i < ds.length; i++) {
            var d = ds[i]
            var tools = []
            for (var j = 0; j < (d.tools || []).length; j++) {
                var t = d.tools[j]
                tools.push([t.tool.replace(/^laptop\./, "").replace(/^phone\./, "").replace(/_/g, " "),
                            t.mode === "asks" ? "ask" : t.mode === "off" ? "off" : "on"])
            }
            out.push({ id: d.id, name: d.name, kind: d.kind, online: !!d.online, tools: tools, lend: d.lend || null,
                       line: (d.platform || d.kind) + (d.work_waiting ? " · " + d.work_waiting + " waiting" : "")
                             + (d.lend && d.lend.paused ? " · lending paused" : "") })
        }
        return out
    }

    ColumnLayout {
        id: col
        anchors.fill: parent
        anchors.margins: 16
        spacing: 4
        RowLayout {
            Layout.fillWidth: true
            Text { text: "DEVICES"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
            Item { Layout.fillWidth: true }
            Text { text: "Bots run on cindro-core · devices only connect"; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
        }
        Text {
            visible: card.rows().length === 0
            text: bridge.connected ? "No devices paired yet." : "cindro-core unreachable."
            color: Tokens.mut; font.pixelSize: 13; font.family: Theme.fontSans
        }
        Repeater {
            model: card.rows()
            delegate: ColumnLayout {
                id: drow
                required property var modelData
                required property int index
                Layout.fillWidth: true
                spacing: 0
                Rectangle { visible: drow.index > 0; Layout.fillWidth: true; height: 1; color: Tokens.line }
                RowLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 10
                    Layout.bottomMargin: 10
                    spacing: 12
                    Rectangle {
                        Layout.alignment: Qt.AlignTop
                        width: 32; height: 32; radius: 10
                        color: drow.modelData.online ? Qt.rgba(0.239, 0.863, 0.592, 0.12) : Tokens.s2
                        Icon { anchors.centerIn: parent; size: 16
                               name: drow.modelData.kind === "phone" ? "phone" : drow.modelData.kind === "server" ? "server" : "laptop"
                               color: drow.modelData.online ? Tokens.green : Tokens.faint }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 0
                        RowLayout {
                            spacing: 6
                            Text { text: drow.modelData.name; color: Tokens.fg; font.pixelSize: 13; font.weight: Font.DemiBold; font.family: Theme.fontSans }
                            Rectangle { width: 7; height: 7; radius: 3.5; color: drow.modelData.online ? Tokens.green : Tokens.red }
                            Text { text: drow.modelData.online ? "online" : "down"; color: Tokens.faint; font.pixelSize: 12; font.family: Theme.fontSans }
                            Item { Layout.fillWidth: true }
                            Btn { visible: drow.modelData.lend !== null; small: true; variant: "ghost"
                                  text: card.expanded === drow.modelData.id ? "Done" : "Lend…"
                                  onClicked: card.expanded = card.expanded === drow.modelData.id ? "" : drow.modelData.id }
                        }
                        Text { Layout.fillWidth: true; text: drow.modelData.line; color: Tokens.mut; font.pixelSize: 12; font.family: Theme.fontSans; elide: Text.ElideRight }
                        Flow {
                            Layout.fillWidth: true
                            Layout.topMargin: 6
                            spacing: 4
                            visible: drow.modelData.tools.length > 0
                            Repeater {
                                model: drow.modelData.tools
                                delegate: Rectangle {
                                    id: tc
                                    required property var modelData
                                    readonly property string st: !drow.modelData.online ? "paused" : tc.modelData[1]
                                    readonly property color ink: tc.st === "on" ? Tokens.green : tc.st === "ask" ? Tokens.amber : Tokens.faint
                                    implicitWidth: tct.implicitWidth + 16; implicitHeight: 19; radius: 9.5
                                    color: "transparent"
                                    border.width: 1
                                    border.color: tc.st === "on" || tc.st === "ask" ? Qt.rgba(tc.ink.r, tc.ink.g, tc.ink.b, 0.35) : Tokens.line2
                                    Behavior on border.color { ColorAnimation { duration: 300 } }
                                    Text { id: tct; anchors.centerIn: parent
                                           text: tc.modelData[0] + (tc.st === "ask" ? " · asks" : tc.st === "off" ? " · off" : "")
                                           color: tc.st === "paused" ? Tokens.mut : tc.ink; font.pixelSize: 11; font.family: Theme.fontSans
                                           font.strikeout: tc.st === "off" }
                                }
                            }
                        }
                        // the lend switches (user only)
                        Flow {
                            Layout.fillWidth: true
                            Layout.topMargin: 8
                            spacing: 6
                            visible: card.expanded === drow.modelData.id && drow.modelData.lend !== null
                            Repeater {
                                model: drow.modelData.kind === "phone"
                                       ? [{ k: "paused", l: "Pause lending" }]
                                       : [{ k: "files", l: "Files" }, { k: "desktop", l: "Isolated desktop" },
                                          { k: "claude", l: "Claude Code" }, { k: "exec", l: "Shell" },
                                          { k: "real", l: "Real screen (asks)" }, { k: "paused", l: "Pause all" }]
                                delegate: Btn {
                                    required property var modelData
                                    readonly property var lend: drow.modelData.lend || ({})
                                    readonly property bool on: modelData.k === "real" ? lend.real === "ask" : !!lend[modelData.k]
                                    small: true
                                    variant: on ? "pri" : ""
                                    text: modelData.l
                                    onClicked: {
                                        var patch = {}
                                        if (modelData.k === "real") patch.real = on ? "never" : "ask"
                                        else patch[modelData.k] = !on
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
}
