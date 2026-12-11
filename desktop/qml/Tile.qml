import QtQuick
import CindroSidebar

// M4 prototype tile hover: a Card that lifts 3px with a soft drop shadow
// (`0 18px 40px -18px`) over .3s and presses to .99. Use for clickable cards.
Card {
    id: tile
    signal clicked()
    property bool hovered: hover.hovered
    activeFocusOnTab: true
    Accessible.role: Accessible.Button
    Accessible.onPressAction: clicked()
    Keys.onReturnPressed: clicked()
    Keys.onSpacePressed: clicked()
    radius: Tokens.radiusTile
    border.color: activeFocus ? Tokens.blue : hovered ? Tokens.line2 : Tokens.line

    transform: Translate { y: tile.hovered ? -Motion.tileLift : 0
        Behavior on y { NumberAnimation { duration: Motion.base; easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease } } }
    scale: tap.pressed ? Motion.rowPressScale : 1
    Behavior on scale { NumberAnimation { duration: Motion.fast } }

    // the hover shadow: a darker, offset copy below the card
    Rectangle {
        z: -2
        x: 6; width: parent.width - 12
        y: 14; height: parent.height - 6
        radius: parent.radius
        color: Qt.rgba(0, 0, 0, Tokens.light ? 0.10 : 0.55)
        opacity: tile.hovered && !Motion.reduced ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Motion.base } }
    }
    HoverHandler { id: hover; cursorShape: Qt.PointingHandCursor }
    TapHandler { id: tap; onTapped: tile.clicked() }
}
