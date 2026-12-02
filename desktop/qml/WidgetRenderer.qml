pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar
import "WidgetState.js" as WidgetState

// WidgetRenderer — a SAFE, recursive interpreter for the render_widget JSON DSL.
//
// `node` is a plain object (QVariantMap/QVariantList from the file bus). We render
// it declaratively per type via a Loader that picks a sub-component; container
// nodes (column/row) recurse by instantiating WidgetRenderer for each child. The
// spec is DATA — nothing here is ever eval'd as QML/JS.
//
// Supported types: column, row, text, rect, badge, image, canvas, button,
// progress, list, grid, divider, link. Unknown types render nothing; missing
// fields fall back to sane Theme defaults.
Item {
    id: root
    property var node: undefined
    property var stateSeed: ({})
    property var serverState: ({})
    property var stateContext: root
    property var edits: ({})
    property bool validationRequested: false
    property bool presentationActive: visible
    property bool localActionsOnly: false
    readonly property var bindings: node && node.bindings ? node.bindings : ({})
    readonly property var values: WidgetState.stateFor(node && node.state, stateSeed, edits)
    readonly property var effectiveValues: {
        const state = Object.assign(Object.create(null), values)
        for (const key of Object.keys(bindings))
            if (WidgetState.own(state, key))
                state[key] = WidgetState.sample(WidgetState.own(serverState, key) ? serverState[key] : null)
        return state
    }
    readonly property var errors: validationRequested ? WidgetState.validator(node, effectiveValues, 16) : ({})
    readonly property bool showing: !node || node.visibleWhen === undefined
        || Boolean(WidgetState.evaluate(node.visibleWhen, stateContext.effectiveValues, 0))
    signal stateEdited(var values)

    function evaluate(value) {
        return WidgetState.evaluate(value, stateContext.effectiveValues, 0)
    }
    function prop(key, fallback) {
        const value = node && node[key] !== undefined ? evaluate(node[key]) : null
        return value === null || value === undefined ? fallback : value
    }
    function display(value, fallback) {
        return WidgetState.display(value, stateContext.effectiveValues, stateContext.bindings, fallback,
                                   qsTr("Waiting for data"), qsTr("Invalid live binding"))
    }
    function displayProp(key, fallback) {
        return node ? display(node[key], fallback) : fallback
    }
    function canEdit(key) {
        return typeof key === "string" && WidgetState.own(stateContext.effectiveValues, key)
               && !WidgetState.own(stateContext.bindings, key)
    }
    function applyEdits(changes) {
        const next = Object.assign(Object.create(null), edits)
        for (const key of Object.keys(changes)) {
            if (!canEdit(key)) continue
            const value = WidgetState.scalar(changes[key])
            const initial = node.state[key]
            if (changes[key] === null || (value !== null && (initial === null || typeof value === typeof initial)))
                next[key] = value
        }
        edits = next
        stateEdited(WidgetState.stateFor(node && node.state, stateSeed, edits))
    }
    function localAction(action) {
        if (!action || typeof action !== "object") return false
        if (action.validate === true) {
            stateContext.validationRequested = true
            if (Object.keys(stateContext.errors).length > 0) return false
        }
        if (action.set && typeof action.set === "object") {
            const changes = Object.create(null)
            for (const key of Object.keys(action.set).slice(0, 64))
                changes[key] = evaluate(action.set[key])
            stateContext.applyEdits(changes)
        }
        return true
    }
    function wireChild(child, data) {
        child.stateContext = stateContext
        child.localActionsOnly = localActionsOnly
        child.presentationActive = Qt.binding(() => root.presentationActive && child.visible)
        child.node = data
    }

    // A `button` node was clicked. `action` is the node's plain `action` map
    // (DATA, e.g. {"send":"…"} or {"skill":"…","args":"…"}); the host (CanvasPage
    // / StandaloneWidget) maps it to bridge.sendMessage / bridge.skillInvoke. The
    // signal bubbles up through nested WidgetRenderers (grid/column/row children
    // re-emit their child's actionRequested) so a single connection at the card
    // root catches actions from any depth. NOTHING here is ever eval'd.
    signal actionRequested(var action)

    // Resolve a color string, falling back to a default when absent/empty.
    function colorOr(v, fallback) {
        return (typeof v === "string" && v.length > 0) ? v : fallback
    }
    function numOr(v, fallback) {
        return (v !== undefined && v !== null && !isNaN(Number(v))) ? Number(v) : fallback
    }
    // Coerce a spec array into a REAL JS array. Nested children/ops/rows reach a
    // child node through a `var` property (Repeater modelData → C++ QVariant) as a
    // QVariantList — array-LIKE (numeric .length, indexable) but NOT a JS Array, so
    // Array.isArray() is false and a Repeater fed it directly renders nothing. This
    // copies any array-like into a true array (and tolerates real arrays), so nested
    // containers/grids/lists/canvas-ops render at every depth, not just top level.
    function asArray(x) {
        if (Array.isArray(x))
            return x
        if (x && typeof x === "object" && typeof x.length === "number") {
            var out = []
            for (var i = 0; i < x.length; i++)
                out.push(x[i])
            return out
        }
        return []
    }

    // Horizontal alignment flag from "left"/"center"/"right" (default left).
    function hAlign(a) {
        return a === "center" ? Qt.AlignHCenter
             : a === "right"  ? Qt.AlignRight
             : Qt.AlignLeft
    }
    // Map a child node's layout hints onto a Loader inside a Grid/Column/Row:
    //   grow:true -> fillWidth; align:left|center|right -> h-align;
    //   w/h -> preferred size (so the model can size ANY child, not just rect/svg).
    // Returns nothing; mutates the loader. Called from the recursing delegates.
    function applyLayoutHints(ld, m) {
        // grow:true fills the line; a divider spans full width by default.
        ld.Layout.fillWidth = m && (m.grow === true || (root.nodeType !== "row" && m.w === undefined
            && ["divider", "column", "row", "card", "section", "form", "chart", "table", "timeline", "grid",
                "text", "heading", "markdown", "list", "progress", "checkbox", "switch",
                "slider", "input", "textarea", "select", "radio", "segmented", "date", "time",
                "tabs", "accordion", "carousel", "pager", "gauge"].includes(m.type)))
        ld.Layout.alignment = root.hAlign(m && typeof m.align === "string" ? m.align : "") | Qt.AlignTop
        if (m && m.w !== undefined && !isNaN(Number(m.w)))
            ld.Layout.preferredWidth = Number(m.w)
        if (m && m.h !== undefined && !isNaN(Number(m.h)))
            ld.Layout.preferredHeight = Number(m.h)
    }

    readonly property string nodeType:
        (node && typeof node === "object" && typeof node.type === "string") ? node.type : ""

    implicitWidth: showing ? loader.implicitWidth : 0
    implicitHeight: showing ? loader.implicitHeight : 0

    // ---- animation : the model can make any node move/breathe via node.anim ----
    // {anim:{type:"pulse"|"fade"|"spin"|"float"|"blink", duration:<ms>, loop:true}}.
    // Applied to THIS node's render transform (scale/opacity/rotation/translate) —
    // render-only, so it never disturbs layout. anim on a child animates just that
    // child; anim on the root animates the whole widget.
    readonly property var anim: (node && node.anim && typeof node.anim === "object") ? node.anim : null
    readonly property string animType: anim ? ("" + (anim.type || "")) : ""
    readonly property int animDur: Math.max(250, Math.min(6000, anim ? numOr(anim.duration, 1200) : 1200))
    readonly property bool animating: presentationActive && showing && Qt.application.active && !Theme.reducedMotion
    readonly property int animLoops: localActionsOnly || !anim || anim.loop === false ? 1 : Animation.Infinite
    onAnimatingChanged: if (!animating) {
        scale = 1
        opacity = 1
        rotation = 0
        floatT.y = 0
    }
    transformOrigin: Item.Center
    transform: Translate { id: floatT }

    SequentialAnimation on scale {
        running: root.animating && root.animType === "pulse"; loops: root.animLoops
        NumberAnimation { from: 1.0; to: 1.12; duration: root.animDur / 2; easing.type: Easing.InOutSine }
        NumberAnimation { from: 1.12; to: 1.0; duration: root.animDur / 2; easing.type: Easing.InOutSine }
    }
    SequentialAnimation on opacity {
        running: root.animating && root.animType === "fade"
        loops: root.animLoops
        NumberAnimation { from: 1; to: 0.78; duration: root.animDur / 2; easing.type: Easing.InOutSine }
        NumberAnimation { to: 1.0; duration: root.animDur / 2
                          easing.type: Easing.InOutSine }
    }
    RotationAnimation on rotation {
        running: root.animating && root.animType === "spin"; loops: root.animLoops
        from: 0; to: 360; duration: root.animDur
    }
    SequentialAnimation {
        running: root.animating && root.animType === "float"; loops: root.animLoops
        NumberAnimation { target: floatT; property: "y"; from: 0; to: -6; duration: root.animDur / 2; easing.type: Easing.InOutSine }
        NumberAnimation { target: floatT; property: "y"; from: -6; to: 0; duration: root.animDur / 2; easing.type: Easing.InOutSine }
    }

    Loader {
        id: loader
        active: root.showing
        // Pass the root's (layout-assigned) WIDTH down to the content so a node
        // STRETCHED by a parent (grow:true / the chat card's fillWidth) fills it —
        // without this, nested grid/grow cells collapsed to dots. HEIGHT stays
        // intrinsic (implicitHeight), NOT anchored to root.height: anchoring height
        // fed the grid's row-height assignment back into the cell and collapsed
        // container cells to empty bars. A node with an explicit w sizes to that.
        anchors.left: parent.left
        anchors.top: parent.top
        width: (root.node && root.node.w !== undefined) ? implicitWidth : root.width
        height: implicitHeight
        sourceComponent: {
            switch (root.nodeType) {
            case "column":
            case "card":
            case "section":
            case "form":
            case "row":     return containerComp
            case "tabs":
            case "carousel":
            case "pager":   return pagerComp
            case "accordion": return accordionComp
            case "heading":
            case "text":    return textComp
            case "markdown": return markdownComp
            case "icon":    return iconComp
            case "rect":    return rectComp
            case "badge":   return badgeComp
            case "image":   return imageComp
            case "svg":     return svgComp
            case "canvas":  return canvasComp
            case "button":  return buttonComp
            case "progress": return progressComp
            case "gauge":   return gaugeComp
            case "timeline":
            case "list":    return listComp
            case "table":   return tableComp
            case "chart":   return chartComp
            case "checkbox":
            case "switch":
            case "slider":
            case "input":
            case "textarea":
            case "select":
            case "radio":
            case "segmented":
            case "date":
            case "time":    return fieldComp
            case "grid":    return gridComp
            case "divider": return dividerComp
            case "spacer":  return spacerComp
            case "link":    return linkComp
            default:        return null   // unknown / malformed → render nothing
            }
        }
    }

    // ---- pager : a MULTI-PAGE widget (quizzes, wizards, slideshows) ---------
    // {type:"pager", pages:[<node>,…], page:0}. Shows ONE page at a time with an
    // animated slide/fade between them. Buttons inside drive navigation WITHOUT a
    // model round-trip: an action of {next:true}/{prev:true}/{goto:N} is consumed
    // by the pager; any OTHER action (send/skill) still bubbles up to the host.
    Component {
        id: pagerComp
        Item {
            id: pager
            readonly property var pages: root.asArray(root.node ? root.node.pages : null)
            readonly property int pageCount: pages ? pages.length : 0
            readonly property var labels: root.asArray(root.node ? root.node.labels : null)
            property int selected: root.numOr(root.node ? root.node.page : undefined, 0)
            readonly property int curPage: Math.max(0, Math.min(pageCount - 1, selected))
            readonly property bool dots: root.nodeType !== "tabs" && pageCount > 1 && root.node.dots !== false
            implicitWidth: root.width
            implicitHeight: pageHolder.implicitHeight + (tabs.visible ? tabs.implicitHeight + 9 : 0)
                + (dots ? 19 : 0) + (arrows.visible ? arrows.implicitHeight + 8 : 0)
            clip: true

            function navigate(a) {
                var np = curPage
                if (a.goto !== undefined) np = root.numOr(a.goto, curPage)
                else if (a.next === true) np = curPage + 1
                else if (a.prev === true) np = curPage - 1
                np = Math.max(0, Math.min(pageCount - 1, np))
                if (np !== curPage) selected = np
            }

            Flow {
                id: tabs
                visible: root.nodeType === "tabs" && pager.pageCount > 1
                width: parent.width
                spacing: 5
                Repeater {
                    model: tabs.visible ? pager.pageCount : 0
                    delegate: CindroButton {
                        id: tab
                        required property int index
                        text: String(pager.labels[index] || qsTr("Page %1").arg(index + 1))
                        Accessible.role: Accessible.PageTab
                        Accessible.selected: index === pager.curPage
                        contentItem: Text {
                            text: tab.text
                            font.family: Theme.fontSans
                            font.pixelSize: 13
                            color: tab.index === pager.curPage ? Theme.inkOnAccent : Theme.text
                            textFormat: Text.PlainText
                        }
                        background: Rectangle {
                            radius: Theme.radiusSm
                            color: tab.index === pager.curPage ? Theme.accent : Theme.surface
                            border.width: 1
                            border.color: tab.activeFocus ? Theme.accent : Theme.hairline
                        }
                        onClicked: pager.navigate({goto: index})
                    }
                }
            }

            Item {
                id: pageHolder
                y: tabs.visible ? tabs.implicitHeight + 9 : 0
                width: pager.width
                implicitHeight: pageLoader.item ? pageLoader.item.implicitHeight : 0
                height: implicitHeight
                opacity: 1
                transform: Translate { id: pageSlide; x: 0 }

                Loader {
                    id: pageLoader
                    width: pageHolder.width
                    source: Qt.resolvedUrl("WidgetRenderer.qml")
                    onLoaded: if (item) root.wireChild(item, pager.pages[pager.curPage])
                    Connections {
                        target: pageLoader.item
                        ignoreUnknownSignals: true
                        function onActionRequested(a) {
                            if (a && (a.next === true || a.prev === true || a.goto !== undefined))
                                pager.navigate(a)        // consume nav locally
                            else
                                root.actionRequested(a)  // bubble send/skill to host
                        }
                    }
                }

                // animate the new page in (slide + fade) whenever it changes
                Connections {
                    target: pager
                    function onCurPageChanged() {
                        if (pageLoader.item) pageLoader.item.node = pager.pages[pager.curPage]
                        if (root.animating) pageAnim.restart()
                    }
                    function onPagesChanged() {
                        if (pageLoader.item) pageLoader.item.node = pager.pages[pager.curPage]
                    }
                }
                ParallelAnimation {
                    id: pageAnim
                    NumberAnimation { target: pageHolder; property: "opacity"; from: 0.55; to: 1.0; duration: Theme.animatedDuration(145) }
                    NumberAnimation { target: pageSlide; property: "x"; from: 12; to: 0; duration: Theme.animatedDuration(190); easing.type: Easing.OutCubic }
                }
            }

            Row {
                id: arrows
                visible: root.nodeType === "carousel" && pager.pageCount > 1
                anchors.top: pageHolder.bottom
                anchors.topMargin: 8
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: 8
                CindroButton { text: qsTr("Previous"); enabled: pager.curPage > 0; onClicked: pager.navigate({prev: true}) }
                CindroButton { text: qsTr("Next"); enabled: pager.curPage < pager.pageCount - 1; onClicked: pager.navigate({next: true}) }
            }
            Row {
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.bottom: parent.bottom
                spacing: 5
                visible: pager.dots
                Repeater {
                    model: pager.pageCount
                    delegate: Rectangle {
                        required property int index
                        width: index === pager.curPage ? 14 : 6
                        height: 6; radius: 3
                        color: index === pager.curPage ? Theme.accent : Theme.hairline
                        Behavior on width { NumberAnimation { duration: Theme.animatedDuration(160) } }
                    }
                }
            }
        }
    }

    // ---- column / row : a STYLABLE container that recurses over children ----
    // The model controls size + look: bg (background color), radius, border
    // (+ borderW), pad (inner padding), w/h (explicit size), fill:true (take the
    // full available width). Children get per-child layout hints (grow/align/w/h)
    // via applyLayoutHints. Defaults keep the old plain look (transparent, no pad).
    Component {
        id: containerComp
        Rectangle {
            id: cont
            readonly property bool card: root.nodeType === "card"
            readonly property bool horizontal: root.nodeType === "row" && (!root.localActionsOnly || width >= 340)
            readonly property real pad: root.numOr(root.node ? root.node.pad : undefined, card ? 14 : 0)
            color: root.colorOr(root.node ? root.node.bg : "", card ? Theme.surface : "transparent")
            radius: root.numOr(root.node ? root.node.radius : undefined, card ? Theme.radiusSm : 0)
            border.width: (root.node && typeof root.node.border === "string" && root.node.border.length > 0)
                          ? root.numOr(root.node.borderW, 1) : card ? 1 : 0
            border.color: root.colorOr(root.node ? root.node.border : "", Theme.hairline)

            // Intrinsic size = content + padding (or explicit w/h). The ACTUAL width
            // follows root.width: a stretched root (grow / top-level card) makes the
            // container fill; an unstretched root is content-sized. fill:true is no
            // longer needed (containers fill their slot by default) but is harmless.
            implicitWidth: (root.node && root.node.w !== undefined)
                           ? root.numOr(root.node.w, lay.implicitWidth + pad * 2)
                           : lay.implicitWidth + pad * 2
            implicitHeight: (root.node && root.node.h !== undefined)
                            ? root.numOr(root.node.h, lay.implicitHeight + pad * 2 + titleHeight)
                            : lay.implicitHeight + pad * 2 + titleHeight

            readonly property real titleHeight: containerTitle.visible ? containerTitle.implicitHeight + 8 : 0
            Text {
                id: containerTitle
                visible: text.length > 0
                x: cont.pad; y: cont.pad
                width: Math.max(0, cont.width - cont.pad * 2)
                text: root.displayProp("title", "")
                wrapMode: Text.Wrap
                textFormat: Text.PlainText
                color: Theme.text
                font.family: Theme.fontSans
                font.pixelSize: 16
                font.weight: Font.DemiBold
            }

            GridLayout {
                id: lay
                x: cont.pad; y: cont.pad + cont.titleHeight
                width: Math.max(0, cont.width - cont.pad * 2)
                flow: cont.horizontal ? GridLayout.LeftToRight : GridLayout.TopToBottom
                rows: cont.horizontal ? 1 : -1
                columns: cont.horizontal ? -1 : 1
                rowSpacing: root.numOr(root.node.gap, 9)
                columnSpacing: root.numOr(root.node.gap, 9)
                Repeater {
                    model: root.asArray(root.node ? root.node.children : null)
                    // Recurse via a URL-sourced Loader rather than naming
                    // WidgetRenderer directly: a component cannot eagerly
                    // instantiate its own type inside a delegate (the QML
                    // compiler rejects it as "instantiated recursively"),
                    // so we defer the self-reference to runtime by URL.
                    delegate: Loader {
                        required property var modelData
                        source: Qt.resolvedUrl("WidgetRenderer.qml")
                        visible: !item || item.showing
                        onLoaded: { root.wireChild(item, modelData); root.applyLayoutHints(this, modelData) }
                        // Bubble child actions up to the card root.
                        Connections {
                            target: loaderItemContainer.item
                            ignoreUnknownSignals: true
                            function onActionRequested(a) { root.actionRequested(a) }
                        }
                        id: loaderItemContainer
                    }
                }
            }
        }
    }

    Component {
        id: markdownComp
        ChatMarkdown {
            markdown: root.displayProp("text", "")
            textSize: Math.round(root.numOr(root.node.size, 14) * Theme.chatScale)
        }
    }
    Component {
        id: iconComp
        Icon {
            name: String(root.prop("name", "spark"))
            size: Math.max(12, Math.min(64, root.numOr(root.node.size, 20)))
            color: root.colorOr(root.node.color, Theme.textMuted)
        }
    }
    Component {
        id: chartComp
        WidgetChart {
            presentationActive: root.presentationActive
            node: {
                const chart = Object.assign({}, root.node)
                chart.title = root.displayProp("title", "")
                chart.snapshot = !!root.stateContext.node.snapshot
                chart.series = root.asArray(chart.series).map(series => {
                    const source = series.values && series.values.get ? root.evaluate(series.values) : series.values
                    const values = root.asArray(source).map(value => {
                        if (value !== null && typeof value === "object" && value.x !== undefined && value.y !== undefined)
                            return {x: root.evaluate(value.x), y: root.evaluate(value.y)}
                        return root.evaluate(value)
                    })
                    return Object.assign({}, series, {values: values})
                })
                return chart
            }
        }
    }
    Component {
        id: fieldComp
        WidgetControls {
            node: Object.assign({}, root.node, {label: root.displayProp("label", "")})
            value: root.canEdit(node.bind) || WidgetState.own(root.stateContext.effectiveValues, node.bind)
                ? root.stateContext.effectiveValues[node.bind] : root.prop("value", null)
            editable: root.canEdit(node.bind)
            errorKey: root.stateContext.errors[node.bind] || ""
            onEdited: function(value) { root.stateContext.applyEdits({[node.bind]: value}) }
        }
    }

    Component {
        id: accordionComp
        ColumnLayout {
            spacing: 5
            Repeater {
                model: root.node.pages ? root.asArray(root.node.pages) : [
                    {type: "column", title: root.node.title, children: root.node.children || []}
                ]
                delegate: ColumnLayout {
                    id: disclosure
                    required property int index
                    required property var modelData
                    Layout.fillWidth: true
                    onModelDataChanged: if (content.item) content.item.node = modelData
                    property bool expanded: false
                    spacing: 0
                    CindroButton {
                        id: disclosureButton
                        Layout.fillWidth: true
                        text: String((root.node.labels || [])[disclosure.index]
                                || root.display(disclosure.modelData.title, qsTr("Section %1").arg(disclosure.index + 1)))
                        Accessible.description: disclosure.expanded ? qsTr("Expanded") : qsTr("Collapsed")
                        leftPadding: 10
                        rightPadding: 10
                        topPadding: 9
                        bottomPadding: 9
                        contentItem: RowLayout {
                            Text {
                                Layout.fillWidth: true
                                text: disclosureButton.text
                                wrapMode: Text.Wrap
                                textFormat: Text.PlainText
                                color: Theme.text
                                font.family: Theme.fontSans
                                font.weight: Font.DemiBold
                                font.pixelSize: 13
                            }
                            Icon {
                                name: "down"
                                size: 13
                                color: Theme.textMuted
                                rotation: disclosure.expanded ? 180 : 0
                                Behavior on rotation { NumberAnimation { duration: Theme.animatedDuration(160) } }
                            }
                        }
                        background: Rectangle {
                            radius: Theme.radiusSm
                            color: disclosureButton.down ? Theme.surfaceStrong : Theme.surface
                            border.width: 1
                            border.color: disclosureButton.activeFocus ? Theme.accent : Theme.hairline
                        }
                        onClicked: disclosure.expanded = !disclosure.expanded
                    }
                    Item {
                        id: reveal
                        Layout.fillWidth: true
                        Layout.preferredHeight: disclosure.expanded ? content.implicitHeight + 9 : 0
                        clip: true
                        Behavior on Layout.preferredHeight {
                            NumberAnimation { duration: Theme.animatedDuration(170); easing.type: Easing.OutCubic }
                        }
                        Loader {
                            id: content
                            width: parent.width
                            y: 9
                            active: disclosure.expanded || reveal.height > 0
                            source: Qt.resolvedUrl("WidgetRenderer.qml")
                            onLoaded: root.wireChild(item, disclosure.modelData)
                            Connections {
                                target: content.item
                                ignoreUnknownSignals: true
                                function onActionRequested(action) { root.actionRequested(action) }
                            }
                        }
                    }
                }
            }
        }
    }

    Component {
        id: tableComp
        ColumnLayout {
            id: table
            readonly property var headers: root.asArray(root.node.headers || root.node.columns)
            readonly property var records: root.asArray(root.node.rows).slice(0, 128)
            readonly property int columnCount: Math.min(8, Math.max(headers.length,
                records.length > 0 ? root.asArray(records[0]).length : 0, 1))
            spacing: 0
            Repeater {
                model: table.headers.length > 0 ? [table.headers].concat(table.records) : table.records
                delegate: Rectangle {
                    id: tableRow
                    required property int index
                    required property var modelData
                    readonly property var cells: root.asArray(modelData)
                    readonly property bool heading: index === 0 && table.headers.length > 0
                    Layout.fillWidth: true
                    implicitHeight: cellsRow.implicitHeight + 14
                    color: heading ? Theme.surfaceStrong : index % 2 === 0 ? Theme.surface : "transparent"
                    radius: Theme.radiusSm
                    RowLayout {
                        id: cellsRow
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.margins: 7
                        spacing: 8
                        Repeater {
                            model: table.columnCount
                            delegate: Text {
                                required property int index
                                Layout.fillWidth: true
                                Layout.preferredWidth: 1
                                text: root.display(tableRow.cells[index], "")
                                textFormat: Text.PlainText
                                wrapMode: Text.Wrap
                                font.family: Theme.fontSans
                                font.pixelSize: 12
                                font.weight: tableRow.heading ? Font.DemiBold : Font.Normal
                                color: tableRow.heading ? Theme.text : Theme.textMuted
                            }
                        }
                    }
                }
            }
        }
    }

    // ---- text --------------------------------------------------------------
    // Rich: color, size, bold/italic, weight (100..900), spacing (letter), line
    // (lineHeight x), align (left/center/right), mono/display font, maxLines (clamp
    // + elide). The model styles type however it wants.
    Component {
        id: textComp
        Text {
            text: root.displayProp("text", "")
            textFormat: Text.PlainText
            color: root.colorOr(root.node ? root.node.color : "", Theme.text)
            font.family: (root.node && root.node.mono === true) ? Theme.fontMono
                         : (root.node && root.node.display === true) ? Theme.fontDisplay
                         : Theme.fontSans
            font.pixelSize: root.numOr(root.node ? root.node.size : undefined, root.nodeType === "heading"
                ? Math.max(14, 24 - 2 * root.numOr(root.node.level, 2)) : 14) * (root.localActionsOnly ? Theme.chatScale : 1)
            font.italic: root.node ? root.node.italic === true : false
            // strike: a line THROUGH the text (used for done plan/TODO items).
            font.strikeout: root.node ? root.node.strike === true : false
            font.weight: (root.node && root.node.weight !== undefined && !isNaN(Number(root.node.weight)))
                         ? Number(root.node.weight)
                         : (root.node && root.node.bold === true || root.nodeType === "heading" ? Font.DemiBold : Font.Normal)
            font.letterSpacing: root.numOr(root.node ? root.node.spacing : undefined, 0)
            lineHeight: root.numOr(root.node ? root.node.line : undefined, 1.0)
            lineHeightMode: Text.ProportionalHeight
            horizontalAlignment: root.hAlign(root.node && typeof root.node.align === "string"
                                             ? root.node.align : "")
            wrapMode: Text.Wrap
            maximumLineCount: root.numOr(root.node ? root.node.maxLines : undefined, 100000)
            elide: (root.node && root.node.maxLines !== undefined) ? Text.ElideRight : Text.ElideNone
        }
    }

    // ---- rect --------------------------------------------------------------
    Component {
        id: rectComp
        Rectangle {
            implicitWidth: root.numOr(root.node ? root.node.w : undefined, 40)
            implicitHeight: root.numOr(root.node ? root.node.h : undefined, 40)
            // Stay intrinsic (don't stretch to a filled root).
            width: implicitWidth; height: implicitHeight
            radius: root.numOr(root.node ? root.node.radius : undefined, 0)
            color: root.colorOr(root.node ? root.node.color : "", Theme.accent)
        }
    }

    // ---- badge -------------------------------------------------------------
    Component {
        id: badgeComp
        Rectangle {
            implicitWidth: badgeText.implicitWidth + 18
            implicitHeight: badgeText.implicitHeight + 8
            // Stay a pill (don't stretch to a filled root).
            width: implicitWidth; height: implicitHeight
            radius: height / 2
            color: root.colorOr(root.node ? root.node.color : "", Theme.accentDim)
            border.width: 1
            border.color: Theme.hairline
            Text {
                id: badgeText
                anchors.centerIn: parent
                text: root.displayProp("text", "")
                textFormat: Text.PlainText
                color: Theme.text
                font.family: Theme.fontDisplay
                font.pixelSize: 11
                font.letterSpacing: Theme.trackTight
            }
        }
    }

    // ---- image (http/https or data: URI) -----------------------------------
    Component {
        id: imageComp
        Image {
            readonly property string rawUrl: (root.node && typeof root.node.url === "string")
                                              ? root.node.url : ""
            // SCHEME GUARD (mirrors linkComp's safe-scheme pattern): only ever
            // load data:image/, http:// or https:// — never file:/qrc:/other
            // schemes, which would let a widget read local files or probe
            // internal resources instead of just rendering a network image.
            readonly property bool safe: /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(rawUrl)
                || (!root.localActionsOnly && /^https?:\/\//.test(rawUrl))
            // implicitWidth/implicitHeight on Image are read-only (derived from
            // sourceSize), so size the box explicitly from the spec's w/h, falling
            // back to a 120px square. PreserveAspectFit letterboxes within it.
            source: safe ? rawUrl : ""
            width: root.numOr(root.node ? root.node.w : undefined, 120)
            height: root.numOr(root.node ? root.node.h : undefined, 120)
            fillMode: Image.PreserveAspectFit
            asynchronous: true
            sourceSize.width: Math.min(1200, width)
            sourceSize.height: Math.min(1200, height)
            cache: false
            Accessible.name: String(root.prop("alt", qsTr("Image")))
        }
    }

    // ---- svg : the model draws REAL vector art (a duck, chart, diagram…) ----
    // Renders raw <svg> markup via Qt's SVG image plugin. Data URI (base64) so any
    // markup survives intact. This is the "real renderer" — the model writes actual
    // SVG instead of a toy label.
    Component {
        id: svgComp
        Image {
            readonly property string svg: (root.node && typeof root.node.svg === "string")
                                          ? root.node.svg : ""
            width: root.numOr(root.node ? root.node.w : undefined, 260)
            height: root.numOr(root.node ? root.node.h : undefined, 260)
            sourceSize.width: width
            sourceSize.height: height
            fillMode: Image.PreserveAspectFit
            smooth: true
            // Keep local and network resources outside model-authored vector art.
            readonly property bool safe: svg.length > 0 && svg.length <= 32000
                && /^\s*<svg(?:\s|>)/i.test(svg)
                && !/<\s*(?:image|foreignObject|script|style|animate\w*|set)\b|<!|\son\w+\s*=|(?:xlink:)?href\s*=|url\(\s*[^#]/i.test(svg)
            source: safe ? ("data:image/svg+xml;utf8," + encodeURIComponent(svg)) : ""
        }
    }

    // ---- canvas : declarative draw ops -------------------------------------
    Component {
        id: canvasComp
        Canvas {
            id: cv
            implicitWidth: root.numOr(root.node ? root.node.w : undefined, 120)
            implicitHeight: root.numOr(root.node ? root.node.h : undefined, 120)
            width: implicitWidth
            height: implicitHeight
            onPaint: {
                var ctx = getContext("2d"); ctx.reset()
                var ops = root.asArray(root.node ? root.node.ops : null)
                for (var i = 0; i < ops.length; i++) {
                    var o = ops[i]
                    if (!o || typeof o !== "object") continue
                    var fill = root.colorOr(o.fill, "")
                    var stroke = root.colorOr(o.stroke, "")
                    ctx.beginPath()
                    switch (o.op) {
                    case "circle":
                        ctx.arc(root.numOr(o.x, 0), root.numOr(o.y, 0),
                                Math.max(0, root.numOr(o.r, 0)), 0, Math.PI * 2)
                        break
                    case "ellipse":
                        ctx.save()
                        ctx.translate(root.numOr(o.x, 0), root.numOr(o.y, 0))
                        ctx.scale(Math.max(0.0001, root.numOr(o.rx, 1)),
                                  Math.max(0.0001, root.numOr(o.ry, 1)))
                        ctx.arc(0, 0, 1, 0, Math.PI * 2)
                        ctx.restore()
                        break
                    case "rect":
                        var rr = root.numOr(o.radius, 0)
                        var rx = root.numOr(o.x, 0), ry = root.numOr(o.y, 0)
                        var rw = root.numOr(o.w, 0), rh = root.numOr(o.h, 0)
                        if (rr > 0) {
                            rr = Math.min(rr, rw / 2, rh / 2)
                            ctx.moveTo(rx + rr, ry)
                            ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rr)
                            ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rr)
                            ctx.arcTo(rx, ry + rh, rx, ry, rr)
                            ctx.arcTo(rx, ry, rx + rw, ry, rr)
                            ctx.closePath()
                        } else {
                            ctx.rect(rx, ry, rw, rh)
                        }
                        break
                    case "path":
                        var pts = root.asArray(o.points)
                        for (var p = 0; p < pts.length; p++) {
                            var pt = root.asArray(pts[p])
                            if (pt.length < 2) continue
                            if (p === 0) ctx.moveTo(root.numOr(pt[0], 0), root.numOr(pt[1], 0))
                            else ctx.lineTo(root.numOr(pt[0], 0), root.numOr(pt[1], 0))
                        }
                        if (o.close === true) ctx.closePath()
                        break
                    case "line":
                        ctx.moveTo(root.numOr(o.x1, 0), root.numOr(o.y1, 0))
                        ctx.lineTo(root.numOr(o.x2, 0), root.numOr(o.y2, 0))
                        break
                    default:
                        continue
                    }
                    if (fill.length > 0) { ctx.fillStyle = fill; ctx.fill() }
                    if (stroke.length > 0 || o.op === "line") {
                        ctx.strokeStyle = stroke.length > 0 ? stroke : Theme.accent
                        ctx.lineWidth = Math.max(0.5, root.numOr(o.width, 1.5))
                        ctx.lineCap = "round"; ctx.lineJoin = "round"
                        ctx.stroke()
                    }
                }
            }
            // Re-draw if the spec swaps under us.
            Connections {
                target: root
                function onNodeChanged() { cv.requestPaint() }
            }
        }
    }

    Component {
        id: buttonComp
        CindroButton {
            id: button
            property string feedback: ""
            readonly property color fillColor: root.colorOr(root.node ? root.node.color : "", Theme.accent)
            text: root.displayProp("text", qsTr("Continue"))
            Accessible.name: text
            Accessible.description: feedback
            font.family: Theme.fontSans
            font.pixelSize: root.numOr(root.node.size, 13)
            font.weight: Font.DemiBold
            hoverEnabled: true
            enabled: !quizPause.running
            leftPadding: 13
            rightPadding: 13
            topPadding: 9
            bottomPadding: 9
            scale: down ? 0.96 : 1
            Behavior on scale { NumberAnimation { duration: Theme.animatedDuration(110) } }
            contentItem: Text {
                text: button.feedback ? button.text + "  ·  " + button.feedback : button.text
                font: button.font
                color: button.feedback ? Theme.text : root.colorOr(root.node.textColor, Theme.inkOnAccent)
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
            }
            background: Rectangle {
                radius: root.numOr(root.node.radius, Theme.radiusSm)
                color: button.feedback ? Theme.surface
                    : button.down ? Qt.darker(button.fillColor, 1.13)
                    : button.hovered ? Qt.darker(button.fillColor, 1.06) : button.fillColor
                border.width: 1
                border.color: button.activeFocus ? Theme.violet
                    : button.feedback === qsTr("Correct") ? Theme.success
                    : button.feedback ? Theme.danger : Theme.hairline
                Behavior on color { ColorAnimation { duration: Theme.animatedDuration(130) } }
            }
            onClicked: {
                const action = root.node.action
                if (!root.localAction(action)) return
                const navigation = action.next === true || action.prev === true || action.goto !== undefined
                if (action.correct !== undefined)
                    feedback = action.correct ? qsTr("Correct") : qsTr("Try again")
                if (feedback && navigation) {
                    quizPause.action = action
                    quizPause.start()
                } else if (navigation || !root.localActionsOnly) {
                    root.actionRequested(action)
                }
            }
            Timer {
                id: quizPause
                property var action
                interval: 380
                onTriggered: root.actionRequested(action)
            }
            Connections {
                target: root
                function onNodeChanged() { quizPause.stop(); button.feedback = "" }
            }
        }
    }

    // ---- progress : determinate bar (value 0..1 or 0..100) -----------------
    Component {
        id: progressComp
        Item {
            id: progress
            readonly property var measured: root.prop("value", null)
            implicitWidth: root.numOr(root.node ? root.node.w : undefined, 180)
            implicitHeight: 8
            Accessible.role: Accessible.ProgressBar
            Accessible.name: root.displayProp("label", qsTr("Progress"))
            Accessible.description: measured === null ? root.stateContext.node.snapshot
                ? qsTr("No captured value") : qsTr("Waiting for data") : String(measured)
            Rectangle {
                id: track
                anchors.fill: parent
                radius: height / 2
                color: root.colorOr(root.node ? root.node.track : "", Theme.surface)
                border.width: 1
                border.color: Theme.hairlineSoft
            }
            Rectangle {
                height: parent.height
                radius: height / 2
                color: root.colorOr(root.node ? root.node.color : "", Theme.accent)
                // Legacy progress accepts fractions or percentages. Use an
                // explicit range for a measured series, even below 1 percent.
                width: parent.width * Math.max(0, Math.min(1, (function() {
                    if (progress.measured === null) return 0
                    const v = root.numOr(progress.measured, 0)
                    const min = root.numOr(root.node.min, 0)
                    const max = root.numOr(root.node.max, v > 1 ? 100 : 1)
                    return (v - min) / Math.max(0.0001, max - min)
                })()))
                Behavior on width {
                    NumberAnimation { duration: root.presentationActive ? Theme.animatedDuration(210) : 0; easing.type: Easing.OutCubic }
                }
            }
        }
    }

    Component {
        id: gaugeComp
        ColumnLayout {
            id: gauge
            readonly property var measured: {
                const value = root.prop("value", null)
                return typeof value === "number" && isFinite(value) ? value : null
            }
            readonly property real minimum: root.numOr(root.node.min, 0)
            readonly property real maximum: Math.max(minimum + 0.0001, root.numOr(root.node.max, 100))
            readonly property real ratio: measured === null ? 0 : Math.min(1, Math.max(0, (measured - minimum) / (maximum - minimum)))
            spacing: 8
            RowLayout {
                Layout.fillWidth: true
                Text {
                    Layout.fillWidth: true
                    text: root.displayProp("label", "")
                    textFormat: Text.PlainText
                    color: Theme.textMuted
                    font.family: Theme.fontSans
                    font.pixelSize: 13
                    wrapMode: Text.Wrap
                }
                Text {
                    text: gauge.measured === null ? root.stateContext.node.snapshot
                          ? qsTr("No captured value") : qsTr("Waiting for data") : String(gauge.measured)
                          + (root.node.unit === "%" ? "%" : root.node.unit ? " " + root.node.unit : "")
                    textFormat: Text.PlainText
                    color: Theme.text
                    font.family: gauge.measured === null ? Theme.fontSans : Theme.fontMono
                    font.pixelSize: (gauge.measured === null ? 12 : 16) * (root.localActionsOnly ? Theme.chatScale : 1)
                    font.weight: Font.DemiBold
                }
            }
            Rectangle {
                Layout.fillWidth: true
                Layout.preferredHeight: 7
                Accessible.role: Accessible.ProgressBar
                Accessible.name: root.displayProp("label", qsTr("Value"))
                Accessible.description: gauge.measured === null ? root.stateContext.node.snapshot
                    ? qsTr("No captured value") : qsTr("Waiting for data") : String(gauge.measured)
                radius: 4
                color: Theme.surfaceStrong
                Rectangle {
                    width: parent.width * gauge.ratio
                    height: parent.height
                    radius: parent.radius
                    color: root.colorOr(root.node.color, Theme.accent)
                    Behavior on width {
                        NumberAnimation { duration: root.presentationActive ? Theme.animatedDuration(210) : 0; easing.type: Easing.OutCubic }
                    }
                }
            }
        }
    }

    // ---- list : rows of {text, sub?, badge?, color?} -----------------------
    Component {
        id: listComp
        ColumnLayout {
            id: list
            readonly property bool timeline: root.nodeType === "timeline"
            readonly property var rows: root.asArray(root.node ? root.node.rows : null)
            spacing: root.numOr(root.node ? root.node.gap : undefined, list.timeline ? 7 : 6)
            Repeater {
                model: list.rows
                delegate: RowLayout {
                    id: rowItem
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    spacing: 10
                    Item {
                        Layout.preferredWidth: list.timeline ? 14 : 3
                        Layout.fillHeight: true
                        Layout.minimumHeight: rowCol.implicitHeight
                        Rectangle {
                            width: list.timeline ? 1 : parent.width
                            anchors.horizontalCenter: parent.horizontalCenter
                            y: list.timeline && rowItem.index === 0 ? 9 : 0
                            height: list.timeline && rowItem.index === list.rows.length - 1
                                ? 9 : parent.height - y + (list.timeline ? list.spacing : 0)
                            radius: width / 2
                            color: list.timeline ? Theme.hairline
                                : root.colorOr(rowItem.modelData ? rowItem.modelData.color : "", Theme.accent)
                        }
                        Rectangle {
                            visible: list.timeline
                            width: 9; height: 9; radius: 4.5
                            y: 4
                            anchors.horizontalCenter: parent.horizontalCenter
                            color: Theme.surface
                            border.width: 2
                            border.color: root.colorOr(rowItem.modelData ? rowItem.modelData.color : "", Theme.accent)
                        }
                    }
                    ColumnLayout {
                        id: rowCol
                        spacing: 1
                        Layout.fillWidth: true
                        Text {
                            text: root.display(rowItem.modelData && rowItem.modelData.text, "")
                            color: Theme.text
                            textFormat: Text.PlainText
                            font.family: Theme.fontSans
                            font.pixelSize: 13
                            wrapMode: Text.WordWrap
                            Layout.fillWidth: true
                        }
                        Text {
                            visible: text.length > 0
                            text: root.display(rowItem.modelData && rowItem.modelData.sub, "")
                            color: Theme.textMuted
                            textFormat: Text.PlainText
                            font.family: Theme.fontSans
                            font.pixelSize: 11
                            wrapMode: Text.WordWrap
                            Layout.fillWidth: true
                        }
                    }
                    Rectangle {
                        visible: badgeLbl.text.length > 0
                        implicitWidth: badgeLbl.implicitWidth + 14
                        implicitHeight: badgeLbl.implicitHeight + 6
                        radius: height / 2
                        color: Theme.accentDim
                        border.width: 1
                        border.color: Theme.hairline
                        Layout.alignment: Qt.AlignVCenter
                        Text {
                            id: badgeLbl
                            anchors.centerIn: parent
                            text: root.display(rowItem.modelData && rowItem.modelData.badge, "")
                            color: Theme.text
                            textFormat: Text.PlainText
                            font.family: Theme.fontDisplay
                            font.pixelSize: 10
                            font.letterSpacing: Theme.trackTight
                        }
                    }
                }
            }
        }
    }

    // ---- grid : N-column grid of child nodes (recurses WidgetRenderer) ------
    // Same stylable shell as column/row (bg/radius/border/pad/w/h/fill) plus cols.
    Component {
        id: gridComp
        Rectangle {
            id: gcont
            readonly property real pad: root.numOr(root.node ? root.node.pad : undefined, 0)
            color: root.colorOr(root.node ? root.node.bg : "", "transparent")
            radius: root.numOr(root.node ? root.node.radius : undefined, 0)
            border.width: (root.node && typeof root.node.border === "string" && root.node.border.length > 0)
                          ? root.numOr(root.node.borderW, 1) : 0
            border.color: root.colorOr(root.node ? root.node.border : "", Theme.hairline)
            implicitWidth: (root.node && root.node.w !== undefined)
                           ? root.numOr(root.node.w, glay.implicitWidth + pad * 2)
                           : glay.implicitWidth + pad * 2
            implicitHeight: (root.node && root.node.h !== undefined)
                            ? root.numOr(root.node.h, glay.implicitHeight + pad * 2)
                            : glay.implicitHeight + pad * 2
            GridLayout {
                id: glay
                x: gcont.pad; y: gcont.pad
                width: Math.max(0, gcont.width - gcont.pad * 2)
                columns: root.localActionsOnly ? Math.max(1, Math.min(
                    root.numOr(root.node.cols, 2), Math.floor((width + columnSpacing) / (156 + columnSpacing))))
                    : Math.max(1, root.numOr(root.node.cols, 2))
                uniformCellWidths: root.localActionsOnly
                rowSpacing: root.numOr(root.node ? root.node.gap : undefined, 8)
                columnSpacing: root.numOr(root.node ? root.node.gap : undefined, 8)
                Repeater {
                    model: root.asArray(root.node ? root.node.children : null)
                    // Recurse via a URL-sourced Loader (see container note above):
                    // self-naming the type in a delegate is rejected at compile
                    // time, so defer the recursion to runtime by URL.
                    delegate: Loader {
                        required property var modelData
                        source: Qt.resolvedUrl("WidgetRenderer.qml")
                        visible: !item || item.showing
                        onLoaded: { root.wireChild(item, modelData); root.applyLayoutHints(this, modelData) }
                        Connections {
                            target: gridLoaderItem.item
                            ignoreUnknownSignals: true
                            function onActionRequested(a) { root.actionRequested(a) }
                        }
                        id: gridLoaderItem
                    }
                }
            }
        }
    }

    // ---- divider : a hairline rule -----------------------------------------
    Component {
        id: dividerComp
        Rectangle {
            readonly property bool vertical: root.node ? root.node.vertical === true : false
            implicitWidth: vertical ? 1 : 120
            implicitHeight: vertical ? 24 : 1
            Layout.fillWidth: !vertical
            Layout.fillHeight: vertical
            color: root.colorOr(root.node ? root.node.color : "", Theme.hairline)
        }
    }

    // ---- spacer : empty gap. Fixed via size/w/h, or flexible with grow:true
    // (the layout hint sets fillWidth) to push siblings apart in a row/column.
    Component {
        id: spacerComp
        Item {
            implicitWidth: root.numOr(root.node ? root.node.w : undefined,
                                      root.numOr(root.node ? root.node.size : undefined, 8))
            implicitHeight: root.numOr(root.node ? root.node.h : undefined,
                                       root.numOr(root.node ? root.node.size : undefined, 8))
        }
    }

    // ---- link : opens http(s) url externally (scheme-guarded) --------------
    Component {
        id: linkComp
        Text {
            readonly property string url: (root.node && typeof root.node.url === "string")
                                          ? root.node.url : ""
            readonly property bool safe: /^https:\/\//.test(url) || (!root.localActionsOnly && /^http:\/\//.test(url))
            text: root.displayProp("text", url) || url
            textFormat: Text.PlainText
            color: root.colorOr(root.node ? root.node.color : "", Theme.accentBright)
            font.family: Theme.fontSans
            font.pixelSize: 13
            font.underline: true
            wrapMode: Text.WordWrap
            MouseArea {
                anchors.fill: parent
                cursorShape: parent.safe ? Qt.PointingHandCursor : Qt.ArrowCursor
                enabled: parent.safe
                // SCHEME GUARD: only ever open http(s); anything else is ignored.
                onClicked: if (parent.safe) Qt.openUrlExternally(parent.url)
            }
        }
    }
}
