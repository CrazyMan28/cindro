import QtQuick
import QtQuick.Layouts

// M4 prototype `.card`: s1, hairline, r3 (18), padding 16; `title` renders the
// `.h3` (12px uppercase .07em faint) with an optional right-hand note / action.
Rectangle {
    id: card
    default property alias content: body.data
    property string title: ""
    property string note: ""
    property string actionText: ""
    signal action()
    property int pad: 16
    implicitHeight: col.implicitHeight + pad * 2
    radius: 18
    color: Tokens.s1
    border.width: 1
    border.color: Tokens.line
    ColumnLayout {
        id: col
        anchors.fill: parent
        anchors.margins: card.pad
        spacing: 10
        RowLayout {
            Layout.fillWidth: true
            visible: card.title.length > 0
            Text { text: card.title.toUpperCase(); color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium; font.letterSpacing: 0.84 }
            Item { Layout.fillWidth: true }
            Text { visible: card.note.length > 0; text: card.note; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 12 }
            Btn { visible: card.actionText.length > 0; variant: "ghost"; small: true; text: card.actionText; onClicked: card.action() }
        }
        ColumnLayout { id: body; Layout.fillWidth: true; spacing: 4 }
    }
}
