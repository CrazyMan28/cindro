pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import "FaceSpec.js" as FaceSpec

ColumnLayout {
    id: design
    property string body: "blob"
    property string colour: "#f4f4f5"
    property string personality: ""
    property string name: ""
    property bool editShape: true
    property bool editColour: true
    property bool editPersonality: true
    property string previewState: "idle"
    property Flickable viewport: null
    property string colorPreview: ""
    readonly property color displayedColour: Qt.color(colorPreview.length > 0 ? colorPreview : colour)
    signal edited(string key, string value)

    readonly property var shapes: [
        ["blob", qsTr("Soft")], ["circle", qsTr("Round")], ["drop", qsTr("Drop")],
        ["star", qsTr("Star")], ["flower", qsTr("Flower")], ["cloud", qsTr("Cloud")],
        ["clover", qsTr("Clover")]
    ]

    spacing: 10

    function faceInViewport(item) {
        if (!viewport || !viewport.contentItem)
            return true
        const top = viewport.contentY
        const height = Math.min(viewport.height, viewport.contentHeight)
        const center = item.mapToItem(viewport.contentItem, 0, item.height / 2).y
        return center - item.height / 2 >= top && center + item.height / 2 <= top + height
    }

    function revealFocusedControl(item) {
        if (!item.activeFocus || !viewport) return
        const top = item.mapToItem(viewport.contentItem, 0, 0).y
        if (top < viewport.contentY)
            viewport.contentY = top
        else if (top + item.height > viewport.contentY + viewport.height)
            viewport.contentY = top + item.height - viewport.height
    }

    Rectangle {
        Layout.fillWidth: true
        implicitHeight: 128
        radius: 16
        color: Tokens.s1
        border.color: Tokens.line2

        RowLayout {
            anchors.fill: parent
            anchors.margins: 16
            spacing: 16

            Item {
                Layout.preferredWidth: 82
                Layout.preferredHeight: 82
                BotFace {
                    id: previewFace
                    anchors.centerIn: parent
                    visible: design.faceInViewport(previewFace)
                    size: 82
                    track: true
                    bodyName: design.body
                    color: design.displayedColour
                    personality: design.personality
                    state: design.previewState
                }
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 4
                Text {
                    Layout.fillWidth: true
                    text: design.name || qsTr("Your companion")
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: Tokens.fg
                    font.family: Theme.fontSans
                    font.pixelSize: 19
                    font.weight: Font.DemiBold
                }
                ModelChoice {
                    Layout.maximumWidth: 240
                    label: qsTr("Preview expression")
                    key: design.previewState
                    searchable: false
                    options: FaceSpec.spec.states.map(state => ({key: state, label: FaceSpec.spec.stateLabels[state]}))
                    onPicked: state => design.previewState = state
                }
            }
        }
    }

    Text {
        visible: design.editShape
        text: qsTr("Shape")
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
        font.weight: Font.Medium
    }
    Flow {
        visible: design.editShape
        Layout.fillWidth: true
        spacing: 6
        Repeater {
            model: design.shapes
            delegate: AbstractButton {
                id: shape
                required property var modelData
                readonly property bool selected: design.body === modelData[0]
                width: 62; height: 65
                hoverEnabled: true
                Accessible.name: modelData[1]
                Accessible.checkable: true
                Accessible.checked: selected
                onActiveFocusChanged: design.revealFocusedControl(shape)
                onClicked: design.edited("body", modelData[0])
                scale: down ? 0.94 : 1
                Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(125); easing.type: Easing.OutCubic } }
                background: Rectangle {
                    radius: 12
                    color: shape.selected ? Tokens.s3 : shape.hovered ? Tokens.s2 : "transparent"
                    border.width: shape.selected || shape.activeFocus ? 1 : 0
                    border.color: shape.activeFocus ? Tokens.fg : Tokens.line2
                }
                contentItem: Column {
                    spacing: 2
                    Item {
                        anchors.horizontalCenter: parent.horizontalCenter
                        width: 32
                        height: 32
                        BotFace {
                            id: shapeFace
                            anchors.centerIn: parent
                            visible: design.faceInViewport(shapeFace)
                            size: 32
                            bodyName: shape.modelData[0]
                            color: design.displayedColour
                            still: true
                            Accessible.ignored: true
                        }
                    }
                    Text {
                        anchors.horizontalCenter: parent.horizontalCenter
                        text: shape.modelData[1]
                        color: shape.selected ? Tokens.fg : Tokens.mut
                        font.family: Theme.fontSans
                        font.pixelSize: 11
                    }
                }
            }
        }
    }

    ColorSwatches {
        visible: design.editColour
        Layout.fillWidth: true
        value: design.colour
        onControlFocused: control => design.revealFocusedControl(control)
        onPicked: value => design.edited("colour", value)
        onPreviewed: value => design.colorPreview = value
    }

    Text {
        visible: design.editPersonality
        text: qsTr("Personality")
        color: Tokens.mut
        font.family: Theme.fontSans
        font.pixelSize: 13
        font.weight: Font.Medium
    }
    Flow {
        visible: design.editPersonality
        Layout.fillWidth: true
        spacing: 6
        Repeater {
            model: Object.values(FaceSpec.spec.personalities)
            delegate: Btn {
                id: personalityButton
                required property var modelData
                text: modelData.label
                variant: design.personality === text ? "pri" : ""
                Accessible.checkable: true
                Accessible.checked: design.personality === text
                onActiveFocusChanged: design.revealFocusedControl(personalityButton)
                onClicked: design.edited("personality", text)
            }
        }
    }
}
