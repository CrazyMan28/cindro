pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import CindroSidebar

ColumnLayout {
    id: chart
    property var node: ({})
    property bool presentationActive: visible
    property var disabledSeries: ({})
    property var previous: []
    property var current: []
    property real transition: 1
    property int focusIndex: -1
    readonly property string chartType: node.kind || "line"
    readonly property bool circular: chartType === "pie" || chartType === "donut"
    readonly property var labels: Array.from(node.labels || []).slice(0, 128).map(String)
    readonly property var seriesColors: [Theme.violet, Theme.success, Theme.amber, Theme.danger, Theme.textMuted]
    readonly property var dataset: Array.from(node.series || []).slice(0, 8).map((row, index) => ({
        label: String(row.label || qsTr("Series %1").arg(index + 1)),
        values: Array.from(row.values || []).slice(0, 128).map((raw, i) => {
            if (raw && typeof raw === "object" && typeof raw.x === "number" && typeof raw.y === "number")
                return {x: raw.x, y: raw.y}
            return typeof raw === "number" ? {x: i, y: raw} : null
        }),
        color: /^#[a-f\d]{6}$/i.test(row.color || "") ? row.color : seriesColors[index % seriesColors.length]
    }))
    readonly property var entries: circular && dataset.length > 0
        ? dataset[0].values.map((_, i) => ({
            label: labels[i] || qsTr("Category %1").arg(i + 1), color: seriesColors[i % seriesColors.length]
        }))
        : dataset
    readonly property int extent: dataset.reduce((n, row) => Math.max(n, row.values.length), 0)
    readonly property bool hasSamples: dataset.some(row => row.values.some(point => point !== null))
    spacing: 8

    function updateSeries() {
        chart.previous = chart.current
        chart.current = chart.dataset
        dataMotion.stop()
        if (chart.presentationActive && !Theme.reducedMotion && chart.previous.length
                && !chart.circular && chart.chartType !== "scatter") {
            chart.transition = 0
            dataMotion.restart()
        } else {
            chart.transition = 1
            if (chart.presentationActive) plot.requestPaint()
        }
    }
    onDatasetChanged: updateSeries()
    onWidthChanged: plot.requestPaint()
    onDisabledSeriesChanged: plot.requestPaint()
    onFocusIndexChanged: plot.requestPaint()
    onTransitionChanged: if (presentationActive) plot.requestPaint()
    onPresentationActiveChanged: {
        if (presentationActive) plot.requestPaint()
        else {
            dataMotion.stop()
            transition = 1
        }
    }
    Component.onCompleted: updateSeries()
    NumberAnimation {
        id: dataMotion
        target: chart
        property: "transition"
        to: 1
        duration: Theme.animatedDuration(240)
        easing.type: Easing.OutCubic
    }

    function readout(index) {
        if (index < 0) return ""
        if (circular) {
            if (!entries[index] || !dataset[0] || !dataset[0].values[index]) return ""
            return entries[index].label + "  ·  " + dataset[0].values[index].y.toLocaleString(Qt.locale())
        }
        const values = []
        for (let i = 0; i < dataset.length; ++i) {
            const row = dataset[i]
            if (!disabledSeries[i] && row.values[index])
                values.push(row.label + "  " + row.values[index].y.toLocaleString(Qt.locale()))
        }
        const group = labels[index] || (chartType === "scatter" && dataset[0] && dataset[0].values[index]
            ? String(dataset[0].values[index].x) : "")
        return (group ? [group] : []).concat(values).join("  ·  ")
    }

    Text {
        visible: !!chart.node.title
        Layout.fillWidth: true
        text: chart.node.title || ""
        color: Theme.text
        font.family: Theme.fontSans
        font.pixelSize: 15
        font.weight: Font.DemiBold
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
    }
    Rectangle {
        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(390, Math.max(148, Number(chart.node.h || 184)))
        color: Theme.surface
        radius: Theme.radiusSm
        border.width: 1
        border.color: plot.activeFocus ? Theme.accent : Theme.hairlineSoft
        clip: true

        Text {
            anchors.centerIn: parent
            visible: !chart.hasSamples
            text: chart.node.snapshot ? qsTr("No captured samples") : qsTr("Waiting for data")
            color: Theme.textMuted
            font.family: Theme.fontSans
            font.pixelSize: 13
        }
        Canvas {
            id: plot
            anchors.fill: parent
            anchors.margins: 12
            activeFocusOnTab: true
            Accessible.role: Accessible.Graphic
            Accessible.name: chart.node.title || qsTr("Chart")
            Accessible.description: chart.readout(chart.focusIndex) || qsTr("Use arrow keys to inspect values.")
            readonly property real plotLeft: 45
            readonly property real plotBottom: height - (chart.labels.length ? 20 : 8)
            readonly property real inner: Math.max(1, width - plotLeft - 10)
            readonly property real tau: 2 * Math.PI
            property var arcs: []
            property var hitPoints: []

            Keys.onRightPressed: chart.focusIndex = Math.min(chart.extent - 1, chart.focusIndex + 1)
            Keys.onLeftPressed: chart.focusIndex = Math.max(0, chart.focusIndex - 1)
            Keys.onEscapePressed: chart.focusIndex = -1
            onHeightChanged: requestPaint()

            HoverHandler {
                id: pointer
                property point lastScenePoint: Qt.point(-1, -1)
                onHoveredChanged: {
                    if (!hovered) {
                        lastScenePoint = Qt.point(-1, -1)
                        if (!plot.activeFocus) chart.focusIndex = -1
                    }
                }
                onPointChanged: {
                    const scene = point.scenePosition
                    if (hovered && (scene.x !== lastScenePoint.x || scene.y !== lastScenePoint.y)) {
                        lastScenePoint = scene
                        plot.inspect(point.position)
                    }
                }
            }
            TapHandler {
                onTapped: function(point) {
                    plot.forceActiveFocus()
                    plot.inspect(point.position)
                }
            }
            function inspect(point) {
                if (!chart.extent) return
                if (chart.circular) {
                    const angle = ((Math.atan2(point.y - height / 2, point.x - width / 2) + Math.PI / 2)
                                  + tau) % tau
                    chart.focusIndex = arcs.findIndex(slice => slice && angle >= slice.start && angle < slice.end)
                } else if (chart.chartType === "scatter") {
                    const closest = hitPoints.reduce((best, candidate) => {
                        const dist = Math.hypot(candidate.x - point.x, candidate.y - point.y)
                        return dist < best.dist ? {dist: dist, index: candidate.index} : best
                    }, {dist: 28, index: -1})
                    chart.focusIndex = closest.index
                } else {
                    const relative = (point.x - plotLeft) / inner * chart.extent
                    chart.focusIndex = Math.max(0, Math.min(chart.extent - 1, Math.floor(relative)))
                }
            }
            function drawPie(context) {
                const values = chart.current[0] ? chart.current[0].values : []
                const total = values.reduce((sum, point, i) => sum
                    + (chart.disabledSeries[i] || !point ? 0 : Math.max(0, point.y)), 0)
                const radius = Math.max(1, Math.min(width, height) * 0.43)
                const centerX = width / 2
                const centerY = height / 2
                const rim = chart.chartType === "donut" ? radius * 0.64 : 0
                let position = 0
                const savedArcs = []
                for (let i = 0; i < values.length && total > 0; ++i) {
                    if (chart.disabledSeries[i] || !values[i] || values[i].y <= 0) {
                        savedArcs.push(null)
                        continue
                    }
                    const next = position + tau * values[i].y / total
                    const start = position - Math.PI / 2
                    const end = next - Math.PI / 2
                    savedArcs.push({start: position, end: next})
                    const alpha = chart.focusIndex === -1 || chart.focusIndex === i ? 1 : 0.46
                    context.globalAlpha = alpha
                    context.beginPath()
                    context.arc(centerX, centerY, radius, start, end)
                    if (rim > 0) context.arc(centerX, centerY, rim, end, start, true)
                    else context.lineTo(centerX, centerY)
                    context.closePath()
                    context.fillStyle = chart.entries[i].color
                    context.fill()
                    position = next
                }
                context.globalAlpha = 1
                arcs = savedArcs
            }
            function drawCartesian(context) {
                const active = chart.current.filter((_, i) => !chart.disabledSeries[i])
                const points = active.reduce((all, row) => all.concat(row.values.filter(Boolean)), [])
                if (!points.length) {
                    hitPoints = []
                    return
                }
                const scatters = chart.chartType === "scatter"
                const lowY = Math.min(0, ...points.map(point => point.y))
                const highY = Math.max(lowY + 1, ...points.map(point => point.y))
                const lowX = Math.min(...points.map(point => point.x))
                const highX = Math.max(lowX + 1, ...points.map(point => point.x))
                const span = Math.max(1, plotBottom - 12)
                const cell = inner / chart.extent
                const xFor = (x, i) => scatters ? plotLeft + inner * (x - lowX) / (highX - lowX) : plotLeft + cell * (i + 0.5)
                const yFor = y => plotBottom - (y - lowY) / (highY - lowY) * span
                const base = yFor(0)
                context.font = "10px " + Theme.fontSans
                context.textBaseline = "middle"
                context.textAlign = "right"
                context.lineWidth = 1
                for (let i = 0; i <= 4; ++i) {
                    const value = lowY + (highY - lowY) * i / 4
                    const y = yFor(value)
                    context.beginPath()
                    context.moveTo(plotLeft, y)
                    context.lineTo(plotLeft + inner, y)
                    context.strokeStyle = Theme.hairlineSoft
                    context.stroke()
                    context.fillStyle = Theme.textMuted
                    context.fillText(Number(value.toPrecision(3)).toLocaleString(Qt.locale(), "g", 3), plotLeft - 6, y)
                }
                if (!scatters && chart.focusIndex >= 0) {
                    context.fillStyle = Theme.accentFaint
                    context.fillRect(plotLeft + cell * chart.focusIndex, 12, cell, span)
                }
                const saved = []
                for (let s = 0; s < active.length; ++s) {
                    const row = active[s]
                    const old = chart.previous.find(prior => prior.label === row.label)
                    const coordinates = row.values.map((point, i) => point && ({
                        x: xFor(point.x, i),
                        y: yFor(old && old.values[i]
                            ? old.values[i].y + (point.y - old.values[i].y) * chart.transition : point.y),
                        index: i
                    }))
                    if (!coordinates.some(Boolean)) continue
                    context.strokeStyle = row.color
                    context.fillStyle = row.color
                    context.lineWidth = 2.25
                    context.lineCap = "round"
                    context.lineJoin = "round"
                    if (chart.chartType === "bar") {
                        const bar = Math.max(1, Math.min(32, cell * 0.66 / active.length))
                        coordinates.filter(Boolean).forEach(point => context.fillRect(point.x + (s - active.length / 2) * bar,
                            Math.min(base, point.y), Math.max(1, bar - 1), Math.abs(base - point.y)))
                    } else if (scatters) {
                        for (const point of coordinates.filter(Boolean)) {
                            context.beginPath()
                            context.arc(point.x, point.y, 3.5, 0, tau)
                            context.fill()
                            saved.push(point)
                        }
                    } else {
                        let start = -1
                        for (let index = 0; index <= coordinates.length; ++index) {
                            const point = coordinates[index]
                            if (point && start === -1) {
                                start = index
                                context.beginPath()
                                context.moveTo(point.x, point.y)
                                if (!coordinates[index + 1]) {
                                    context.arc(point.x, point.y, 3, 0, tau)
                                    context.fill()
                                }
                            } else if (point) {
                                context.lineTo(point.x, point.y)
                            } else if (start !== -1) {
                                context.stroke()
                                if (chart.chartType === "area" && index - start > 1) {
                                    context.lineTo(coordinates[index - 1].x, base)
                                    context.lineTo(coordinates[start].x, base)
                                    context.closePath()
                                    context.globalAlpha = 0.18
                                    context.fill()
                                    context.globalAlpha = 1
                                }
                                start = -1
                            }
                        }
                        const focus = coordinates[chart.focusIndex]
                        if (focus) {
                            context.beginPath()
                            context.arc(focus.x, focus.y, 4, 0, tau)
                            context.fill()
                        }
                    }
                }
                hitPoints = saved
                context.textAlign = "center"
                context.fillStyle = Theme.textMuted
                for (let i = 0; !scatters && i < chart.labels.length; i += Math.max(1, Math.ceil(66 / cell)))
                    context.fillText(chart.labels[i], xFor(i, i), plotBottom + 12, Math.max(30, cell - 4))
            }
            onPaint: {
                const context = getContext("2d")
                context.reset()
                if (chart.circular) drawPie(context)
                else drawCartesian(context)
            }
        }
    }
    Text {
        Layout.fillWidth: true
        Layout.minimumHeight: 16
        text: chart.readout(chart.focusIndex)
        color: Theme.text
        font.family: Theme.fontSans
        font.pixelSize: 12
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
    }
    Flow {
        Layout.fillWidth: true
        spacing: 6
        Repeater {
            model: chart.entries
            delegate: CindroButton {
                id: entry
                required property int index
                required property var modelData
                text: modelData.label
                hoverEnabled: true
                padding: 7
                checkable: true
                checked: !chart.disabledSeries[index]
                contentItem: RowLayout {
                    spacing: 5
                    Rectangle {
                        width: 7; height: 7; radius: 3.5
                        color: entry.checked ? entry.modelData.color : Theme.textMuted
                    }
                    Text {
                        text: entry.text
                        textFormat: Text.PlainText
                        color: entry.checked ? Theme.text : Theme.textMuted
                        font.family: Theme.fontSans
                        font.pixelSize: 12
                    }
                }
                background: Rectangle {
                    radius: Theme.radiusSm
                    color: entry.hovered || entry.down ? Theme.surfaceStrong : Theme.surface
                    border.width: 1
                    border.color: entry.activeFocus ? Theme.accent : Theme.hairline
                }
                onToggled: {
                    chart.disabledSeries = Object.assign({}, chart.disabledSeries, {[index]: !checked})
                }
            }
        }
    }
}
