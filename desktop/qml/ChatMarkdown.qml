import QtQuick
import CindroSidebar

TextEdit {
    id: message
    property string markdown: ""
    property int textSize: Math.round(14 * Theme.chatScale)
    readonly property string messageHtml: markdown && typeof bridge !== "undefined" && bridge
        ? bridge.formatChatMarkdown(markdown, Tokens.blue, Tokens.s3, Tokens.light ? Tokens.fg : "#c9c9cf") : ""
    property string hoveredLink: ""
    text: messageHtml
    textFormat: TextEdit.RichText
    readOnly: true
    selectByMouse: true
    persistentSelection: true
    selectionColor: Theme.accentDim
    selectedTextColor: Theme.text
    color: Theme.text
    wrapMode: TextEdit.Wrap
    font.family: Theme.fontSans
    font.pixelSize: textSize
    Accessible.name: message.text ? message.getText(0, message.length) : ""

    // The prototype's streaming caret: a 7x15 block at the end of the text,
    // hard-blinking (steps(1)) once a second while the reply streams in.
    property bool streaming: false
    Rectangle {
        id: caret
        visible: message.streaming
        readonly property rect endRect: message.streaming ? message.positionToRectangle(message.length) : Qt.rect(0, 0, 0, 0)
        x: endRect.x + 2
        y: endRect.y + Math.max(0, (endRect.height - height) / 2)
        width: 7
        height: 15
        color: Tokens.fg
        property bool lit: true
        opacity: lit || Motion.reduced ? 1 : 0
        Timer {
            interval: Tokens.motionCaretBlink / 2
            repeat: true
            running: caret.visible && !Motion.reduced
            onTriggered: caret.lit = !caret.lit
        }
    }

    HoverHandler {
        cursorShape: message.hoveredLink ? Qt.PointingHandCursor : Qt.IBeamCursor
    }
    onLinkHovered: function(link) { hoveredLink = link }
    onLinkActivated: function(link) {
        // The native Markdown formatter also removes these formats. Keep the
        // final URL dispatch restricted in case this component gains a new source.
        if (/^https?:\/\//i.test(link))
            Qt.openUrlExternally(link)
    }
}
