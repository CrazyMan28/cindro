pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Dialogs
import QtQuick.Layouts

ColumnLayout {
    id: picker
    property string value: ""
    property string title: qsTr("Color")
    property bool allowDefault: false
    signal picked(string value)
    signal previewed(string value)
    readonly property var colors: [
        [qsTr("Pearl"), "#e8eaed"], [qsTr("Sky"), "#6aa8ff"], [qsTr("Iris"), "#b095f5"],
        [qsTr("Rose"), "#f087a8"], [qsTr("Saffron"), "#f5b958"], [qsTr("Mint"), "#70d5ad"],
        [qsTr("Lagoon"), "#42c5cc"], [qsTr("Copper"), "#dc916e"]
    ]

    spacing: 8

    Text {
        text: picker.title
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
        font.weight: Font.Medium
    }

    Flow {
        Layout.fillWidth: true
        spacing: 6

        Repeater {
            model: picker.colors
            delegate: AbstractButton {
                id: swatch
                required property var modelData
                readonly property bool selected: picker.value.toLowerCase() === modelData[1]
                width: 38; height: 38
                hoverEnabled: true
                Accessible.name: modelData[0]
                Accessible.checkable: true
                Accessible.checked: selected
                onClicked: picker.picked(modelData[1])
                ToolTip.visible: hovered
                ToolTip.text: modelData[0]

                background: Rectangle {
                    radius: 19
                    color: "transparent"
                    border.width: swatch.selected || swatch.activeFocus || swatch.hovered ? 1 : 0
                    border.color: Tokens.fg
                    Rectangle {
                        anchors.centerIn: parent
                        width: swatch.down ? 23 : 28
                        height: width
                        radius: width / 2
                        color: swatch.modelData[1]
                        border.color: Tokens.line2
                        Behavior on width { NumberAnimation { duration: Theme.animatedDuration(120) } }
                    }
                }
            }
        }

        Btn {
            text: qsTr("Custom color")
            onClicked: {
                colorDialog.selectedColor = picker.value || Tokens.fg
                colorDialog.open()
            }
        }
        Btn {
            visible: picker.allowDefault && !!picker.value
            text: qsTr("Use default")
            variant: "ghost"
            onClicked: picker.picked("")
        }
        Btn {
            id: advanced
            property bool expanded: false
            text: expanded ? qsTr("Hide advanced") : qsTr("Advanced")
            variant: "ghost"
            onClicked: expanded = !expanded
        }
    }

    RowLayout {
        visible: advanced.expanded
        Layout.fillWidth: true
        TextField {
            id: hex
            Layout.fillWidth: true
            Layout.maximumWidth: 180
            Accessible.name: qsTr("Hex color")
            placeholderText: "#rrggbb"
            text: picker.value
            maximumLength: 7
            color: Tokens.fg
            background: Rectangle { radius: 8; color: Tokens.s2; border.color: hex.activeFocus ? Tokens.fg : Tokens.line2 }
            validator: RegularExpressionValidator { regularExpression: /#[0-9a-fA-F]{6}/ }
            onAccepted: if (acceptableInput) picker.picked(text.toLowerCase())
        }
        Btn {
            text: qsTr("Use color")
            enabledBtn: hex.acceptableInput
            onClicked: picker.picked(hex.text.toLowerCase())
        }
    }

    ColorDialog {
        id: colorDialog
        title: qsTr("Choose a custom color")
        onSelectedColorChanged: if (visible) picker.previewed(selectedColor.toString().toLowerCase())
        onAccepted: {
            picker.picked(selectedColor.toString().toLowerCase())
            picker.previewed("")
        }
        onRejected: picker.previewed("")
    }
}
