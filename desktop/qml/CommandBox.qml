import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import "ApprovalText.js" as ApprovalText

// Exact text the user is approving (a command, or what it reads on its input).
// Never cut silently: the header gives its size, a long one (many lines, or
// one very long line) shows its start plus "continues, N more …", and `cut`
// stays true until the user opens it in full, so the card can keep Allow off
// until then. Lines wrap, so nothing is off to the side, and the box grows to
// fit instead of scrolling inside itself. The text can be selected and copied.
ColumnLayout {
    id: box
    property string code: ""
    property string caption: ""
    // Counted by the card on the text that runs, not on the marks shown here.
    property string stats: ""
    property bool expanded: false
    readonly property bool cut: ApprovalText.isCut(code, expanded)
    visible: code.length > 0
    spacing: 4
    onCodeChanged: expanded = false

    Text {
        Layout.fillWidth: true
        text: [box.caption, box.stats].filter(Boolean).join(" · ")
        textFormat: Text.PlainText
        color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11
        wrapMode: Text.Wrap
    }
    Rectangle {
        Layout.fillWidth: true
        radius: Tokens.radiusR1
        color: Tokens.bg
        border.width: 1
        border.color: Tokens.line2
        implicitHeight: codeEdit.implicitHeight + 20
        TextEdit {
            id: codeEdit
            x: 10; y: 10
            width: parent.width - 20
            text: box.cut ? ApprovalText.collapsed(box.code) : box.code
            textFormat: TextEdit.PlainText
            readOnly: true
            selectByMouse: true
            persistentSelection: true
            color: Tokens.fg
            selectionColor: Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.35)
            font.family: Theme.fontMono; font.pixelSize: 12
            wrapMode: TextEdit.WrapAnywhere
        }
    }
    Text {
        objectName: box.objectName + "More"
        Layout.fillWidth: true
        visible: box.cut
        text: box.cut ? ApprovalText.more(box.code) + " · " + qsTr("Show all") : ""
        textFormat: Text.PlainText
        color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium
        wrapMode: Text.Wrap
        MouseArea {
            anchors.fill: parent
            cursorShape: Qt.PointingHandCursor
            onClicked: box.expanded = true
        }
    }
}
