package com.cindro.app.widget

import com.cindro.app.ui.chat.widgetDisplay
import com.cindro.app.ui.chat.widgetNumber
import com.cindro.app.ui.chat.widgetText
import com.cindro.app.ui.chat.widgetTruthy
import com.cindro.app.ui.chat.widgetValue
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.text.NumberFormat

/** Project a validated chat card onto the bitmap renderer's glanceable, inert subset. */
internal object WidgetLauncherSnapshot {
    private const val MAX_INPUT_CHARS = 48 * 1024
    private const val MAX_LINES = 12
    private const val MAX_TEXT = 180
    private val WHITESPACE = Regex(" +")

    fun create(specJson: String, liveJson: String?, title: String): JsonObject? {
        val root = parse(specJson) ?: return null
        val live = parse(liveJson)
        val state = root.properties("state")
        val bindings = root.properties("bindings")
        val lookup: (String) -> JsonElement = { name ->
            (if (bindings.has(name)) live?.get(name) else state.get(name)) ?: JsonNull.INSTANCE
        }
        val summary = ArrayList<JsonObject>()
        val preview = Preview(lookup, bindings, summary)
        if (!preview.collect(root) || summary.isEmpty()) return null
        return JsonObject().apply {
            addProperty("type", "column")
            addProperty("gap", 7)
            add("children", JsonArray().apply {
                add(line(friendlyTitle(title), bold = true, size = 17))
                add(line("Read-only preview", size = 11))
                summary.forEach { add(it) }
                if (preview.more) add(line("Open Cindro for more", size = 11))
            })
        }
    }

    fun spokenSummary(spec: JsonObject) = spec.array("children").mapNotNull {
        (it as? JsonObject)?.text("text")?.takeIf(String::isNotBlank)
    }.joinToString(". ")

    fun friendlyTitle(value: String) = clean(value).take(80).ifBlank { "Cindro widget" }

