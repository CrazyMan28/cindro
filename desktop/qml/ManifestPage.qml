import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import "Lists.js" as Lists

// M4 / E18.15: one generic page for anything the server declares in its
// surface manifest (ui.manifest.get) — a feature that lands in the manifest
// appears here with zero desktop code. Renders "table" pages (data.list /
// data.search verbs, columns, row / page / input actions) and custom pages
// (markdown, list, table). Verbs go through bridge.uiVerb, which only calls
// verbs the manifest itself names.
Item {
    id: mp
    property var page: ({})
    signal navigate(string target)
    signal sendChat(string text)

    property var rows: []
    property string error: ""
    property bool loading: false
    property string query: ""
    // computed on use (not a binding): handlers run before bindings settle
    function tagNow() { return "mp:" + (page.id || "") }
    readonly property var dsrc: page.data || ({})
    readonly property var columns: page.columns || []

    function subst(params, row, input) {
        var out = {}
        for (var k in params) {
            var v = params[k]
            if (typeof v === "string" && v === "$input") v = input
            else if (typeof v === "string" && v.charAt(0) === "$" && row) v = row[v.slice(1)]
            out[k] = v
        }
        return out
    }
    function load() {
        if (!bridge.connected) return
        // read page.data directly: in onPageChanged the dsrc binding may not have updated yet
        var d = page.data || {}
        var spec = (query.length && d.search) ? d.search : d.list
        if (!spec) {
            // custom pages carry their content inline
            rows = page.rows || page.items || []
            return
        }
        var params = Object.assign({}, spec.params || {})
        if (query.length && d.search) params[d.search.query_param || "q"] = query
        loading = true
        var sent = bridge.uiVerb(spec.verb, params, tagNow())
        if (Qt.application.arguments.indexOf("--log-ui") >= 0)
            console.log("uistate: manifest load " + (page.id || "?") + " " + spec.verb + " sent " + sent)
    }
    function act(a, row, input) {
        if (a.kind === "navigate") { mp.navigate(a.target); return }
        if (a.kind === "send_chat") { mp.sendChat(("" + (a.text || "")).replace(/\$(\w+)/g, function (m, k) { return row ? row[k] : "" })); return }
        if (a.kind === "verb") bridge.uiVerb(a.verb, subst(a.params || {}, row, input), tagNow() + ":act")
    }
    function fmt(v, c) {
        if (v === undefined || v === null) return ""
        if (c.format === "reltime") {
            var t = typeof v === "number" ? (v > 1e12 ? v : v * 1000) : Date.parse(v)
            if (isNaN(t)) return "" + v
            var s = Math.max(0, (Date.now() - t) / 1000)
            return s < 60 ? "just now" : s < 3600 ? Math.floor(s / 60) + "m ago" : s < 86400 ? Math.floor(s / 3600) + "h ago" : Math.floor(s / 86400) + "d ago"
        }
        // Bridge lists are Qt wrappers (Lists.js): instanceof Array holds, isArray does not.
        if (v instanceof Array) {
            var items = Lists.toArray(v)
            return items.every(x => x === null || typeof x !== "object") ? items.join(", ") : JSON.stringify(items)
        }
        if (typeof v === "object") return JSON.stringify(v)
        return "" + v
    }
    onPageChanged: { rows = []; error = ""; query = ""; load() }
    Component.onCompleted: load()
    Connections {
        target: bridge
        function onUiVerbResult(t, verb, result, err) {
            if (t === mp.tagNow()) {
                mp.loading = false
                mp.error = err
                var d = mp.page.data || {}
                var spec = (mp.query.length && d.search) ? d.search : d.list
                mp.rows = err ? [] : (result[(spec || {}).result_key || "items"] || [])
                if (Qt.application.arguments.indexOf("--log-ui") >= 0)
                    console.log("uistate: manifest page " + mp.page.id + " rows " + mp.rows.length + (err ? " error " + err : ""))
            } else if (t === mp.tagNow() + ":act") {
                mp.error = err
                if (!err) mp.load()
            }
        }
        function onConnectedChanged() { mp.load() }
    }

    Flickable {
        anchors.fill: parent
        contentHeight: col.implicitHeight + 40
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ColumnLayout {
            id: col
            x: 36
            width: Math.min(900, parent.width - 72)
            spacing: 12

            // input actions (e.g. "Queue a task…") + page actions
            RowLayout {
                Layout.fillWidth: true
                spacing: 8
                visible: (mp.page.input_actions || []).length + (mp.page.page_actions || []).length + (mp.dsrc.search ? 1 : 0) > 0
                Repeater {
                    model: mp.page.input_actions || []
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true; spacing: 6
                        CindroTextField {
                            id: inp
                            Layout.fillWidth: true
                            placeholderText: modelData.placeholder || ""
                            color: Tokens.fg; placeholderTextColor: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13
                            background: Rectangle { radius: 12; color: Tokens.s1; border.width: 1; border.color: inp.activeFocus ? Tokens.faint : Tokens.line2 }
                            onAccepted: if (text.trim().length) { mp.act(modelData, null, text.trim()); text = "" }
                        }
                        Btn { small: true; text: modelData.label || "Add"; onClicked: if (inp.text.trim().length) { mp.act(modelData, null, inp.text.trim()); inp.text = "" } }
                    }
                }
                CindroTextField {
                    visible: !!mp.dsrc.search
                    Layout.fillWidth: true
                    placeholderText: "Search…"
                    color: Tokens.fg; placeholderTextColor: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13
                    background: Rectangle { radius: 12; color: Tokens.s1; border.width: 1; border.color: Tokens.line2 }
                    onTextChanged: { mp.query = text.trim(); searchDebounce.restart() }
                    Timer { id: searchDebounce; interval: 250; onTriggered: mp.load() }
                }
                Repeater {
                    model: mp.page.page_actions || []
                    delegate: Btn { required property var modelData; small: true; text: modelData.label; onClicked: mp.act(modelData, null, "") }
                }
                Btn { small: true; variant: "ghost"; icon: "refresh"; onClicked: mp.load() }
            }

            Text { visible: mp.error.length > 0; Layout.fillWidth: true; wrapMode: Text.Wrap; text: mp.error; color: Tokens.red; font.family: Theme.fontSans; font.pixelSize: 12 }
            Text { visible: !bridge.connected; text: "cindro-core isn’t reachable, so this page can’t load."; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }

            // markdown custom page
            Text {
                visible: (mp.page.kind || "") === "markdown"
                Layout.fillWidth: true; wrapMode: Text.Wrap; textFormat: Text.MarkdownText
                text: mp.page.markdown || mp.page.content || ""
                color: Tokens.fg; font.family: Theme.fontSans; font.pixelSize: 14
            }

            // the table
            Rectangle {
                visible: mp.columns.length > 0 || mp.rows.length > 0
                Layout.fillWidth: true
                implicitHeight: tbl.implicitHeight + 12
                radius: 18; color: Tokens.s1; border.width: 1; border.color: Tokens.line
                ColumnLayout {
                    id: tbl
                    x: 6; y: 6; width: parent.width - 12; spacing: 0
                    // header
                    RowLayout {
                        visible: mp.columns.length > 0
                        Layout.fillWidth: true; Layout.leftMargin: 12; Layout.rightMargin: 12; Layout.topMargin: 6; Layout.bottomMargin: 6
                        spacing: 12
                        Repeater {
                            model: mp.columns
                            delegate: Text { required property var modelData; required property int index
                                             Layout.fillWidth: true; Layout.preferredWidth: index === 0 ? 3 : 1
                                             text: ("" + modelData.label).toUpperCase(); color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 11; font.letterSpacing: 0.8 }
                        }
                        Item { visible: (mp.page.row_actions || []).length > 0; Layout.preferredWidth: 150 }
                    }
                    Text { visible: mp.rows.length === 0 && bridge.connected && !mp.loading; Layout.margins: 12
                           text: "Nothing here yet."; color: Tokens.faint; font.family: Theme.fontSans; font.pixelSize: 13 }
                    Repeater {
                        model: mp.rows
                        delegate: Rectangle {
                            id: rowItem
                            required property var modelData
                            required property int index
                            Layout.fillWidth: true
                            implicitHeight: Math.max(44, rr.implicitHeight + 16)
                            radius: 12
                            color: rMa.containsMouse ? Tokens.s2 : "transparent"
                            MouseArea { id: rMa; anchors.fill: parent; hoverEnabled: true; acceptedButtons: Qt.NoButton }
                            Rectangle { visible: index > 0; anchors.top: parent.top; width: parent.width; height: 1; color: Tokens.line }
                            RowLayout {
                                id: rr
                                anchors.verticalCenter: parent.verticalCenter
                                x: 12; width: parent.width - 24; spacing: 12
                                Repeater {
                                    model: mp.columns.length ? mp.columns : [{ key: "", label: "" }]
                                    delegate: Text {
                                        required property var modelData
                                        required property int index
                                        Layout.fillWidth: true; Layout.preferredWidth: index === 0 ? 3 : 1
                                        text: modelData.key ? mp.fmt(rowItem.modelData[modelData.key], modelData) : (typeof rowItem.modelData === "string" ? rowItem.modelData : JSON.stringify(rowItem.modelData))
                                        elide: Text.ElideRight; maximumLineCount: 2; wrapMode: Text.Wrap
                                        color: index === 0 ? Tokens.fg : Tokens.mut; font.family: Theme.fontSans; font.pixelSize: 13
                                    }
                                }
                                Row {
                                    visible: (mp.page.row_actions || []).length > 0
                                    Layout.preferredWidth: 150; layoutDirection: Qt.RightToLeft; spacing: 4
                                    Repeater {
                                        model: mp.page.row_actions || []
                                        delegate: Btn { required property var modelData; small: true; variant: modelData.confirm ? "ghost" : ""; text: modelData.label
                                                        onClicked: mp.act(modelData, rowItem.modelData, "") }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
