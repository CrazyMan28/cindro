import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import "ApprovalText.js" as ApprovalText

// The trusted approval controls and the Core action outcome share one card.
Item {
    id: card
    property var ask: ({})
    property var bot: ({})
    property bool compact: true
    property bool open: false
    property bool actionable: true
    property var record: {
        const history = bridge.actionHistory
        if (!ask.id) return ({})
        return history.find(a => a.approval_id === ask.id) || bridge.cachedAction(c.action_id || "")
    }
    readonly property var c: ask.card || ({})
    readonly property bool managed: !!record.action_id
    readonly property bool canRespond: bridge.connected && actionable && !!ask.id
        && (!managed || record.status === "awaiting_approval") && !(sessionAsk && (sessionChoice.length || approvalOutcome.length))
    // Sent to the phone for a fingerprint: the card keeps its plain words and
    // says it is waiting, on every surface that hosts it.
    property bool forwardedToPhone: false
    readonly property bool waiting: canRespond && (ask.waiting === true || forwardedToPhone)
    readonly property var choices: c.choices || ["once", "deny"]
    readonly property string target: record.target_label || record.target || c.target || ""
    readonly property string reason: record.reason || c.why || ""
    readonly property string effectiveMode: record.effective_mode || c.effective_mode || ""
    readonly property string taskSummary: (record.task_scope || {}).objective || c.task_label || ""
    readonly property bool reviewerCalled: record.reviewer_called === true || c.reviewer_called === true
    readonly property var reviewerVerdict: record.reviewer_verdict || c.reviewer_verdict || ""
    readonly property string reviewerWord: typeof reviewerVerdict === "string" ? reviewerVerdict : reviewerVerdict.verdict || ""
    // What the bot wants to do, in plain words (ApprovalText.js). Device calls
    // carry internals (device ids, tool names) that only belong under Details.
    readonly property var changes: record.changes || c.detail || ({})
    readonly property bool isDevice: ApprovalText.isDeviceAction(changes)
    readonly property string wordsStatus: managed ? record.status : canRespond ? "awaiting_approval" : approvalOutcome
    readonly property string plainTitle: ApprovalText.title(changes, wordsStatus)
    readonly property string command: ApprovalText.command(changes)
    readonly property string stdin: ApprovalText.stdin(changes)
    readonly property var argumentLines: ApprovalText.lines(changes, false)
    readonly property var detailLines: ApprovalText.details(changes)
    readonly property string hiddenWarning: ApprovalText.warning(changes)
    readonly property string risk: ApprovalText.risk(changes, record.risk || c.risk || ask.risk || (managed ? "" : "medium"))
    // A device call names the bot whose permission it uses (for a job, the bot
    // that started it), not the job's worker.
    readonly property string botName: ApprovalText.botName(changes, record.bot_name || bot.name || "") || qsTr("A bot")
    readonly property string plainTarget: (isDevice || ApprovalText.isRawTarget(target)) ? "" : ApprovalText.oneLine(target)
    readonly property string proposal: ApprovalText.sanitize((record.changes || {}).text || (c.detail || {}).text || "")
    // Nothing is approved unseen: Allow waits until a long command or input was
    // opened in full and settings past the face were seen in Details, and stays
    // off when part of the command can't be shown. blockReason says why.
    property bool detailsSeen: false
    readonly property string blockReason: ApprovalText.blockReason(changes, !commandBox.cut && !stdinBox.cut, detailsSeen)
    readonly property bool ready: blockReason === ""
    onChangesChanged: detailsSeen = false
    property double now: Date.now()
    readonly property string outcome: (typeof record.error === "string" ? record.error
        : (record.error || {}).message) || record.result_summary || (!managed ? ask.actionError || "" : "")
    readonly property string approvalOutcome: ask.actionState
        || (ask.id ? bridge.approvalOutcomes[ask.id] || "" : "")
    readonly property bool problem: ["failed", "uncertain", "uncertain_execution"]
        .includes(managed ? record.status : approvalOutcome)
    readonly property color statusColor: problem ? Tokens.red
        : (managed ? record.status : approvalOutcome) === "completed" ? Tokens.green
        : canRespond ? Tokens.amber : Tokens.mut
    // A transcript ask the daemon did not announce as an approval card (an older
    // brain approval row): answer it through the session's approval.respond.
    property bool sessionAsk: false
    signal sessionAnswered(string decision)
    property string sessionChoice: ""
    function decide(choice, note) {
        if (sessionAsk) {
            const decision = choice === "deny" ? "deny" : choice === "standing" ? "always" : "allow"
            card.sessionChoice = decision
            card.sessionAnswered(decision)
            return
        }
        bridge.decideApproval(card.ask.id, choice, note || "")
    }
    property string responseMessage: ""
    property bool recoveryPin: false
    onOpenChanged: {
        if (open) detailsSeen = true
        if (open && !managed && c.action_id) bridge.inspectAction(c.action_id)
    }

    implicitHeight: col.implicitHeight + 28
    implicitWidth: 420

    function time(ms) {
        return ms ? Qt.formatDateTime(new Date(Number(ms)), "MMM d, yyyy h:mm AP") : ""
    }

    function stateLabel(state) {
        return ({
            requested: qsTr("Requested"),
            evaluating_policy: qsTr("Checking permissions"),
            awaiting_approval: qsTr("Waiting for your approval"),
            authorized: qsTr("Authorized"),
            queued: record.approval_required ? qsTr("Approved · queued for execution") : qsTr("Queued for execution"),
            executing: qsTr("Executing"),
            completed: qsTr("Completed"),
            denied: qsTr("Denied"),
            expired: qsTr("Expired"),
            canceled: qsTr("Canceled"),
            failed: qsTr("Failed"),
            uncertain: qsTr("Execution outcome uncertain"),
            uncertain_execution: qsTr("Execution outcome uncertain")
        })[state] || qsTr("Status unavailable")
    }

    function continuationLabel(mode) {
        return ({
            wait: record.status === "awaiting_approval" ? qsTr("Task suspended until this action resolves") : qsTr("Resume the task with the outcome"),
            notify: qsTr("Bot can continue · notify it of the outcome"),
            silent: qsTr("Bot can continue · save the outcome without waking it")
        })[mode] || ""
    }
    function approvalOutcomeLabel(outcome) {
        return ({
            allow: qsTr("Approved"),
            approved: qsTr("Approved"),
            executing: qsTr("Running the approved action…"),
            completed: qsTr("Completed"),
            deny: qsTr("Denied"),
            denied: qsTr("Denied"),
            expired: qsTr("Expired"),
            cancelled: qsTr("Canceled"),
            canceled: qsTr("Canceled"),
            failed: qsTr("Failed")
        })[outcome] || qsTr("Approval outcome unavailable")
    }
    function decisionLabel(source) {
        return ({
            routine: qsTr("Routine authorization"),
            allow: qsTr("Policy rule"),
            standing_grant: qsTr("Standing permission"),
            classifier: qsTr("Independent security reviewer"),
            hard_deny: qsTr("Security policy block"),
            mandatory_ask: qsTr("Required approval"),
            fail_closed: qsTr("Approval required while reviewer is unavailable"),
            mode: qsTr("Current security mode")
        })[source] || ""
    }

    Connections {
        target: bridge
        function onApprovalForwarded(id, code, message) {
            if (id !== card.ask.id) return
            card.recoveryPin = ["no_approver", "bad_pin", "locked_out"].includes(code)
            card.forwardedToPhone = code === "forwarded_to_phone"
            card.responseMessage = code === "forwarded_to_phone" ? "" : message
        }
    }

    // M4 `.need`: amber .28 border, a .07→.02 amber wash over s1, r16, and the
    // breathing needGlow while it waits for you.
    Rectangle {
        anchors.fill: parent
        radius: Tokens.radiusTile
        color: Tokens.s1
        border.color: card.problem ? Tokens.redDim : card.canRespond
            ? Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.28) : Tokens.line
        NeedGlow { active: card.canRespond && !card.compact; radius: parent.radius }
        Rectangle {
            anchors.fill: parent
            anchors.margins: 1
            radius: parent.radius - 1
            visible: card.canRespond
            gradient: Gradient {
                GradientStop { position: 0; color: Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.07) }
                GradientStop { position: 1; color: Qt.rgba(Tokens.amber.r, Tokens.amber.g, Tokens.amber.b, 0.02) }
            }
        }
    }

    Timer {
        interval: 30000; repeat: true
        running: card.visible && card.managed && card.record.status === "awaiting_approval"
        onTriggered: card.now = Date.now()
    }

    ColumnLayout {
        id: col
        anchors.fill: parent
        anchors.margins: 14
        spacing: 9

        RowLayout {
            Layout.fillWidth: true
            spacing: 12
            BotFace {
                Layout.alignment: Qt.AlignTop
                size: 34
                state: card.canRespond ? "approval" : "idle"
                bodyName: card.bot.body || "blob"
                color: card.bot.colour || "#f4f4f5"
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 3
                Text {
                    id: titleText
                    Layout.fillWidth: true
                    // Device titles come whole from the daemon and start with the bot's
                    // own name (even one called "admin"); older titles may carry the
                    // daemon's generic "admin wants to" prefix, which is dropped.
                    text: card.plainTitle || ApprovalText.oneLine(card.record.label || card.ask.question || card.c.title
                        || qsTr("Approval needed")).replace(/^admin wants to /i, "").replace(/^./, letter => letter.toUpperCase())
                    textFormat: Text.PlainText
                    color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14; font.weight: Font.DemiBold
                    wrapMode: Text.Wrap
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    Chip {
                        visible: !!card.risk
                        kind: card.risk === "high" ? "bad" : card.risk === "low" ? "ok" : "warn"
                        text: card.risk ? qsTr("%1 risk").arg(card.risk) : ""
                    }
                    Text {
                        Layout.fillWidth: true
                        // The bot is named once: not again here when the title already starts with it.
                        text: [titleText.text.startsWith(card.botName + " ") ? "" : card.botName,
                               card.time(card.record.created_at || card.ask.at)].filter(Boolean).join(" · ")
                        textFormat: Text.PlainText
                        color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                        wrapMode: Text.Wrap
                    }
                }
                // A worker's or helper's ask shown in the bot's chat: which job it is
                // for (docs/TALKER_WORKER.md › Approvals from workers). Model-written.
                Text {
                    objectName: "approvalFor"
                    Layout.fillWidth: true
                    visible: !!card.ask.jobTitle
                    text: card.ask.jobTitle ? qsTr("For %1").arg(card.ask.jobTitle) : ""
                    textFormat: Text.PlainText
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                    elide: Text.ElideRight
                    maximumLineCount: 2
                    wrapMode: Text.Wrap
                }
                Text {
                    Layout.fillWidth: true
                    text: card.managed ? card.stateLabel(card.record.status) : card.canRespond
                        ? qsTr("Waiting for your approval") : card.approvalOutcomeLabel(card.approvalOutcome)
                    textFormat: Text.PlainText
                    color: card.statusColor; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.Medium
                    wrapMode: Text.Wrap
                }
            }
        }

        Text {
            Layout.fillWidth: true
            visible: !!card.plainTarget
            text: card.plainTarget
            textFormat: Text.PlainText
            color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
        }
        Text {
            Layout.fillWidth: true
            visible: !!card.reason
            text: card.reason
            textFormat: Text.PlainText
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
        }
        // Security notices that are not already in the reason: the reviewer
        // could not be asked, or (for other approvals) the task is on hold.
        Text {
            Layout.fillWidth: true
            readonly property bool awaiting: card.managed && card.record.status === "awaiting_approval"
            text: !awaiting ? "" : [card.record.decision_source === "fail_closed" || !card.isDevice
                                        ? card.decisionLabel(card.record.decision_source) : "",
                                    card.isDevice ? "" : card.continuationLabel(card.record.continuation)]
                                   .filter(Boolean).join(" · ")
            visible: !!text
            textFormat: Text.PlainText
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
        }
        Text {
            Layout.fillWidth: true
            visible: card.reviewerCalled && !!card.reviewerWord && card.reviewerWord !== "allow"
            text: qsTr("Reviewer: %1").arg(card.reviewerWord)
            textFormat: Text.PlainText
            color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
        }
        Text {
            Layout.fillWidth: true
            visible: !!card.hiddenWarning
            text: card.hiddenWarning
            textFormat: Text.PlainText
            color: Tokens.red; font.family: Theme.fontSans; font.pixelSize: 13; font.weight: Font.DemiBold
            wrapMode: Text.Wrap
        }
        // The exact command, the thing the user is really approving, and what it reads as input.
        CommandBox {
            id: commandBox
            objectName: "approvalCommand"
            Layout.fillWidth: true
            caption: qsTr("Command")
            code: card.command
            stats: ApprovalText.commandStats(card.changes)
        }
        CommandBox {
            id: stdinBox
            objectName: "approvalStdin"
            Layout.fillWidth: true
            caption: qsTr("Input")
            code: card.stdin
            stats: ApprovalText.stdinStats(card.changes)
        }
        ColumnLayout {
            Layout.fillWidth: true
            visible: card.argumentLines.length > 0
            spacing: 2
            Repeater {
                model: card.argumentLines
                Text {
                    required property string modelData
                    Layout.fillWidth: true
                    text: modelData
                    textFormat: Text.PlainText
                    color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.WrapAnywhere
                }
            }
        }
        Text {
            Layout.fillWidth: true
            visible: !!card.taskSummary
            text: qsTr("For your job: %1").arg(card.taskSummary)
            textFormat: Text.PlainText
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
        }
        Text {
            Layout.fillWidth: true
            text: card.managed && card.record.status === "awaiting_approval" && card.record.expires_at
                ? ApprovalText.expiresIn(card.record.expires_at, card.now) : ""
            visible: !!text
            textFormat: Text.PlainText
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
        }
        Text {
            Layout.fillWidth: true
            visible: !!card.proposal
            text: card.proposal
            textFormat: Text.PlainText
            elide: Text.ElideNone
            color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
        }
        Text {
            Layout.fillWidth: true
            visible: !!card.outcome
            text: card.outcome
            textFormat: Text.PlainText
            color: card.problem ? Tokens.red : Tokens.fg
            font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
        }

        Rectangle {
            Layout.fillWidth: true
            // Ids, tool names, policy rules and raw results are for checking, not
            // for deciding: only shown when the user asks for Details.
            visible: card.open
            radius: Tokens.radiusR2
            color: Tokens.s1
            border.width: 1
            border.color: Tokens.line
            implicitHeight: technical.implicitHeight + 20
            Text {
                id: technical
                width: parent.width - 20; x: 10; y: 10
                text: [card.record.tool || card.c.what, card.record.operation,
                       card.record.target || card.c.target,
                       card.changes.tool && card.changes.environment
                            ? qsTr("Tool %1 in %2").arg(card.changes.tool).arg(card.changes.environment) : "",
                       card.effectiveMode ? [qsTr("Mode: %1").arg(card.effectiveMode === "Auto" ? qsTr("Auto-review") : card.effectiveMode),
                            card.reviewerCalled ? qsTr("Reviewer: %1").arg(card.reviewerWord || qsTr("Called")) : qsTr("Reviewer not called")]
                            .join(" · ") : "",
                       card.managed ? [card.decisionLabel(card.record.decision_source),
                            card.continuationLabel(card.record.continuation)].filter(Boolean).join(" · ") : "",
                       card.record.action_id, card.record.task_id, card.ask.id || card.record.approval_id,
                       card.c.rule ? qsTr("Rule %1").arg(card.c.rule) : "",
                       (card.c.rule_ids || []).length ? qsTr("Rules: %1").arg(card.c.rule_ids.join(", ")) : "",
                       card.c.decision_layer ? qsTr("Decision layer: %1").arg(card.c.decision_layer) : "",
                       card.c.hash ? qsTr("Hash %1").arg(card.c.hash) : "",
                       (card.c.destinations || []).join(", "),
                       card.detailLines.length ? qsTr("Arguments:") + "\n" + card.detailLines.join("\n") : "",
                       card.record.result ? JSON.stringify(card.record.result, null, 2).substring(0, 2400) : ""]
                      .filter(Boolean).join("\n")
                textFormat: Text.PlainText
                // Wrap at word boundaries; only a long id breaks mid-word.
                color: Tokens.mut; font.family: Theme.fontMono; font.pixelSize: 11; wrapMode: Text.Wrap
            }
        }

        Text {
            Layout.fillWidth: true
            visible: card.waiting || (card.canRespond && !!card.responseMessage)
            text: card.waiting ? qsTr("Waiting for your fingerprint on your phone…") : card.responseMessage
            textFormat: Text.PlainText
            color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
        }
        RowLayout {
            visible: card.canRespond && card.recoveryPin
            Layout.fillWidth: true
            CindroTextField {
                id: pin
                Layout.fillWidth: true
                placeholderText: qsTr("Recovery PIN")
                echoMode: TextInput.Password
                onAccepted: pinButton.clicked()
            }
            Btn {
                id: pinButton
                text: qsTr("Approve with PIN"); small: true
                enabledBtn: pin.text.length > 0
                onClicked: {
                    if (!enabledBtn) return
                    bridge.approveWithRecoveryPin(card.ask.id, pin.text)
                    pin.clear()
                }
            }
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Btn {
                objectName: "approvalOnce"
                visible: card.canRespond
                small: true; variant: "amber"; icon: "fingerprint"
                text: card.waiting ? qsTr("Resend to phone") : qsTr("Allow once")
                enabledBtn: card.ready
                onClicked: card.decide("once")
            }
            Btn {
                objectName: "approvalTask"
                visible: card.canRespond && !card.waiting && card.risk !== "high" && card.choices.includes("task")
                // A task grant covers this job only (and ends within a day).
                small: true; text: qsTr("Allow for this job")
                enabledBtn: card.ready
                onClicked: card.decide("task")
            }
            Btn {
                objectName: "approvalReusable"
                visible: card.canRespond && !card.waiting && card.risk !== "high" && card.choices.includes("standing")
                small: true; text: qsTr("Reusable permission…")
                enabledBtn: card.ready
                onClicked: reusablePermission.open()
            }
            Btn {
                objectName: "approvalDeny"
                visible: card.canRespond
                small: true; text: qsTr("Deny")
                onClicked: card.decide("deny")
            }
            Btn {
                visible: !card.managed && card.canRespond && !card.waiting && (card.c.safer || []).length > 0
                small: true; variant: "ghost"; text: (card.c.safer || [])[0] || ""
                onClicked: card.decide("deny", "Do the safer option instead: " + card.c.safer[0])
            }
            Btn {
                // While it waits, Deny is the way to stop it; one button for one choice.
                visible: card.record.can_cancel === true && card.record.status !== "awaiting_approval"
                small: true; variant: "danger"; text: qsTr("Cancel action")
                enabledBtn: bridge.connected
                onClicked: bridge.cancelAction(card.record.action_id)
            }
            Btn {
                objectName: "approvalDetails"
                visible: card.managed || !!card.c.what || !!card.c.detail
                small: true; variant: "ghost"; text: card.open ? qsTr("Hide details") : qsTr("Details")
                onClicked: card.open = !card.open
            }
        }
        Text {
            objectName: "approvalBlockReason"
            Layout.fillWidth: true
            visible: card.canRespond && !card.ready
            text: card.blockReason
            textFormat: Text.PlainText
            color: Tokens.amber; font.family: Theme.fontSans; font.pixelSize: 12; wrapMode: Text.Wrap
        }
        Text {
            Layout.fillWidth: true
            visible: card.canRespond && !!card.command
            text: qsTr("Allow once allows only this one command.")
            textFormat: Text.PlainText
            color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; wrapMode: Text.Wrap
        }
    }

    CindroDialog {
        id: reusablePermission
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(480, parent ? parent.width - 32 : 480)
        modal: true
        title: qsTr("Create a reusable permission?")
        contentItem: ColumnLayout {
            spacing: 14
            Text {
                Layout.fillWidth: true
                text: qsTr("Allow %1 to perform this action on %2 without asking again.")
                    .arg(card.botName)
                    .arg(card.isDevice ? ApprovalText.oneLine(card.changes.device_name || "") || qsTr("this device")
                         : card.record.target_label || card.plainTarget || qsTr("this exact resource"))
                textFormat: Text.PlainText; wrapMode: Text.Wrap
                color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14
            }
            Text {
                Layout.fillWidth: true
                text: qsTr("Applies to this action type and resource only. Hard restrictions, required consent and revocation remain effective. You can revoke it in Security & Permissions → Access.")
                textFormat: Text.PlainText; wrapMode: Text.Wrap
                color: Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 12
            }
            Text {
                Layout.fillWidth: true
                text: card.record.tool || card.c.what || ""
                textFormat: Text.PlainText; wrapMode: Text.WrapAnywhere
                color: Tokens.faint; font.family: Theme.fontMono; font.pixelSize: 11
            }
            Flow {
                Layout.fillWidth: true; spacing: 8
                Btn { text: qsTr("Cancel"); onClicked: reusablePermission.close() }
                Btn {
                    objectName: "approveReusablePermission"
                    text: qsTr("Approve reusable permission"); variant: "pri"
                    enabledBtn: card.canRespond && card.ready && !card.waiting && card.choices.includes("standing")
                    onClicked: { reusablePermission.close(); card.decide("standing") }
                }
            }
        }
    }
}
