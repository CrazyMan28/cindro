import QtQuick
import QtQuick.Layouts

// Reusable guided-setup card (chat cards, onboarding, Settings).
//
// A header with an icon badge and a live status pill, a progress bar, then
// numbered steps that tick themselves off as their state changes. Callers only
// describe the steps; the card owns the look and motion:
//
//   steps: [{ key, title, detail, state: "done" | "active" | "todo" | "error",
//             mono,                       // optional monospace chip (paths, codes)
//             action, actionName,         // primary button label / objectName
//             secondary, secondaryName }] // optional second button
//
// Buttons emit actionClicked(key, which) with which = "primary" | "secondary".
Rectangle {
    id: card
    property string icon: "link"
    property color accent: Tokens.blue
    property string title: ""
    property string subtitle: ""
    property string statusText: ""
    property string statusTone: "pending"   // pending | busy | ok | warn
    property string statusName: ""          // objectName for the status text (tests)
    property var steps: []
    property string footnote: ""
    signal actionClicked(string key, string which)

    readonly property int doneCount: steps.filter(s => s.state === "done").length
    readonly property color toneColor: statusTone === "ok" ? Tokens.green
        : statusTone === "warn" ? Tokens.amber : statusTone === "busy" ? accent : Tokens.mut
    readonly property bool motion: !Theme.reducedMotion

    Layout.fillWidth: true
    implicitHeight: col.implicitHeight + 36
    radius: 18
    color: Tokens.s1
    border.width: 1
    border.color: statusTone === "ok" ? Qt.rgba(Tokens.green.r, Tokens.green.g, Tokens.green.b, 0.45) : Tokens.line2
    Behavior on border.color { enabled: card.motion; ColorAnimation { duration: 400 } }

    // appear: fade + lift once
    opacity: 0
    transform: Translate { id: lift; y: 8 }
    Component.onCompleted: appear.start()
    ParallelAnimation {
        id: appear
        NumberAnimation { target: card; property: "opacity"; to: 1; duration: card.motion ? 260 : 0; easing.type: Easing.OutCubic }
        NumberAnimation { target: lift; property: "y"; to: 0; duration: card.motion ? 320 : 0; easing.type: Easing.OutCubic }
    }

    ColumnLayout {
        id: col
        x: 18; y: 18
        width: parent.width - 36
        spacing: 14

        // ---- header -------------------------------------------------------
        RowLayout {
            Layout.fillWidth: true
            spacing: 12
            Rectangle {
                width: 40; height: 40; radius: 12
                color: Qt.rgba(card.accent.r, card.accent.g, card.accent.b, 0.14)
                border.width: 1
                border.color: Qt.rgba(card.accent.r, card.accent.g, card.accent.b, 0.35)
                Icon { anchors.centerIn: parent; name: card.icon; size: 20; color: card.accent }
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 2
                Text { Layout.fillWidth: true; text: card.title; color: Tokens.fg; elide: Text.ElideRight
                       font.family: Theme.fontSans; font.pixelSize: 16; font.weight: Font.DemiBold }
                Text { Layout.fillWidth: true; visible: card.subtitle.length > 0; text: card.subtitle; color: Tokens.mut
                       wrapMode: Text.WordWrap; textFormat: Text.PlainText; font.family: Theme.fontSans; font.pixelSize: 12 }
            }
            // status pill with a breathing dot while waiting
            Rectangle {
                id: pill
                Layout.alignment: Qt.AlignTop
                implicitWidth: pillRow.implicitWidth + 20
                implicitHeight: 26
                radius: 13
                color: Qt.rgba(card.toneColor.r, card.toneColor.g, card.toneColor.b, 0.12)
                border.width: 1
                border.color: Qt.rgba(card.toneColor.r, card.toneColor.g, card.toneColor.b, 0.35)
                visible: card.statusText.length > 0
                Behavior on color { enabled: card.motion; ColorAnimation { duration: 300 } }
                Row {
                    id: pillRow
                    anchors.centerIn: parent
                    spacing: 6
                    Rectangle {
                        id: dot
                        anchors.verticalCenter: parent.verticalCenter
                        width: 7; height: 7; radius: 3.5
                        color: card.toneColor
                        SequentialAnimation on opacity {
                            running: card.motion && card.visible && (card.statusTone === "pending" || card.statusTone === "busy")
                            loops: Animation.Infinite
                            onRunningChanged: if (!running) dot.opacity = 1
                            NumberAnimation { to: 0.25; duration: 700; easing.type: Easing.InOutSine }
                            NumberAnimation { to: 1; duration: 700; easing.type: Easing.InOutSine }
                        }
                    }
                    Text { objectName: card.statusName; text: card.statusText; color: card.toneColor
                           font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.Medium }
                }
            }
        }

        // ---- progress -----------------------------------------------------
        Rectangle {
            Layout.fillWidth: true
            visible: card.steps.length > 1
            implicitHeight: 4
            radius: 2
            color: Tokens.s3
            Rectangle {
                height: parent.height; radius: 2
                width: card.steps.length ? parent.width * card.doneCount / card.steps.length : 0
                color: card.statusTone === "ok" ? Tokens.green : card.accent
                Behavior on width { enabled: card.motion; NumberAnimation { duration: 450; easing.type: Easing.OutCubic } }
                Behavior on color { enabled: card.motion; ColorAnimation { duration: 300 } }
            }
        }

        // ---- steps --------------------------------------------------------
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 0
            Repeater {
                model: card.steps
                delegate: RowLayout {
                    id: stepRow
                    required property var modelData
                    required property int index
                    readonly property string st: modelData.state || "todo"
                    readonly property bool last: index === card.steps.length - 1
                    Layout.fillWidth: true
                    spacing: 12

                    // marker + connector line
                    Item {
                        Layout.preferredWidth: 26
                        Layout.fillHeight: true
                        Layout.minimumHeight: 26
                        Rectangle {
                            id: marker
                            width: 26; height: 26; radius: 13
                            anchors.horizontalCenter: parent.horizontalCenter
                            color: stepRow.st === "done" ? Tokens.green
                                 : stepRow.st === "error" ? Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.15)
                                 : stepRow.st === "active" ? Qt.rgba(card.accent.r, card.accent.g, card.accent.b, 0.15) : "transparent"
                            border.width: stepRow.st === "done" ? 0 : 1.5
                            border.color: stepRow.st === "error" ? Tokens.amber : stepRow.st === "active" ? card.accent : Tokens.line2
                            Behavior on color { enabled: card.motion; ColorAnimation { duration: 300 } }
                            Icon {
                                anchors.centerIn: parent
                                visible: stepRow.st === "done" || stepRow.st === "error"
                                name: stepRow.st === "done" ? "check" : "alert"
                                size: 14; strokeWidth: 2.2
                                color: stepRow.st === "done" ? Theme.inkFor(Tokens.green) : Tokens.amber
                                scale: visible ? 1 : 0.4
                                Behavior on scale { enabled: card.motion; NumberAnimation { duration: 260; easing.type: Easing.OutBack } }
                            }
                            Text {
                                anchors.centerIn: parent
                                visible: stepRow.st === "active" || stepRow.st === "todo"
                                text: stepRow.index + 1
                                color: stepRow.st === "active" ? card.accent : Tokens.faint
                                font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.DemiBold
                            }
                            // soft ripple on the step that needs the user now
                            Rectangle {
                                anchors.centerIn: parent
                                width: parent.width; height: width; radius: width / 2
                                color: "transparent"; border.width: 1.5; border.color: card.accent
                                visible: stepRow.st === "active" && card.motion
                                opacity: 0
                                SequentialAnimation on scale {
                                    running: stepRow.st === "active" && card.motion && card.visible
                                    loops: Animation.Infinite
                                    NumberAnimation { from: 1; to: 1.7; duration: 1400; easing.type: Easing.OutCubic }
                                }
                                SequentialAnimation on opacity {
                                    running: stepRow.st === "active" && card.motion && card.visible
                                    loops: Animation.Infinite
                                    NumberAnimation { from: 0.55; to: 0; duration: 1400; easing.type: Easing.OutCubic }
                                }
                            }
                        }
                        Rectangle {
                            visible: !stepRow.last
                            anchors.top: marker.bottom
                            anchors.bottom: parent.bottom
                            anchors.horizontalCenter: parent.horizontalCenter
                            width: 2
                            color: stepRow.st === "done" ? Tokens.green : Tokens.line2
                            Behavior on color { enabled: card.motion; ColorAnimation { duration: 400 } }
                        }
                    }

                    ColumnLayout {
                        Layout.fillWidth: true
                        Layout.bottomMargin: stepRow.last ? 0 : 16
                        spacing: 4
                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 8
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 2
                                Text {
                                    Layout.fillWidth: true
                                    text: stepRow.modelData.title || ""
                                    wrapMode: Text.WordWrap; textFormat: Text.PlainText
                                    color: stepRow.st === "todo" ? Tokens.mut : Tokens.fg
                                    font.family: Theme.fontSans; font.pixelSize: 14
                                    font.weight: stepRow.st === "active" || stepRow.st === "error" ? Font.DemiBold : Font.Normal
                                    font.strikeout: false
                                }
                                Text {
                                    Layout.fillWidth: true
                                    visible: !!stepRow.modelData.detail
                                    text: stepRow.modelData.detail || ""
                                    wrapMode: Text.WordWrap; textFormat: Text.PlainText
                                    color: stepRow.st === "error" ? Tokens.amber : Tokens.faint
                                    font.family: Theme.fontSans; font.pixelSize: 12
                                }
                            }
                            Btn {
                                objectName: stepRow.modelData.actionName || ""
                                visible: !!stepRow.modelData.action
                                small: true
                                variant: stepRow.st === "active" || stepRow.st === "error" ? "pri" : "ghost"
                                text: stepRow.modelData.action || ""
                                onClicked: card.actionClicked(stepRow.modelData.key || "", "primary")
                            }
                            Btn {
                                objectName: stepRow.modelData.secondaryName || ""
                                visible: !!stepRow.modelData.secondary
                                small: true; variant: "ghost"
                                text: stepRow.modelData.secondary || ""
                                onClicked: card.actionClicked(stepRow.modelData.key || "", "secondary")
                            }
                        }
                        Rectangle {
                            Layout.fillWidth: true
                            visible: !!stepRow.modelData.mono
                            implicitHeight: monoText.implicitHeight + 12
                            radius: 8
                            color: Tokens.s2
                            border.width: 1; border.color: Tokens.line
                            Text {
                                id: monoText
                                anchors.fill: parent; anchors.margins: 6; anchors.leftMargin: 10
                                verticalAlignment: Text.AlignVCenter
                                text: stepRow.modelData.mono || ""
                                textFormat: Text.PlainText; elide: Text.ElideMiddle
                                color: Tokens.mut
                                font.family: Theme.fontMono; font.pixelSize: 12
                            }
                        }
                    }
                }
            }
        }

        Text {
            Layout.fillWidth: true
            visible: card.footnote.length > 0
            text: card.footnote
            wrapMode: Text.WordWrap; textFormat: Text.PlainText
            color: Tokens.faint
            font.family: Theme.fontSans; font.pixelSize: 12
        }
    }
}
