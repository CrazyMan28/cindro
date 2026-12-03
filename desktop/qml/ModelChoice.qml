import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts

ColumnLayout {
    id: root
    property string label
    property string key
    property var options: []
    property bool searchable: options.length > 7
    signal picked(string value)
    function focusControl() { combo.forceActiveFocus() }
    Layout.fillWidth: true
    spacing: 6

    Text { text: root.label; color: Tokens.mut; font.family: Tokens.fontSans; font.pixelSize: 13 }
    CindroComboBox {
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
            textFormat: Text.PlainText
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
        popup: CindroPopup {
            id: choices
            y: combo.height + 4
            width: combo.width
            padding: 6
            implicitHeight: Math.min(300, choiceList.contentHeight + (root.searchable ? 52 : 12))
            background: Rectangle { color: Tokens.s2; radius: Tokens.radiusR1; border.color: Tokens.line2 }
            readonly property var matches: root.options.filter(option =>
                option.label.toLowerCase().includes(query.text.trim().toLowerCase()))
            onOpened: {
                choiceList.currentIndex = Math.max(0, root.options.findIndex(option => option.key === root.key))
                if (root.searchable) query.forceActiveFocus()
                else choiceList.forceActiveFocus()
            }
            onClosed: {
                query.clear()
                combo.forceActiveFocus()
            }
            function choose(index) {
                if (index < 0 || index >= matches.length) return
                root.picked(matches[index].key)
                close()
            }
            contentItem: ColumnLayout {
                spacing: 4
                CindroTextField {
                    id: query
                    Layout.fillWidth: true
                    visible: root.searchable
                    placeholderText: qsTr("Search %1").arg(root.label.toLowerCase())
                    Accessible.name: placeholderText
                    color: Tokens.fg
                    placeholderTextColor: Tokens.mut
                    selectByMouse: true
                    background: Rectangle { color: Tokens.s1; radius: 7; border.color: Tokens.line2 }
                    onTextEdited: choiceList.currentIndex = 0
                    Keys.onDownPressed: choiceList.incrementCurrentIndex()
                    Keys.onUpPressed: choiceList.decrementCurrentIndex()
                    Keys.onReturnPressed: choices.choose(choiceList.currentIndex)
                }
                ListView {
                    id: choiceList
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    model: choices.visible ? choices.matches : []
                    boundsBehavior: Flickable.StopAtBounds
                    ScrollBar.vertical: CindroScrollBar {}
                    Keys.onReturnPressed: choices.choose(currentIndex)
                    Keys.onSpacePressed: choices.choose(currentIndex)
                    delegate: CindroItemDelegate {
                        id: option
                        required property var modelData
                        required property int index
                        width: ListView.view.width
                        text: modelData.label
                        highlighted: ListView.isCurrentItem
                        onClicked: choices.choose(index)
                        Accessible.name: text
                        contentItem: Text {
                            text: option.text
                            textFormat: Text.PlainText
                            color: Tokens.fg
                            font.family: combo.font.family
                            font.pixelSize: 13
                            elide: Text.ElideRight
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: option.highlighted || option.hovered || option.activeFocus ? Tokens.s4 : Tokens.s2
                            radius: 6
                        }
                    }
                }
                Text {
                    visible: choices.matches.length === 0
                    Layout.fillWidth: true
                    text: qsTr("No matching options")
                    color: Tokens.mut
                    font.family: Theme.fontSans
                }
            }
            enter: Transition { NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.animatedDuration(140) } }
            exit: Transition { NumberAnimation { property: "opacity"; from: 1; to: 0; duration: Theme.animatedDuration(85) } }
        }
    }
}
