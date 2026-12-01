pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar
import "WidgetState.js" as WidgetState

Rectangle {
    id: card
    property string title: ""
    property string widgetId: ""
    property var spec: ({})
    property var draft: ({})
    property var liveValues: ({})
    property string sessionId: ""
    property bool published: false
    property bool presentationActive: visible
    property bool saved: false
    property bool saveError: false
    readonly property bool hasLiveData: Boolean(spec && spec.bindings && Object.keys(spec.bindings).length > 0)
    readonly property bool showTitle: !published || title.trim().length > 0
    readonly property string stateIdentity: sessionId + "/" + widgetId
    readonly property int inset: published ? 16 : 14
    signal actionRequested(var action)
    signal draftChangedByUser(var values)

    onSpecChanged: { saved = false; saveError = false }
    onStateIdentityChanged: {
        saved = false
        saveError = false
        // A recycled transcript delegate must not carry control state or a
        // pending quiz action into the next widget, even if their DSL types match.
        if (rendererHost && rendererHost.item) {
            rendererHost.active = false
            rendererHost.active = true
        }
    }
    implicitHeight: content.implicitHeight + 2 * inset
    color: Theme.panel
    clip: true
    border.width: 1
    border.color: Theme.hairline
    radius: Theme.radius

    component CardAction: CindroButton {
        id: action
        property string glyph: ""
        implicitWidth: 32
        implicitHeight: 32
        hoverEnabled: true
        Accessible.name: text
        ToolTip.visible: hovered || activeFocus
        ToolTip.text: text
        ToolTip.delay: 500
        contentItem: Icon {
            name: action.glyph
            size: 15
            color: action.activeFocus || action.hovered ? Theme.text : Theme.textMuted
        }
        background: Rectangle {
            radius: Theme.radiusSm
            color: action.down ? Theme.surfaceStrong : action.hovered ? Theme.surface : "transparent"
            border.width: action.activeFocus ? 1 : 0
            border.color: Theme.accent
            Behavior on color { ColorAnimation { duration: Theme.animatedDuration(125) } }
        }
    }

    ColumnLayout {
        id: content
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.margins: card.inset
        spacing: 12
        RowLayout {
            Layout.fillWidth: true
            spacing: 9
            Icon { visible: card.showTitle; name: "grid"; size: 16; color: Theme.textMuted }
            Text {
                visible: card.showTitle
                Layout.fillWidth: true
                text: card.title || qsTr("Canvas")
                textFormat: Text.PlainText
                elide: Text.ElideRight
                color: Theme.text
                font.family: Theme.fontSans
                font.pixelSize: Math.round((card.published ? 16 : 14) * Theme.chatScale)
                font.weight: Font.DemiBold
            }
            Item { visible: !card.showTitle; Layout.fillWidth: true }
            CardAction {
                text: card.saved ? qsTr("Saved to Widgets")
                    : card.saveError ? qsTr("Couldn't save. Try again")
                    : card.hasLiveData ? qsTr("Save snapshot to Widgets") : qsTr("Save to Widgets")
                glyph: card.saved ? "check" : card.saveError ? "alert" : "pin"
                enabled: !card.saved
                onClicked: {
                    const snapshot = WidgetState.snapshot(card.spec, card.draft, card.liveValues)
                    card.saved = bridge.saveWidget(card.title || qsTr("Canvas"), snapshot)
                    card.saveError = !card.saved
                }
            }
            CardAction {
                text: qsTr("Open in a separate window")
                glyph: "panel"
                onClicked: bridge.popOutWidget(card.widgetId, card.title, card.spec,
                                               card.published ? card.sessionId : "", card.liveValues, card.draft)
            }
        }
        Rectangle {
            visible: card.published && card.showTitle
            Layout.fillWidth: true
            Layout.preferredHeight: 1
            color: Theme.hairlineSoft
        }
        Loader {
            id: rendererHost
            Layout.fillWidth: true
            sourceComponent: WidgetRenderer {
                node: card.spec
                stateSeed: card.draft
                serverState: card.liveValues
                presentationActive: card.presentationActive
                localActionsOnly: card.published
                onActionRequested: function(action) { card.actionRequested(action) }
                onStateEdited: function(values) { card.draftChangedByUser(values) }
            }
        }
    }
}
