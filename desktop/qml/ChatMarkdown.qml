import QtQuick
import CindroSidebar

TextEdit {
    id: message
    property string markdown: ""
    property int textSize: Math.round(14 * Theme.chatScale)
    readonly property string messageHtml: markdown && typeof bridge !== "undefined" && bridge
        ? bridge.formatChatMarkdown(markdown, Theme.violet) : ""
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
