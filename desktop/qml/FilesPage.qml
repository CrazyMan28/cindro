import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 / E18.13: Files — the prototype LFiles. Left: what lives on cindro-core
// (each bot's own folder, from bots.panel library.files). Right: your laptop —
// whether it's connected and lending files (devices.overview); the folders a
// bot may read come with E21.09, so that side says so. "Ask a bot about it"
// sends the file name to the bot's chat.
Item {
    id: files
    signal ask(string botId, string text)
    property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected
    property var bots: demo ? [
        { id: "forge", identity: { name: "Forge", body: "cloud", colour: "#ff9f1c" } },
        { id: "ledger", identity: { name: "Ledger", body: "drop", colour: "#2dd4bf" } }] : []
    property var libs: demo ? ({ forge: { root: "/srv/cindro/bots/forge", files: [{ name: "cindro/" }, { name: "notes.md" }] },
                                 ledger: { root: "/srv/cindro/bots/ledger", files: [{ name: "invoices-spring/" }, { name: "rates.csv" }] } }) : ({})
    property var laptop: demo ? ({ online: true, name: "Victus", lend_files: false }) : ({})
    property var sel: null   // { botId, file }

    function load() {
        if (!bridge.connected) return
        bridge.teamCall("bots.list", {})
    }
    Component.onCompleted: load()
    Connections {
        target: bridge
        function onConnectedChanged() { files.load() }
        function onTeamResult(method, result, error) {
            if (error) return
            if (method === "bots.list") {
                files.bots = (result.bots || []).filter(function (b) { return b.kind !== "worker" })
                files.bots.forEach(function (b) { bridge.teamCall("bots.panel", { "id": b.id }) })
            } else if (method === "bots.panel" && result.bot) {
                var l = Object.assign({}, files.libs)
                l[result.bot.id] = result.library || {}
                files.libs = l
            }
        }
    }

    Flickable {
        anchors.fill: parent
        contentHeight: col.implicitHeight + 56
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ColumnLayout {
            id: col
            x: Math.max(28, (parent.width - 1000) / 2)
            y: 28
            width: Math.min(1000, parent.width - 56)
            spacing: 18

            Rise { order: 0; Layout.fillWidth: true; implicitHeight: hd.implicitHeight
                ColumnLayout { id: hd; width: parent.width; spacing: 2
                    Text { text: "Files"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 26; font.weight: Font.DemiBold; font.letterSpacing: -0.7 }
                    Text { text: "Bots work on cindro-core. They see your laptop’s files only while it’s connected and only the folders you lend."
                           color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13 }
                }
            }

            Rise {
                order: 1
                Layout.fillWidth: true
                implicitHeight: grid.implicitHeight
                GridLayout {
                    id: grid
                    width: parent.width
                    columns: width > 720 ? 2 : 1
                    columnSpacing: 14; rowSpacing: 14

                    // ---- cindro-core ----
                    Rectangle {
                        Layout.fillWidth: true; Layout.alignment: Qt.AlignTop
                        implicitHeight: srv.implicitHeight + 28
                        radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                        ColumnLayout {
                            id: srv
                            x: 14; y: 14; width: parent.width - 28; spacing: 6
                            RowLayout {
                                Layout.fillWidth: true; spacing: 8
                                Icon { name: "server"; size: 16; color: Tokens.fg }
                                Text { text: "cindro-core"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                                Item { Layout.fillWidth: true }
                                Chip { text: bridge.connected || files.demo ? "always on" : "unreachable"; kind: bridge.connected || files.demo ? "ok" : "bad" }
                            }
                            Text { visible: files.bots.length === 0; text: bridge.connected ? "Loading…" : "cindro-core isn’t reachable."
                                   color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                            Repeater {
                                model: files.bots
                                delegate: ColumnLayout {
                                    required property var modelData
                                    readonly property var lib: files.libs[modelData.id] || ({})
                                    readonly property var idn: modelData.identity || {}
                                    Layout.fillWidth: true; spacing: 0
                                    Rectangle {
                                        Layout.fillWidth: true; implicitHeight: 50; radius: 12
                                        color: rMa.containsMouse ? Tokens.s2 : "transparent"
                                        RowLayout {
                                            anchors.fill: parent; anchors.leftMargin: 10; anchors.rightMargin: 10; spacing: 10
                                            Icon { name: "folder"; size: 15; color: Tokens.mut }
                                            ColumnLayout { Layout.fillWidth: true; spacing: 1
                                                Text { text: (idn.name || modelData.id) + "’s folder"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13 }
                                                Text { Layout.fillWidth: true; text: lib.root || "no folder of its own yet"; elide: Text.ElideMiddle
                                                       color: Tokens.faint; font.family: Theme.fontMono; font.pixelSize: 11 }
                                            }
                                            BotFace { size: 20; bodyName: idn.body || "blob"; color: idn.colour || "#f4f4f5" }
                                            Chip { text: (lib.files || []).length + " items" }
                                        }
                                        MouseArea { id: rMa; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                                    onClicked: files.sel = (files.sel && files.sel.botId === modelData.id) ? null : { botId: modelData.id, name: idn.name || modelData.id, files: lib.files || [] } }
                                    }
                                }
                            }
                        }
                    }

                    // ---- your laptop ----
                    Rectangle {
                        Layout.fillWidth: true; Layout.alignment: Qt.AlignTop
                        implicitHeight: lap.implicitHeight + 28
                        radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                        opacity: files.laptop.online ? 1 : 0.6
                        ColumnLayout {
                            id: lap
                            x: 14; y: 14; width: parent.width - 28; spacing: 8
                            RowLayout {
                                Layout.fillWidth: true; spacing: 8
                                Icon { name: "laptop"; size: 16; color: Tokens.fg }
                                Text { text: files.laptop.name || "Your laptop"; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                                Item { Layout.fillWidth: true }
                                Chip { text: files.laptop.online ? "connected" : "offline"; kind: files.laptop.online ? "ok" : "bad" }
                            }
                            Text {
                                Layout.fillWidth: true; wrapMode: Text.Wrap; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13
                                text: "Lending laptop folders to bots, and two-way sync with the server workspace, aren’t available yet. Until then bots only use their own folders on cindro-core."
                            }
                        }
                    }
                }
            }

            // ---- the selected folder ----
            Rectangle {
                visible: files.sel !== null
                Layout.fillWidth: true
                implicitHeight: selCol.implicitHeight + 28
                radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                ColumnLayout {
                    id: selCol
                    x: 14; y: 14; width: parent.width - 28; spacing: 4
                    RowLayout {
                        Layout.fillWidth: true
                        Text { text: files.sel ? files.sel.name + "’s folder on cindro-core" : ""; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                        Item { Layout.fillWidth: true }
                        Btn { small: true; variant: "ghost"; icon: "x"; onClicked: files.sel = null }
                    }
                    Text { visible: files.sel && files.sel.files.length === 0; text: "Empty."; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                    Repeater {
                        model: files.sel ? files.sel.files.slice(0, 40) : []
                        delegate: RowLayout {
                            required property var modelData
                            Layout.fillWidth: true; spacing: 10
                            Icon { name: "file"; size: 14; color: Tokens.mut }
                            Text { Layout.fillWidth: true; text: modelData.name || modelData; elide: Text.ElideMiddle; color: Tokens.fg; font.family: Theme.fontMono; font.pixelSize: 12 }
                            Btn { small: true; text: "Ask a bot about it"
                                  onClicked: files.ask(files.sel.botId, "Open " + (modelData.name || modelData) + " from your folder") }
                        }
                    }
                }
            }
        }
    }
}
