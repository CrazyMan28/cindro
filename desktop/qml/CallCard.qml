pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts

// A phone call in the chat (chat_card, card_type "call"; docs/PHONE_CALLS_PLAN.md).
// One compact row: direction, who, outcome and duration. Click to show the
// transcript the bridge kept for the call.
Rectangle {
    id: card
    property var call: ({})
    property bool expanded: false

    readonly property bool inbound: call.direction === "inbound"
    readonly property bool ok: call.outcome === "completed"
    readonly property string title: call.screening
        ? qsTr("Screened a call from the phone line")
        : inbound ? qsTr("%1 called %2").arg(call.peer_label === "You" ? qsTr("You") : call.peer_label || "").arg(call.bot_name || "")
                  : qsTr("%1 called you").arg(call.bot_name || "")
    readonly property string outcome: ({ completed: qsTr("Completed"), missed: qsTr("Missed"),
                                         declined: qsTr("Declined"), cancelled: qsTr("Cancelled"),
                                         failed: qsTr("Failed"), disconnected: qsTr("Dropped") })[call.outcome]
                                      || call.outcome || ""
    readonly property string duration: {
        const s = call.duration_s || 0
        return s > 0 ? Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2) : ""
    }

    implicitHeight: col.implicitHeight + 20
    radius: Tokens.radiusR3
    color: Tokens.s1
    border.width: 1
    border.color: Tokens.line

    ColumnLayout {
        id: col
        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
        anchors.margins: 10
        spacing: 6

        RowLayout {
            Layout.fillWidth: true; spacing: 10
            Rectangle {
                width: 28; height: 28; radius: 14
                color: card.ok ? Qt.rgba(Tokens.green.r, Tokens.green.g, Tokens.green.b, 0.16)
                               : Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.16)
                Text {
                    anchors.centerIn: parent
                    text: card.inbound ? "↙" : "↗"
                    color: card.ok ? Tokens.green : Tokens.amber
                    font.pixelSize: 14
                }
            }
            ColumnLayout {
                Layout.fillWidth: true; spacing: 1
                Text {
                    Layout.fillWidth: true; elide: Text.ElideRight
                    text: card.title
                    color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold
                }
                Text {
                    text: [qsTr("Phone call"), card.outcome, card.duration].filter(s => s.length > 0).join(" · ")
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11
                }
            }
            Text {
                visible: (card.call.transcript || []).length > 0
                text: card.expanded ? qsTr("Hide") : qsTr("Transcript")
                color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 11
            }
        }

        Text {
            visible: card.expanded
            Layout.fillWidth: true; wrapMode: Text.Wrap
            text: (card.call.transcript || []).join("\n")
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
            lineHeight: 1.3
            textFormat: Text.PlainText
        }
    }

    MouseArea {
        anchors.fill: parent
        enabled: (card.call.transcript || []).length > 0
        cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
        onClicked: card.expanded = !card.expanded
    }
}
