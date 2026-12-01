package com.cindro.app.ui.chat

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.LocalAppearance
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import kotlin.math.atan2
import kotlin.math.roundToInt

private data class PlotSeries(val label: String, val values: List<Double?>, val x: List<Double?>, val color: Color)
@Composable
internal fun WidgetChart(node: JsonObject, modifier: Modifier) {
    val palette = MaterialTheme.colorScheme
    val plotPalette = listOf(JarvisPalette.Info, JarvisPalette.Success, JarvisPalette.Warning,
        JarvisPalette.Error, JarvisPalette.Pink, JarvisPalette.TextSecondary)
    val motion = LocalAppearance.current
    val state = LocalWidgetState.current
    val live = LocalWidgetValues.current
    val kind = node.str("kind") ?: "line"
    val labels = node.arr("labels").map { it.widgetText() }
    val series = node.arr("series").objs().mapIndexed { index, series ->
        val values = widgetValue(series.get("values"), { state?.get(it, live) ?: JsonNull.INSTANCE })
            .takeIf { it.isJsonArray }?.asJsonArray ?: com.google.gson.JsonArray()
        fun point(index: Int, coordinate: String): Double? =
            values[index].takeIf { it.isJsonObject }?.asJsonObject?.get(coordinate)?.widgetNumber()
        val nums = if (kind == "scatter") values.mapIndexed { i, _ -> point(i, "y") } else values.map { value ->
            widgetValue(value, { state?.get(it, live) ?: JsonNull.INSTANCE }).widgetNumber()
        }
        PlotSeries(
            series.str("label") ?: "Series ${index + 1}", nums,
            if (kind == "scatter") values.mapIndexed { i, _ -> point(i, "x") } else emptyList(),
            series.color("color") ?: plotPalette[index % plotPalette.size],
        )
    }
    if (series.isEmpty()) return
    val radial = kind == "pie" || kind == "donut"
    var hidden by remember(series.map { it.label }) { mutableStateOf(emptySet<Int>()) }
    val data = series.filterIndexed { index, _ -> index !in hidden }
    val length = data.maxOfOrNull { it.values.size } ?: 0
    var selection by remember(kind) { mutableIntStateOf(-1) }
    val selected = selection.takeIf { it in 0 until length }
    val title = node.str("title").orEmpty()
    val plotShape = RoundedCornerShape(8.dp)
    val plotBounds = Modifier.fillMaxWidth().height(node.num("h", 172f).coerceIn(148f, 390f).dp)
        .clip(plotShape).background(JarvisPalette.BackgroundElevated)
        .border(1.dp, JarvisPalette.Outline, plotShape)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title.isNotEmpty()) Text(title, style = MaterialTheme.typography.titleSmall)
        if (data.none { it.values.any { number -> number != null } }) {
            Box(plotBounds, contentAlignment = Alignment.Center) {
                Text("Waiting for data", color = palette.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            }
        } else {
            Crossfade(data, animationSpec = tween(motion.duration(240)), label = "chartData") { plot ->
                Canvas(
                    plotBounds
                        .semantics { contentDescription = "${title.ifBlank { "Chart" }} · tap to inspect values" }
                        .pointerInput(plot, kind, length) {
                            detectTapGestures { tap ->
                                if (length == 0) return@detectTapGestures
                                selection = if (radial) {
                                    val theta = (atan2((tap.y - size.height / 2f).toDouble(), (tap.x - size.width / 2f).toDouble()) *
                                        180 / Math.PI + 450) % 360
                                    radialSelection(plot.first().values, theta)
                                } else if (kind == "scatter") {
                                    val xs = plot.first().x.filterNotNull()
                                    val min = xs.minOrNull() ?: 0.0
                                    val range = ((xs.maxOrNull() ?: min) - min).coerceAtLeast(0.00001)
                                    plot.first().x.indices.filter { plot.first().x[it] != null }
                                        .minByOrNull { kotlin.math.abs((plot.first().x[it]!! - min) / range - tap.x / size.width.coerceAtLeast(1)) } ?: -1
                                } else {
                                    val index = tap.x / size.width.coerceAtLeast(1) * if (kind == "bar") length else length - 1
                                    (if (kind == "bar") index.toInt() else index.roundToInt()).coerceIn(0, length - 1)
                                }
                            }
                        },
                ) {
                    if (radial) drawRadial(plot.first(), kind, selected, plotPalette)
                    else drawCartesian(plot, kind, selected, palette.outlineVariant)
                }
            }
        }
        if (radial) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                data.firstOrNull()?.values?.indices?.forEach { index ->
                    FilterChip(
                        selected = selected == index, onClick = { selection = if (selected == index) -1 else index },
                        label = { Text(labels.getOrNull(index) ?: "Item ${index + 1}", color = plotPalette[index % plotPalette.size]) },
                    )
                }
            }
        } else if (series.size > 1) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                series.forEachIndexed { index, item ->
                    FilterChip(selected = index !in hidden, onClick = {
                        hidden = if (index in hidden) hidden - index else if (hidden.size < series.lastIndex) hidden + index else hidden
                    }, label = { Text(item.label) })
                }
            }
        }
        if (selected != null) {
            val caption = labels.getOrNull(selected) ?: "Point ${selected + 1}"
            Text(caption, style = MaterialTheme.typography.labelLarge)
            (if (radial) data.take(1) else data).forEach { item ->
                val x = if (kind == "scatter") item.x.getOrNull(selected)?.let { "x ${formatPlot(it)} · " }.orEmpty() else ""
                val y = item.values.getOrNull(selected)?.let(::formatPlot) ?: "Unavailable"
                Text("${item.label} · $x$y", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

private fun formatPlot(value: Double): String = java.text.NumberFormat.getNumberInstance().apply {
    maximumFractionDigits = 2
}.format(value)

private fun weights(values: List<Double?>) = values.map { it?.coerceAtLeast(0.0) ?: 0.0 }

private fun radialSelection(values: List<Double?>, angle: Double): Int {
    val weights = weights(values)
    val total = weights.sum()
    if (total <= 0.0 || !total.isFinite()) return -1
    var end = 0.0
    return weights.indexOfFirst { weight ->
        end += weight / total * 360.0
        angle < end
    }
}

private fun DrawScope.drawRadial(series: PlotSeries, kind: String, selected: Int?, plotPalette: List<Color>) {
    val weights = weights(series.values)
    val total = weights.sum()
    if (total <= 0.0 || !total.isFinite()) return
    val diameter = size.minDimension * if (kind == "donut") 0.76f else 0.88f
    val origin = Offset((size.width - diameter) / 2, (size.height - diameter) / 2)
    var start = -90f
    weights.forEachIndexed { index, value ->
        val sweep = (value / total * 360).toFloat()
        val tint = plotPalette[index % plotPalette.size].copy(alpha = if (selected == null || selected == index) 1f else 0.35f)
        if (kind == "donut") drawArc(tint, start, sweep, false, origin, Size(diameter, diameter), style = Stroke(18.dp.toPx()))
        else drawArc(tint, start, sweep, true, origin, Size(diameter, diameter))
        start += sweep
    }
}

private fun DrawScope.drawCartesian(series: List<PlotSeries>, kind: String, selected: Int?, grid: Color) {
    val numbers = series.flatMap { it.values.filterNotNull() }
    val length = series.maxOfOrNull { it.values.size } ?: return
    val minY = if (kind == "bar") minOf(0.0, numbers.minOrNull() ?: 0.0) else numbers.minOrNull() ?: 0.0
    val maxY = if (kind == "bar") maxOf(0.0, numbers.maxOrNull() ?: 1.0) else numbers.maxOrNull() ?: 1.0
    val deltaY = (maxY - minY).coerceAtLeast(0.00001)
    val xs = series.flatMap { it.x.filterNotNull() }
    val minX = xs.minOrNull() ?: 0.0
    val deltaX = ((xs.maxOrNull() ?: minX) - minX).coerceAtLeast(0.00001)
    val padding = 8.dp.toPx()
    val height = (size.height - padding * 2).coerceAtLeast(1f)
    fun y(value: Double) = padding + height * (1 - (value - minY) / deltaY).toFloat()
    fun x(index: Int) = padding + (size.width - padding * 2) * if (length <= 1) 0.5f else index.toFloat() / (length - 1)
    repeat(4) { i ->
        val line = padding + height * i / 3f
        drawLine(grid, Offset(0f, line), Offset(size.width, line))
    }
    if (kind != "scatter" && kind != "bar" && selected != null) {
        val marker = x(selected)
        drawLine(grid, Offset(marker, padding), Offset(marker, size.height - padding), strokeWidth = 2.dp.toPx())
    }
    series.forEachIndexed { seriesIndex, item ->
        when (kind) {
            "bar" -> {
                val segment = size.width / length.coerceAtLeast(1)
                val bar = segment * 0.74f / series.size.coerceAtLeast(1)
                val baseline = y(0.0)
                item.values.forEachIndexed { i, value ->
                    if (value != null) {
                        val h = y(value)
                        drawRect(item.color.copy(alpha = if (selected == null || i == selected) 1f else 0.45f),
                            Offset(segment * (i + 0.13f) + bar * seriesIndex, minOf(h, baseline)),
                            Size(bar * 0.9f, kotlin.math.abs(h - baseline)))
                    }
                }
            }
            "scatter" -> item.values.forEachIndexed { index, value ->
                val coordinate = item.x.getOrNull(index)
                if (coordinate != null && value != null) {
                    val horizontal = padding + (size.width - padding * 2) * ((coordinate - minX) / deltaX).toFloat()
                    drawCircle(item.color, if (selected == index) 5.dp.toPx() else 3.dp.toPx(), Offset(horizontal, y(value)))
                }
            }
            else -> {
                val points = item.values.mapIndexed { i, value -> value?.let { Offset(x(i), y(it)) } }
                var start = 0
                while (start < points.size) {
                    val first = points[start]
                    if (first == null) { start++; continue }
                    var end = start + 1
                    while (end < points.size && points[end] != null) end++
                    val last = points[end - 1] ?: first
                    val path = Path().apply {
                        moveTo(first.x, first.y)
                        for (i in start + 1 until end) points[i]?.let { lineTo(it.x, it.y) }
                    }
                    if (kind == "area" && end - start > 1) {
                        val fill = Path().apply {
                            addPath(path)
                            lineTo(last.x, size.height - padding)
                            lineTo(first.x, size.height - padding)
                            close()
                        }
                        drawPath(fill, item.color.copy(alpha = 0.16f))
                    }
                    drawPath(path, item.color, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                    start = end
                }
                points.forEachIndexed { index, point ->
                    if (point != null) drawCircle(item.color, if (selected == index) 5.dp.toPx() else 2.5.dp.toPx(), point)
                }
            }
        }
    }
}
