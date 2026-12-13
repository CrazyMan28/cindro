import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import "ApprovalText.js" as ApprovalText

// Exact text the user is approving (a command, or what it reads on its input).
// Never cut silently: the header gives its size, a long one shows its first
// lines plus "continues, N more lines", and `cut` stays true until the user
// opens it in full, so the card can keep Allow off until then. The text can be
// selected and copied, and scrolls when it is taller than the box.
ColumnLayout {
    id: box
    property string code: ""
    property string caption: ""
    property int collapsedLines: 10
    property bool expanded: false
    readonly property var codeLines: code.split("\n")
    readonly property int hiddenLines: expanded ? 0 : Math.max(0, codeLines.length - collapsedLines)
    readonly property bool cut: hiddenLines > 0
    visible: code.length > 0
    spacing: 4
    onCodeChanged: expanded = false

    Text {
        Layout.fillWidth: true
        text: [box.caption, ApprovalText.stats(box.code)].filter(Boolean).join(" · ")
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
        implicitHeight: Math.min(codeEdit.implicitHeight, 320) + 20
        Flickable {
            id: scroller
            anchors.fill: parent
            anchors.margins: 10
            clip: true
            contentWidth: width
            contentHeight: codeEdit.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: ScrollBar { policy: scroller.contentHeight > scroller.height ? ScrollBar.AsNeeded : ScrollBar.AlwaysOff }
            TextEdit {
                id: codeEdit
                width: scroller.width
                text: box.cut ? box.codeLines.slice(0, box.collapsedLines).join("\n") : box.code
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
    }
    Text {
        objectName: box.objectName + "More"
        Layout.fillWidth: true
        visible: box.cut
        text: (box.hiddenLines === 1 ? qsTr("continues, 1 more line") : qsTr("continues, %1 more lines").arg(box.hiddenLines))
            + " · " + qsTr("Show all")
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
