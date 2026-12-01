import QtQuick
import QtQuick.Layouts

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

    Rectangle {
        anchors.fill: parent
        radius: 16
        color: Qt.tint(Tokens.s1, Tokens.amberDim)
        border.color: Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.36)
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
                state: card.actionable ? "approval" : "idle"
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
                        readonly property string summary: card.ask.question || card.c.title || qsTr("Approval needed")
                        text: summary.replace(/^admin wants to /i, "").replace(/^./, letter => letter.toUpperCase())
                        textFormat: Text.PlainText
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
                    color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.WordWrap
                }
            }
        }

        // exact action (prototype .tool block)
        Rectangle {
            Layout.fillWidth: true
            property real reveal: card.open || card.detailed ? 1 : 0
            visible: reveal > 0
            opacity: reveal
            clip: true
            Behavior on reveal { NumberAnimation { duration: Theme.animatedDuration(160); easing.type: Easing.OutCubic } }
            radius: 12
            color: Tokens.s1
            border.width: 1
            border.color: Tokens.line
            implicitHeight: toolCol.implicitHeight * reveal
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
                    color: Tokens.fg; font.family: Theme.fontMono; font.pixelSize: 11; wrapMode: Text.WrapAnywhere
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
            Layout.fillWidth: true
            visible: !card.actionable
            wrapMode: Text.WordWrap
            text: {
                switch (card.ask.actionState) {
                case "approved": return qsTr("Approved")
                case "executing": return qsTr("Running the approved action…")
                case "completed": return qsTr("Completed")
                case "denied": return qsTr("Denied")
                case "expired": return qsTr("Expired")
                case "cancelled": return qsTr("Cancelled")
                case "failed": return card.ask.actionError ? qsTr("Failed — %1").arg(card.ask.actionError) : qsTr("Failed")
                default: return qsTr("No longer pending")
                }
            }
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
            Btn { small: true; variant: "ghost"; visible: (card.c.safer || []).length > 0; text: (card.c.safer || [])[0] || ""
                  onClicked: bridge.decideApproval(card.ask.id, "deny", "Do the safer option instead: " + card.c.safer[0]) }
            Btn { small: true; variant: "ghost"; text: card.open ? "Less" : "Why & exact action"; onClicked: card.open = !card.open }
        }
    }
}
