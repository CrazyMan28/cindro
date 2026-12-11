import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

// M4 / E18.05: the prototype title bar (.lap-title, 38px, hairline under):
// face + name · centred "Search everything or ask  Ctrl K" · streaming chip ·
// laptop / phone dots · mode chip · Simple/Detailed · mic · STOP · window
// controls. The empty area drags the window (KWin: startSystemMove).
Item {
    id: bar
    implicitHeight: 38

    required property Window win
    property bool dockedSurface: false
    property bool nativeFrame: false
    readonly property bool compact: width < (nativeFrame ? 760 : 950)
    // the AppShell this bar drives (palette, voice)
    property var shell: null
    property var overview: ({})
    // --demo (offline design QA): both devices online, like DevicesCard's sample
    readonly property bool demo: Qt.application.arguments.indexOf("--demo") >= 0 && !bridge.connected

    signal requestClose()

    function devOnline(kind) {
        var ds = (overview && overview.devices) || []
        for (var i = 0; i < ds.length; i++) if (ds[i].kind === kind && ds[i].online) return true
        return false
    }
    function hasDev(kind) {
        var ds = (overview && overview.devices) || []
        for (var i = 0; i < ds.length; i++) if (ds[i].kind === kind) return true
        return false
    }
    Connections {
        target: bridge
        function onDevicesOverviewLoaded(ov) { bar.overview = ov }
        function onDevicesChanged() { if (bridge.connected) bridge.devicesOverview() }
        function onConnectedChanged() { if (bridge.connected) bridge.devicesOverview() }
    }
    Component.onCompleted: if (bridge.connected) bridge.devicesOverview()

    Rectangle { anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom; height: 1; color: Tokens.line }

    // drag anywhere that isn't a control
    MouseArea {
        anchors.fill: parent
        enabled: !bar.dockedSurface && !bar.nativeFrame
        onPressed: bar.win.startSystemMove()
        onDoubleClicked: bar.win.visibility === Window.Maximized ? bar.win.showNormal() : bar.win.showMaximized()
    }

    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: 12
        anchors.rightMargin: 12
        spacing: bar.compact ? 6 : 12

        BotFace { size: 18; Layout.alignment: Qt.AlignVCenter; state: bridge.connected ? "idle" : "offline" }
        Text {
            visible: !bar.compact
            text: bridge.assistantName && bridge.assistantName.length ? bridge.assistantName : "Cindro"
            color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold
        }

        Item { visible: !bar.compact; Layout.fillWidth: true; Layout.minimumWidth: 8 }

        // ---- search (opens the palette) ----
        Rectangle {
            id: search
            Layout.preferredWidth: Math.min(420, bar.width * 0.32)
            Layout.minimumWidth: 34
            implicitHeight: 26
            radius: 8
            color: Tokens.s2
            border.width: 1
            border.color: searchMa.containsMouse ? Tokens.line2 : Tokens.line
            RowLayout {
                anchors.fill: parent; anchors.leftMargin: 10; anchors.rightMargin: 6; spacing: 8
                Icon { name: "search"; size: 14; color: Tokens.faint }
                Text { visible: search.width >= 90; Layout.fillWidth: true; text: "Search everything or ask"; color: Tokens.faint; font.pixelSize: 12; font.family: Theme.fontSans; elide: Text.ElideRight }
                Rectangle {
                    visible: search.width >= 205
                    implicitWidth: kbd.implicitWidth + 10; implicitHeight: 17; radius: 5
                    color: "transparent"; border.width: 1; border.color: Tokens.line2
                    Text { id: kbd; anchors.centerIn: parent; text: "Ctrl K"; color: Tokens.mut; font.family: Theme.fontMono; font.pixelSize: 11 }
                }
            }
            MouseArea {
                id: searchMa
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: if (bar.shell) bar.shell.openPalette()
                ToolTip.text: "Search everything or ask (Ctrl K)"
                ToolTip.visible: containsMouse && search.width < 90
            }
        }

        Item { Layout.fillWidth: true; Layout.minimumWidth: 8 }

        // ---- where it runs (E43.03 / E05.05) ----
        // bridge.serverLabel is "Streaming from <server> · N ms" once the
        // 10 s ping has answered (remote only); without a ping, no number.
        Chip {
            id: connection
            readonly property string description: !bridge.connected ? (bridge.outboxCount > 0 ? "Cindro Core unreachable · " + bridge.outboxCount + " waiting"
                                                                                             : "Cindro Core unreachable · cached view")
                    : bridge.outboxCount > 0 ? "Sending " + bridge.outboxCount + " waiting"
                    : bridge.remote ? bridge.serverLabel
                    : "Running on this computer"
            Layout.alignment: Qt.AlignVCenter
            Layout.minimumWidth: 0
            kind: !bridge.connected ? "bad" : (bridge.outboxCount > 0 ? "warn" : "ok")
            icon: "server"
            text: description
            // never vanishes: below 1080px it elides instead
            maxTextWidth: bar.width >= 1080 ? 320 : Math.max(48, Math.min(220, bar.width * 0.14))
            Accessible.name: description
            HoverHandler { id: connectionHover }
            ToolTip.text: description
            ToolTip.visible: connectionHover.hovered
        }
        // laptop / phone presence, always shown (labels drop when tight)
        Repeater {
            model: [["laptop", "Laptop"], ["phone", "Phone"]]
            delegate: RowLayout {
                id: devDot
                required property var modelData
                readonly property bool known: bar.demo || bar.hasDev(modelData[0])
                readonly property bool online: bar.demo || bar.devOnline(modelData[0])
                Layout.alignment: Qt.AlignVCenter
                spacing: 6
                LiveDot {
                    Layout.alignment: Qt.AlignVCenter
                    live: devDot.known
                    color: devDot.online ? Tokens.green : Tokens.red
                }
                Text { visible: bar.width >= 1000; text: devDot.modelData[1]; color: Tokens.mut; font.pixelSize: 12; font.family: Theme.fontSans }
                HoverHandler { id: devHover }
                ToolTip.visible: devHover.hovered
                ToolTip.text: devDot.modelData[1] + (!devDot.known ? " not paired" : devDot.online ? " online" : " offline")
            }
        }

        ModeChip { visible: bar.width >= (bar.nativeFrame ? 500 : 800); Layout.alignment: Qt.AlignVCenter }

        Seg {
            visible: bar.width >= (bar.nativeFrame ? 550 : 840)
            small: true
            options: [["simple", "Simple"], ["detailed", "Detailed"]]
            value: Theme.detailedChat ? "detailed" : "simple"
            onPicked: function(v) { bridge.setUiPrefs({ "detail": v }) }
        }

        Btn {
            variant: "ghost"; small: true; icon: "mic"
            onClicked: if (bar.shell) bar.shell.go("voice")
        }

        // ---- E11.07: STOP everything (1 click, no fingerprint, no model) ----
        // M4 (8h): an icon-only ghost button; the name lives in the tooltip.
        Btn {
            visible: bridge.connected
            variant: "ghost"; small: true; icon: "stop"
            Accessible.role: Accessible.Button
            Accessible.name: "Stop all activity"
            HoverHandler { id: stopHover }
            ToolTip.text: "Stop all activity"
            ToolTip.visible: stopHover.hovered
            onClicked: bridge.emergencyStop("stopped from the desktop title bar")
        }

        // ---- window controls (faint, like the prototype) ----
        TitleButton {
            glyphType: bar.dockedSurface ? "undock" : "dock"
            tip: bar.dockedSurface ? "Undock" : "Dock to edge"
            onClicked: bar.dockedSurface ? WindowController.undock() : WindowController.dock()
        }
        TitleButton { visible: bar.dockedSurface; glyphType: "hide"; tip: "Hide sidebar"; onClicked: WindowController.hideDock() }
        TitleButton { visible: !bar.dockedSurface && !bar.nativeFrame; glyphType: "min"; tip: "Minimize"; onClicked: bar.win.showMinimized() }
        TitleButton {
            visible: !bar.dockedSurface && !bar.nativeFrame
            property bool maximized: bar.win.visibility === Window.Maximized
            glyphType: maximized ? "restore" : "max"
            tip: maximized ? "Restore" : "Maximize"
            onClicked: maximized ? bar.win.showNormal() : bar.win.showMaximized()
        }
        TitleButton { visible: !bar.nativeFrame; glyphType: "close"; danger: true; tip: "Close"; onClicked: bar.requestClose() }
    }

    component TitleButton: Item {
        id: tb
        property string glyphType: "close"
        property string tip: ""
        property bool danger: false
        signal clicked()
        Layout.alignment: Qt.AlignVCenter
        implicitWidth: 30
        implicitHeight: 30
        activeFocusOnTab: visible
        Accessible.role: Accessible.Button
        Accessible.name: tip
        Accessible.onPressAction: clicked()
        Keys.onReturnPressed: clicked()
        Keys.onSpacePressed: clicked()

        Rectangle {
            id: tbBg
            anchors.fill: parent
            radius: Theme.radiusXs
            color: ma.containsMouse
                   ? (tb.danger ? Qt.rgba(1, 0.42, 0.42, 0.16) : Theme.surfaceStrong)
                   : "transparent"
            border.width: 1
            border.color: tb.activeFocus ? Tokens.blue : ma.containsMouse
                          ? (tb.danger ? Qt.rgba(1, 0.42, 0.42, 0.35) : Theme.hairline)
                          : "transparent"
            Behavior on color { ColorAnimation { duration: 110 } }

            // glyphs drawn with Canvas so they look crisp & custom (no OS look)
            Canvas {
                id: cv
                anchors.centerIn: parent
                width: 14; height: 14
                property color stroke: tb.danger && ma.containsMouse ? Theme.danger
                                       : (ma.containsMouse ? Theme.text : Theme.textMuted)
                onStrokeChanged: requestPaint()
                onPaint: {
                    var ctx = getContext("2d")
                    ctx.reset()
                    ctx.strokeStyle = stroke
                    ctx.lineWidth = 1.4
                    ctx.lineCap = "round"
                    ctx.lineJoin = "round"
                    var w = width, h = height
                    switch (tb.glyphType) {
                    case "close":
                        ctx.beginPath(); ctx.moveTo(2,2); ctx.lineTo(w-2,h-2)
                        ctx.moveTo(w-2,2); ctx.lineTo(2,h-2); ctx.stroke(); break
                    case "min":
                        ctx.beginPath(); ctx.moveTo(2,h-3); ctx.lineTo(w-2,h-3); ctx.stroke(); break
                    case "dock":
                        // panel snapping to the right edge
                        ctx.strokeRect(1.5,2.5,w-3,h-5)
                        ctx.beginPath(); ctx.moveTo(w-5,2.5); ctx.lineTo(w-5,h-2.5); ctx.stroke(); break
                    case "undock":
                        // floating window glyph (offset rectangles)
                        ctx.strokeRect(1.5,3.5,w-6,h-6)
                        ctx.strokeRect(4.5,1.5,w-6,h-6); break
                    case "hide":
                        // chevrons pointing right (tuck away)
                        ctx.beginPath(); ctx.moveTo(3,3); ctx.lineTo(w-5,h/2); ctx.lineTo(3,h-3)
                        ctx.moveTo(7,3); ctx.lineTo(w-1,h/2); ctx.lineTo(7,h-3); ctx.stroke(); break
                    case "max":
                        // single square outline
                        ctx.strokeRect(2.5,2.5,w-5,h-5); break
                    case "restore":
                        // two offset windows (front square + exposed back edges)
                        ctx.strokeRect(2,4.5,7,7)
                        ctx.beginPath()
                        ctx.moveTo(4.5,4.5); ctx.lineTo(4.5,2); ctx.lineTo(11.5,2)
                        ctx.lineTo(11.5,9); ctx.lineTo(9,9); ctx.stroke(); break
                    }
                }
            }
        }

        MouseArea {
            id: ma
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: tb.clicked()
            ToolTip.text: tb.tip
            ToolTip.visible: containsMouse && tb.tip.length > 0
            ToolTip.delay: 500
        }
    }
}
