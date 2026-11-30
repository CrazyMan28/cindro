import QtQuick
import QtQuick.Layouts

// M4 / E18.10: a decision (a suggestion only — nothing changes until you
// pick): the prototype DecisionCard — s1 card, line2 border, thinking face,
// title, "Bot · decision · note", option pills (the first is primary).
Rectangle {
    id: dc
    property string title: ""
    property string note: ""
    property var bot: ({})
    property var options: []        // ["Move to 7:00", "Keep 3:30", "Ask me later"]
    signal picked(int index, string option)

    implicitHeight: col.implicitHeight + 28
    implicitWidth: 420
    radius: 16
    color: Tokens.s1
    border.width: 1
    border.color: Tokens.line2

    ColumnLayout {
        id: col
        anchors.fill: parent
        anchors.margins: 14
        spacing: 10
        RowLayout {
            Layout.fillWidth: true
            spacing: 12
            BotFace { Layout.alignment: Qt.AlignTop; size: 34; state: "thinking"
                      bodyName: dc.bot.body || "blob"; color: dc.bot.colour || "#f4f4f5" }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 2
                Text { Layout.fillWidth: true; text: dc.title; color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold; wrapMode: Text.WordWrap }
                Text { Layout.fillWidth: true; text: (dc.bot.name || "Cindro") + " · decision" + (dc.note ? " · " + dc.note : "")
                       color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.WordWrap }
            }
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Repeater {
                model: dc.options
                delegate: Btn {
                    required property var modelData
                    required property int index
                    small: true
                    variant: index === 0 ? "pri" : ""
                    text: modelData
                    onClicked: dc.picked(index, modelData)
                }
            }
        }
    }
}
