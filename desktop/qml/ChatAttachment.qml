pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

Rectangle {
    id: card
    property var attachment: ({})
    property string sessionId: ""
    property bool loadPreview: visible
    readonly property string fileId: attachment.file_id || ""
    readonly property string name: attachment.name || qsTr("Attachment")
    readonly property bool isImage: /^image\/(png|jpeg|webp)$/.test(attachment.mime || "")
    property string preview: ""
    property string error: ""
    property bool requested: false
    color: Theme.panel
    radius: Theme.radius
    border.width: 1
    border.color: Theme.hairlineSoft
    implicitHeight: content.implicitHeight + 24

    function fetch() {
        if (!loadPreview || !bridge || !bridge.connected || !fileId || !sessionId || !isImage || requested)
            return
        requested = true
        error = ""
        bridge.loadChatAttachment(sessionId, fileId)
    }
    onLoadPreviewChanged: Qt.callLater(fetch)
    onSessionIdChanged: Qt.callLater(fetch)
    onFileIdChanged: {
        preview = ""
        requested = false
        error = ""
        Qt.callLater(fetch)
    }
    Component.onCompleted: fetch()

    Connections {
        target: bridge
        function onChatAttachmentLoaded(id, source, error) {
            if (id === card.fileId) {
                card.preview = source
                card.error = error
            }
        }
        function onConnectedChanged() {
            if (bridge.connected)
                card.fetch()
            else if (!card.preview && card.requested) {
                card.requested = false
                card.error = qsTr("Reconnect to load the image.")
            }
        }
    }

    ColumnLayout {
        id: content
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.margins: 12
        spacing: 10

        Rectangle {
            visible: card.isImage
            Layout.fillWidth: true
            Layout.preferredHeight: shot.status === Image.Ready && shot.sourceSize.width > 0
                ? Math.min(400, width * shot.sourceSize.height / shot.sourceSize.width)
                : Math.min(210, width * 0.5625)
            radius: Theme.radiusSm
            color: Theme.surface
            clip: true
            Behavior on Layout.preferredHeight {
                NumberAnimation { duration: Theme.animatedDuration(170); easing.type: Easing.OutCubic }
            }

            Image {
                id: shot
                anchors.fill: parent
                fillMode: Image.PreserveAspectFit
                cache: false
                asynchronous: true
                source: card.preview
                opacity: status === Image.Ready ? 1 : 0
                Behavior on opacity { NumberAnimation { duration: Theme.animatedDuration(150) } }
                Accessible.name: card.attachment.caption || card.name
            }
            ColumnLayout {
                anchors.centerIn: parent
                width: Math.max(0, parent.width - 32)
                visible: shot.status !== Image.Ready
                spacing: 8
                Icon {
                    Layout.alignment: Qt.AlignHCenter
                    name: "file"
                    size: 22
                    color: Theme.textMuted
                }
                CindroBusyIndicator {
                    Layout.alignment: Qt.AlignHCenter
                    Layout.preferredWidth: 26
                    Layout.preferredHeight: 26
                    running: visible && card.loadPreview && !Theme.reducedMotion
                    visible: !card.error && shot.status !== Image.Error
                }
                Text {
                    Layout.fillWidth: true
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.Wrap
                    text: card.error || (shot.status === Image.Error ? qsTr("The image could not be displayed.")
                                                                     : qsTr("Loading image…"))
                    font.family: Theme.fontSans
                    font.pixelSize: 13
                    color: Theme.textMuted
                    textFormat: Text.PlainText
                }
                CindroButton {
                    Layout.alignment: Qt.AlignHCenter
                    visible: (card.error || shot.status === Image.Error) && bridge.connected
                    text: qsTr("Retry")
                    onClicked: {
                        card.requested = false
                        card.preview = ""
                        card.fetch()
                    }
                }
            }
        }
        Text {
            Layout.fillWidth: true
            text: card.attachment.caption || card.name
            textFormat: Text.PlainText
            color: Theme.text
            font.family: Theme.fontSans
            font.pixelSize: 13
            font.weight: Font.DemiBold
            wrapMode: Text.Wrap
        }
        Text {
            visible: (card.attachment.caption || "") !== "" && card.attachment.caption !== card.name
            Layout.fillWidth: true
            text: card.name
            textFormat: Text.PlainText
            color: Theme.textMuted
            font.family: Theme.fontSans
            font.pixelSize: 12
            elide: Text.ElideRight
        }
    }
}
