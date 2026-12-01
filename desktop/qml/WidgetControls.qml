pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

ColumnLayout {
    id: field
    property var node: ({})
    property var value: null
    property bool editable: false
    property string errorKey: ""
    signal edited(var value)
    readonly property string label: String(node.label || node.text || "")
    readonly property string kind: node.type || ""
    readonly property string unit: String(node.unit || "")
    readonly property int maximumLength: Math.max(1, Math.min(4096, Number(node.maxLength || 4096)))
    readonly property var options: Array.from(node.options || [], function(option) {
        if (typeof option === "string") return {label: option, value: option}
        return {label: String(option.label || option.value || ""), value: option.value}
    })
    readonly property int choice: options.findIndex(option => option.value === value)
    spacing: 6

    component FieldLabel: Text {
        textFormat: Text.PlainText
        color: Theme.text
        font.family: Theme.fontSans
        font.pixelSize: 13
        font.weight: Font.Medium
        wrapMode: Text.Wrap
    }
    component InputBorder: Rectangle {
        property bool focused: false
        radius: Theme.radiusSm
        color: Theme.surface
        border.width: 1
        border.color: field.errorKey ? Theme.danger : focused ? Theme.accent : Theme.hairline
        Behavior on border.color { ColorAnimation { duration: Theme.animatedDuration(120) } }
    }
    component ChoiceButton: CindroButton {
        id: choice
        property bool selected: false
        font.family: Theme.fontSans
        font.pixelSize: 13
        hoverEnabled: true
        padding: 10
        Accessible.name: text
        Accessible.selected: selected
        contentItem: Text {
            text: choice.text
            color: choice.selected ? Theme.inkOnAccent : Theme.text
            font: choice.font
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            textFormat: Text.PlainText
            elide: Text.ElideRight
        }
        background: Rectangle {
            radius: Theme.radiusSm
            color: choice.selected ? Theme.accent : choice.down ? Theme.surfaceStrong
                : choice.hovered ? Theme.surface : Theme.panel
            border.width: 1
            border.color: choice.activeFocus ? Theme.accent : Theme.hairline
            Behavior on color { ColorAnimation { duration: Theme.animatedDuration(120) } }
        }
    }
    component NumberField: CindroSpinBox {
        id: number
        editable: true
        font.family: Theme.fontSans
        font.pixelSize: 13
        palette.base: Theme.surface
        palette.button: Theme.surfaceStrong
        palette.buttonText: Theme.text
        palette.text: Theme.text
        background: InputBorder { focused: number.activeFocus }
    }

    FieldLabel {
        Layout.fillWidth: true
        visible: field.label.length > 0 && field.kind !== "switch" && field.kind !== "checkbox"
        text: field.label
    }
    Loader {
        Layout.fillWidth: true
        enabled: field.editable
        sourceComponent: {
            switch (field.kind) {
            case "switch": return switchControl
            case "checkbox": return checkControl
            case "slider": return sliderControl
            case "input": return inputControl
            case "textarea": return textControl
            case "select": return selectControl
            case "radio": return radioControl
            case "segmented": return segmentControl
            case "date": return dateControl
            case "time": return timeControl
            default: return null
            }
        }
    }
    FieldLabel {
        Layout.fillWidth: true
        visible: field.errorKey !== ""
        color: Theme.danger
        font.pixelSize: 12
        text: ({
            required: qsTr("Required"),
            short: qsTr("Enter at least %1 characters.").arg(field.node.minLength),
            long: qsTr("Enter no more than %1 characters.").arg(field.node.maxLength),
            range: qsTr("Choose a value within the allowed range.")
        })[field.errorKey] || ""
    }

    Component {
        id: switchControl
        CindroSwitch {
            id: toggle
            text: field.label
            checked: !!field.value
            font.family: Theme.fontSans
            font.pixelSize: 13
            Accessible.name: field.label
            onToggled: field.edited(checked)
            contentItem: FieldLabel {
                text: toggle.text
                leftPadding: toggle.indicator.width + 8
                verticalAlignment: Text.AlignVCenter
            }
            indicator: Rectangle {
                x: toggle.leftPadding
                y: (toggle.height - height) / 2
                implicitWidth: 42
                implicitHeight: 24
                radius: 12
                color: toggle.checked ? Theme.accent : Theme.surfaceStrong
                border.width: 1
                border.color: toggle.activeFocus ? Theme.accent : Theme.hairline
                Behavior on color { ColorAnimation { duration: Theme.animatedDuration(140) } }
                Rectangle {
                    x: toggle.checked ? 21 : 3
                    y: 3; width: 18; height: 18; radius: 9
                    color: toggle.checked ? Theme.inkOnAccent : Theme.textMuted
                    Behavior on x { NumberAnimation { duration: Theme.animatedDuration(165); easing.type: Easing.OutCubic } }
                }
            }
        }
    }
    Component {
        id: checkControl
        CindroCheckBox {
            id: check
            text: field.label
            checked: !!field.value
            font.family: Theme.fontSans
            font.pixelSize: 13
            onToggled: field.edited(checked)
            contentItem: FieldLabel {
                text: check.text
                leftPadding: check.indicator.width + 8
                verticalAlignment: Text.AlignVCenter
            }
            indicator: Rectangle {
                x: check.leftPadding
                y: (check.height - height) / 2
                implicitWidth: 22; implicitHeight: 22
                radius: 6
                color: check.checked ? Theme.accent : Theme.surface
                border.width: 1
                border.color: check.activeFocus ? Theme.accent : Theme.hairline
                Behavior on color { ColorAnimation { duration: Theme.animatedDuration(120) } }
                Icon {
                    visible: check.checked
                    anchors.centerIn: parent
                    name: "check"
                    size: 14
                    color: Theme.inkOnAccent
                }
            }
        }
    }
    Component {
        id: sliderControl
        RowLayout {
            CindroSlider {
                id: slider
                Layout.fillWidth: true
                from: Number(field.node.min ?? 0)
                to: Math.max(from, Number(field.node.max ?? 100))
                stepSize: Math.max(0, Number(field.node.step ?? 1))
                value: typeof field.value === "number" ? field.value : from
                Accessible.name: field.label
                onMoved: field.edited(value)
                background: Rectangle {
                    x: slider.leftPadding
                    y: (slider.height - height) / 2
                    width: slider.availableWidth
                    height: 6
                    radius: 3
                    color: Theme.surfaceStrong
                    Rectangle {
                        width: parent.width * slider.visualPosition
                        height: parent.height
                        radius: parent.radius
                        color: Theme.accent
                    }
                }
                handle: Rectangle {
                    x: slider.leftPadding + (slider.availableWidth - width) * slider.visualPosition
                    y: (slider.height - height) / 2
                    implicitWidth: 20; implicitHeight: 20
                    radius: width / 2
                    color: Theme.accent
                    scale: slider.pressed ? 1.16 : 1
                    border.width: slider.activeFocus ? 3 : 1
                    border.color: Theme.inkOnAccent
                    Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(130) } }
                }
            }
            FieldLabel {
                text: slider.value.toLocaleString(Qt.locale(), "f", Math.abs(slider.value % 1) < 0.00001 ? 0 : 2)
                      + (field.unit ? " " + field.unit : "")
            }
        }
    }
    Component {
        id: inputControl
        CindroTextField {
            id: input
            text: field.value === null ? "" : String(field.value)
            placeholderText: String(field.node.placeholder || "")
            placeholderTextColor: Theme.textMuted
            maximumLength: field.maximumLength
            selectByMouse: true
            Accessible.name: field.label
            font.family: Theme.fontSans
            font.pixelSize: 13
            color: Theme.text
            padding: 10
            background: InputBorder { focused: input.activeFocus }
            onTextEdited: field.edited(text)
        }
    }
    Component {
        id: textControl
        CindroTextArea {
            id: area
            text: field.value === null ? "" : String(field.value)
            property bool userEditing: false
            placeholderText: String(field.node.placeholder || "")
            placeholderTextColor: Theme.textMuted
            wrapMode: TextEdit.Wrap
            selectByMouse: true
            Accessible.name: field.label
            font.family: Theme.fontSans
            font.pixelSize: 13
            color: Theme.text
            implicitHeight: 82
            padding: 10
            background: InputBorder { focused: area.activeFocus }
            onTextChanged: {
                if (!activeFocus || userEditing || text === String(field.value ?? "")) return
                userEditing = true
                if (text.length > field.maximumLength) remove(field.maximumLength, length)
                field.edited(text)
                userEditing = false
            }
        }
    }
    Component {
        id: selectControl
        CindroComboBox {
            id: select
            textRole: "label"
            valueRole: "value"
            model: field.options
            currentIndex: field.choice
            Accessible.name: field.label
            font.family: Theme.fontSans
            font.pixelSize: 13
            palette.window: Theme.panel
            palette.base: Theme.surface
            palette.button: Theme.surface
            palette.buttonText: Theme.text
            palette.text: Theme.text
            palette.highlight: Theme.accent
            palette.highlightedText: Theme.inkOnAccent
            background: InputBorder { focused: select.activeFocus }
            onActivated: function(index) { field.edited(field.options[index].value) }
        }
    }
    Component {
        id: radioControl
        ColumnLayout {
            Repeater {
                model: field.options
                delegate: CindroRadioButton {
                    id: optionButton
                    required property var modelData
                    text: modelData.label
                    checked: field.value === modelData.value
                    font.pixelSize: 13
                    font.family: Theme.fontSans
                    onClicked: field.edited(modelData.value)
                    contentItem: FieldLabel {
                        text: optionButton.text
                        leftPadding: optionButton.indicator.width + 8
                        verticalAlignment: Text.AlignVCenter
                    }
                    indicator: Rectangle {
                        x: optionButton.leftPadding
                        y: (optionButton.height - height) / 2
                        implicitWidth: 20; implicitHeight: 20
                        radius: 10
                        color: Theme.surface
                        border.width: 1
                        border.color: optionButton.activeFocus || optionButton.checked ? Theme.accent : Theme.hairline
                        Rectangle {
                            anchors.centerIn: parent
                            width: 10; height: 10; radius: 5
                            color: Theme.accent
                            scale: optionButton.checked ? 1 : 0
                            Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(125) } }
                        }
                    }
                }
            }
        }
    }
    Component {
        id: segmentControl
        Flow {
            spacing: 5
            Repeater {
                model: field.options
                delegate: ChoiceButton {
                    required property var modelData
                    text: modelData.label
                    selected: field.value === modelData.value
                    onClicked: field.edited(modelData.value)
                }
            }
        }
    }
    Component {
        id: dateControl
        RowLayout {
            id: dateRow
            readonly property var parts: /^\d{4}-\d{2}-\d{2}$/.test(field.value)
                ? field.value.split("-").map(Number) : [new Date().getFullYear(), 1, 1]
            function commit() {
                const day = Math.min(dayField.value, new Date(yearField.value, monthField.currentIndex + 1, 0).getDate())
                field.edited(String(yearField.value) + "-" + String(monthField.currentIndex + 1).padStart(2, "0")
                             + "-" + String(day).padStart(2, "0"))
            }
            CindroComboBox {
                id: monthField
                Layout.fillWidth: true
                model: Array.from({length: 12}, (_, index) => Qt.locale().standaloneMonthName(index, Locale.ShortFormat))
                currentIndex: dateRow.parts[1] - 1
                Accessible.name: qsTr("Month")
                palette.buttonText: Theme.text
                palette.text: Theme.text
                palette.base: Theme.surface
                palette.window: Theme.panel
                background: InputBorder { focused: monthField.activeFocus }
                onActivated: dateRow.commit()
            }
            NumberField {
                id: dayField
                from: 1
                to: new Date(yearField.value, monthField.currentIndex + 1, 0).getDate()
                value: dateRow.parts[2]
                Accessible.name: qsTr("Day")
                onValueModified: dateRow.commit()
            }
            NumberField {
                id: yearField
                from: 1900; to: 2200
                value: dateRow.parts[0]
                Accessible.name: qsTr("Year")
                textFromValue: function(value) { return String(value) }
                onValueModified: dateRow.commit()
            }
        }
    }
    Component {
        id: timeControl
        RowLayout {
            id: timeRow
            readonly property var parts: /^\d{2}:\d{2}$/.test(field.value)
                ? field.value.split(":").map(Number) : [9, 0]
            function commit() {
                field.edited(String(hours.value).padStart(2, "0") + ":" + String(minutes.value).padStart(2, "0"))
            }
            NumberField {
                id: hours
                from: 0; to: 23
                value: timeRow.parts[0]
                Accessible.name: qsTr("Hours")
                onValueModified: timeRow.commit()
                textFromValue: function(value) { return String(value).padStart(2, "0") }
            }
            FieldLabel { text: ":" }
            NumberField {
                id: minutes
                from: 0; to: 59
                value: timeRow.parts[1]
                Accessible.name: qsTr("Minutes")
                onValueModified: timeRow.commit()
                textFromValue: function(value) { return String(value).padStart(2, "0") }
            }
            Item { Layout.fillWidth: true }
        }
    }
}
