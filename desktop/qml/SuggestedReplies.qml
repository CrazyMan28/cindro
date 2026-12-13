import QtQuick
import QtQuick.Layouts
import CindroSidebar

// Suggested-reply chips under the latest talker message (send_message's
// suggested_replies, at most 4). M4 `.sugg`: pill, padding 7×12, 12.5px #d6d6db,
// line2 border, rgba(255,255,255,.02) fill, 8px gap. They wrap, hover to s3,
// press to .95, rise in 40ms apart, and fade out once one is picked. Tab/Enter work.
// The host decides when they show (latest talker message, no reply since) and
// clears `replies` on any send.
Item {
    id: sugg
    property var replies: []
    signal picked(string text)

    readonly property var items: (replies || []).filter(r => typeof r === "string" && r.trim().length)
                                                .slice(0, 4)
    property bool spent: false
    onRepliesChanged: spent = false
    // Static starter chips never change `replies`: re-arm when shown again.
    onVisibleChanged: if (visible) spent = false

    visible: items.length > 0
    implicitHeight: visible ? flow.implicitHeight : 0
    opacity: spent ? 0 : 1
    Behavior on opacity { NumberAnimation { duration: Motion.fast } }
    Accessible.role: Accessible.Grouping
    Accessible.name: qsTr("Suggested replies")

    Flow {
        id: flow
        width: parent.width
        spacing: 8
        Repeater {
            model: sugg.items
            delegate: Rectangle {
                id: chip
                required property int index
                required property string modelData
                implicitWidth: Math.min(sugg.width, label.implicitWidth + 24)
                implicitHeight: Math.max(30, label.implicitHeight + 14)
                radius: height / 2
                color: hover.hovered || activeFocus ? Tokens.s3 : Qt.rgba(1, 1, 1, Tokens.light ? 0 : 0.02)
                border.width: 1
                border.color: activeFocus ? Tokens.blue : Tokens.line2
                activeFocusOnTab: true
                Accessible.role: Accessible.Button
                Accessible.name: modelData
                Accessible.onPressAction: chip.pick()
                Keys.onReturnPressed: chip.pick()
                Keys.onEnterPressed: chip.pick()
                Keys.onSpacePressed: chip.pick()
                function pick() {
                    if (sugg.spent) return
                    sugg.spent = true
                    sugg.picked(modelData)
                }
                Behavior on color { ColorAnimation { duration: Theme.animatedDuration(150) } }
                scale: tap.pressed ? Motion.pressScale : 1
                Behavior on scale { NumberAnimation { duration: Motion.fast; easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring } }

                // staggered rise-in
                opacity: 0
                transform: Translate { id: rise; y: Motion.riseShift }
                Component.onCompleted: enter.start()
                SequentialAnimation {
                    id: enter
                    PauseAnimation { duration: Motion.stagger(chip.index) }
                    ParallelAnimation {
                        NumberAnimation { target: chip; property: "opacity"; to: 1; duration: Motion.base }
                        NumberAnimation { target: rise; property: "y"; to: 0; duration: Motion.base
                            easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease }
                    }
                }

                Text {
                    id: label
                    anchors.centerIn: parent
                    width: Math.min(implicitWidth, sugg.width - 24)
                    text: chip.modelData
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap  // the full text, never hidden behind an ellipsis
                    color: Tokens.light ? Tokens.fg : "#d6d6db"
                    font.family: Theme.fontSans
                    font.pixelSize: Tokens.typeSmallSize
                }
                HoverHandler { id: hover; cursorShape: Qt.PointingHandCursor }
                TapHandler { id: tap; onTapped: chip.pick() }
            }
        }
    }
}
