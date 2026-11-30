import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts

ColumnLayout {
    id: root
    property string label
    property string key
    property var options: []
    signal picked(string value)
    Layout.fillWidth: true
    spacing: 6

    Text { text: root.label; color: Tokens.mut; font.family: Tokens.fontSans; font.pixelSize: 13 }
    ComboBox {
        id: combo
        Layout.fillWidth: true
        implicitHeight: 42
        model: root.options
        textRole: "label"
        valueRole: "key"
        currentIndex: root.options.findIndex(option => option.key === root.key)
        onActivated: root.picked(currentValue)
        Accessible.name: root.label
        font.family: Tokens.fontSans
        font.pixelSize: 14
        leftPadding: 12
        rightPadding: 32
        contentItem: Text {
            text: combo.displayText || "Select " + root.label.toLowerCase()
            color: Tokens.fg
            font: combo.font
            elide: Text.ElideRight
            verticalAlignment: Text.AlignVCenter
            leftPadding: combo.leftPadding
            rightPadding: combo.rightPadding
        }
        indicator: Icon {
            name: "down"; size: 14; color: Tokens.mut
            x: combo.width - width - 12
            y: (combo.height - height) / 2
        }
        background: Rectangle {
            radius: Tokens.radiusR1
            color: combo.hovered ? Tokens.s3 : Tokens.s2
            border.color: combo.activeFocus ? Tokens.blue : Tokens.line2
            Behavior on color { ColorAnimation { duration: Theme.reducedMotion ? 0 : Tokens.motionFast } }
        }
        delegate: ItemDelegate {
            id: choiceDelegate
            required property string label
            required property int index
            width: combo.width
            highlighted: combo.highlightedIndex === index
            text: label
            font: combo.font
            contentItem: Text {
                text: choiceDelegate.text
                color: Tokens.fg
                font: choiceDelegate.font
                elide: Text.ElideRight
                verticalAlignment: Text.AlignVCenter
            }
            background: Rectangle { color: choiceDelegate.highlighted ? Tokens.s4 : Tokens.s2 }
        }
        popup: Popup {
            y: combo.height + 4
            width: combo.width
            padding: 1
            implicitHeight: Math.min(contentItem.implicitHeight + 2, 280)
            background: Rectangle { color: Tokens.s2; radius: Tokens.radiusR1; border.color: Tokens.line2 }
            contentItem: ListView {
                clip: true
                implicitHeight: contentHeight
                model: combo.popup.visible ? combo.delegateModel : null
                currentIndex: combo.highlightedIndex
                ScrollBar.vertical: ScrollBar {}
            }
            enter: Transition { NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : Tokens.motionFast } }
        }
    }
}