    private class Preview(
        private val lookup: (String) -> JsonElement,
        private val bindings: JsonObject,
        private val output: MutableList<JsonObject>,
    ) {
        private var nodes = 0
        var more: Boolean = false
            private set

        fun collect(node: JsonObject, depth: Int = 0, visible: Boolean = true): Boolean {
            if (++nodes > 96 || depth > 10) return false
            val show = visible && (!node.has("visibleWhen") || value(node, "visibleWhen").widgetTruthy())
            return when (node.text("type")) {
                "column", "row", "grid", "card", "section" -> {
                    if (show) appendText(text(node, "title"), bold = true)
                    node.array("children").all { it.isJsonObject && collect(it.asJsonObject, depth + 1, show) }
                }
                "heading", "text", "badge" -> {
                    if (show) appendText(text(node, "text"), bold = node.text("type") == "heading")
                    true
                }
                "progress", "gauge" -> {
                    if (show) progress(node)
                    true
                }
                "list", "timeline" -> {
                    if (show) node.array("rows").forEach { row ->
                        if (row.isJsonObject) appendText(
                            listOf("text", "sub", "badge").map { text(row.asJsonObject, it) }
                                .filter(String::isNotBlank).joinToString(" · "),
                        )
                    }
                    true
                }
                "table" -> {
                    if (show) {
                        tableRow(node.array("headers").takeUnless { it.isEmpty } ?: node.array("columns"), bold = true)
                        node.array("rows").forEach { if (it.isJsonArray) tableRow(it.asJsonArray) }
                    }
                    true
                }
                "chart" -> {
                    if (show) chart(node)
                    true
                }
                "spacer", "divider", "rect", "icon" -> true
                // Editable controls and navigation may carry drafts or private input. The
                // launcher cannot represent their current state, so keep those cards in chat.
                else -> false
            }
        }

        private fun tableRow(cells: JsonArray, bold: Boolean = false) {
            appendText(cells.map(::display)
                .filter(String::isNotBlank).joinToString(" · "), bold)
        }

        private fun progress(node: JsonObject) {
            val amount = value(node, "value").widgetNumber()
            val label = text(node, "label").ifBlank { "Progress" }
            if (amount == null) {
                appendText("$label · Unavailable")
                return
            }
            val floor = value(node, "min").widgetNumber() ?: 0.0
            val ceiling = value(node, "max").widgetNumber() ?: if (amount > 1.0) 100.0 else 1.0
            if (ceiling <= floor || !(ceiling - floor).isFinite()) {
                appendText("$label · Unavailable")
                return
            }
            val progress = ((amount - floor) / (ceiling - floor)).coerceIn(0.0, 1.0)
            val unit = text(node, "unit")
            val display = if (unit.isBlank()) "${number(100 * progress)}%" else "${number(amount)} $unit"
            appendText("$label · $display")
            append(JsonObject().apply {
                addProperty("type", "progress")
                addProperty("value", progress)
            })
        }

        private fun chart(node: JsonObject) {
            appendText(text(node, "title").ifBlank { "Chart" }, bold = true)
            val kind = node.text("kind")
            val labels = node.array("labels").map { clean(it.widgetText()) }
            val seriesToShow = node.array("series").filterIsInstance<JsonObject>()
            val radial = kind == "pie" || kind == "donut"
            for (series in if (radial) seriesToShow.take(1) else seriesToShow) {
                val label = text(series, "label").ifBlank { "Value" }
                val samples = (value(series, "values") as? JsonArray) ?: JsonArray()
                when (kind) {
                    "pie", "donut" -> {
                        if (samples.isEmpty()) appendText("$label · Unavailable")
                        samples.forEachIndexed { index, sample ->
                            val name = labels.getOrNull(index)?.ifBlank { null } ?: "Item ${index + 1}"
                            val amount = widgetValue(sample, lookup).widgetNumber()?.let(::number) ?: "Unavailable"
                            appendText("$name · $amount")
                        }
                    }
                    "scatter" -> {
                        val point = samples.lastOrNull { it.isJsonObject }?.asJsonObject
                        val x = point?.get("x")?.widgetNumber()?.let(::number)
                        val y = point?.get("y")?.widgetNumber()?.let(::number)
                        appendText(if (x != null && y != null) "$label · $x, $y" else "$label · Unavailable")
                    }
                    else -> {
                        val last = samples.mapIndexedNotNull { index, sample ->
                            widgetValue(sample, lookup).widgetNumber()?.let { index to it }
                        }.lastOrNull()
                        val category = last?.first?.let(labels::getOrNull)?.takeIf(String::isNotBlank)
                        val value = last?.second?.let(::number) ?: "Unavailable"
                        val heading = category?.let { "$label ($it)" } ?: label
                        appendText("$heading · $value")
                    }
                }
            }
        }

        private fun value(node: JsonObject, key: String) = widgetValue(node.get(key), lookup)

        private fun text(node: JsonObject, key: String) = display(node.get(key))

        private fun display(value: JsonElement?) = clean(
            widgetDisplay(value, lookup, bindings::has, bindings.size() > 0, "Unavailable").orEmpty(),
        )

        private fun appendText(message: String, bold: Boolean = false) {
            if (message.isNotBlank()) append(line(message, bold))
        }

        private fun append(node: JsonObject) {
            if (output.size >= MAX_LINES) more = true else output.add(node)
        }
    }

    private fun number(value: Double): String = NumberFormat.getInstance().apply {
        maximumFractionDigits = 2
    }.format(value)

    private fun line(text: String, bold: Boolean = false, size: Int = 13) = JsonObject().apply {
        addProperty("type", "text")
        addProperty("text", clean(text))
        addProperty("bold", bold)
        addProperty("size", size)
        addProperty("maxLines", 3)
    }

    private fun clean(text: String): String =
        text.mapNotNull { character ->
            when {
                character.isWhitespace() -> ' '
                character.isISOControl() || character in '\u202a'..'\u202e' || character in '\u2066'..'\u2069' -> null
                else -> character
            }
        }.joinToString("").replace(WHITESPACE, " ").trim().take(MAX_TEXT)

    private fun parse(value: String?): JsonObject? {
        if (value.isNullOrBlank() || value.length > MAX_INPUT_CHARS) return null
        return runCatching { JsonParser.parseString(value).asJsonObject }.getOrNull()
    }

    private fun JsonObject.properties(key: String) = (get(key) as? JsonObject) ?: JsonObject()
    private fun JsonObject.array(key: String) = (get(key) as? JsonArray) ?: JsonArray()
    private fun JsonObject.text(key: String) = get(key)?.widgetText().orEmpty()
}
