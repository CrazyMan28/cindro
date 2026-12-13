import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import QtQuick.Effects
import CindroSidebar
import "ToolWords.js" as ToolWords

// One row in the chat transcript. Renders by `kind`:
//   message (user right / accent-tinted, assistant left / surface),
//   tool_call chip, tool_result row, diff block, approval card, error.
// Colors come from the Theme singleton. Each row fades + slides in.
Item {
    id: del

    // model roles (provided by ListModel append in JarvisPanel)
    required property int index   // the view injects it once any property is required
    required property string kind
    required property string role
    required property string text
    required property string callId
    required property string toolName
    required property string approvalId
    required property string risk
    required property bool ok
    // True only while real response deltas are being received.
    required property bool streaming

    // M4: who is talking in this chat (set by the panel from the open bot)
    property string botName: "Cindro"
    property string botBody: "blob"
    property string botColour: "#f4f4f5"
    property string sessionId: ""
    property var widgetDraft: ({})
    property var widgetState: ({})
    property bool connectorOpen: false
    property bool presentationActive: visible
    signal widgetDraftEdited(var values)
    signal connectorToggled(bool open)

    // Suggested replies under this (talker) message; the panel passes them only
    // to the latest one and clears them on any send.
    property var suggestions: []
    signal suggestionPicked(string text)
    // Each visible row carries its own gap so rows hidden in Simple take no space.
    property int rowGap: 18
    // Simple mode shows messages, approvals, cards and errors only: no tool calls,
    // reasoning or diffs, and no talker asides (text written outside send_message).
    // Only the conversation applies it; activity views (Computer, Replay) opt out.
    property bool simpleProjection: true
    readonly property bool hiddenInSimple: simpleProjection && !Theme.detailedChat
        && (["tool", "tool_call", "tool_result", "thinking", "diff"].indexOf(kind) >= 0
            || (kind === "message" && risk === "aside"))

    signal allow(string approvalId)
    signal deny(string approvalId)
    signal always(string approvalId)
    // A button inside an inline widget (render_widget) fired its action map.
    signal widgetAction(var action)
    // Emitted as the typewriter reveal grows the bubble, so the panel can keep the
    // transcript pinned to the bottom while text streams in.
    signal grew()
    implicitHeight: loader.item ? loader.item.implicitHeight + rowGap : 0

    readonly property int maxMessageChars: 12000
    readonly property bool isUser: kind === "message" && role === "user"
    readonly property bool isAssistant: kind === "message" && role === "assistant"

    ListView.onReused: {
        appear.stop()
        del.opacity = 1
        slide.y = 0
        if (loader.item && loader.item.expanded !== undefined)
            loader.item.expanded = false
        if (del.animateIn && del.presentationActive) appear.start()
    }

    // Entrance animation -- ONLY for a row that was just appended live. A delegate
    // is also (re)created whenever the ListView scrolls or re-pins to the bottom
    // (finite cacheBuffer), and replaying the fade/slide for those made every prior
    // message slide back in and lag while the assistant was talking. The panel binds
    // this to "is the newest row, appended a moment ago"; other hosts keep the default.
    property bool animateIn: true
    transform: Translate { id: slide; y: 0 }
    Component.onCompleted: {
        if (del.animateIn && del.presentationActive) appear.start()
    }
    ParallelAnimation {
        id: appear
        // the prototype msgIn: .45s on the spring curve, rising 14px from .98
        NumberAnimation { target: del; property: "opacity"; from: 0; to: 1; duration: Motion.base; easing.type: Easing.OutCubic }
        NumberAnimation { target: slide; property: "y"; from: Motion.messageRise; to: 0; duration: Motion.message
                          easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring }
        NumberAnimation { target: del; property: "scale"; from: Motion.messageFrom; to: 1; duration: Motion.message
                          easing.type: Easing.BezierSpline; easing.bezierCurve: Motion.spring }
    }

    Loader {
        id: loader
        width: del.kind === "generated_widget" ? Math.min(parent.width, 560) : parent.width
        sourceComponent: {
            if (del.hiddenInSimple)
                return null
            switch (del.kind) {
            case "message":      return del.role === "teammate" ? teammateComp : messageComp
            case "widget":       return widgetComp
            case "generated_widget": return widgetComp
            case "attachment":   return attachmentComp
            case "thinking":     return thinkingComp
            // E18.09: Simple = the activity pill with the server's label;
            // Detailed = the .tool card (label + real tool, args, result, record).
            case "tool":         return Theme.detailedChat ? unifiedToolComp : actPillComp
            case "tool_call":    return toolCallComp
            case "tool_result":  return toolResultComp
            case "diff":         return diffComp
            case "approval":     return approvalComp
            case "chat_card":    return transcriptCardComp
            case "question":     return questionComp
            case "error":        return errorComp
            default:             return messageComp
            }
        }
    }

    Component {
        id: teammateComp
        Rectangle {
            anchors.left: parent.left
            anchors.right: parent.right
            radius: 12
            color: Tokens.s1
            border.color: Tokens.line
            implicitHeight: teammate.implicitHeight + 20
            ColumnLayout {
                id: teammate
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: 10
                spacing: 4
                Text {
                    Layout.fillWidth: true
                    text: del.toolName || qsTr("Teammate")
                    textFormat: Text.PlainText
                    color: Tokens.blue
                    font.family: Theme.fontSans; font.pixelSize: 12; font.weight: Font.DemiBold
                    wrapMode: Text.Wrap
                }
                Text {
                    Layout.fillWidth: true
                    text: del.text
                    textFormat: Text.PlainText
                    color: Tokens.fg
                    font.family: Theme.fontSans; font.pixelSize: 13; wrapMode: Text.Wrap
                }
                CopyButton { Layout.leftMargin: -6; text: del.text; label: qsTr("Copy message") }
            }
        }
    }

    Component {
        id: widgetComp
        ChatWidget {
            anchors.left: parent.left
            anchors.right: parent.right
            title: del.toolName
            widgetId: del.callId
            sessionId: del.sessionId
            published: del.kind === "generated_widget"
            presentationActive: del.presentationActive
            draft: del.widgetDraft
            liveValues: del.widgetState
            spec: {
                try { return JSON.parse(del.text) } catch (error) { return ({}) }
            }
            onActionRequested: function(action) { del.widgetAction(action) }
            onDraftChangedByUser: function(values) { del.widgetDraftEdited(values) }
            onImplicitHeightChanged: del.grew()
        }
    }
    Component {
        id: attachmentComp
        ChatAttachment {
            anchors.left: parent.left
            anchors.right: parent.right
            sessionId: del.sessionId
            loadPreview: del.presentationActive
            attachment: {
                try { return JSON.parse(del.text) } catch (error) { return ({}) }
            }
            onImplicitHeightChanged: del.grew()
        }
    }

    // ===== Simple: the prototype .act pill ===================================
    // run: spinner + shimmer; done: check; fail: red x. Label from the daemon's
    // ToolLabeler (td.l), never invented here; falls back to the tool name.
    Component {
        id: actPillComp
        Item {
            implicitHeight: pill.height
            anchors.left: parent.left
            anchors.right: parent.right
            property var td: {
                try { return JSON.parse(del.text) } catch (e) { return { d: true } }
            }
            readonly property bool done: td.d === true
            readonly property bool failed: done && !del.ok
            Rectangle {
                id: pill
                x: 42   // under the bot's text column (face 30 + gap 12)
                width: Math.min(parent.width - x, pillRow.implicitWidth + 22)
                height: 30
                radius: 15
                color: Tokens.s2
                border.width: 1
                border.color: parent.failed ? Qt.rgba(1, 0.353, 0.373, 0.3) : Tokens.line
                clip: true
                // shimmer while running
                Rectangle {
                    visible: !parent.parent.done && !Theme.reducedMotion
                    width: parent.width * 0.6; height: parent.height
                    gradient: Gradient {
                        orientation: Gradient.Horizontal
                        GradientStop { position: 0; color: "transparent" }
                        GradientStop { position: 0.5; color: Tokens.s3 }
                        GradientStop { position: 1; color: "transparent" }
                    }
                    NumberAnimation on x { from: -pill.width * 0.6; to: pill.width; duration: 1600; loops: Animation.Infinite; running: del.presentationActive && !Theme.reducedMotion && !pill.parent.done }
                }
                RowLayout {
                    id: pillRow
                    anchors.verticalCenter: parent.verticalCenter
                    x: 11
                    spacing: 8
                    // spinner
                    Rectangle {
                        visible: !pill.parent.done
                        width: 11; height: 11; radius: 5.5
                        color: "transparent"
                        border.width: 1.6
                        border.color: Tokens.faint
                        Rectangle { width: 5; height: 2; color: Tokens.fg; x: 5; y: 0; radius: 1 }
                        RotationAnimation on rotation { from: 0; to: 360; duration: 800; loops: Animation.Infinite; running: del.presentationActive && !Theme.reducedMotion && !pill.parent.done }
                    }
                    Icon {
                        visible: pill.parent.done
                        name: pill.parent.failed ? "x" : "check"
                        size: 13
                        color: pill.parent.failed ? Tokens.red : Tokens.mut
                    }
                    Text {
                        Layout.maximumWidth: pill.parent.width - 70
                        text: (pill.parent.td.l || "").length ? pill.parent.td.l : qsTr("Using a tool")
                        color: pill.parent.failed ? Tokens.red : Tokens.mut
                        elide: Text.ElideRight
                        font.family: Theme.fontSans
                        font.pixelSize: 13
                    }
                }
            }
        }
    }

    // ===== Unified tool card (call + result merged) =========================
    // Collapsed by default: a small working bot face while running, a check / error
    // glyph when done, the tool name + status. Click to expand the INPUT (params)
    // and OUTPUT. `del.text` is a JSON envelope {i:input, o:output, d:done, s:server}.
    Component {
        id: unifiedToolComp
        Rectangle {
            id: toolCard
            objectName: "toolCard"
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.leftMargin: 42
            radius: 12
            property var td: {
                try { return JSON.parse(del.text) }
                catch (e) { return { i: "", o: del.text, d: true, s: "" } }
            }
            readonly property bool toolDone: td.d === true
            readonly property string inputText: td.i || ""
            readonly property string outputText: td.o || ""
            // Cap the text actually handed to the Text element: Text measures the
            // WHOLE string for layout even when maximumLineCount elides it, so a
            // 50KB tool output otherwise stalls the whole chat. Bound to a few KB;
            // the full output is one tap away (the model can re-print it).
            readonly property string outputClamped: outputText.length > 4000
                ? outputText.substring(0, 4000) + "\n… (" + outputText.length + " chars, truncated)"
                : outputText
            readonly property string server: td.s || ""
            // I4: the row reads as one plain sentence ("Ran a command on yourmom
            // (PowerShell): Get-ChildItem"); the raw name and JSON sit behind the
            // expander, with hidden characters made visible (ToolWords.reveal).
            readonly property string sentence: ToolWords.describe(del.toolName, inputText, toolDone, td.l || "")
            property bool expanded: false
            activeFocusOnTab: del.presentationActive
            Accessible.role: Accessible.Button
            Accessible.name: toolCard.sentence
            Accessible.description: expanded ? qsTr("Hide tool details") : qsTr("Show tool details")
            Accessible.onPressAction: expanded = !expanded
            Keys.onReturnPressed: expanded = !expanded
            Keys.onSpacePressed: expanded = !expanded
            implicitHeight: toolCol.implicitHeight + 16
            Behavior on implicitHeight {
                NumberAnimation {
                    duration: del.presentationActive ? Theme.animatedDuration(180) : 0
                    easing.type: Easing.OutCubic
                }
            }
            // the prototype .tool card
            color: Tokens.s1
            border.width: 1
            border.color: activeFocus ? Theme.accent
                : toolDone && !del.ok ? Theme.danger : Theme.hairlineSoft
            clip: true

            MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: toolCard.expanded = !toolCard.expanded
            }

            ColumnLayout {
                id: toolCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.leftMargin: 12
                anchors.rightMargin: 12
                anchors.topMargin: 8
                spacing: 6

                // ---- header: status + sentence + state + chevron ----
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 9
                    BotFace {
                        visible: !toolCard.toolDone
                        Layout.preferredWidth: 16
                        Layout.preferredHeight: 16
                        size: 16
                        state: "working"
                    }
                    Text {
                        visible: toolCard.toolDone
                        text: del.ok ? "✓" : "✕"
                        color: del.ok ? Theme.success : Theme.danger
                        font.pixelSize: 14; font.weight: Font.Bold
                    }
                    Text {
                        objectName: "toolSentence"
                        Layout.fillWidth: true
                        text: toolCard.sentence
                        textFormat: Text.PlainText
                        elide: Text.ElideRight
                        maximumLineCount: 1
                        color: Theme.text
                        font.pixelSize: 12
                        font.weight: Font.Medium
                    }
                    Text {
                        text: !toolCard.toolDone ? "running…"
                              : (del.ok ? "done" : "failed")
                        color: !toolCard.toolDone ? Theme.accent
                               : (del.ok ? Theme.textFaint : Theme.danger)
                        font.family: Theme.fontDisplay
                        font.pixelSize: 9
                        font.letterSpacing: Theme.trackMid
                    }
                    Text {
                        text: toolCard.expanded ? "▴" : "▾"
                        color: Theme.textFaint
                        font.pixelSize: 11
                    }
                }

                // ---- Detailed: the per-tool record (E13.10) ----
                GridLayout {
                    readonly property var rec: toolCard.td.x || null
                    visible: toolCard.expanded && Theme.detailedChat && rec !== null
                    Layout.fillWidth: true
                    columns: 2
                    columnSpacing: 10
                    rowSpacing: 2
                    Repeater {
                        model: {
                            var x = toolCard.td.x || null
                            if (!x) return []
                            var pol = x.policy || {}
                            var rules = (pol.rule_ids || []).join(", ")
                            var tok = x.tokens || {}
                            return [
                                ["POLICY", (pol.decision ? pol.decision + " · " : "") + (pol.layer || "—") + (rules ? " · " + rules : "")],
                                ["ROUTE", ((x.route || {}).brain || "—") + " · " + ((x.route || {}).reason || "")],
                                ["TIME", x.duration_ms !== undefined ? (x.duration_ms + " ms") : "—"],
                                ["MODEL", (x.provider || "—") + " · " + (x.model || "default")],
                                ["TOKENS", (tok.input_tokens || 0) + " in · " + (tok.output_tokens || 0) + " out"],
                                ["EVIDENCE", (x.evidence || []).join(", ")]
                            ].reduce(function (a, r) { return a.concat(r) }, [])
                        }
                        delegate: Text {
                            required property var modelData
                            required property int index
                            text: modelData
                            color: index % 2 === 0 ? Theme.accent : Theme.textFaint
                            font.family: index % 2 === 0 ? Theme.fontDisplay : Theme.fontMono
                            font.pixelSize: index % 2 === 0 ? 8 : 10
                            font.letterSpacing: index % 2 === 0 ? Theme.trackMid : 0
                            Layout.fillWidth: index % 2 === 1
                            elide: Text.ElideRight
                        }
                    }
                }

                // ---- collapsed: a single-line, cleaned preview of the result ----
                Text {
                    objectName: "toolPreview"
                    visible: !toolCard.expanded && text.length > 0
                    Layout.fillWidth: true
                    text: ToolWords.clean(toolCard.outputText.substring(0, 2000), 300)
                    color: Theme.textFaint
                    elide: Text.ElideRight
                    maximumLineCount: 1
                    font.family: Theme.fontMono
                    font.pixelSize: 11
                    textFormat: Text.PlainText
                }

                // ---- expanded: the raw tool name, INPUT params + OUTPUT ----
                ColumnLayout {
                    objectName: "toolRaw"
                    visible: toolCard.expanded
                    Layout.fillWidth: true
                    spacing: 3
                    Text {
                        text: "TOOL"
                        color: Theme.accent
                        font.pixelSize: 9; font.family: Theme.fontDisplay
                        font.letterSpacing: Theme.trackMid; font.weight: Font.DemiBold
                    }
                    Text {
                        objectName: "toolRawName"
                        Layout.fillWidth: true
                        text: ToolWords.reveal(del.toolName) + (toolCard.server.length > 0
                              ? "  · " + ToolWords.reveal(toolCard.server) : "")
                        textFormat: Text.PlainText
                        wrapMode: Text.WrapAnywhere
                        color: Theme.accentBright
                        font.family: Theme.fontMono
                        font.pixelSize: 11
                    }
                    Text {
                        visible: toolCard.inputText.length > 0
                        Layout.topMargin: 5
                        text: "INPUT"
                        color: Theme.accent
                        font.pixelSize: 9; font.family: Theme.fontDisplay
                        font.letterSpacing: Theme.trackMid; font.weight: Font.DemiBold
                    }
                    Text {
                        objectName: "toolRawInput"
                        visible: toolCard.inputText.length > 0
                        Layout.fillWidth: true
                        text: ToolWords.reveal(toolCard.inputText.substring(0, 4000))
                        color: Theme.textMuted
                        wrapMode: Text.Wrap
                        font.family: Theme.fontMono
                        font.pixelSize: 11
                        textFormat: Text.PlainText
                    }
                    RowLayout {
                        visible: toolCard.outputText.length > 0
                        Layout.fillWidth: true
                        Layout.topMargin: 5
                        Text {
                            text: del.ok ? "OUTPUT" : "FAULT"
                            color: del.ok ? Theme.success : Theme.danger
                            font.pixelSize: 9; font.family: Theme.fontDisplay
                            font.letterSpacing: Theme.trackMid; font.weight: Font.DemiBold
                        }
                        Item { Layout.fillWidth: true }
                        CopyButton { implicitHeight: 14; text: toolCard.outputText; label: qsTr("Copy output") }
                    }
                    Text {
                        visible: toolCard.outputText.length > 0
                        Layout.fillWidth: true
                        text: ToolWords.reveal(toolCard.outputClamped)
                        color: Theme.textMuted
                        wrapMode: Text.Wrap
                        maximumLineCount: 24
                        elide: Text.ElideRight
                        font.family: Theme.fontMono
                        font.pixelSize: 11
                        lineHeight: 1.35
                        textFormat: Text.PlainText
                    }
                }
            }
        }
    }

    // ===== Thinking (reasoning) block — collapsible, ticking elapsed timer ====
    // A close structural copy of the unified tool card above. del.text is a JSON
    // envelope {t:accumulated reasoning text, s:start ms, e:end ms (0/falsy while
    // still active)} — JarvisPanel/ReplayPage append+merge chunks into ONE such
    // row per turn segment (by callId) before this ever renders; this component
    // only displays the current snapshot. Collapsed by default; click to expand.
    Component {
        id: thinkingComp
        Rectangle {
            id: thinkCard
            anchors.left: parent.left
            anchors.right: parent.right
            radius: Theme.radiusXs
            property var td: {
                try { return JSON.parse(del.text) }
                catch (e) { return { t: del.text, s: 0, e: 0 } }
            }
            // Falsy (0) `e` means the row is still accumulating live chunks.
            readonly property bool active: !td.e
            readonly property string bodyText: td.t || ""
            // Same clamp idiom as the unified tool card's outputClamped: Text
            // measures the WHOLE string for layout even when maximumLineCount
            // elides it, so a very long reasoning trace can't stall the chat.
            readonly property string bodyClamped: bodyText.length > 4000
                ? bodyText.substring(0, 4000) + "\n… (" + bodyText.length + " chars, truncated)"
                : bodyText
            property bool expanded: false
            activeFocusOnTab: del.presentationActive
            Accessible.role: Accessible.Button
            Accessible.name: thinkCard.active ? qsTr("Thinking") : qsTr("Reasoning")
            Accessible.description: expanded ? qsTr("Hide reasoning details") : qsTr("Show reasoning details")
            Accessible.onPressAction: expanded = !expanded
            Keys.onReturnPressed: expanded = !expanded
            Keys.onSpacePressed: expanded = !expanded
            implicitHeight: thinkCol.implicitHeight + 16
            Behavior on implicitHeight {
                NumberAnimation {
                    duration: del.presentationActive ? Theme.animatedDuration(180) : 0
                    easing.type: Easing.OutCubic
                }
            }
            color: Theme.surfaceDeep
            border.width: 1
            border.color: activeFocus ? Theme.accent : thinkCard.active ? Theme.accentDim : Theme.hairlineSoft
            clip: true

            // Local per-second tick for the "Ns" label — kept OUT of the shared
            // model/ListModel (only start/end timestamps live there); only ticks
            // while the row is still active, per the freeze rule.
            property real nowMs: Date.now()
            Timer {
                interval: 1000
                repeat: true
                running: del.presentationActive && thinkCard.active
                onTriggered: thinkCard.nowMs = Date.now()
            }
            readonly property int elapsedSecs: Math.max(0, Math.round(
                ((thinkCard.active ? thinkCard.nowMs : td.e) - (td.s || 0)) / 1000))

            MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: thinkCard.expanded = !thinkCard.expanded
            }

            ColumnLayout {
                id: thinkCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.leftMargin: 12
                anchors.rightMargin: 12
                anchors.topMargin: 8
                spacing: 6

                // ---- header: spinner/glyph + ticking label + chevron ----
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 9
                    BotFace {
                        visible: thinkCard.active
                        Layout.preferredWidth: 16
                        Layout.preferredHeight: 16
                        size: 16
                        state: "thinking"
                    }
                    Text {
                        visible: !thinkCard.active
                        text: "◆"
                        color: Theme.textFaint
                        font.pixelSize: 12
                    }
                    Text {
                        text: thinkCard.active
                              ? ("Thinking… " + thinkCard.elapsedSecs + "s")
                              : ("Thought for " + thinkCard.elapsedSecs + "s")
                        color: thinkCard.active ? Theme.accent : Theme.textFaint
                        font.family: Theme.fontDisplay
                        font.pixelSize: 11
                        font.letterSpacing: Theme.trackTight
                    }
                    Item { Layout.fillWidth: true }
                    Text {
                        visible: thinkCard.bodyText.length > 0
                        text: thinkCard.expanded ? "▴" : "▾"
                        color: Theme.textFaint
                        font.pixelSize: 11
                    }
                }

                // ---- expanded: the accumulated reasoning text ----
                Text {
                    visible: thinkCard.expanded && thinkCard.bodyText.length > 0
                    Layout.fillWidth: true
                    text: thinkCard.bodyClamped
                    color: Theme.textMuted
                    wrapMode: Text.Wrap
                    maximumLineCount: 40
                    elide: Text.ElideRight
                    font.family: Theme.fontMono
                    font.pixelSize: 11
                    lineHeight: 1.35
                    textFormat: Text.PlainText
                }
            }
        }
    }

    // ===== Message bubble (role-edged with glow) =============================
    Component {
        id: messageComp
        // M4 / E18.09: the prototype .msg — you on the right in a soft bubble
        // (s3, 18/18/4/18 corners, max 72%); the bot on the left with its face and
        // a "who" line, text on the page (no box). Spring-in on append (msgIn).
        Item {
            id: msgRow
            implicitHeight: del.isUser ? userBubble.implicitHeight : Math.max(botCol.implicitHeight, 30)
            anchors.left: parent.left
            anchors.right: parent.right
            readonly property string body: del.text.length > del.maxMessageChars
                  ? del.text.substring(0, del.maxMessageChars)
                    + "\n… (" + del.text.length + " chars — truncated for display)"
                  : del.text
            // Copy shows on hover (and stays reachable with Tab).
            HoverHandler { id: msgHover }
            readonly property bool showActions: (msgHover.hovered || userCopy.activeFocus || botCopy.activeFocus
                                                 || userCopy.copied || botCopy.copied) && !del.streaming

            // ---- you ----
            CopyButton {
                id: userCopy
                visible: del.isUser
                anchors.right: userBubble.left
                anchors.rightMargin: 6
                anchors.bottom: userBubble.bottom
                enabled: !del.streaming
                text: del.isUser ? del.text : ""
                label: qsTr("Copy message")
                opacity: msgRow.showActions ? 1 : 0
                Behavior on opacity { NumberAnimation { duration: Motion.fast } }
            }
            Rectangle {
                id: userBubble
                visible: del.isUser
                anchors.right: parent.right
                width: Math.min(parent.width * 0.72, userText.implicitWidth + 28)
                implicitHeight: userText.implicitHeight + 18
                color: Tokens.s3
                border.width: 1
                border.color: Tokens.line2
                topLeftRadius: 18; topRightRadius: 18; bottomLeftRadius: 18; bottomRightRadius: 4
                Text {
                    id: userText
                    x: 14; y: 9
                    width: Math.min(msgRow.width * 0.72 - 28, implicitWidth)
                    text: del.isUser ? msgRow.body : ""
                    color: Tokens.fg
                    wrapMode: Text.Wrap
                    font.family: Theme.fontSans
                    font.pixelSize: Math.round(14 * Theme.chatScale)
                    lineHeight: 1.45
                    textFormat: Text.PlainText
                }
            }

            // ---- the bot ----
            RowLayout {
                visible: !del.isUser
                anchors.left: parent.left
                anchors.right: parent.right
                spacing: 12
                BotFace {
                    visible: del.role !== "teammate"
                    Layout.alignment: Qt.AlignTop
                    size: 30
                    bodyName: del.botBody
                    color: del.botColour
                    state: del.streaming && del.presentationActive ? (del.text.length ? "talking" : "thinking") : "idle"
                }
                ColumnLayout {
                    id: botCol
                    Layout.fillWidth: true
                    Layout.maximumWidth: msgRow.width * 0.86
                    spacing: 3
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Text {
                            // E46: a message Cindro sent on its own names its source (toolName).
                            text: del.isAssistant ? (del.toolName.length ? del.botName + " · " + del.toolName : del.botName)
                                : del.role === "teammate"
                                ? (del.toolName.length ? qsTr("%1 · Teammate").arg(del.toolName) : qsTr("Teammate"))
                                : (del.role.length ? del.role : "note")
                            color: Tokens.mut
                            font.family: Theme.fontSans
                            font.pixelSize: 12
                        }
                        Item { Layout.fillWidth: true }
                        // On the name line (not under the text) so a hidden button adds
                        // no height to every message. Hidden and off while it streams.
                        CopyButton {
                            id: botCopy
                            implicitHeight: 18
                            visible: del.text.length > 0
                            enabled: !del.streaming
                            text: del.isUser ? "" : del.text
                            label: qsTr("Copy message")
                            opacity: msgRow.showActions ? 1 : 0
                            Behavior on opacity { NumberAnimation { duration: Motion.fast } }
                        }
                    }
                    ChatMarkdown {
                        Layout.fillWidth: true
                        markdown: del.isUser ? "" : del.text
                        streaming: del.streaming && del.isAssistant && del.presentationActive

                    }
                    SuggestedReplies {
                        Layout.fillWidth: true
                        Layout.topMargin: visible ? 8 : 0
                        replies: del.isAssistant ? del.suggestions : []
                        onPicked: function(text) { del.suggestionPicked(text) }
                    }
                }
            }
        }
    }

    // ===== Tool call — HUD "module" =========================================
    Component {
        id: toolCallComp
        Rectangle {
            id: callChip
            anchors.left: parent.left
            radius: Theme.radiusXs
            // I4: a plain sentence; the raw name and arguments open on click.
            property bool expanded: false
            width: expanded ? parent.width : Math.min(parent.width, chipRow.implicitWidth + 30)
            implicitHeight: chipCol.implicitHeight + 16
            color: Theme.surfaceDeep
            border.color: Theme.accentDim
            border.width: 1

            // left module tab
            Rectangle {
                anchors.left: parent.left; anchors.top: parent.top; anchors.bottom: parent.bottom
                anchors.margins: 1
                width: 3; radius: 1
                color: Theme.accent
            }

            MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: callChip.expanded = !callChip.expanded
            }
            ColumnLayout {
                id: chipCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                anchors.leftMargin: 14
                anchors.rightMargin: 14
                spacing: 4
            RowLayout {
                id: chipRow
                spacing: 9

                // small working bot face — the "Cindro is calling a tool" mark
                BotFace {
                    Layout.alignment: Qt.AlignVCenter
                    Layout.preferredWidth: 14
                    Layout.preferredHeight: 14
                    size: 14
                    state: "working"
                }
                Text {
                    objectName: "toolSentence"
                    Layout.maximumWidth: del.width - 70
                    text: ToolWords.describe(del.toolName, del.text, false, "")
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: Theme.accentBright
                    font.weight: Font.Medium
                    font.pixelSize: 12
                }
            }
            Text {
                visible: callChip.expanded
                Layout.fillWidth: true
                text: ToolWords.reveal(del.toolName) + "\n" + ToolWords.reveal(del.text.substring(0, 4000))
                textFormat: Text.PlainText
                wrapMode: Text.WrapAnywhere
                color: Theme.textFaint
                font.pixelSize: 11
                font.family: Theme.fontMono
            }
            }
        }
    }

    // ===== Tool result ========================================================
    Component {
        id: toolResultComp
        Rectangle {
            id: resCard
            anchors.left: parent.left
            anchors.right: parent.right
            radius: Theme.radiusXs
            // Collapsed by default to keep the transcript tidy; click to expand the
            // full output. A FAULT (failed) result auto-expands so errors are visible.
            property bool expanded: !del.ok
            readonly property bool clamped: del.text.length > 140 || del.text.indexOf('\n') >= 0
            implicitHeight: resCol.implicitHeight + 18
            color: Qt.rgba(0, 0, 0, 0.18)
            border.color: Theme.hairlineSoft
            border.width: 1
            clip: true

            MouseArea {
                anchors.fill: parent
                cursorShape: resCard.clamped ? Qt.PointingHandCursor : Qt.ArrowCursor
                onClicked: if (resCard.clamped) resCard.expanded = !resCard.expanded
            }

            // status edge
            Rectangle {
                width: 3
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                anchors.left: parent.left
                anchors.topMargin: 1
                anchors.bottomMargin: 1
                radius: 2
                color: del.ok ? Theme.ok : Theme.danger
                opacity: 0.8
            }
            ColumnLayout {
                id: resCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.leftMargin: 16
                anchors.rightMargin: 12
                anchors.topMargin: 9
                spacing: 3
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    Text {
                        text: del.ok ? "OUTPUT" : "FAULT"
                        color: del.ok ? Theme.success : Theme.danger
                        font.pixelSize: 9
                        font.letterSpacing: Theme.trackMid
                        font.family: Theme.fontDisplay
                        font.weight: Font.DemiBold
                        opacity: 0.9
                    }
                    Item { Layout.fillWidth: true }
                    CopyButton { implicitHeight: 14; text: del.text; label: qsTr("Copy output") }
                    Text {
                        visible: resCard.clamped
                        text: resCard.expanded ? "▴ collapse" : "▾ expand"
                        color: Theme.textFaint
                        font.pixelSize: 9
                        font.family: Theme.fontDisplay
                        font.letterSpacing: Theme.trackMid
                    }
                }
                Text {
                    Layout.fillWidth: true
                    // Cap the string fed to the layout engine (it measures the whole
                    // thing even when elided) so a giant result can't stall the chat.
                    text: del.text.length > 6000
                          ? del.text.substring(0, 6000) + "\n… (" + del.text.length + " chars, truncated)"
                          : del.text
                    color: Theme.textMuted
                    wrapMode: Text.Wrap
                    maximumLineCount: resCard.expanded ? 60 : 2
                    elide: Text.ElideRight
                    font.pixelSize: 12
                    font.family: Theme.fontMono
                    lineHeight: 1.35
                    textFormat: Text.PlainText
                }
            }
        }
    }

    // ===== Diff (reviewable per-file panel w/ Stage/Commit/Revert/PR) ========
    Component {
        id: diffComp
        DiffReviewPanel {
            path: del.toolName
            patch: del.text
        }
    }

    Component {
        id: transcriptCardComp
        ColumnLayout {
            id: transcriptCard
            width: parent ? parent.width : 0
            readonly property var event: {
                try { return JSON.parse(del.text) || ({}) } catch (error) { return ({}) }
            }
            ApprovalCard {
                Layout.fillWidth: true
                visible: transcriptCard.event.card_type === "approval"
                readonly property var pending: (bridge.pendingApprovals || [])
                    .find(a => a.id === transcriptCard.event.card_id)
                actionable: !!pending && !transcriptCard.event.action_state
                compact: false
                ask: ({ id: transcriptCard.event.card_id, card: transcriptCard.event.card || {},
                        at: transcriptCard.event.ts || (pending && pending.at) || 0,
                        waiting: !!pending && pending.waiting,
                        actionState: transcriptCard.event.action_state || "",
                        actionError: transcriptCard.event.action_error || "" })
                bot: ({ name: del.botName, body: del.botBody, colour: del.botColour })
            }
            Btn {
                visible: transcriptCard.event.card_type === "setup_review"
                text: transcriptCard.event.card && transcriptCard.event.card.name
                      ? qsTr("Review setup proposal for %1").arg(transcriptCard.event.card.name)
                      : qsTr("Review setup card")
                onClicked: Theme.onboardingReviewRequested()
            }
            Btn {
                visible: transcriptCard.event.card_type === "specialist_review"
                text: transcriptCard.event.card?.name
                    ? qsTr("Review %1’s proposal").arg(transcriptCard.event.card.name) : qsTr("Review specialist proposal")
                onClicked: Theme.specialistReviewRequested(transcriptCard.event.card_id)
            }
            Btn {
                visible: transcriptCard.event.card_type === "connectors"
                text: del.connectorOpen ? qsTr("Close connector settings") : qsTr("Open connector settings")
                onClicked: del.connectorToggled(!del.connectorOpen)
            }
            Loader {
                Layout.fillWidth: true
                Layout.preferredHeight: item ? item.implicitHeight : 0
                visible: active
                active: transcriptCard.event.card_type === "connectors" && del.connectorOpen
                sourceComponent: ConnectionsCard { requestContext: transcriptCard.event.card || {} }
            }
            // A phone call with this bot (docs/PHONE_CALLS_PLAN.md).
            Loader {
                Layout.fillWidth: true
                Layout.preferredHeight: item ? item.implicitHeight : 0
                active: transcriptCard.event.card_type === "call"
                visible: active
                sourceComponent: CallCard { call: transcriptCard.event.card || {} }
            }
            // A bot asked to set up what this Windows PC shares (Chrome, terminal):
            // a guided setup card with live status, not the whole settings panel.
            Loader {
                Layout.fillWidth: true
                Layout.preferredHeight: item ? item.implicitHeight : 0
                active: transcriptCard.event.card_type === "computer_setup"
                visible: active
                sourceComponent: ComputerSetupCard {
                    setupFocus: (transcriptCard.event.card || {}).focus || "sharing"
                    purpose: (transcriptCard.event.card || {}).purpose || ""
                }
            }
        }
    }

    // ===== Approval / AUTHORIZE panel ========================================
    // The in-chat approval row uses the shared ApprovalCard: the same look,
    // actions and outcome as Home and the transcript cards.
    Component {
        id: approvalComp
        ApprovalCard {
            anchors.left: parent.left
            anchors.right: parent.right
            compact: false
            readonly property var pending: (bridge.pendingApprovals || []).find(a => a.id === del.approvalId) || null
            // Frozen at creation: once the daemon announced this ask, resolving it
            // (which drops it from pendingApprovals) must not turn the card back
            // into a clickable session ask.
            property bool wasAnnounced: false
            Component.onCompleted: wasAnnounced = !!pending
            onPendingChanged: if (pending) wasAnnounced = true
            sessionAsk: !wasAnnounced && !pending
            actionable: sessionAsk || !!pending
            ask: ({ "id": del.approvalId, "question": del.text, "risk": del.risk, "at": 0,
                    "card": pending && pending.card ? pending.card
                          : { "risk": del.risk, "choices": ["once", "standing", "deny"] },
                    "waiting": !!(pending && pending.waiting) })
            bot: ({ name: del.botName, body: del.botBody, colour: del.botColour })
            onSessionAnswered: function(decision) {
                if (decision === "deny") del.deny(del.approvalId)
                else if (decision === "always") del.always(del.approvalId)
                else del.allow(del.approvalId)
            }
        }
    }

    // ===== Question (ask_user) — cyan card with tappable answers =============
    Component {
        id: questionComp
        Rectangle {
            id: qRoot
            anchors.left: parent.left
            anchors.right: parent.right
            radius: Theme.radius
            property bool answered: false
            property string chosen: ""
            // del.text is a JSON envelope {q, options, kind}; fall back to plain text.
            property var parsed: {
                try { return JSON.parse(del.text) }
                catch (e) { return { "q": del.text, "options": [], "kind": "" } }
            }
            // present_plan (tools_plan.py) tags its ask via ask_bus.ask(kind="plan")
            // — detect it via that explicit tag (not by string-matching the option
            // labels, which used to be duplicated here AND in JarvisPanel.qml and
            // would silently break if the labels were ever reworded — code review,
            // PR #132) so this card can (a) label itself as a plan presentation
            // rather than a generic question, and (b) give "Request Changes" richer
            // behavior below (see requestingChanges).
            property bool isPlanDecision: qRoot.parsed.kind === "plan"
            // E44.03: a SECURITY approval from the daemon registry (trust-policy
            // ask, phone permission, command scanner, install). Tap Allow/Deny
            // only — no free-text box, because typed text can never approve.
            property bool isApproval: qRoot.parsed.kind === "approval"
            // E08.09: the structured card from the daemon (same on every surface).
            property var card: qRoot.isApproval && bridge ? bridge.approvalCard(del.approvalId) : ({})
            property bool hasCard: qRoot.card && qRoot.card.what !== undefined
            // Tapping "Request Changes" used to submit that literal label as the
            // answer — present_plan then got back note:"Request Changes" with no
            // actual feedback, leaving the model nothing to act on (it would go
            // looking for a nonexistent "edit plan" tool instead). Now it opens
            // this card into a focused text-entry step instead of submitting
            // immediately, so the user is prompted to say what to change.
            property bool requestingChanges: false
            // M4 / E18.10: a structured approval renders the SHARED ApprovalCard
            // (same as Home); after a tap the forward / PIN states below take over.
            readonly property bool sharedCard: qRoot.hasCard && !qRoot.answered && qRoot.forward.length === 0
            implicitHeight: sharedCard ? sharedApproval.implicitHeight : qCol.implicitHeight + 28
            color: sharedCard ? "transparent" : Qt.rgba(0.0, 0.78, 0.92, 0.06)
            border.color: sharedCard ? "transparent" : Theme.accent
            border.width: 1
            ApprovalCard {
                id: sharedApproval
                anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                visible: qRoot.sharedCard
                compact: false
                ask: ({ "id": del.approvalId, "card": qRoot.card, "at": Date.now(),
                         "waiting": bridge.pendingApprovals.some(function (a) { return a.id === del.approvalId && a.waiting }) })
            }

            function answer(a) {
                if (qRoot.answered) return
                qRoot.answered = true
                qRoot.chosen = a
                bridge.answerQuestion(del.approvalId, a)
            }
            // E10.06: the desktop never approves by itself. "waiting" = sent to
            // the phone; "pin" = no phone has approval keys, the recovery PIN can.
            property string forward: ""      // "" | waiting | pin
            property string forwardMsg: ""
            Connections {
                target: bridge
                enabled: qRoot.isApproval
                function onApprovalForwarded(approvalId, code, message) {
                    if (approvalId !== del.approvalId) return
                    qRoot.forwardMsg = message
                    if (code === "forwarded_to_phone") qRoot.forward = "waiting"
                    else if (code === "no_approver" || code === "bad_pin" || code === "locked_out") qRoot.forward = "pin"
                    else { qRoot.forward = ""; qRoot.answered = false }
                }
            }

            // pulsing cyan top edge — demands attention like the approval card
            Rectangle {
                anchors.top: parent.top; anchors.left: parent.left; anchors.right: parent.right
                anchors.leftMargin: 14; anchors.rightMargin: 14; anchors.topMargin: 1
                height: 2; radius: 1; color: Theme.accent
                layer.enabled: Qt.application.active
                layer.effect: MultiEffect { blurEnabled: true; blur: 0.6; blurMax: 12; brightness: 0.2 }
                SequentialAnimation on opacity {
                    running: Qt.application.active
                    loops: Animation.Infinite
                    NumberAnimation { from: 1.0; to: 0.45; duration: 900; easing.type: Easing.InOutSine }
                    NumberAnimation { from: 0.45; to: 1.0; duration: 900; easing.type: Easing.InOutSine }
                }
            }

            ColumnLayout {
                id: qCol
                visible: !qRoot.sharedCard
                anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                anchors.leftMargin: 14; anchors.rightMargin: 14; anchors.topMargin: 14
                spacing: 11

                Text {
                    text: qRoot.isPlanDecision ? "📋 CINDRO PRESENTS A PLAN"
                          : (qRoot.isApproval ? "🔒 CINDRO NEEDS YOUR APPROVAL"
                                              : "❔ CINDRO IS ASKING")
                    color: Theme.accent
                    font.weight: Font.DemiBold
                    font.letterSpacing: Theme.trackMid
                    font.pixelSize: 11
                    font.family: Theme.fontDisplay
                }
                // ---- E08.09 structured approval card ----------------------------
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: qRoot.hasCard
                    spacing: 6
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8
                        Text {
                            Layout.fillWidth: true
                            text: qRoot.hasCard ? qRoot.card.title : ""
                            color: Theme.text
                            font.pixelSize: 14
                            font.weight: Font.DemiBold
                            font.family: Theme.fontSans
                            wrapMode: Text.Wrap
                        }
                        Rectangle {
                            radius: 9
                            implicitHeight: 18
                            implicitWidth: riskText.implicitWidth + 14
                            color: !qRoot.hasCard ? "transparent"
                                   : qRoot.card.risk === "high" ? Qt.rgba(1, 0.35, 0.35, 0.18)
                                   : qRoot.card.risk === "medium" ? Qt.rgba(1, 0.75, 0.2, 0.18)
                                                                  : Qt.rgba(0.3, 0.9, 0.5, 0.16)
                            Text {
                                id: riskText
                                anchors.centerIn: parent
                                text: qRoot.hasCard ? (qRoot.card.risk + " risk") : ""
                                color: Theme.text
                                font.pixelSize: 10
                                font.family: Theme.fontSans
                            }
                        }
                    }
                    Text {
                        Layout.fillWidth: true
                        text: qRoot.hasCard ? ("Why: " + qRoot.card.why) : ""
                        color: Theme.textMuted
                        wrapMode: Text.Wrap
                        font.pixelSize: 12
                        font.family: Theme.fontSans
                    }
                    Text {
                        Layout.fillWidth: true
                        text: qRoot.hasCard ? ("What: " + qRoot.card.what
                                               + (qRoot.card.target ? "  →  " + qRoot.card.target : "")) : ""
                        color: Theme.textMuted
                        wrapMode: Text.Wrap
                        font.pixelSize: 12
                        font.family: Theme.fontSans
                    }
                    Rectangle {
                        Layout.fillWidth: true
                        visible: qRoot.hasCard && qRoot.card.detail !== undefined
                        radius: Theme.radiusSm
                        color: Qt.rgba(0, 0, 0, 0.25)
                        implicitHeight: detailText.implicitHeight + 12
                        Text {
                            id: detailText
                            anchors.left: parent.left; anchors.right: parent.right
                            anchors.top: parent.top; anchors.margins: 6
                            text: qRoot.hasCard && qRoot.card.detail ? qRoot.card.detail.text : ""
                            color: Theme.text
                            wrapMode: Text.WrapAnywhere
                            font.pixelSize: 11
                            font.family: Theme.fontMono
                            maximumLineCount: 18
                            elide: Text.ElideRight
                        }
                    }
                    Text {
                        Layout.fillWidth: true
                        visible: qRoot.hasCard && qRoot.card.destinations && qRoot.card.destinations.length > 0
                        text: qRoot.hasCard && qRoot.card.destinations ? ("Goes to: " + qRoot.card.destinations.join(", ")) : ""
                        color: Theme.textMuted
                        wrapMode: Text.Wrap
                        font.pixelSize: 12
                        font.family: Theme.fontSans
                    }
                    Text {
                        Layout.fillWidth: true
                        visible: qRoot.hasCard && qRoot.card.safer && qRoot.card.safer.length > 0
                        text: qRoot.hasCard && qRoot.card.safer ? ("Safer: " + qRoot.card.safer.join(" · ")) : ""
                        color: Theme.textFaint
                        wrapMode: Text.Wrap
                        font.pixelSize: 11
                        font.family: Theme.fontSans
                    }
                    Text {
                        Layout.fillWidth: true
                        text: qRoot.hasCard ? ("action " + ("" + qRoot.card.action_hash).substring(0, 12)
                                               + " · policy rev " + qRoot.card.policy_rev) : ""
                        color: Theme.textFaint
                        font.pixelSize: 10
                        font.family: Theme.fontMono
                    }
                }
                Text {
                    Layout.fillWidth: true
                    visible: !qRoot.requestingChanges && !qRoot.hasCard
                    text: qRoot.parsed.q ? qRoot.parsed.q : del.text
                    color: Theme.text
                    wrapMode: Text.Wrap
                    font.pixelSize: 13
                    font.family: Theme.fontSans
                    lineHeight: 1.4
                    // A plan's `q` is present_plan's own "# {title}\n\n{markdown}" --
                    // render it as real Markdown (headers/bold/lists) rather than
                    // literal '#'/'**' characters. A generic ask_user question is
                    // free-form model text that was never meant as Markdown source
                    // (e.g. a literal '*' in it isn't an emphasis marker), so it
                    // stays plain to avoid misrendering.
                    textFormat: qRoot.isPlanDecision ? Text.MarkdownText : Text.PlainText
                }
                // Entered once "Request Changes" is tapped on a plan card: replaces
                // the plan text with a focused prompt for what to change, instead of
                // silently submitting "Request Changes" as the answer with nothing
                // for the model to act on.
                RowLayout {
                    Layout.fillWidth: true
                    visible: qRoot.requestingChanges
                    spacing: 6
                    Text {
                        Layout.fillWidth: true
                        text: "What should Cindro change?"
                        color: Theme.text
                        font.pixelSize: 13
                        font.weight: Font.DemiBold
                        font.family: Theme.fontSans
                    }
                    Text {
                        text: "← back"
                        color: Theme.textFaint
                        font.pixelSize: 12
                        font.family: Theme.fontSans
                        MouseArea {
                            anchors.fill: parent
                            anchors.margins: -6
                            cursorShape: Qt.PointingHandCursor
                            onClicked: qRoot.requestingChanges = false
                        }
                    }
                }
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    visible: !qRoot.answered && !qRoot.requestingChanges
                    Repeater {
                        model: qRoot.parsed.options ? qRoot.parsed.options : []
                        ApprovalButton {
                            label: modelData
                            primary: true
                            onClicked: {
                                // present_plan's fixed "Request Changes" option: don't
                                // submit the bare label as the answer (present_plan
                                // would get back note:"Request Changes" — no actual
                                // feedback to act on). Open the text field instead and
                                // focus it so the user's next Enter carries real detail.
                                if (qRoot.isPlanDecision && modelData === "Request Changes") {
                                    qRoot.requestingChanges = true
                                    customInput.forceActiveFocus()
                                } else {
                                    qRoot.answer(modelData)
                                }
                            }
                        }
                    }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: qRoot.isApproval && qRoot.forward.length > 0
                    spacing: 6
                    Text {
                        Layout.fillWidth: true
                        wrapMode: Text.Wrap
                        text: qRoot.forward === "waiting" ? "📱 Waiting for your phone — approve it there with your fingerprint."
                                                         : ("🔑 " + qRoot.forwardMsg)
                        color: Theme.text
                        font.pixelSize: 12
                        font.family: Theme.fontSans
                    }
                    RowLayout {
                        visible: qRoot.forward === "waiting"
                        spacing: 8
                        ApprovalButton { label: "Resend to phone"; onClicked: bridge.answerQuestion(del.approvalId, qRoot.chosen) }
                        ApprovalButton { label: "Deny"; onClicked: { qRoot.forward = ""; bridge.answerQuestion(del.approvalId, "Deny") } }
                    }
                    RowLayout {
                        visible: qRoot.forward === "pin"
                        spacing: 8
                        Rectangle {
                            implicitWidth: 160; implicitHeight: 32
                            radius: Theme.radiusSm
                            color: Qt.rgba(1, 1, 1, 0.05)
                            border.color: Theme.hairline; border.width: 1
                            TextInput {
                                id: recoveryPinInput
                                anchors.fill: parent; anchors.margins: 8
                                echoMode: TextInput.Password
                                color: Theme.text
                                font.family: Theme.fontMono; font.pixelSize: 14
                                inputMethodHints: Qt.ImhDigitsOnly | Qt.ImhSensitiveData
                                onAccepted: if (text.length) bridge.approveWithRecoveryPin(del.approvalId, text)
                            }
                        }
                        ApprovalButton { label: "Approve with recovery PIN"
                                         onClicked: if (recoveryPinInput.text.length) bridge.approveWithRecoveryPin(del.approvalId, recoveryPinInput.text) }
                    }
                }
                Rectangle {
                    Layout.fillWidth: true
                    visible: !qRoot.answered && !qRoot.isApproval
                    radius: Theme.radiusSm
                    color: Qt.rgba(1, 1, 1, 0.05)
                    border.color: qRoot.requestingChanges ? Theme.accent : Theme.hairline
                    border.width: 1
                    implicitHeight: 34
                    TextInput {
                        id: customInput
                        anchors.fill: parent
                        anchors.leftMargin: 10
                        anchors.rightMargin: 10
                        verticalAlignment: TextInput.AlignVCenter
                        color: Theme.text
                        font.pixelSize: 13
                        font.family: Theme.fontSans
                        clip: true
                        onAccepted: {
                            if (text.trim().length) {
                                qRoot.answer(text.trim())
                            } else if (qRoot.requestingChanges) {
                                // They pressed Enter with nothing typed: still send a
                                // clearly-flagged note (never the bare "Request
                                // Changes" label) so the model asks a follow-up
                                // instead of silently re-presenting the same plan.
                                qRoot.answer("(Request changes — no specific feedback " +
                                             "given yet; ask me what to change)")
                            }
                        }
                        Text {
                            anchors.fill: parent
                            verticalAlignment: Text.AlignVCenter
                            visible: !customInput.text.length
                            text: qRoot.requestingChanges
                                  ? "What would you like changed? Press Enter to send…"
                                  : "Type a custom answer, then Enter…"
                            color: Theme.textFaint
                            font: customInput.font
                        }
                    }
                }
                Text {
                    visible: qRoot.answered
                    text: "✓ " + qRoot.chosen
                    color: Theme.success
                    font.pixelSize: 12
                    font.family: Theme.fontSans
                }
            }
        }
    }

    // ===== Error ==============================================================
    Component {
        id: errorComp
        // E18.09: a failure reads like the prototype .act.fail — quiet, red, not a wall
        Item {
            anchors.left: parent.left
            anchors.right: parent.right
            implicitHeight: errBox.implicitHeight
            Rectangle {
                id: errBox
                x: 42
                width: Math.min(parent.width - x, errRow.implicitWidth + 24)
                implicitHeight: errRow.implicitHeight + 14
                radius: 15
                color: Tokens.s1
                border.width: 1
                border.color: Qt.rgba(1, 0.353, 0.373, 0.3)
                RowLayout {
                    id: errRow
                    x: 12; y: 7
                    width: Math.min(implicitWidth, errBox.parent.width - errBox.x - 24)
                    spacing: 8
                    Icon { Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; name: "x"; size: 13; color: Tokens.red }
                    Text {
                        id: errText
                        Layout.fillWidth: true
                        Layout.maximumWidth: errBox.parent.width - errBox.x - 50 - errCopy.width
                        text: {
                            if (Theme.detailedChat && del.text.length) return del.text
                            if (del.toolName === "connection-trust")
                                return qsTr("Cindro couldn’t verify this connection. Review the server in Settings.")
                            if (del.toolName === "connection")
                                return bridge.connected ? qsTr("Cindro had a connection problem.")
                                                        : qsTr("Cindro lost its connection.")   // the banner above says the rest
                            return qsTr("Cindro couldn’t complete this request. See Detailed for more information.")
                        }
                        color: Tokens.red
                        wrapMode: Text.Wrap
                        font.pixelSize: 13
                        font.family: Theme.fontSans
                        lineHeight: 1.35
                        textFormat: Text.PlainText
                    }
                    // Copies exactly what the row says (handy for a bug report).
                    CopyButton { id: errCopy; implicitHeight: 18; Layout.alignment: Qt.AlignTop; text: errText.text; label: qsTr("Copy error") }
                }
            }
        }
    }

    // ---- approval button (custom, no default Qt look) ----------------------
    component ApprovalButton: Item {
        id: ab
        property string label: ""
        property bool primary: false
        property bool danger: false
        signal clicked()
        Layout.fillWidth: true
        implicitHeight: 36

        Rectangle {
            anchors.fill: parent
            radius: Theme.radiusXs
            color: ab.primary
                   ? (abMa.pressed ? Qt.darker(Theme.amber, 1.15) : Theme.amber)
                   : (abMa.containsMouse ? Theme.surfaceStrong : "transparent")
            border.width: 1
            border.color: ab.primary ? Theme.amber
                          : ab.danger ? Qt.rgba(1, 0.30, 0.369, 0.45)
                          : Theme.hairlineSoft
            Behavior on color { ColorAnimation { duration: 110 } }
            scale: abMa.pressed ? 0.97 : 1.0
            Behavior on scale { NumberAnimation { duration: 80 } }

            Text {
                anchors.centerIn: parent
                text: ab.label.toUpperCase()
                font.family: Theme.fontDisplay
                font.pixelSize: 11
                font.weight: Font.DemiBold
                font.letterSpacing: Theme.trackTight
                color: ab.primary ? Theme.inkOnAccent
                       : ab.danger ? Theme.danger
                       : Theme.textMuted
            }
        }
        MouseArea {
            id: abMa
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: ab.clicked()
        }
    }
}
