import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts

ColumnLayout {
    id: timing
    property string time: "09:00"
    property string days: "daily"
    property string zone: ""
    property string label: qsTr("Time")
    property bool showTimeLabel: true
    property bool showDays: true
    property bool showZone: true
    signal changed(string key, string value)
    readonly property int hour: Number((time.split(":")[0] || "9"))
    readonly property int minute: Number((time.split(":")[1] || "0"))
    spacing: 6

    function setTime(h, m) {
        changed("time", String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0"))
    }

    component TimePart: CindroSpinBox {
        id: part
        editable: true
        implicitWidth: 68
        implicitHeight: 42
        leftPadding: 10
        rightPadding: 28
        textFromValue: (value, locale) => String(value).padStart(2, "0")
        background: Rectangle {
            color: Tokens.s2
            radius: 8
            border.color: part.activeFocus ? Tokens.blue : Tokens.line2
        }
        contentItem: TextInput {
            text: part.displayText
            font.family: Theme.fontMono
            font.pixelSize: 14
            color: Tokens.fg
            selectionColor: Tokens.blueDim
            selectedTextColor: Tokens.fg
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            selectByMouse: true
            validator: part.validator
            inputMethodHints: Qt.ImhDigitsOnly
        }
        up.indicator: Rectangle {
            x: part.width - width - 3; y: 3
            width: 23; height: 17; radius: 3
            color: part.up.pressed ? Tokens.s4 : Tokens.s2
            Icon { anchors.centerIn: parent; name: "down"; rotation: 180; size: 12; color: Tokens.mut }
        }
        down.indicator: Rectangle {
            x: part.width - width - 3; y: part.height - height - 3
            width: 23; height: 17; radius: 3
            color: part.down.pressed ? Tokens.s4 : Tokens.s2
            Icon { anchors.centerIn: parent; name: "down"; size: 12; color: Tokens.mut }
        }
    }

    Flow {
        Layout.fillWidth: true
        spacing: 8
        Seg {
            visible: timing.showDays
            options: [["daily", qsTr("Every day")], ["weekdays", qsTr("Weekdays")]]
            value: timing.days
            onPicked: choice => timing.changed("days", choice)
        }
        RowLayout {
            Text { visible: timing.showTimeLabel; text: timing.label; color: Tokens.mut; font.family: Theme.fontSans }
            TimePart {
                from: 0; to: 23
                value: timing.hour || 0
                Accessible.name: qsTr("%1 hour, 24-hour clock").arg(timing.label)
                onValueModified: timing.setTime(value, timing.minute)
            }
            Text { text: ":"; color: Tokens.mut }
            TimePart {
                from: 0; to: 59
                value: timing.minute || 0
                Accessible.name: qsTr("%1 minute").arg(timing.label)
                onValueModified: timing.setTime(timing.hour, value)
            }
        }
    }
    TimeZonePicker {
        visible: timing.showZone
        Layout.fillWidth: true
        value: timing.zone
        onPicked: value => timing.changed("tz", value)
    }
}
