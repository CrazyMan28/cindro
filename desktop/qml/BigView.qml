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
    property int streamWidth: 0 // 0 follows the viewport, up to Core's 1920 px cap.
    property int streamFps: 4
    property bool userControl: false
    property bool heldByYou: false
    property bool controllerConnected: false
    property bool inputReady: false
    property string controlError: ""
    property string desktopState: "asleep"
    property string desktopDiagnostic: ""
    property string networkNotice: ""
    property var desktopUsage: ({})
    property var applications: []
    signal closed()
    function refreshControl() {
        if (open && kind === "desk" && bridge.connected)
            bridge.personalDesktopCall("desktop.takeover.status", botId, {})
    }
    function sendInput(event) {
        if (inputReady) bridge.personalDesktopCall("desktop.input", botId, {event: event})
    }
    Timer { interval: 2000; repeat: true; running: bv.open && bv.kind === "desk" && bridge.connected; onTriggered: bv.refreshControl() }
    Connections {
        target: bridge
        function onConnectedChanged() {
            if (!bridge.connected) { bv.heldByYou = false; bv.inputReady = false; userTyping.text = "" }
            else bv.refreshControl()
        }
        function onPersonalDesktopResult(id, method, result, error) {
            if (id !== bv.botId || !bv.open) return
            if (error.length) { bv.controlError = error; return }
            if (method === "desktop.takeover.status") {
                bv.desktopUsage = result.usage || {}
                bv.desktopState = result.state || "unavailable"
                bv.desktopDiagnostic = result.diagnostic || ""
                var blocked = (result.network || {}).blocked_domains || []
                var latest = null
                for (var i = 0; i < blocked.length; i++)
                    if (!latest || blocked[i].at > latest.at) latest = blocked[i]
                bv.networkNotice = latest ? "Recent blocked browser request: " + latest.host + ":" + latest.port + ". "
                    + (latest.reason === "domain_not_authorized" ? "Ask the bot to request permission for this exact website if the task needs it."
                       : latest.reason === "connection_failed" ? "The website could not be reached. Try again later." : "This destination is outside the computer’s network boundary.") : ""
                bv.inputReady = result.input_ready === true
                bv.controllerConnected = result.controller_connected === true
                bv.userControl = result.user_control === true
                bv.heldByYou = result.held_by_you === true
                if (!bv.heldByYou) userTyping.text = ""
            } else if (method === "desktop.apps") {
                if (result.apps) bv.applications = result.apps
                bv.controlError = ""
            } else if (method !== "desktop.input") {
                bv.controlError = ""
                bv.refreshControl()
            }
        }
    }

    color: "#000000"
    visible: open || fade.running
    z: 30
    focus: open

    function show(id, name, b, c, st, k) {
        botId = id; botName = name || "Cindro"; body = b || "blob"; colour = c || "#f4f4f5"
        faceState = st || "idle"; kind = k || "desk"
        userTyping.text = ""
        networkNotice = ""
        userControl = false; heldByYou = false; controlError = ""
        open = true
        fade.stop()
        refreshControl()
        t = 0; inAnim.restart()
        forceActiveFocus()
    }
    function close() {
        if (!open) return
        if (heldByYou) bridge.personalDesktopCall("desktop.takeover.end", botId, {})
        userTyping.text = ""
        open = false
        fade.restart()
        closed()
    }
    function syncMirror() {
        ownsMirror = open && kind === "desk" && !botId.length
        bridge.watchMirror(bv, ownsMirror, streamWidth || Math.max(320, Math.min(1920, Math.ceil(width * Screen.devicePixelRatio))))
    }
    onOpenChanged: syncMirror()
    onKindChanged: syncMirror()
    onBotIdChanged: syncMirror()
    Timer { id: mirrorQualityDelay; interval: 150; onTriggered: bv.syncMirror() }
    Component.onDestruction: bridge.watchMirror(bv, false)
    Keys.onEscapePressed: close()
    Keys.onPressed: function(event) {
        if (!inputReady || userTyping.activeFocus) return
        var special = ({})
        special[Qt.Key_Return] = "Return"; special[Qt.Key_Enter] = "Return"
        special[Qt.Key_Tab] = "Tab"; special[Qt.Key_Backspace] = "BackSpace"
        special[Qt.Key_Delete] = "Delete"; special[Qt.Key_Left] = "Left"
        special[Qt.Key_Right] = "Right"; special[Qt.Key_Up] = "Up"; special[Qt.Key_Down] = "Down"
        var key = special[event.key] || event.text
        if ((event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) && event.key >= Qt.Key_Space && event.key <= Qt.Key_AsciiTilde)
            key = String.fromCharCode(event.key).toLowerCase()
        if (!key || !key.length) return
        if ((event.modifiers & Qt.ShiftModifier) && (special[event.key] || (event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)))) key = "shift+" + key
        if (event.modifiers & Qt.ControlModifier) key = "ctrl+" + key
        if (event.modifiers & Qt.AltModifier) key = "alt+" + key
        if (event.modifiers & Qt.MetaModifier) key = "super+" + key
        if (special[event.key] || (event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)))
            sendInput({kind: "key", key: key})
        else sendInput({kind: "type", text: event.text})
        event.accepted = true
    }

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
                    visible: bv.width >= 900
                    Layout.maximumWidth: 200; elide: Text.ElideRight
                    text: bv.kind === "desk" ? (bv.heldByYou ? (bv.inputReady ? "You control this bot computer" : "Control transfer pending") : bv.userControl ? "User controlled" : botStream.live ? "Live from cindro-core" : bv.desktopState.replace("_", " ")) : "Its own app · runs on cindro-core"
                    color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12
                }
                Btn {
                    small: true; visible: bv.kind === "desk"
                    text: bv.userControl && (bv.heldByYou || !bv.controllerConnected) ? "Return control" : "Control bot computer"
                    enabledBtn: bridge.connected && (bv.heldByYou || (bv.userControl && !bv.controllerConnected) || (!bv.userControl && botStream.live))
                    onClicked: bridge.personalDesktopCall(bv.userControl ? "desktop.takeover.end" : "desktop.takeover.begin", bv.botId, {})
                }
                Btn { small: true; variant: "ghost"; icon: "x"; text: "Close"; onClicked: bv.close() }
            }
        }

        RowLayout {
            visible: bv.kind === "desk"
            Layout.fillWidth: true; Layout.leftMargin: 18; Layout.rightMargin: 18; spacing: 8
            Btn { small: true; text: "Applications"; enabledBtn: botStream.live; onClicked: bridge.personalDesktopCall("desktop.apps", bv.botId, {operation: "list"}) }
            CindroComboBox { id: appPicker; enabled: bv.applications.length > 0; Layout.fillWidth: true; Layout.minimumWidth: 80; Layout.maximumWidth: 230; model: bv.applications; textRole: "name"; valueRole: "id" }
            Btn { small: true; text: "Launch"; enabledBtn: bv.inputReady && appPicker.currentIndex >= 0; onClicked: bridge.personalDesktopCall("desktop.apps", bv.botId, {operation: "launch", app: appPicker.currentValue}) }
            Item { Layout.fillWidth: true }
            CindroComboBox {
                Layout.maximumWidth: 160
                model: ["Auto · 4 fps", "960 px · 4 fps", "640 px · 2 fps", "320 px · 1 fps"]
                Accessible.name: "Desktop stream quality"
                onActivated: {
                    bv.streamWidth = currentIndex === 0 ? 0 : currentIndex === 1 ? 960 : currentIndex === 2 ? 640 : 320
                    bv.streamFps = currentIndex <= 1 ? 4 : currentIndex === 2 ? 2 : 1
                }
            }
            Text {
                visible: bv.width >= 900; Layout.maximumWidth: 190; elide: Text.ElideRight
                text: (bv.desktopUsage.cpu_percent !== undefined ? Number(bv.desktopUsage.cpu_percent).toFixed(1) + "% CPU · " : "")
                    + (bv.desktopUsage.memory_bytes !== undefined ? Math.round(bv.desktopUsage.memory_bytes / 1048576) + " MiB" : "Usage unavailable")
                color: Tokens.faint; font.pixelSize: 12
            }
        }
        RowLayout {
            visible: bv.heldByYou && bv.kind === "desk"
            enabled: bv.inputReady
            Layout.fillWidth: true; Layout.leftMargin: 18; Layout.rightMargin: 18; spacing: 8
            TextField {
                id: userTyping; Layout.fillWidth: true
                placeholderText: "Type into the focused desktop application"
                echoMode: TextInput.Password
                onAccepted: { bv.sendInput({kind: "type", text: text}); text = "" }
            }
            Btn { small: true; text: "Type"; onClicked: { bv.sendInput({kind: "type", text: userTyping.text}); userTyping.text = "" } }
            Btn { small: true; text: "Enter"; onClicked: bv.sendInput({kind: "key", key: "Return"}) }
            Btn { small: true; text: "Tab"; onClicked: bv.sendInput({kind: "key", key: "Tab"}) }
            Btn { small: true; text: "Esc"; onClicked: bv.sendInput({kind: "key", key: "Escape"}) }
            Btn { small: true; text: "Backspace"; onClicked: bv.sendInput({kind: "key", key: "BackSpace"}) }
        }
        Text {
            visible: bv.controlError.length > 0
            Layout.fillWidth: true; Layout.leftMargin: 18; Layout.rightMargin: 18
            text: bv.controlError; color: Tokens.red; font.pixelSize: 12; wrapMode: Text.WordWrap
        }

        Text {
            visible: bv.networkNotice.length > 0 && bv.kind === "desk"
            Layout.fillWidth: true; Layout.leftMargin: 18; Layout.rightMargin: 18
            text: bv.networkNotice; textFormat: Text.PlainText
            color: Tokens.mut; font.pixelSize: 12; wrapMode: Text.WordWrap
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
                    liveWidth: bv.streamWidth || Math.max(320, Math.min(1920, Math.ceil(width * Screen.devicePixelRatio)))
                    liveFps: bv.streamFps
                    onLiveWidthChanged: mirrorQualityDelay.restart()
                    opacity: live ? 1 : 0
                }
                MouseArea {
                    anchors.fill: botStream
                    enabled: bv.inputReady && botStream.live
                    acceptedButtons: Qt.LeftButton | Qt.RightButton | Qt.MiddleButton
                    property var startPoint: null
                    property bool dragged: false
                    onPressed: function(mouse) { startPoint = botStream.desktopPoint(mouse.x, mouse.y); dragged = false }
                    onReleased: function(mouse) {
                        var end = botStream.desktopPoint(mouse.x, mouse.y)
                        if (startPoint && end && (Math.abs(end.nx - startPoint.nx) + Math.abs(end.ny - startPoint.ny) > 0.015)) {
                            dragged = true
                            bv.sendInput({kind: "drag", nx: startPoint.nx, ny: startPoint.ny, nx2: end.nx, ny2: end.ny})
                        }
                    }
                    onClicked: function(mouse) {
                        if (dragged) return
                        var point = botStream.desktopPoint(mouse.x, mouse.y)
                        if (!point) return
                        point.kind = "click"
                        point.button = mouse.button === Qt.RightButton ? "right" : mouse.button === Qt.MiddleButton ? "middle" : "left"
                        bv.sendInput(point)
                        bv.forceActiveFocus()
                    }
                    onWheel: function(wheel) {
                        var point = botStream.desktopPoint(wheel.x, wheel.y)
                        if (!point) return
                        point.kind = "scroll"; point.dy = Math.round(wheel.angleDelta.y / 120)
                        bv.sendInput(point)
                        wheel.accepted = true
                    }
                }
                Column {
                    anchors.centerIn: parent
                    spacing: 12
                    visible: !frame.visible && !botStream.live
                    BotFace { anchors.horizontalCenter: parent.horizontalCenter; size: 64; bodyName: bv.body; color: bv.colour; state: "sleeping" }
                    Text { anchors.horizontalCenter: parent.horizontalCenter
                           text: bridge.connected ? bv.botName + "’s computer · " + bv.desktopState.replace("_", " ") : "cindro-core is unreachable"
                           color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 15 }
                    Text { anchors.horizontalCenter: parent.horizontalCenter
                           text: bv.controlError.length ? bv.controlError : bv.desktopDiagnostic.length ? bv.desktopDiagnostic : bridge.connected ? "The live view appears after the first desktop frame." : "The stream comes back when the server does."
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
