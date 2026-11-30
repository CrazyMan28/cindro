import QtQuick
import QtQuick.Layouts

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
        color: Tokens.fg
        x: target ? target.x + row.x : 0
        y: target ? target.y + row.y : 0
        width: target ? target.width : 0
        height: target ? target.height : 0
        visible: target !== null
        Behavior on x { NumberAnimation { duration: Theme.reducedMotion ? 0 : 420; easing.type: Easing.OutBack; easing.overshoot: 1.6 } }
        Behavior on width { NumberAnimation { duration: Theme.reducedMotion ? 0 : 320; easing.type: Easing.OutCubic } }
    }

    RowLayout {
        id: row
        anchors.centerIn: parent
        spacing: 2
        Repeater {
            id: rep
            model: seg.options
            delegate: Item {
                id: opt
                required property var modelData
                readonly property bool on: seg.value === modelData[0]
                implicitWidth: lbl.implicitWidth + (seg.small ? 18 : 24)
                implicitHeight: lbl.implicitHeight + (seg.small ? 6 : 10)
                onOnChanged: if (on) ind.target = opt
                Component.onCompleted: if (on) ind.target = opt
                Text {
                    id: lbl
                    anchors.centerIn: parent
                    text: opt.modelData[1]
                    color: opt.on ? "#000000" : Tokens.mut
                    font.family: Theme.fontSans
                    font.pixelSize: seg.small ? 12 : 13
                    font.weight: opt.on ? Font.Medium : Font.Normal
                    Behavior on color { ColorAnimation { duration: 200 } }
                }
                MouseArea {
                    anchors.fill: parent
                    cursorShape: Qt.PointingHandCursor
                    onClicked: { seg.value = opt.modelData[0]; seg.picked(opt.modelData[0]) }
                }
            }
        }
    }
}
