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
    property int seq: 0
    property bool up: false
    radius: 8
    color: Tokens.s2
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
    // asleep: dim screen with a faint "z" like the prototype's .bp-thumb.asleep
    Text {
        anchors.centerIn: parent
        visible: !th.live
        text: !bridge.connected ? "Offline" : th.wakeOnView ? "Waiting for desktop" : "No live preview"
        color: Tokens.faint
        font.family: Theme.fontSans
        font.pixelSize: Math.min(14, Math.max(10, Math.round(th.height / 8)))
    }
}
