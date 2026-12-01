import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic

// M4 prototype `.seg`: a pill group whose white indicator springs to the
// selected option (transform .42s spring, size .32s ease).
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
        Behavior on x { NumberAnimation { duration: Theme.animatedDuration(220); easing.type: Easing.OutBack; easing.overshoot: 1.6 } }
        Behavior on width { NumberAnimation { duration: Theme.animatedDuration(180); easing.type: Easing.OutCubic } }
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
                    Behavior on color { ColorAnimation { duration: Theme.animatedDuration(140) } }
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
