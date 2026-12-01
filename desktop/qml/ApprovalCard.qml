import QtQuick
import QtQuick.Layouts
import QtQuick.Effects

// M4 / E18.10: the ONE approval card every desktop surface renders (Home,
// chat, Bots panel) — the prototype `.need` card: amber hairline + wash,
// breathing amber glow, face (blocked), title, risk chip, "Bot · time", why,
// exact action on demand (or always in Detailed), and the buttons:
// Approve on phone · For this task · Always · Deny · safer option · Why.
// After an allow it waits for the phone's fingerprint (E10.06).
Item {
    id: card
    property var ask: ({})          // one bridge.pendingApprovals entry
    property var bot: ({})          // {id, name, body, colour} — face of who asks
    property bool compact: true
    property bool open: false
    property bool actionable: true
    readonly property var c: ask.card || ({})
    readonly property string risk: c.risk || ask.risk || "medium"
    readonly property var choices: c.choices || ["once", "deny"]
    readonly property bool detailed: Theme.detailedChat
    readonly property bool waiting: ask.waiting === true

    implicitHeight: col.implicitHeight + 28
    implicitWidth: 420

    function ago(ms) {
        if (!ms) return ""
        var d = new Date(ms)
        return d.getHours() + ":" + (d.getMinutes() < 10 ? "0" : "") + d.getMinutes()
    }

    // breathing amber glow (prototype needGlow 3.2s)
    Rectangle {
        id: glowSrc
        anchors.fill: bg
        radius: 16
        color: Tokens.amber
        visible: false
    }
    MultiEffect {
        anchors.fill: bg
        source: glowSrc
        shadowEnabled: true
        shadowColor: Tokens.amber
        shadowBlur: 1.0
        shadowHorizontalOffset: 0
        shadowVerticalOffset: 0
        opacity: 0
        visible: !Theme.reducedMotion
        maskEnabled: false
        SequentialAnimation on opacity {
            running: !Theme.reducedMotion && card.visible
            loops: Animation.Infinite
            NumberAnimation { from: 0; to: 0.22; duration: 1600; easing.type: Easing.InOutSine }
            NumberAnimation { from: 0.22; to: 0; duration: 1600; easing.type: Easing.InOutSine }
        }
    }
    Rectangle {
        id: bg
        anchors.fill: parent
        radius: 16
        border.width: 1
        border.color: Qt.rgba(0.961, 0.647, 0.141, 0.28)
        gradient: Gradient {
            GradientStop { position: 0; color: Qt.rgba(0.961 * 0.07, 0.647 * 0.07, 0.141 * 0.07, 1) }
            GradientStop { position: 1; color: Qt.rgba(0.961 * 0.02, 0.647 * 0.02, 0.141 * 0.02, 1) }
        }
        Rectangle { anchors.top: parent.top; anchors.horizontalCenter: parent.horizontalCenter; width: parent.width - 24; height: 1; color: Qt.rgba(1, 1, 1, 0.03) }
    }

    ColumnLayout {
        id: col
        anchors.fill: parent
        anchors.margins: 14
        spacing: 10

        RowLayout {
            Layout.fillWidth: true
            spacing: 12
            BotFace {
                Layout.alignment: Qt.AlignTop
                size: 34
                state: "blocked"
                bodyName: card.bot.body || "blob"
                color: card.bot.colour || "#f4f4f5"
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 2
                RowLayout {
                    Layout.fillWidth: true
                    Text {
                        Layout.fillWidth: true
                        text: card.c.title || card.ask.question || "Approval needed"
                        color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold
                        wrapMode: Text.WordWrap
                    }
                    Chip { Layout.alignment: Qt.AlignTop; kind: card.risk === "high" ? "bad" : "warn"; text: card.risk + " risk" }
                }
                Text {
                    text: (card.bot.name || "Cindro") + " · " + card.ago(card.ask.at)
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                }
                Text {
                    Layout.fillWidth: true
                    Layout.topMargin: 4
                    visible: (!card.compact || card.open) && (card.c.why || "").length > 0
                    text: card.c.why || ""
                    color: "#cfcfd4"; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.WordWrap
                }
            }
        }

        // exact action (prototype .tool block)
        Rectangle {
            Layout.fillWidth: true
            visible: card.open || card.detailed
            radius: 12
            color: Tokens.s1
            border.width: 1
            border.color: Tokens.line
            implicitHeight: toolCol.implicitHeight
            ColumnLayout {
                id: toolCol
                anchors.left: parent.left; anchors.right: parent.right
                spacing: 0
                RowLayout {
                    Layout.fillWidth: true; Layout.margins: 7; Layout.leftMargin: 10
                    spacing: 8
                    Icon { name: "shield"; size: 13; color: Tokens.mut }
                    Text { Layout.fillWidth: true; text: "Exact action" + (card.c.rule ? " · rule " + card.c.rule : "") + (card.c.hash ? " · hash " + card.c.hash : "")
                           color: Tokens.mut; font.family: Theme.fontMono; font.pixelSize: 11; elide: Text.ElideRight }
                }
                Rectangle { Layout.fillWidth: true; height: 1; color: Tokens.line }
                Text {
                    Layout.fillWidth: true; Layout.margins: 10
                    text: "tool    " + (card.c.what || "—") + "\ntarget  " + (card.c.target || "—")
                          + ((card.c.destinations || []).length ? "\nto      " + card.c.destinations.join(", ") : "")
                          + (card.c.detail && card.c.detail.text ? "\n" + card.c.detail.text.substring(0, 1200) : "")
                          + ((card.c.safer || []).length ? "\nsafer option: " + card.c.safer[0] : "")
                    color: "#c9c9cf"; font.family: Theme.fontMono; font.pixelSize: 11; wrapMode: Text.WrapAnywhere
                    maximumLineCount: 12; elide: Text.ElideRight
                }
            }
        }

        // waiting for the phone (E10.06)
        RowLayout {
            Layout.fillWidth: true
            visible: card.actionable && card.waiting
            spacing: 8
            Icon {
                name: "phone"; size: 16; color: Tokens.amber
                SequentialAnimation on opacity {
                    running: card.waiting && !Theme.reducedMotion; loops: Animation.Infinite
                    NumberAnimation { from: 1; to: 0.35; duration: 700; easing.type: Easing.InOutSine }
                    NumberAnimation { from: 0.35; to: 1; duration: 700; easing.type: Easing.InOutSine }
                }
            }
            Text { Layout.fillWidth: true; text: "Waiting for your fingerprint on your phone…"; color: Tokens.fg; font.pixelSize: 13; font.family: Theme.fontSans }
            Btn { small: true; text: "Resend"; onClicked: bridge.decideApproval(card.ask.id, "once") }
            Btn { small: true; text: "Deny"; onClicked: bridge.decideApproval(card.ask.id, "deny") }
        }

        Text {
            visible: !card.actionable
            text: qsTr("No longer pending")
            color: Tokens.mut
        }
        Btn {
            visible: !card.actionable && !!card.c.detail
            small: true
            variant: "ghost"
            text: card.open ? qsTr("Less") : qsTr("Show details")
            onClicked: card.open = !card.open
        }
        Flow {
            Layout.fillWidth: true
            visible: card.actionable && !card.waiting
            spacing: 8
            Btn { small: true; variant: "amber"; icon: "fingerprint"; text: "Approve on phone"
                  onClicked: bridge.decideApproval(card.ask.id, "once") }
            Btn { small: true; text: "For this task"; visible: card.risk !== "high" && card.choices.indexOf("task") >= 0
                  onClicked: bridge.decideApproval(card.ask.id, "task") }
            Btn { small: true; text: "Always"; visible: card.risk !== "high" && card.choices.indexOf("standing") >= 0
                  onClicked: bridge.decideApproval(card.ask.id, "standing") }
            Btn { small: true; text: "Deny"; onClicked: bridge.decideApproval(card.ask.id, "deny") }
            Btn { small: true; variant: "ghost"; visible: (card.c.safer || []).length > 0; text: (card.c.safer || [""])[0]
                  onClicked: bridge.decideApproval(card.ask.id, "deny", "Do the safer option instead: " + card.c.safer[0]) }
            Btn { small: true; variant: "ghost"; text: card.open ? "Less" : "Why & exact action"; onClicked: card.open = !card.open }
        }
    }
}
