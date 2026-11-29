import QtQuick
import CindroSidebar

// AgentPointer — the distinct "Cindro is acting here" pointer (design pillar 3:
// when Cindro drives a screen the user sees its own cursor). Replaces the old
// GlowCursor: same API, black-first look — a flat info-blue arrow with an
// off-white edge and a click ripple, no blur/glow.
//
//   AgentPointer { x: tipX - width / 2; y: tipY - height / 2; active: bridge.driving }
//
// The arrow TIP sits at the item's centre. Call flash(action) for the ripple.
Item {
    id: root
    property real diameter: 44
    property bool active: true
    property string lastAction: "move"
    property color fill: Tokens.blue
    property color edge: Tokens.fg
    width: diameter
    height: diameter
    visible: active

    function flash(action) {
        root.lastAction = action || "click"
        clickRing.restart()
    }

    // the arrow — clearly NOT the OS cursor; tip at the item centre
    Canvas {
        id: arrow
        x: parent.width / 2
        y: parent.height / 2
        width: root.diameter * 0.5
        height: root.diameter * 0.56
        onPaint: {
            var s = width / 26
            var ctx = getContext("2d"); ctx.reset()
            ctx.scale(s, s)
            ctx.beginPath()
            ctx.moveTo(0, 0); ctx.lineTo(0, 20); ctx.lineTo(5.5, 15)
            ctx.lineTo(9, 23); ctx.lineTo(13, 21); ctx.lineTo(9.5, 13.5)
            ctx.lineTo(17, 13); ctx.closePath()
            ctx.fillStyle = root.fill
            ctx.fill()
            ctx.lineWidth = 1.4
            ctx.lineJoin = "round"
            ctx.strokeStyle = root.edge
            ctx.stroke()
        }
    }

    // click / drag ripple (amber for drags = "needs attention" semantic)
    Rectangle {
        id: clickRingRect
        anchors.centerIn: parent
        width: root.diameter * 0.24; height: width; radius: width / 2
        color: "transparent"
        border.width: 2
        border.color: root.lastAction === "drag" ? Tokens.amber : root.edge
        visible: clickRing.running
        SequentialAnimation {
            id: clickRing
            ParallelAnimation {
                NumberAnimation { target: clickRingRect; property: "scale"; from: 0.5; to: 3.6; duration: Tokens.motionSlow; easing.type: Easing.OutCubic }
                NumberAnimation { target: clickRingRect; property: "opacity"; from: 0.9; to: 0.0; duration: Tokens.motionSlow; easing.type: Easing.OutCubic }
            }
        }
    }
}
