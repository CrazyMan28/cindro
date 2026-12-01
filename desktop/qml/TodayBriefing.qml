import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts

Rectangle {
    id: briefing
    property string digest: ""
    property bool loading: false
    property bool expanded: Theme.detailedChat
    implicitHeight: content.implicitHeight + 24
    color: Tokens.s1
    border.color: Tokens.line2
    radius: 14

    function refresh() {
        if (!bridge.connected || loading) return
        loading = true
        bridge.skillsToday()
    }

    function recentCount(heading) {
        let count = 0
        let active = false
        for (const line of digest.split("\n")) {
            if (line.startsWith("## ")) {
                if (active) break
                active = line.slice(3).trim() === heading
            } else if (active && line.startsWith("- ")) {
                count += 1
            }
        }
        return count
    }

    onVisibleChanged: if (visible) refresh()
    Component.onCompleted: if (visible) refresh()
    Connections {
        target: bridge
        function onConnectedChanged() {
            if (bridge.connected && briefing.visible) briefing.refresh()
            else briefing.loading = false
        }
        function onTodayDigest(value) {
            briefing.loading = false
            briefing.digest = value
        }
    }

    ColumnLayout {
        id: content
        x: 12; y: 12
        width: parent.width - 24
        spacing: 8

        RowLayout {
            Layout.fillWidth: true
            Icon { name: "clock"; size: 16; color: Tokens.blue }
            Text {
                Layout.fillWidth: true
                text: qsTr("Today’s briefing")
                color: Tokens.fg
                font.family: Theme.fontSans
                font.pixelSize: 15
                font.weight: Font.DemiBold
            }
            Btn {
                small: true
                text: briefing.loading ? qsTr("Refreshing…") : qsTr("Refresh")
                enabledBtn: bridge.connected && !briefing.loading
                onClicked: briefing.refresh()
            }
        }
        Flow {
            Layout.fillWidth: true
            spacing: 6
            Chip { text: qsTr("Recent conversations · %1").arg(briefing.recentCount("Recent sessions")) }
            Chip { text: qsTr("Recent memories · %1").arg(briefing.recentCount("Recent memory")) }
        }
        Btn {
            visible: !!briefing.digest
            text: briefing.expanded ? qsTr("Hide briefing details") : qsTr("Show briefing details")
            small: true
            variant: "ghost"
            onClicked: briefing.expanded = !briefing.expanded
        }
        ScrollView {
            id: contentWindow
            property real reveal: briefing.expanded && briefing.digest.length > 0 ? 1 : 0
            Layout.fillWidth: true
            Layout.preferredHeight: reveal * Math.min(250, formatted.contentHeight + 8)
            visible: reveal > 0
            opacity: reveal
            clip: true
            contentWidth: availableWidth
            Behavior on reveal { NumberAnimation { duration: Theme.animatedDuration(175); easing.type: Easing.OutCubic } }
            ChatMarkdown {
                id: formatted
                width: contentWindow.availableWidth
                markdown: briefing.digest
                textSize: Math.round(13 * Theme.chatScale)
            }
        }
    }
}
