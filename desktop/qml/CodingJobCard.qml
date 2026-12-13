import QtQuick
import QtQuick.Layouts
import CindroSidebar

// A CLI coding job (job.agent set: Claude Code / Codex / Cursor on the user's
// laptop, docs/CODING_WORKERS.md › Contract for the apps) as the prototype's
// `.cc-card`: terminal icon, title, `session · repo · laptop`, a live / laptop
// off chip, the last 3 terminal lines (`tail`) on black, and — while the CLI
// waits for an OK — "<agent> wants to: …" with Allow / Deny (jobs.respond).
// Clicking the card asks the host to open the big view; Stop asks it to cancel.
Rectangle {
    id: cc
    property var job: ({})
    property string botName: ""      // the bot this CLI job works for (JobCard passes it)
    readonly property string workerFor: botName.length ? qsTr("Worker for %1").arg(botName) : ""
    signal openRequested(string jobId)
    signal stopRequested(string jobId)

    readonly property bool active: job.active === true
    readonly property bool online: job.device_online !== false
    readonly property bool needsYou: job.state === "needs_input"
    readonly property var tail: (job.tail || []).slice(-3)
    readonly property string chipText: active ? (needsYou ? qsTr("Needs you") : online ? qsTr("live") : qsTr("laptop off"))
        : job.state === "done" ? qsTr("Done") : job.state === "failed" ? qsTr("Failed")
        : job.state === "cancelled" ? qsTr("Stopped") : (job.state || "")
    readonly property string chipKind: active ? (needsYou || !online ? "warn" : "ok")
        : job.state === "done" ? "ok" : job.state === "failed" ? "bad" : "faint"
    readonly property string subLine: [job.external_session, job.repo, job.device_name]
        .filter(function (x) { return x && String(x).length }).join(" · ")

    // terminal line colours (the prototype's .ccl.cmd / .you / .stop)
    function lineColor(l) {
        var s = String(l || "")
        return s.indexOf("$") === 0 ? "#e8a26a" : s.indexOf(">") === 0 ? "#7dd3fc"
             : s.indexOf("■") === 0 ? Tokens.red : "#c9c9ce"
    }

    implicitHeight: ccCol.implicitHeight
    radius: 14
    color: Tokens.s2
    border.width: 1
    border.color: activeFocus ? Theme.accent : ccMa.containsMouse ? Tokens.line2
                : needsYou ? Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, Tokens.tintBorder) : Tokens.line
    NeedGlow { anchors.fill: parent; active: cc.needsYou; radius: cc.radius; z: -1 }

    Accessible.role: Accessible.Button
    Accessible.name: qsTr("Open %1 %2").arg(job.agent_label || qsTr("coding session")).arg(job.title || job.external_session || "")
                     + (workerFor.length ? ", " + workerFor : "")
    Accessible.onPressAction: cc.openRequested(cc.job.id)
    activeFocusOnTab: true
    Keys.onReturnPressed: cc.openRequested(cc.job.id)
    Keys.onSpacePressed: cc.openRequested(cc.job.id)

    MouseArea {
        id: ccMa
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: cc.openRequested(cc.job.id)
    }

    ColumnLayout {
        id: ccCol
        anchors.left: parent.left
        anchors.right: parent.right
        spacing: 0

        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 11
            Layout.rightMargin: 8
            Layout.topMargin: 9
            Layout.bottomMargin: cc.tail.length > 0 || cc.job.permission ? 6 : 9
            spacing: 8
            Rectangle {
                Layout.alignment: Qt.AlignTop
                width: 24; height: 24; radius: 7
                color: "#000000"
                border.width: Tokens.light ? 1 : 0
                border.color: Tokens.line
                Icon { anchors.centerIn: parent; name: "term"; size: 13; color: "#e8a26a" }
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 1
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    // Only the title elides; "Worker for <bot>" always shows in full.
                    Text {
                        Layout.fillWidth: true
                        Layout.minimumWidth: 24
                        text: cc.job.title || cc.job.agent_label || qsTr("Coding session")
                        textFormat: Text.PlainText
                        color: cc.job.state === "cancelled" ? Tokens.mut : Tokens.fg
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                        font.weight: Font.Medium
                        elide: Text.ElideRight
                    }
                    Text {
                        objectName: "codingJobBot"
                        visible: cc.workerFor.length > 0
                        text: cc.workerFor
                        textFormat: Text.PlainText
                        color: Tokens.mut
                        font.family: Theme.fontSans
                        font.pixelSize: 12
                    }
                }
                Text {
                    Layout.fillWidth: true
                    visible: text.length > 0
                    text: cc.subLine
                    textFormat: Text.PlainText
                    color: Tokens.faint
                    font.family: Theme.fontSans
                    font.pixelSize: 11
                    elide: Text.ElideRight
                }
            }
            Chip { text: cc.chipText; kind: cc.chipKind; visible: text.length > 0; Layout.alignment: Qt.AlignTop }
            Btn {
                visible: cc.active
                Layout.alignment: Qt.AlignTop
                small: true
                variant: "ghost"
                icon: "stop"
                Accessible.name: qsTr("Stop")
                onClicked: cc.stopRequested(cc.job.id)
            }
        }

        CodingPermission {
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Layout.bottomMargin: cc.tail.length > 0 ? 8 : 10
            job: cc.job
        }

        // .ccterm: the latest 3 terminal lines, black, mono. Inset 1px inside
        // the border with rounded bottom corners (the card itself doesn't clip,
        // so the needGlow can bleed out).
        Rectangle {
            Layout.fillWidth: true
            Layout.leftMargin: 1
            Layout.rightMargin: 1
            Layout.bottomMargin: 1
            visible: cc.tail.length > 0
            implicitHeight: tailCol.implicitHeight + 16
            color: "#000000"
            radius: cc.radius - 1
            Rectangle { anchors.top: parent.top; width: parent.width; height: parent.radius; color: "#000000" }
            Rectangle { anchors.top: parent.top; width: parent.width; height: 1; color: Tokens.line }
            Column {
                id: tailCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                anchors.leftMargin: 11
                anchors.rightMargin: 11
                spacing: 1
                Repeater {
                    model: cc.tail
                    delegate: Text {
                        required property var modelData
                        width: tailCol.width
                        text: String(modelData)
                        textFormat: Text.PlainText
                        color: cc.lineColor(modelData)
                        font.family: Theme.fontMono
                        font.pixelSize: 11
                        elide: Text.ElideRight
                        maximumLineCount: 1
                    }
                }
            }
        }
    }
}
