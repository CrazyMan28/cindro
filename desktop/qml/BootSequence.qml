import QtQuick
import QtQuick.Layouts
import QtQuick.Shapes
import QtQuick.Effects

// M4 / E18.12: the boot sequence, exactly the prototype's Boot:
//   0  a glowing white dot pulses                               (0 – .7s)
//   1  two eyes split apart inside a head outline being drawn   (.7 – 1.5s)
//   2  the executive's face pops in (scale .2 -> 1, blur 8 -> 0) "Cindro is
//      waking up"; status lines arrive one by one from REAL status.get
//      (server · tailscale · bots · memory · you)               (1.5 – 3.7s)
//   3  "I'm up. N things need you." — the team's faces pop in   (3.7s)
//   then fades out (.6s) at 4.9s. Any key / click skips. ui.prefs boot=false
//   turns it off; reduced motion shows the final state and fades at .9s.
Rectangle {
    id: boot
    color: "#000000"
    z: 900
    focus: true
    property int phase: 0
    property var lines: []
    property var st: ({})
    property bool leaving: false
    signal finished()

    readonly property var exec: st.executive || ({ name: bridge.assistantName || "Cindro", face: { body: "blob", colour: "#f4f4f5", state: "idle" } })
    function buildLines() {
        var s = st.server || {}
        var devs = st.devices || []
        var tail = []
        for (var i = 0; i < devs.length; i++) tail.push(devs[i].kind + " " + (devs[i].online ? "●" : "○"))
        return [["server", (s.name || "cindro-core") + " · " + (bridge.connected ? "online" : "unreachable")],
                ["tailscale", tail.length ? tail.join("  ") : "no devices paired yet"],
                ["bots", (st.bots_awake !== undefined ? st.bots_awake : "…") + " awake · " + (st.sessions_live || 0) + " sessions live"],
                ["memory", (st.memory_facts || 0) + " facts · " + (st.memory_lessons || 0) + " lessons"],
                ["you", (st.needs_you || 0) + " thing" + ((st.needs_you || 0) === 1 ? "" : "s") + " need you"]]
    }
    function finish() {
        if (leaving) return
        leaving = true
        fadeOut.start()
    }
    Keys.onPressed: function (e) { e.accepted = true; boot.finish() }
    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: boot.finish() }
    NumberAnimation { id: fadeOut; target: boot; property: "opacity"; to: 0; duration: 600; easing.type: Easing.OutCubic
                      onFinished: { boot.visible = false; boot.finished() } }

    Connections {
        target: bridge
        function onBootStatusLoaded(b) { boot.st = b }
        function onConnectedChanged() { if (bridge.connected) bridge.bootStatus() }
    }
    Component.onCompleted: {
        forceActiveFocus()
        if (bridge.connected) bridge.bootStatus()
        if (Theme.reducedMotion) { phase = 3; lines = buildLines(); reducedTimer.start(); return }
        timeline.start()
    }
    Timer { id: reducedTimer; interval: 900; onTriggered: boot.finish() }
    SequentialAnimation {
        id: timeline
        PauseAnimation { duration: 700 }
        ScriptAction { script: boot.phase = 1 }
        PauseAnimation { duration: 800 }
        ScriptAction { script: boot.phase = 2 }
        PauseAnimation { duration: 400 }
        ScriptAction { script: boot.lines = boot.buildLines().slice(0, 1) }
        PauseAnimation { duration: 330 }
        ScriptAction { script: boot.lines = boot.buildLines().slice(0, 2) }
        PauseAnimation { duration: 330 }
        ScriptAction { script: boot.lines = boot.buildLines().slice(0, 3) }
        PauseAnimation { duration: 330 }
        ScriptAction { script: boot.lines = boot.buildLines().slice(0, 4) }
        PauseAnimation { duration: 330 }
        ScriptAction { script: boot.lines = boot.buildLines() }
        PauseAnimation { duration: 480 }
        ScriptAction { script: boot.phase = 3 }
        PauseAnimation { duration: 1200 }
        ScriptAction { script: boot.finish() }
    }
    // keep lines current if the status lands mid-sequence
    onStChanged: if (lines.length) lines = buildLines().slice(0, lines.length)

    ColumnLayout {
        anchors.centerIn: parent
        width: Math.min(560, parent.width * 0.9)
        spacing: 26

        Item {
            Layout.alignment: Qt.AlignHCenter
            Layout.preferredWidth: 150; Layout.preferredHeight: 150

            // 0 — the pulsing dot
            Rectangle {
                id: dot
                anchors.centerIn: parent
                visible: boot.phase === 0
                width: 10; height: 10; radius: 5; color: "#ffffff"
                layer.enabled: true
                layer.effect: MultiEffect { shadowEnabled: true; shadowColor: Qt.rgba(1, 1, 1, 0.35); shadowBlur: 1.0 }
                SequentialAnimation on scale {
                    running: boot.phase === 0; loops: Animation.Infinite
                    NumberAnimation { from: 1; to: 1.4; duration: 500; easing.type: Easing.InOutSine }
                    NumberAnimation { from: 1.4; to: 1; duration: 500; easing.type: Easing.InOutSine }
                }
            }

            // 1 — eyes split + head outline drawn
            Item {
                id: split
                anchors.centerIn: parent
                width: 140; height: 140
                visible: boot.phase === 1
                property real t: 0
                NumberAnimation on t { running: boot.phase === 1; from: 0; to: 1; duration: 700; easing.type: Easing.OutBack; easing.overshoot: 2.4 }
                Shape {
                    anchors.fill: parent
                    preferredRendererType: Shape.CurveRenderer
                    ShapePath {
                        strokeColor: Qt.rgba(1, 1, 1, 0.5); strokeWidth: 2.4 * 1.4; fillColor: "transparent"
                        startX: 0; startY: 0
                        PathRectangle { x: 9 * 1.4; y: 9 * 1.4; width: 82 * 1.4; height: 82 * 1.4; radius: 28 * 1.4 }
                    }
                    opacity: split.t
                    scale: 0.9 + 0.1 * split.t
                }
                Rectangle { x: (31 + 14 * (1 - split.t)) * 1.4; y: 37 * 1.4; width: 10 * 1.4; height: 20 * 1.4; radius: 5 * 1.4; color: "#ffffff"
                            transform: Scale { origin.x: 7; origin.y: 14; xScale: 0.4 + 0.6 * split.t; yScale: 0.3 + 0.7 * split.t } }
                Rectangle { x: (59 - 14 * (1 - split.t)) * 1.4; y: 37 * 1.4; width: 10 * 1.4; height: 20 * 1.4; radius: 5 * 1.4; color: "#ffffff"
                            transform: Scale { origin.x: 7; origin.y: 14; xScale: 0.4 + 0.6 * split.t; yScale: 0.3 + 0.7 * split.t } }
            }

            // 2/3 — the face pops in
            BotFace {
                id: face
                anchors.centerIn: parent
                visible: boot.phase >= 2
                size: 140
                track: true
                bodyName: (boot.exec.face || {}).body || "blob"
                color: (boot.exec.face || {}).colour || "#f4f4f5"
                state: boot.phase === 2 ? "thinking" : ((boot.exec.face || {}).state || "happy")
                property real t: 0
                scale: 0.2 + 0.8 * t
                opacity: Math.min(1, t * 1.5)
                NumberAnimation on t { running: boot.phase >= 2; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : 700; easing.type: Easing.OutBack; easing.overshoot: 1.6 }
                layer.enabled: t < 0.99 && !Theme.reducedMotion
                layer.effect: MultiEffect { blurEnabled: true; blurMax: 16; blur: (1 - face.t) * 0.5 }
            }
        }

        Text {
            Layout.alignment: Qt.AlignHCenter
            Layout.minimumHeight: 22
            text: boot.phase >= 2 ? (boot.phase === 3 ? "I’m up. " + (boot.st.needs_you || 0) + " thing" + ((boot.st.needs_you || 0) === 1 ? "" : "s") + " need you."
                                                     : (boot.exec.name || "Cindro") + " is waking up") : ""
            color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15; font.letterSpacing: -0.15
        }

        ColumnLayout {
            Layout.alignment: Qt.AlignHCenter
            Layout.preferredWidth: 380
            Layout.minimumHeight: 150
            spacing: 6
            Repeater {
                model: boot.lines
                delegate: RowLayout {
                    required property var modelData
                    spacing: 10
                    opacity: 0
                    Component.onCompleted: fadeIn.start()
                    NumberAnimation { id: fadeIn; target: parent; property: "opacity"; to: 1; duration: 300 }
                    Text { Layout.preferredWidth: 84; text: modelData[0]; color: Tokens.faint; font.family: Theme.fontMono; font.pixelSize: 13 }
                    Text { text: modelData[1]; color: Tokens.mut; font.family: Theme.fontMono; font.pixelSize: 13 }
                }
            }
            Item { Layout.fillHeight: true }
        }

        RowLayout {
            Layout.alignment: Qt.AlignHCenter
            Layout.minimumHeight: 44
            spacing: 14
            Repeater {
                model: boot.phase === 3 ? (boot.st.team || []) : []
                delegate: BotFace {
                    required property var modelData
                    required property int index
                    size: 40
                    bodyName: (modelData.face || {}).body || "blob"
                    color: (modelData.face || {}).colour || "#f4f4f5"
                    state: (modelData.face || {}).state || "idle"
                    property real t: 0
                    scale: t
                    opacity: Math.min(1, t * 1.4)
                    SequentialAnimation on t {
                        running: true
                        PauseAnimation { duration: index * 80 }
                        NumberAnimation { from: 0; to: 1; duration: Theme.reducedMotion ? 0 : 450; easing.type: Easing.OutBack; easing.overshoot: 2.2 }
                    }
                }
            }
        }
    }

    Text {
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 24
        text: "Tap or press any key to skip"
        color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
    }
}
