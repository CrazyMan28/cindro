import QtQuick

// M4 / E18.04: one bot's computer, live, from its own FrameProvider slot
// (image://jarvisframe/bot/<id>). Every instance ref-counts a per-bot poller in
// the Bridge, so any number of bots stream at once. Asleep when no desktop.
Rectangle {
    id: th
    property string botId: ""
    property bool active: visible
    property bool wakeOnView: false
    property bool waking: false
    property int liveWidth: 960
    property int liveFps: 4
    readonly property bool live: img.status === Image.Ready && seq > 0 && up
    readonly property real imageWidth: img.sourceSize.width
    readonly property real imageHeight: img.sourceSize.height
    function desktopPoint(x, y) {
        var w = img.paintedWidth, h = img.paintedHeight
        var dx = (width - w) / 2, dy = (height - h) / 2
        if (w <= 0 || h <= 0 || x < dx || x > dx + w || y < dy || y > dy + h) return null
        return {nx: (x - dx) / w, ny: (y - dy) / h}
    }
    // asleep (no desktop running): a greyscale screen with "z z" (8j)
    readonly property bool asleep: !live && !wakeOnView
                                   && (bridge.connected || Qt.application.arguments.indexOf("--demo") >= 0)
    property int seq: 0
    property bool up: false
    radius: 8
    color: asleep ? (Tokens.light ? "#d4d4d6" : "#141415") : Tokens.s2
    border.width: 1
    border.color: Tokens.line2
    clip: true

    property string watched: ""
    function sync() {
        var want = active && botId.length ? botId : ""
        if (want === watched && waking === wakeOnView) return
        if (watched.length) bridge.watchBotDesktop(watched, false, waking)
        watched = want
        waking = wakeOnView
        seq = want.length ? bridge.botDesktopSeq(want) : 0
        up = want.length ? bridge.botDesktopUp(want) : false
        if (want.length) {
            bridge.watchBotDesktop(want, true, waking)
            updateQuality()
        }
    }
    function updateQuality() {
        if (watched.length && waking) bridge.setBotDesktopQuality(watched, liveWidth, liveFps)
    }
    Timer { id: qualityDelay; interval: 150; onTriggered: th.updateQuality() }
    onLiveWidthChanged: qualityDelay.restart()
    onLiveFpsChanged: qualityDelay.restart()
    onBotIdChanged: sync()
    onActiveChanged: sync()
    onWakeOnViewChanged: sync()
    Component.onCompleted: sync()
    Component.onDestruction: if (watched.length) bridge.watchBotDesktop(watched, false, waking)

    Connections {
        target: bridge
        function onBotFrameReady(id, s) { if (id === th.watched) th.seq = s }
        function onBotDesktopChanged(id, isUp) { if (id === th.watched) { th.up = isUp; if (!isUp) th.seq = 0 } }
    }
    Image {
        id: img
        anchors.fill: parent
        anchors.margins: 1
        fillMode: Image.PreserveAspectFit
        cache: false
        asynchronous: false
        smooth: true
        source: th.watched.length && th.up && th.seq > 0
            ? "image://jarvisframe/bot/" + th.watched + "?" + th.seq : ""
        visible: th.live
    }
    // asleep: a neutral grey (no tint, no accent) screen with a soft "z z"
    Rectangle {
        anchors.fill: parent
        anchors.margins: 1
        radius: th.radius - 1
        visible: th.asleep
        gradient: Gradient {
            GradientStop { position: 0; color: Tokens.light ? "#e2e2e4" : "#1b1b1d" }
            GradientStop { position: 1; color: Tokens.light ? "#cfcfd2" : "#0e0e0f" }
        }
        Row {
            anchors.centerIn: parent
            spacing: Math.max(2, th.height / 30)
            Text { text: "z"; color: Tokens.light ? "#8a8a8f" : "#5f5f66"; font.family: Theme.fontSans; font.weight: Font.DemiBold
                   font.pixelSize: Math.min(15, Math.max(10, Math.round(th.height / 7))) }
            Text { text: "z"; y: -Math.round(height * 0.45)
                   color: Tokens.light ? "#9a9a9f" : "#4d4d53"; font.family: Theme.fontSans; font.weight: Font.DemiBold
                   font.pixelSize: Math.min(11, Math.max(8, Math.round(th.height / 10))) }
        }
        Accessible.name: qsTr("Asleep")
    }
    Text {
        anchors.centerIn: parent
        visible: !th.live && !th.asleep
        text: !bridge.connected ? "Offline" : "Waiting for desktop"
        color: Tokens.faint
        font.family: Theme.fontSans
        font.pixelSize: Math.min(14, Math.max(10, Math.round(th.height / 8)))
    }
}
