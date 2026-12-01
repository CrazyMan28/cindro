pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts

ColumnLayout {
    id: zones
    property string value: ""
    property string defaultLabel: qsTr("Server time zone")
    property var zoneIds: []
    signal picked(string zone)
    spacing: 4

    function label(id) { return id ? id.replace(/_/g, " ").replace(/\//g, " / ") : defaultLabel }

    Btn {
        text: qsTr("Time zone · %1").arg(zones.label(zones.value))
        onClicked: {
            if (zones.zoneIds.length === 0)
                zones.zoneIds = bridge.availableTimeZones()
            zonePopup.open()
        }
    }

    CindroPopup {
        id: zonePopup
        parent: zones
        y: zones.height + 4
        width: Math.max(220, Math.min(320, zones.width))
        height: 260
        padding: 8
        modal: false
        focus: true
        onOpened: query.forceActiveFocus()
        enter: Transition { NumberAnimation { property: "opacity"; from: 0; to: 1; duration: Theme.animatedDuration(120) } }
        exit: Transition { NumberAnimation { property: "opacity"; from: 1; to: 0; duration: Theme.animatedDuration(80) } }
        background: Rectangle { color: Tokens.s1; border.color: Tokens.line2; radius: 11 }
        ColumnLayout {
            anchors.fill: parent
            spacing: 6
            CindroTextField {
                id: query
                Layout.fillWidth: true
                color: Tokens.fg
                placeholderText: qsTr("Search time zones")
                placeholderTextColor: Tokens.mut
                Accessible.name: placeholderText
                background: Rectangle { color: Tokens.s2; radius: 8; border.color: Tokens.blue }
            }
            ListView {
                Layout.fillWidth: true
                Layout.fillHeight: true
                boundsBehavior: Flickable.StopAtBounds
                clip: true
                model: [""].concat(zones.zoneIds).filter(zone => zones.label(zone).toLowerCase().includes(query.text.trim().toLowerCase()))
                delegate: CindroItemDelegate {
                    id: result
                    required property string modelData
                    width: ListView.view.width
                    text: zones.label(modelData)
                    highlighted: zones.value === modelData
                    Accessible.name: text
                    onClicked: {
                        zones.picked(modelData)
                        zonePopup.close()
                    }
                    background: Rectangle {
                        color: result.highlighted || result.hovered || result.activeFocus ? Tokens.s3 : Tokens.s1
                        radius: 6
                    }
                    contentItem: Text {
                        text: result.text
                        color: Tokens.fg
                        font.family: Theme.fontSans
                        font.pixelSize: 12
                        verticalAlignment: Text.AlignVCenter
                    }
                }
                ScrollBar.vertical: CindroScrollBar {}
            }
        }
    }
}
