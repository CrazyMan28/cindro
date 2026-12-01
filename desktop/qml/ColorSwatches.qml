pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts

ColumnLayout {
    id: picker
    property string value: ""
    property string title: qsTr("Color")
    property bool allowDefault: false
    signal picked(string value)
    signal previewed(string value)
    signal controlFocused(Item control)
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
                onActiveFocusChanged: if (activeFocus) picker.controlFocused(swatch)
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
            id: customColor
            text: qsTr("Custom color")
            onActiveFocusChanged: if (activeFocus) picker.controlFocused(customColor)
            onClicked: {
                colorDialog.choose(picker.value ? Qt.color(picker.value) : Tokens.fg)
            }
        }
        Btn {
            id: defaultColor
            visible: picker.allowDefault && !!picker.value
            text: qsTr("Use default")
            variant: "ghost"
            onActiveFocusChanged: if (activeFocus) picker.controlFocused(defaultColor)
            onClicked: picker.picked("")
        }
        Btn {
            id: advanced
            property bool expanded: false
            text: expanded ? qsTr("Hide advanced") : qsTr("Advanced")
            variant: "ghost"
            onActiveFocusChanged: if (activeFocus) picker.controlFocused(advanced)
            onClicked: expanded = !expanded
        }
    }

    RowLayout {
        visible: advanced.expanded
        Layout.fillWidth: true
        CindroTextField {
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
            onActiveFocusChanged: if (activeFocus) picker.controlFocused(hex)
            onAccepted: if (acceptableInput) picker.picked(text.toLowerCase())
        }
        Btn {
            id: applyColor
            text: qsTr("Use color")
            enabledBtn: hex.acceptableInput
            onActiveFocusChanged: if (activeFocus) picker.controlFocused(applyColor)
            onClicked: picker.picked(hex.text.toLowerCase())
        }
    }

    CindroDialog {
        id: colorDialog
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(390, parent.width - 28)
        modal: true
        title: qsTr("Choose a custom color")
        standardButtons: Dialog.Ok | Dialog.Cancel
        property real hue: 0.58
        property real saturation: 0
        property real brightness: 1
        readonly property color draft: Qt.hsva(hue, saturation, brightness, 1)

        function choose(original) {
            hue = original.hsvHue < 0 ? 0.58 : original.hsvHue
            saturation = original.hsvSaturation
            brightness = original.hsvValue
            open()
        }
        onDraftChanged: if (visible) picker.previewed(draft.toString().toLowerCase())
        onAccepted: picker.picked(draft.toString().toLowerCase())
        onClosed: picker.previewed("")

        contentItem: ColumnLayout {
            id: colorContent
            spacing: 10
            readonly property real colorAreaBudget: colorDialog.parent.height - 28
                - colorDialog.implicitHeaderHeight - colorDialog.implicitFooterHeight
                - colorDialog.topPadding - colorDialog.bottomPadding - 2 * colorDialog.spacing
                - hueSlider.implicitHeight - colorAxes.implicitHeight - 2 * spacing

            Rectangle {
                id: colors
                Layout.fillWidth: true
                Layout.preferredHeight: Math.max(48, Math.min(180, colorContent.colorAreaBudget))
                radius: 8
                clip: true
                color: Qt.hsva(colorDialog.hue, 1, 1, 1)

                Rectangle {
                    anchors.fill: parent
                    gradient: Gradient {
                        orientation: Gradient.Horizontal
                        GradientStop { position: 0; color: "white" }
                        GradientStop { position: 1; color: Qt.rgba(1, 1, 1, 0) }
                    }
                }
                Rectangle {
                    anchors.fill: parent
                    gradient: Gradient {
                        GradientStop { position: 0; color: Qt.rgba(0, 0, 0, 0) }
                        GradientStop { position: 1; color: "black" }
                    }
                }
                Rectangle {
                    x: Math.max(2, Math.min(colors.width - width - 2, colors.width * colorDialog.saturation - width / 2))
                    y: Math.max(2, Math.min(colors.height - height - 2, colors.height * (1 - colorDialog.brightness) - height / 2))
                    width: 16; height: 16; radius: 8
                    color: colorDialog.draft
                    border.color: "white"
                    border.width: 2
                }
                MouseArea {
                    anchors.fill: parent
                    cursorShape: Qt.CrossCursor
                    function chooseAt(px, py) {
                        colorDialog.saturation = Math.max(0, Math.min(1, px / width))
                        colorDialog.brightness = 1 - Math.max(0, Math.min(1, py / height))
                    }
                    onPressed: mouse => chooseAt(mouse.x, mouse.y)
                    onPositionChanged: mouse => { if (pressed) chooseAt(mouse.x, mouse.y) }
                }
            }

            CindroSlider {
                id: hueSlider
                Layout.fillWidth: true
                from: 0; to: 1; stepSize: 0.005
                value: colorDialog.hue
                onMoved: colorDialog.hue = value
                Accessible.name: qsTr("Hue")
                background: Rectangle {
                    x: 10; y: (hueSlider.height - height) / 2
                    width: Math.max(0, hueSlider.width - 20)
                    height: 8; radius: 4
                    gradient: Gradient {
                        orientation: Gradient.Horizontal
                        GradientStop { position: 0; color: "#ff0000" }
                        GradientStop { position: 1/6; color: "#ffff00" }
                        GradientStop { position: 2/6; color: "#00ff00" }
                        GradientStop { position: 3/6; color: "#00ffff" }
                        GradientStop { position: 4/6; color: "#0000ff" }
                        GradientStop { position: 5/6; color: "#ff00ff" }
                        GradientStop { position: 1; color: "#ff0000" }
                    }
                }
            }

            GridLayout {
                id: colorAxes
                Layout.fillWidth: true
                columns: 2
                columnSpacing: 8
                Text { text: qsTr("Saturation"); color: Tokens.mut; font.family: Theme.fontSans }
                CindroSlider {
                    Layout.fillWidth: true
                    from: 0; to: 1; stepSize: 0.01
                    value: colorDialog.saturation
                    Accessible.name: qsTr("Saturation")
                    onMoved: colorDialog.saturation = value
                }
                Text { text: qsTr("Brightness"); color: Tokens.mut; font.family: Theme.fontSans }
                CindroSlider {
                    Layout.fillWidth: true
                    from: 0; to: 1; stepSize: 0.01
                    value: colorDialog.brightness
                    Accessible.name: qsTr("Brightness")
                    onMoved: colorDialog.brightness = value
                }
            }
        }
    }
}
