import QtQuick
import QtQuick.Layouts

// M4 prototype `.card`: a #0d0d10→s1 gradient (flat s1 in light), hairline, r3 (18),
// padding 16, a 1px inner top highlight and a 1px dark drop below for depth.
// `title` renders the `.h3` (12px uppercase .07em faint) with an optional
// right-hand note / action.
Rectangle {
    id: card
    default property alias content: body.data
    property string title: ""
    property string note: ""
    property string actionText: ""
    signal action()
    property int pad: 16
    implicitHeight: col.implicitHeight + pad * 2
    radius: Tokens.radiusR3
    color: Tokens.s1
    gradient: Tokens.light ? null : depth
    border.width: 1
    border.color: Tokens.line
    Gradient {
        id: depth
        GradientStop { position: 0; color: "#0d0d10" }
        GradientStop { position: 1; color: Tokens.s1 }
    }
    // outer `0 1px 0 rgba(0,0,0,.6)`: drawn under the card (negative z)
    Rectangle {
        z: -1
        visible: !Tokens.light
        width: parent.width; height: parent.height
        y: 1
        radius: parent.radius
        color: Qt.rgba(0, 0, 0, 0.6)
    }
    // inset top highlight `inset 0 1px 0 rgba(255,255,255,.035)`
    Rectangle {
        visible: !Tokens.light
        x: card.radius * 0.6; width: parent.width - 2 * x
        y: 1; height: 1
        color: Qt.rgba(1, 1, 1, 0.035)
    }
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
