import QtQuick
import QtQuick.Layouts
import CindroSidebar

// A CLI coding job's open permission prompt (docs/CODING_WORKERS.md › Contract
// for the apps): "<agent> wants to: <summary>" with Allow / Deny, answered with
// jobs.respond {id, allow}. Shown while job.permission is set; the buttons wait
// for the next job.changed after a reply (the prompt then disappears).
Rectangle {
    id: perm
    property var job: ({})
    readonly property var permission: job.permission || null
    readonly property bool demoJob: String(job.id || "").indexOf("demo-") === 0
    property bool sending: false
    property string error: ""
    visible: permission !== null
    implicitHeight: visible ? permCol.implicitHeight + 20 : 0
    radius: 10
    color: Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, Tokens.tintFill)
    border.width: 1
    border.color: Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, Tokens.tintBorder)
    // a new prompt (or none) re-enables the buttons
    onPermissionChanged: { sending = false; error = "" }

    function answer(allow) {
        if (!job.id || sending) return
        error = ""
        if (demoJob) return
        if (!bridge.connected) { error = qsTr("Cindro Core isn't reachable right now."); return }
        sending = true
        bridge.jobsCall("jobs.respond", { "id": job.id, "allow": allow, "_tag": "perm:" + job.id })
    }
    Connections {
        target: bridge
        function onJobsResult(method, result, error) {
            if (method !== "jobs.respond" || !result || result._tag !== "perm:" + perm.job.id) return
            if (error) { perm.sending = false; perm.error = "" + error }
        }
    }

    ColumnLayout {
        id: permCol
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        anchors.leftMargin: 10
        anchors.rightMargin: 10
        spacing: 6
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Icon { name: "shield"; size: 13; color: Tokens.amber; Layout.alignment: Qt.AlignTop }
            Text {
                Layout.fillWidth: true
                text: qsTr("%1 wants to: %2").arg(perm.job.agent_label || qsTr("The coding agent"))
                          .arg((perm.permission && perm.permission.summary) || perm.job.question || qsTr("continue"))
                textFormat: Text.PlainText
                color: Tokens.fg
                font.family: Theme.fontSans
                font.pixelSize: 12
                wrapMode: Text.Wrap
                maximumLineCount: 4
                elide: Text.ElideRight
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 6
            Text {
                Layout.fillWidth: true
                visible: text.length > 0
                text: perm.permission && perm.permission.tool ? perm.permission.tool : ""
                color: Tokens.faint
                font.family: Theme.fontMono
                font.pixelSize: 11
                elide: Text.ElideRight
            }
            Item { Layout.fillWidth: true; visible: !(perm.permission && perm.permission.tool) }
            Btn { small: true; variant: "ghost"; text: qsTr("Deny"); enabledBtn: !perm.sending; onClicked: perm.answer(false) }
            Btn { small: true; variant: "pri"; text: qsTr("Allow"); enabledBtn: !perm.sending; onClicked: perm.answer(true) }
        }
        Text {
            Layout.fillWidth: true
            visible: perm.error.length > 0
            text: perm.error
            color: Tokens.red
            font.family: Theme.fontSans
            font.pixelSize: 12
            wrapMode: Text.Wrap
        }
    }
}
