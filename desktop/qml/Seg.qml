import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 prototype `.seg`: a pill group whose white indicator springs to the
// selected option (transform .42s spring, size .32s ease) with a soft
// `0 2px 10px rgba(255,255,255,.12)` glow; labels recolour over .3s.
Rectangle {
    id: seg
    property var options: []          // [[value, label], ...]
    property string value: ""
    property bool small: false
    signal picked(string value)

    implicitWidth: row.implicitWidth + 8
    implicitHeight: row.implicitHeight + 8
    radius: height / 2
    color: Tokens.s2
    border.width: 1
    border.color: Tokens.line

    // the indicator's glow, riding under it
    Rectangle {
        x: ind.x - 3; y: ind.y - 1
        width: ind.width + 6; height: ind.height + 6
        radius: height / 2
        visible: ind.visible && !Tokens.light
        color: "transparent"
        border.width: 3
        border.color: Qt.rgba(1, 1, 1, 0.05)
        Rectangle {
            anchors.fill: parent; anchors.margins: 2
            radius: height / 2
            color: "transparent"
            border.width: 2
            border.color: Qt.rgba(1, 1, 1, 0.07)
        }
    }

    // the sliding pill
    Rectangle {
        id: ind
        property Item target: null
        radius: height / 2
        color: Tokens.accent
        x: target ? target.x + row.x : 0
        y: target ? target.y + row.y : 0
        width: target ? target.width : 0
        height: target ? target.height : 0
        visible: target !== null
        Behavior on x { NumberAnimation { duration: Motion.seg; easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring } }
        Behavior on width { NumberAnimation { duration: Motion.segSize; easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.ease } }
    }

    RowLayout {
        id: row
        anchors.centerIn: parent
        spacing: 2
        Repeater {
            id: rep
            model: seg.options
            delegate: AbstractButton {
                id: opt
                required property var modelData
                readonly property bool on: seg.value === modelData[0]
                Accessible.name: modelData[1]
                Accessible.checkable: true
                Accessible.checked: on
                onClicked: seg.picked(modelData[0])
                implicitWidth: lbl.implicitWidth + (seg.small ? 18 : 24)
                implicitHeight: lbl.implicitHeight + (seg.small ? 6 : 10)
                onOnChanged: if (on) ind.target = opt
                Component.onCompleted: if (on) ind.target = opt
                Text {
                    id: lbl
                    anchors.centerIn: parent
                    text: opt.modelData[1]
                    color: opt.on ? Theme.inkOnAccent : Tokens.mut
                    font.family: Theme.fontSans
                    font.pixelSize: seg.small ? 12 : 13
                    font.weight: opt.on ? Font.Medium : Font.Normal
                    Behavior on color { ColorAnimation { duration: Theme.animatedDuration(300) } }
                }
                background: Rectangle {
                    color: "transparent"
                    radius: height / 2
                    border.width: opt.activeFocus ? 1 : 0
                    border.color: Tokens.blue
                }
            }
        }
    }
}
