pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic as Basic
import CindroSidebar

Basic.Dialog {
    id: dialog
    padding: Math.round(20 * Theme.density)
    spacing: 10
    font.family: Theme.fontSans
    palette.window: Theme.panel
    palette.windowText: Theme.text
    palette.text: Theme.text

    // M4 `.modal`: r20, glass scrim .6, spring pop from .96 (.3s).
    background: Rectangle {
        radius: Tokens.radiusModal
        color: Theme.panel
        border.width: 1
        border.color: Theme.hairline
    }
    header: Basic.Label {
        visible: dialog.title.length > 0 && parent?.parent === Basic.Overlay.overlay
        text: dialog.title
        textFormat: Text.PlainText
        wrapMode: Text.WordWrap
        elide: Text.ElideNone
        padding: dialog.padding
        bottomPadding: 0
        font.family: Theme.fontSans
        font.pixelSize: 18
        font.weight: Font.DemiBold
        color: Theme.text
    }
    footer: Basic.DialogButtonBox {
        visible: count > 0
        alignment: Qt.AlignRight
        padding: dialog.padding
        topPadding: 0
        spacing: 7
        background: null
        delegate: Basic.Button {
            id: action
            hoverEnabled: true
            Accessible.name: text
            font.family: Theme.fontSans
            font.pixelSize: 13
            font.weight: Font.Medium
            leftPadding: 14
            rightPadding: 14
            readonly property bool primary: Basic.DialogButtonBox.buttonRole === Basic.DialogButtonBox.AcceptRole
            palette.buttonText: primary ? Theme.inkOnAccent : Theme.text
            background: Rectangle {
                implicitWidth: 75
                implicitHeight: Math.round(35 * Theme.density)
                radius: Theme.radiusSm
                color: action.primary ? Theme.accent
                    : action.down || action.hovered ? Theme.surfaceStrong : Theme.surface
                border.width: action.activeFocus ? 2 : 1
                border.color: action.activeFocus
                    ? (Theme.lowContrastAccent || action.primary ? Theme.text : Theme.accent) : Theme.hairline
                Behavior on color { ColorAnimation { duration: Theme.animatedDuration(110) } }
            }
        }
    }
    Basic.Overlay.modal: Rectangle { color: Qt.rgba(0, 0, 0, Tokens.tintScrim) }
    Basic.Overlay.modeless: Rectangle { color: Qt.rgba(0, 0, 0, 0.12) }

    enter: Transition {
        NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.animatedDuration(180) }
        NumberAnimation {
            property: "scale"; from: Motion.modalFrom; to: 1
            duration: Motion.base
            easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring
        }
    }
    exit: Transition {
        NumberAnimation { property: "opacity"; from: 1; to: 0; duration: Motion.fast }
    }
}
