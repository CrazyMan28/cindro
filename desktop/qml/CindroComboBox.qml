pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic as Basic
import CindroSidebar

Basic.ComboBox {
    id: choice
    hoverEnabled: true
    padding: 2
    spacing: 7
    font.family: Theme.fontSans
    font.pixelSize: 13
    palette.base: Theme.surfaceInput
    palette.button: Theme.surface
    palette.buttonText: enabled ? Theme.text : Theme.textMuted
    palette.text: enabled ? Theme.text : Theme.textMuted
    palette.highlight: Theme.accent
    palette.highlightedText: Theme.inkOnAccent

    background: Rectangle {
        implicitWidth: 142
        implicitHeight: Math.round(37 * Theme.density)
        radius: Theme.radiusSm
        color: choice.down ? Theme.surfaceStrong : choice.hovered ? Theme.surfaceStrong : Theme.surface
        visible: !choice.flat || choice.down || choice.hovered || choice.activeFocus
        border.width: choice.activeFocus || choice.visualFocus ? 2 : 1
        border.color: choice.activeFocus || choice.visualFocus
            ? (Theme.lowContrastAccent ? Theme.text : Theme.accent) : Theme.hairline
        Behavior on color { ColorAnimation { duration: Theme.animatedDuration(120) } }
    }
    indicator: Icon {
        x: choice.mirrored ? 8 : choice.width - width - 8
        y: (choice.height - height) / 2
        size: 15
        name: "down"
        color: choice.enabled ? Theme.textMuted : Theme.textFaint
        rotation: choice.popup && choice.popup.visible ? 180 : 0
        Behavior on rotation {
            NumberAnimation { duration: Theme.animatedDuration(160); easing.type: Easing.OutCubic }
        }
    }
    leftPadding: choice.mirrored ? 25 : choice.padding
    rightPadding: choice.mirrored ? choice.padding : 25

    contentItem: Basic.TextField {
        leftPadding: choice.mirrored ? 4 : 10
        rightPadding: choice.mirrored ? 10 : 4
        topPadding: 0
        bottomPadding: 0
        text: choice.editable ? choice.editText : choice.displayText
        enabled: choice.editable
        autoScroll: choice.editable
        readOnly: choice.down
        inputMethodHints: choice.inputMethodHints
        validator: choice.validator
        selectByMouse: choice.selectTextByMouse
        font: choice.font
        color: choice.enabled ? Theme.text : Theme.textMuted
        selectionColor: Theme.accent
        selectedTextColor: Theme.inkOnAccent
        verticalAlignment: Text.AlignVCenter
        background: null
    }

    delegate: Basic.ItemDelegate {
        id: option
        required property int index
        required property var model
        width: ListView.view.width
        text: choice.textRole ? String(model[choice.textRole] ?? "") : String(model.modelData ?? choice.textAt(index))
        font.family: choice.font.family
        font.pixelSize: choice.font.pixelSize
        font.weight: index === choice.currentIndex ? Font.DemiBold : Font.Normal
        padding: 9
        highlighted: choice.highlightedIndex === index
        hoverEnabled: choice.hoverEnabled
        palette.text: Theme.text
        palette.highlightedText: Theme.text
        background: Rectangle {
            radius: Theme.radiusSm
            color: option.down ? Theme.surfaceStrong
                : option.highlighted || option.hovered ? Theme.surface : "transparent"
            border.width: option.highlighted ? 1 : 0
            border.color: Theme.hairline
        }
    }
    popup: CindroPopup {
        y: choice.height + 4
        width: choice.width
        topMargin: 6
        bottomMargin: 6
        padding: 5
        height: Math.min(contentItem.implicitHeight + topPadding + bottomPadding,
            Math.max(0, Math.min(305, choice.Window.window ? choice.Window.height - topMargin - bottomMargin : 305)))
        contentItem: ListView {
            implicitHeight: contentHeight
            clip: true
            model: choice.delegateModel
            currentIndex: choice.highlightedIndex
            highlightMoveDuration: 0
            Basic.ScrollBar.vertical: CindroScrollBar { }
        }
    }
}
