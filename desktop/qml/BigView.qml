import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 / E18.08: the prototype BigView: a bot's computer (or its app) full size
// over the page. Head: face, name, Computer / App switch, where it streams
// from, Close. Esc closes. A bot view uses its own desktop slot. The app view says
// that per-bot apps are not available yet instead of inventing one.
Rectangle {
    id: bv
    property string botId: ""
    property string botName: "Cindro"
    property string body: "blob"
    property string colour: "#f4f4f5"
    property string faceState: "idle"
    property string kind: "desk"       // desk | app
    property bool open: false
    property bool ownsMirror: false
    signal closed()

    color: "#000000"
    visible: open || fade.running
    z: 30
    focus: open

    function show(id, name, b, c, st, k) {
        botId = id; botName = name || "Cindro"; body = b || "blob"; colour = c || "#f4f4f5"
        faceState = st || "idle"; kind = k || "desk"
        open = true
        t = 0; inAnim.restart()
        forceActiveFocus()
    }
    function close() {
        if (!open) return
        open = false
        fade.restart()
        closed()
    }
    function syncMirror() {
        if (open && kind === "desk" && !botId.length) {
            if (!bridge.mirroring) {
                ownsMirror = true
                bridge.mirrorStart()
            }
        } else if (ownsMirror) {
            ownsMirror = false
            bridge.mirrorStop()
        }
    }
    onOpenChanged: syncMirror()
    onKindChanged: syncMirror()
    onBotIdChanged: syncMirror()
    Component.onDestruction: if (ownsMirror) bridge.mirrorStop()
    Keys.onEscapePressed: close()

    // bigin: opacity 0 -> 1, scale .97 -> 1, .32s ease
    property real t: 1
    opacity: t
    scale: 0.97 + 0.03 * t
    NumberAnimation { id: inAnim; target: bv; property: "t"; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : 320
                      easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }
    NumberAnimation { id: fade; target: bv; property: "t"; to: 0; duration: Theme.reducedMotion ? 0 : 200; easing.type: Easing.OutCubic }

    MouseArea { anchors.fill: parent; hoverEnabled: true }   // swallow clicks to the page below

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        // ---- .bv-head ----
        Rectangle {
            Layout.fillWidth: true
            implicitHeight: 52
            color: "#000000"
            Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Tokens.line }
            RowLayout {
                anchors.fill: parent; anchors.leftMargin: 16; anchors.rightMargin: 16; spacing: 10
                BotFace { size: 30; bodyName: bv.body; color: bv.colour; state: bv.faceState }
                Text { text: bv.botName; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold }
                Seg {
                    small: true
                    options: [["desk", "Computer"], ["app", "App"]]
                    value: bv.kind
                    onPicked: function (v) { bv.kind = v; bodyT.t = 0; bodyIn.restart() }
                }
                Item { Layout.fillWidth: true }
                Text {
                    text: bv.kind === "desk" ? "Streaming from cindro-core" : "Its own app · runs on cindro-core"
                    color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                }
                Btn { small: true; variant: "ghost"; icon: "x"; text: "Close"; onClicked: bv.close() }
            }
        }

        // ---- .bv-body (pgIn on switch) ----
        Item {
            id: bodyT
            Layout.fillWidth: true
            Layout.fillHeight: true
            property real t: 1
            opacity: t
            transform: Translate { y: (1 - bodyT.t) * 10 }
            NumberAnimation { id: bodyIn; target: bodyT; property: "t"; to: 1; duration: Theme.reducedMotion ? 0 : 420
                              easing.type: Easing.BezierSpline; easing.bezierCurve: [0.2, 0.8, 0.2, 1, 1, 1] }

            // Computer: the live stream
            Rectangle {
                visible: bv.kind === "desk"
                anchors.fill: parent
                anchors.margins: 18
                radius: 14
                color: Tokens.s1
                border.width: 1
                border.color: Tokens.line2
                clip: true
                Image {
                    id: frame
                    anchors.fill: parent
                    anchors.margins: 1
                    fillMode: Image.PreserveAspectFit
                    cache: false
                    asynchronous: false
                    smooth: true
                    visible: bv.open && !bv.botId.length && bridge.frameSeq > 0 && status === Image.Ready
                    source: bv.open && bv.kind === "desk" && !bv.botId.length && bridge.frameSeq > 0
                            ? "image://jarvisframe/agent?" + bridge.frameSeq : ""
                }
                BotDeskThumb {
                    id: botStream
                    anchors.fill: parent
                    radius: 14
                    border.width: 0
                    color: "transparent"
                    botId: bv.botId
                    active: bv.open && bv.kind === "desk"
                    wakeOnView: true
                    opacity: live ? 1 : 0
                }
                Column {
                    anchors.centerIn: parent
                    spacing: 12
                    visible: !frame.visible && !botStream.live
                    BotFace { anchors.horizontalCenter: parent.horizontalCenter; size: 64; bodyName: bv.body; color: bv.colour; state: "sleeping" }
                    Text { anchors.horizontalCenter: parent.horizontalCenter
                           text: bridge.connected ? bv.botName + "’s computer is asleep" : "cindro-core is unreachable"
                           color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15 }
                    Text { anchors.horizontalCenter: parent.horizontalCenter
                           text: bridge.connected ? "It wakes when a task needs it, and streams here live." : "The stream comes back when the server does."
                           color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
                }
            }

            // App: honest "not available yet"
            Column {
                visible: bv.kind === "app"
                anchors.centerIn: parent
                spacing: 10
                Icon { anchors.horizontalCenter: parent.horizontalCenter; name: "grid"; size: 28; color: Tokens.mut }
                Text { anchors.horizontalCenter: parent.horizontalCenter; text: "Bot apps aren’t available yet"
                       color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15 }
                Text { anchors.horizontalCenter: parent.horizontalCenter
                       text: "When " + bv.botName + " builds its own app, it opens here."
                       color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
            }
        }
    }
}
