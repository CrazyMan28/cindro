import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import QtQuick.Effects
import CindroSidebar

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
    // True ONLY for live assistant messages — drives the typewriter reveal below.
    required property bool streaming

    // M4: who is talking in this chat (set by the panel from the open bot)
    property string botName: "Cindro"
    property string botBody: "blob"
    property string botColour: "#f4f4f5"

    signal allow(string approvalId)
    signal deny(string approvalId)
    signal always(string approvalId)
    // A button inside an inline widget (render_widget) fired its action map.
    signal widgetAction(var action)
    // Emitted as the typewriter reveal grows the bubble, so the panel can keep the
    // transcript pinned to the bottom while text streams in.
    signal grew()
    // Emitted ONCE, when the typewriter has revealed the whole message. The panel
    // latches the row's `streaming` model flag to false in response — otherwise a
    // recycled delegate (reuseItems + finite cacheBuffer) re-derives `shown` from a
    // still-true `streaming` flag and replays the word-by-word reveal every time the
    // completed message scrolls back into view.
    signal revealed()

    implicitHeight: loader.item ? loader.item.implicitHeight : 0

    // Longest message text handed to layout (see msgText).
    readonly property int maxMessageChars: 12000

    readonly property bool isUser: kind === "message" && role === "user"
    readonly property bool isAssistant: kind === "message" && role === "assistant"

    // ---- Typewriter reveal (live assistant messages only) ------------------
    // `shown` is the number of characters currently revealed. For a streaming
    // assistant message it animates 0 -> text.length; otherwise it's the full
    // length immediately (history, user messages, tool rows).
    property int shown: (streaming && isAssistant) ? 0 : text.length
    // Local latch: once the reveal has BEGUN on this delegate we keep animating even
    // after the model's `streaming` flag is cleared. We clear that flag on the FIRST
    // tick (not on completion), so if the row is scrolled off-screen and its delegate
    // recycled/recreated mid-reveal, it re-renders as complete instead of restarting
    // the typewriter from zero (Cursor review: "mid-stream scroll restarts reveal").
    property bool revealing: false
    readonly property string displayText:
        ((streaming || revealing) && isAssistant) ? text.substring(0, shown) : text

    Timer {
        id: typer
        // ~3 chars per tick at 12ms ≈ 250 chars/s — smooth but not sluggish.
        interval: 12
        repeat: true
        running: (del.streaming || del.revealing) && del.isAssistant && del.shown < del.text.length
        onTriggered: {
            // First tick of a fresh reveal → latch locally and clear the MODEL's
            // streaming flag now, so any later recycle of this row shows the full
            // text rather than replaying (completed OR interrupted mid-reveal).
            if (!del.revealing) {
                // Break the `shown` binding (it depends on `streaming`) BEFORE
                // clearing the model flag. Otherwise `revealed()` flips `streaming`
                // to false, the binding re-evaluates to text.length, and the
                // reveal snaps to full on its first tick -- no animation at all.
                del.shown = del.shown
                del.revealing = true
                del.revealed()
            }
            del.shown = Math.min(del.text.length, del.shown + 3)
            del.grew()
        }
    }

    // reuseItems: a pooled delegate keeps the PREVIOUS row's transient reveal state
    // (the Timer breaks the `shown` binding by assigning it; `revealing` latches). Re-
    // derive both from the NEW row's model data on reuse: a row whose `streaming` flag
    // is still set starts its reveal; any row whose flag was already cleared renders in
    // full — so scrolling a completed or mid-reveal message back never replays it.
    ListView.onReused: {
        del.revealing = false
        del.shown = (del.streaming && del.isAssistant) ? 0 : del.text.length
        del.latchIfNothingToReveal()
        // A pooled delegate may carry a finished/half-run entrance state.
        appear.stop()
        del.opacity = 1
        slide.y = 0
        if (del.animateIn) appear.start()
    }

    // A streaming assistant row with nothing to reveal (e.g. empty text) never ticks
    // the Timer above — `shown` already equals `text.length` — so its model `streaming`
    // flag would otherwise stay set forever and the row keep being treated as streaming
    // across reuse (Cursor review: "streaming flag never clears empty"). Latch it done
    // up front instead.
    function latchIfNothingToReveal() {
        if (del.streaming && del.isAssistant && del.shown >= del.text.length)
            del.revealed()
    }

    // Entrance animation -- ONLY for a row that was just appended live. A delegate
    // is also (re)created whenever the ListView scrolls or re-pins to the bottom
    // (finite cacheBuffer), and replaying the fade/slide for those made every prior
    // message slide back in and lag while the assistant was talking. The panel binds
    // this to "is the newest row, appended a moment ago"; other hosts keep the default.
    property bool animateIn: true
    transform: Translate { id: slide; y: 0 }
    Component.onCompleted: {
        if (del.animateIn) appear.start()
        del.latchIfNothingToReveal()
    }
    ParallelAnimation {
        id: appear
        // the prototype msgIn: .45s on the spring curve
        NumberAnimation { target: del; property: "opacity"; from: 0; to: 1; duration: Theme.reducedMotion ? 0 : 300; easing.type: Easing.OutCubic }
        NumberAnimation { target: slide; property: "y"; from: 12; to: 0; duration: Theme.reducedMotion ? 0 : 450
                          easing.type: Easing.BezierSpline; easing.bezierCurve: [0.34, 1.56, 0.64, 1, 1, 1] }
    }

    Loader {
        id: loader
        width: parent.width
        sourceComponent: {
            switch (del.kind) {
            case "message":      return messageComp
            case "widget":       return widgetComp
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

    // ===== Inline widget (render_widget) ====================================
    // The model's render_widget output, drawn INLINE in the transcript via the
    // safe WidgetRenderer JSON-DSL — not floated on top of the chat. del.text is
    // the spec as a JSON STRING (a ListModel var role mangles nested children/ops
    // arrays, so we parse it back into a clean tree here); del.toolName is the
    // title; del.callId is the widget id (used for "pop out").
    Component {
        id: widgetComp
        Rectangle {
            id: wCard
            anchors.left: parent.left
            anchors.right: parent.right
            radius: Theme.radiusSm
            property bool saved: false   // ★ -> saved into the Widgets library
            readonly property var specTree: {
                try { return JSON.parse(del.text) } catch (e) { return ({}) }
            }
            implicitHeight: wCol.implicitHeight + 20
            color: Theme.surfaceDeep
            border.width: 1
            border.color: Theme.accentDim
            clip: true

            // Reveal the save / pop-out actions on hover (HoverHandler doesn't
            // swallow clicks meant for the widget itself).
            HoverHandler { id: wHover }

            // left accent seam — reads as a Jarvis-produced module
            Rectangle {
                anchors.left: parent.left; anchors.top: parent.top; anchors.bottom: parent.bottom
                anchors.margins: 1
                width: 3; radius: 1
                color: Theme.accent
                opacity: 0.7
            }

            ColumnLayout {
                id: wCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.leftMargin: 14
                anchors.rightMargin: 12
                anchors.topMargin: 10
                spacing: 8

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 7
                    Text {
                        // An ad-hoc model render is a CANVAS (the reusable, saved
                        // kind live on the Widgets tab). Save ★ promotes it to one.
                        text: "◆ CANVAS"
                        color: Theme.accent
                        opacity: 0.75
                        font.family: Theme.fontDisplay
                        font.pixelSize: 8
                        font.letterSpacing: Theme.trackMid
                    }
                    Text {
                        visible: del.toolName.length > 0
                        Layout.maximumWidth: del.width * 0.6
                        text: del.toolName
                        color: Theme.accentBright
                        font.family: Theme.fontDisplay
                        font.pixelSize: 11
                        font.weight: Font.DemiBold
                        font.letterSpacing: Theme.trackTight
                        elide: Text.ElideRight
                    }
                    Item { Layout.fillWidth: true }
                    // save ★ -> persist this canvas into the reusable Widgets tab.
                    // Revealed on hover; turns into a ✓ once saved.
                    Rectangle {
                        Layout.preferredWidth: 20; Layout.preferredHeight: 20
                        radius: Theme.radiusXs
                        visible: wHover.hovered || wCard.saved
                        color: saveMa.containsMouse ? Theme.surface : "transparent"
                        border.width: 1
                        border.color: saveMa.containsMouse ? Theme.hairline : "transparent"
                        Text {
                            anchors.centerIn: parent
                            text: wCard.saved ? "✓" : "★"
                            color: wCard.saved ? Theme.success
                                   : (saveMa.containsMouse ? Theme.amber : Theme.textMuted)
                            font.pixelSize: 12
                        }
                        MouseArea {
                            id: saveMa
                            anchors.fill: parent
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                bridge.saveWidget(
                                    del.toolName.length > 0 ? del.toolName : "Canvas widget",
                                    wCard.specTree)
                                wCard.saved = true
                            }
                        }
                    }
                    // pop out -> standalone always-on-top window hosting this widget
                    Rectangle {
                        visible: wHover.hovered
                        Layout.preferredWidth: 20; Layout.preferredHeight: 20
                        radius: Theme.radiusXs
                        color: popMa.containsMouse ? Theme.surface : "transparent"
                        border.width: 1
                        border.color: popMa.containsMouse ? Theme.hairline : "transparent"
                        Text {
                            anchors.centerIn: parent
                            text: "⧉"
                            color: popMa.containsMouse ? Theme.accentBright : Theme.textMuted
                            font.pixelSize: 12
                        }
                        MouseArea {
                            id: popMa
                            anchors.fill: parent
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: bridge.popOutWidget(del.callId, del.toolName, wCard.specTree)
                        }
                    }
                }

                // the safe DSL interpreter renders the spec tree inline
                WidgetRenderer {
                    Layout.fillWidth: true
                    node: wCard.specTree
                    onActionRequested: function(action) { del.widgetAction(action) }
                }
            }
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
                    NumberAnimation on x { from: -pill.width * 0.6; to: pill.width; duration: 1600; loops: Animation.Infinite; running: !pill.parent.done }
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
                        RotationAnimation on rotation { from: 0; to: 360; duration: 800; loops: Animation.Infinite; running: !pill.parent.done }
                    }
                    Icon {
                        visible: pill.parent.done
                        name: pill.parent.failed ? "x" : "check"
                        size: 13
                        color: pill.parent.failed ? Tokens.red : Tokens.mut
                    }
                    Text {
                        Layout.maximumWidth: pill.parent.width - 70
                        text: (pill.parent.td.l || "").length ? pill.parent.td.l : del.toolName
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
            property bool expanded: false
            implicitHeight: toolCol.implicitHeight + 16
            // the prototype .tool card
            color: Tokens.s1
            border.width: 1
            border.color: toolDone && !del.ok ? Qt.rgba(1, 0.353, 0.373, 0.3) : Tokens.line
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

                // ---- header: status + name + server + state + chevron ----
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
                    // Simple: the server's human label ("Checking your schedule").
                    // Detailed: the label plus the real tool name.
                    Text {
                        visible: (toolCard.td.l || "").length > 0
                        text: toolCard.td.l || ""
                        color: Theme.text
                        font.pixelSize: 12
                        font.weight: Font.Medium
                    }
                    Text {
                        visible: Theme.detailedChat || (toolCard.td.l || "").length === 0
                        text: del.toolName
                        color: Theme.accentBright
                        font.family: Theme.fontMono
                        font.pixelSize: (toolCard.td.l || "").length > 0 ? 10 : 12
                        font.weight: Font.Medium
                    }
                    Text {
                        visible: toolCard.server.length > 0
                        text: "· " + toolCard.server
                        color: Theme.textFaint
                        font.family: Theme.fontMono
                        font.pixelSize: 10
                    }
                    Item { Layout.fillWidth: true }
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
                    visible: Theme.detailedChat && rec !== null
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

                // ---- collapsed: a single-line preview ----
                Text {
                    visible: !toolCard.expanded
                           && (toolCard.outputText.length > 0 || toolCard.inputText.length > 0)
                    Layout.fillWidth: true
                    text: toolCard.outputText.length > 0 ? toolCard.outputText
                                                         : toolCard.inputText
                    color: Theme.textFaint
                    elide: Text.ElideRight
                    maximumLineCount: 1
                    font.family: Theme.fontMono
                    font.pixelSize: 11
                    textFormat: Text.PlainText
                }

                // ---- expanded: INPUT params + OUTPUT ----
                ColumnLayout {
                    visible: toolCard.expanded
                    Layout.fillWidth: true
                    spacing: 3
                    Text {
                        visible: toolCard.inputText.length > 0
                        text: "INPUT"
                        color: Theme.accent
                        font.pixelSize: 9; font.family: Theme.fontDisplay
                        font.letterSpacing: Theme.trackMid; font.weight: Font.DemiBold
                    }
                    Text {
                        visible: toolCard.inputText.length > 0
                        Layout.fillWidth: true
                        text: toolCard.inputText
                        color: Theme.textMuted
                        wrapMode: Text.Wrap
                        font.family: Theme.fontMono
                        font.pixelSize: 11
                        textFormat: Text.PlainText
                    }
                    Text {
                        visible: toolCard.outputText.length > 0
                        Layout.topMargin: toolCard.inputText.length > 0 ? 5 : 0
                        text: del.ok ? "OUTPUT" : "FAULT"
                        color: del.ok ? Theme.success : Theme.danger
                        font.pixelSize: 9; font.family: Theme.fontDisplay
                        font.letterSpacing: Theme.trackMid; font.weight: Font.DemiBold
                    }
                    Text {
                        visible: toolCard.outputText.length > 0
                        Layout.fillWidth: true
                        text: toolCard.outputClamped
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
            implicitHeight: thinkCol.implicitHeight + 16
            color: Theme.surfaceDeep
            border.width: 1
            border.color: thinkCard.active ? Theme.accentDim : Theme.hairlineSoft
            clip: true

            // Local per-second tick for the "Ns" label — kept OUT of the shared
            // model/ListModel (only start/end timestamps live there); only ticks
            // while the row is still active, per the freeze rule.
            property real nowMs: Date.now()
            Timer {
                interval: 1000
                repeat: true
                running: thinkCard.active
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
            readonly property string body: del.displayText.length > del.maxMessageChars
                  ? del.displayText.substring(0, del.maxMessageChars)
                    + "\n… (" + del.displayText.length + " chars — truncated for display)"
                  : del.displayText

            // ---- you ----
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
                    font.pixelSize: 14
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
                    Layout.alignment: Qt.AlignTop
                    size: 30
                    bodyName: del.botBody
                    color: del.botColour
                    state: del.streaming || del.revealing ? (del.shown > 0 ? "talking" : "thinking") : "idle"
                }
                ColumnLayout {
                    id: botCol
                    Layout.fillWidth: true
                    Layout.maximumWidth: msgRow.width * 0.86
                    spacing: 3
                    Text {
                        text: del.isAssistant ? del.botName : (del.role.length ? del.role : "note")
                        color: Tokens.mut
                        font.family: Theme.fontSans
                        font.pixelSize: 12
                    }
                    Text {
                        Layout.fillWidth: true
                        text: del.isUser ? "" : msgRow.body
                        color: Tokens.fg
                        wrapMode: Text.Wrap
                        font.family: Theme.fontSans
                        font.pixelSize: 14
                        lineHeight: 1.5
                        textFormat: Text.PlainText
                        // the streaming caret
                        Rectangle {
                            visible: del.streaming || (del.revealing && del.shown < del.text.length)
                            width: 7; height: 15; radius: 1
                            color: Tokens.fg
                            x: Math.min(parent.width - width, parent.contentWidth + 3)
                            y: parent.contentHeight - height - 2
                            SequentialAnimation on opacity {
                                loops: Animation.Infinite; running: parent.visible
                                NumberAnimation { to: 0; duration: 500 }
                                NumberAnimation { to: 1; duration: 500 }
                            }
                        }
                    }
                }
            }
        }
    }

    // ===== Tool call — HUD "module" =========================================
    Component {
        id: toolCallComp
        Rectangle {
            anchors.left: parent.left
            radius: Theme.radiusXs
            width: Math.min(parent.width, chipRow.implicitWidth + 30)
            implicitHeight: chipRow.implicitHeight + 16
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

            RowLayout {
                id: chipRow
                anchors.left: parent.left
                anchors.verticalCenter: parent.verticalCenter
                anchors.leftMargin: 14
                anchors.rightMargin: 14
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
                    text: "▸ MODULE"
                    color: Theme.accent
                    opacity: 0.7
                    font.family: Theme.fontDisplay
                    font.pixelSize: 8
                    font.letterSpacing: Theme.trackMid
                }
                Text {
                    text: del.toolName
                    color: Theme.accentBright
                    font.weight: Font.Medium
                    font.pixelSize: 12
                    font.family: Theme.fontMono
                }
                Text {
                    Layout.maximumWidth: del.width * 0.5
                    text: del.text
                    color: Theme.textFaint
                    elide: Text.ElideRight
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
            readonly property var event: JSON.parse(del.text)
            property bool connectionsOpen: false
            onEventChanged: connectionsOpen = false
            ApprovalCard {
                Layout.fillWidth: true
                visible: transcriptCard.event.card_type === "approval"
                readonly property var pending: (bridge.pendingApprovals || [])
                    .find(a => a.id === transcriptCard.event.card_id)
                actionable: !!pending
                compact: false
                ask: ({ id: transcriptCard.event.card_id, card: transcriptCard.event.card || {},
                        at: transcriptCard.event.ts || (pending && pending.at) || 0,
                        waiting: !!pending && pending.waiting })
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
                visible: transcriptCard.event.card_type === "connectors"
                text: transcriptCard.connectionsOpen ? qsTr("Close connector settings") : qsTr("Open connector settings")
                onClicked: transcriptCard.connectionsOpen = !transcriptCard.connectionsOpen
            }
            Loader {
                Layout.fillWidth: true
                active: transcriptCard.connectionsOpen
                sourceComponent: ConnectionsCard {}
            }
        }
    }

    // ===== Approval / AUTHORIZE panel ========================================
    Component {
        id: approvalComp
        Rectangle {
            anchors.left: parent.left
            anchors.right: parent.right
            radius: Theme.radius
            implicitHeight: apprCol.implicitHeight + 24
            color: Qt.rgba(1.0, 0.706, 0.329, 0.06)
            border.color: Theme.amberDim
            border.width: 1

            // pulsing amber top edge (glowing) — demands attention
            Rectangle {
                id: apprEdge
                anchors.top: parent.top
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.leftMargin: 14
                anchors.rightMargin: 14
                anchors.topMargin: 1
                height: 2; radius: 1
                color: Theme.amber
                // Only run the GPU blur layer + pulse while the app is focused — no
                // sense burning frames on a glow no one is looking at.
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
                id: apprCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.leftMargin: 14
                anchors.rightMargin: 14
                anchors.topMargin: 14
                spacing: 11

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    Text {
                        text: "⚠ AUTHORIZE REQUIRED"
                        color: Theme.amber
                        font.weight: Font.DemiBold
                        font.letterSpacing: Theme.trackMid
                        font.pixelSize: 11
                        font.family: Theme.fontDisplay
                    }
                    Item { Layout.fillWidth: true }
                    Rectangle {
                        visible: del.risk.length > 0
                        radius: 6
                        implicitWidth: riskText.implicitWidth + 14
                        implicitHeight: riskText.implicitHeight + 7
                        color: "transparent"
                        border.color: del.risk === "high" ? Theme.danger : Theme.warn
                        border.width: 1
                        Text {
                            id: riskText
                            anchors.centerIn: parent
                            text: del.risk
                            color: del.risk === "high" ? Theme.danger : Theme.warn
                            font.pixelSize: 10
                            font.letterSpacing: 0.8
                            font.family: Theme.fontSans
                            font.weight: Font.Medium
                        }
                    }
                }

                Text {
                    Layout.fillWidth: true
                    text: del.text
                    color: Theme.text
                    wrapMode: Text.Wrap
                    font.pixelSize: 13
                    font.family: Theme.fontSans
                    lineHeight: 1.4
                    textFormat: Text.PlainText
                }

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    ApprovalButton {
                        label: "Authorize"; primary: true
                        onClicked: del.allow(del.approvalId)
                    }
                    // E10.06: this app forwards Authorize to the phone.
                    Text {
                        id: fwdNote
                        visible: text.length > 0
                        text: ""
                        color: Theme.textMuted
                        font.pixelSize: 11
                        font.family: Theme.fontSans
                        Connections {
                            target: bridge
                            function onApprovalForwarded(approvalId, code, message) {
                                if (approvalId === del.approvalId)
                                    fwdNote.text = code === "forwarded_to_phone"
                                                   ? "📱 Sent to your phone — approve there" : ("🔑 " + message)
                            }
                        }
                    }
                    ApprovalButton {
                        label: "Always"
                        onClicked: del.always(del.approvalId)
                    }
                    ApprovalButton {
                        label: "Deny"; danger: true
                        onClicked: del.deny(del.approvalId)
                    }
                }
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
                        Layout.fillWidth: true
                        Layout.maximumWidth: errBox.parent.width - errBox.x - 50
                        text: del.text
                        color: Tokens.red
                        wrapMode: Text.Wrap
                        font.pixelSize: 13
                        font.family: Theme.fontSans
                        lineHeight: 1.35
                        textFormat: Text.PlainText
                    }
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
