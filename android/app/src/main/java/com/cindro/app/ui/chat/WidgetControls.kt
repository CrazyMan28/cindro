package com.cindro.app.ui.chat

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.text.format.DateFormat
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Event
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.cindro.app.ui.theme.ChoiceField
import com.cindro.app.ui.theme.ChoiceCheckbox
import com.cindro.app.ui.theme.LocalAppearance
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.roundToInt

internal val LocalWidgetValidate = staticCompositionLocalOf<(() -> Boolean)?> { null }
private val LocalShowErrors = staticCompositionLocalOf { false }

@Composable
internal fun WidgetForm(node: JsonObject, modifier: Modifier, onAction: (JsonObject) -> Unit) {
    val state = LocalWidgetState.current
    val live = LocalWidgetValues.current
    val lookup: (String) -> JsonElement = { state?.get(it, live) ?: JsonNull.INSTANCE }
    var show by remember { mutableStateOf(false) }
    val validate: () -> Boolean = {
        show = true
        validateNode(node, lookup)
    }
    CompositionLocalProvider(LocalWidgetValidate provides validate, LocalShowErrors provides show) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(9.dp)) {
            node.str("title")?.takeIf(String::isNotBlank)?.let { Text(it, style = MaterialTheme.typography.titleMedium) }
            node.arr("children").objs().forEach { WidgetNode(it, fill = true, onAction = onAction) }
        }
    }
}

private fun validateNode(node: JsonObject, lookup: (String) -> JsonElement): Boolean {
    if (node.has("visibleWhen") && !widgetValue(node.get("visibleWhen"), lookup).widgetTruthy()) return true
    val bind = node.str("bind")
    if (bind != null) {
        val value = lookup(bind).takeUnless { it.isJsonNull } ?: widgetValue(node.get("value"), lookup)
        if (validationError(node, value) != null) return false
    }
    return node.arr("children").objs().all { validateNode(it, lookup) } &&
        node.arr("pages").objs().all { validateNode(it, lookup) }
}

private fun validationError(node: JsonObject, value: JsonElement): String? {
    val text = value.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
    val empty = value.isJsonNull || (value.isJsonPrimitive && value.asJsonPrimitive.isBoolean && !value.asBoolean) ||
        (text != null && text.isBlank())
    if (node.bool("required") && empty) return "This field is required."
    if (empty) return null
    val minLength = node.num("minLength", 0f).toInt()
    val maxLength = node.num("maxLength", 4096f).toInt()
    if (text != null && text.trim().length < minLength) return "Enter at least $minLength characters."
    if (text != null && maxLength > 0 && text.length > maxLength) return "Enter no more than $maxLength characters."
    val number = value.widgetNumber()
    val minimum = node.get("min")?.widgetNumber()
    val maximum = node.get("max")?.widgetNumber()
    if (number != null && ((minimum != null && number < minimum) || (maximum != null && number > maximum))) {
        return "Choose a value in range."
    }
    return null
}

private data class WidgetOption(val value: JsonElement, val label: String)

@Composable
internal fun WidgetControl(node: JsonObject, modifier: Modifier) {
    val state = LocalWidgetState.current ?: return
    val live = LocalWidgetValues.current
    val key = node.str("bind") ?: return
    val type = node.str("type")
    val enabled = !state.isBound(key)
    val value = state.get(key, live).takeUnless { it.isJsonNull } ?: node.get("value") ?: JsonNull.INSTANCE
    val label = node.str("label") ?: node.str("text") ?: "Value"
    val error = if (LocalShowErrors.current) validationError(node, value) else null
    val context = LocalContext.current
    fun update(next: JsonElement) = state.set(key, next)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        when (type) {
            "checkbox", "switch" -> Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                if (type == "checkbox") ChoiceCheckbox(label, value.widgetTruthy(), enabled) { update(JsonPrimitive(it)) }
                else Switch(value.widgetTruthy(), { update(JsonPrimitive(it)) }, enabled = enabled)
            }
            "slider" -> {
                val min = node.num("min", 0f)
                val max = node.num("max", 100f).coerceAtLeast(min + 1f)
                val step = node.num("step", 0f)
                val steps = if (step > 0f) ((max - min) / step).roundToInt().minus(1).coerceIn(0, 100) else 0
                val current = (value.widgetNumber()?.toFloat() ?: min).coerceIn(min, max)
                val number = JsonPrimitive(current).widgetText()
                Text("$label · $number${node.str("unit")?.let { " $it" }.orEmpty()}", style = MaterialTheme.typography.labelLarge)
                Slider(current, onValueChange = { update(JsonPrimitive(it)) }, enabled = enabled, valueRange = min..max, steps = steps)
            }
            "input", "textarea" -> OutlinedTextField(
                value = value.widgetText(),
                onValueChange = { update(JsonPrimitive(it.take(4096))) },
                label = { Text(label) },
                isError = error != null,
                modifier = Modifier.fillMaxWidth(),
                enabled = enabled,
                singleLine = type == "input",
                minLines = if (type == "textarea") 2 else 1,
                maxLines = if (type == "textarea") 4 else 1,
            )
            "select", "radio", "segmented" -> {
                val choices = node.arr("options").mapNotNull { entry ->
                    val choice = if (entry.isJsonObject) entry.asJsonObject.get("value") else entry
                    if (choice?.isJsonPrimitive != true) return@mapNotNull null
                    val name = if (entry.isJsonObject) entry.asJsonObject.str("label") else null
                    WidgetOption(choice, name ?: choice.widgetText())
                }
                val selectedIndex = choices.indexOfFirst { it.value == value }
                if (type == "select") ChoiceField(
                    label, choices.mapIndexed { index, option -> index.toString() to option.label },
                    selectedIndex.toString(), enabled,
                    onSelect = { update(choices[it.toInt()].value) },
                ) else {
                    Text(label, style = MaterialTheme.typography.labelLarge)
                    if (type == "radio") choices.forEachIndexed { index, option ->
                        Row(
                            Modifier.fillMaxWidth().selectable(selectedIndex == index, enabled = enabled, role = Role.RadioButton) {
                                update(option.value)
                            },
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            RadioButton(selectedIndex == index, onClick = null, enabled = enabled, modifier = Modifier.size(44.dp))
                            Text(option.label, style = MaterialTheme.typography.bodyMedium)
                        }
                    } else Row(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        choices.forEachIndexed { index, option ->
                            FilterChip(selectedIndex == index, { update(option.value) }, { Text(option.label) }, enabled = enabled)
                        }
                    }
                }
            }
            "date" -> {
                val date = runCatching { LocalDate.parse(value.widgetText()) }.getOrNull()
                OutlinedButton(enabled = enabled, onClick = {
                    val start = date ?: LocalDate.now()
                    DatePickerDialog(context, { _, year, month, day ->
                        update(JsonPrimitive(LocalDate.of(year, month + 1, day).toString()))
                    }, start.year, start.monthValue - 1, start.dayOfMonth).show()
                }) {
                    val formatted = date?.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
                    Text(listOfNotNull(label, formatted).joinToString(" · "))
                }
            }
            "time" -> {
                val time = runCatching { LocalTime.parse(value.widgetText()) }.getOrNull()
                OutlinedButton(enabled = enabled, onClick = {
                    val start = time ?: LocalTime.now()
                    TimePickerDialog(context, { _, hour, minute ->
                        update(JsonPrimitive(String.format(Locale.ROOT, "%02d:%02d", hour, minute)))
                    }, start.hour, start.minute, DateFormat.is24HourFormat(context)).show()
                }) {
                    val formatted = time?.format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))
                    Text(listOfNotNull(label, formatted).joinToString(" · "))
                }
            }
        }
        if (error != null) Text(error, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
internal fun WidgetAccordion(node: JsonObject, modifier: Modifier, onAction: (JsonObject) -> Unit) {
    val pages = node.arr("pages").objs().ifEmpty { node.arr("children").objs() }
    val labels = node.arr("labels")
    var selected by remember { mutableStateOf(node.num("page", -1f).toInt()) }
    val reduced = LocalAppearance.current.reducedMotion
    Column(modifier) {
        pages.forEachIndexed { index, item ->
            val expanded = selected == index
            TextButton(onClick = { selected = if (expanded) -1 else index }, modifier = Modifier.fillMaxWidth()) {
                Text(
                    labels.elementAtOrNull(index)?.widgetText() ?: item.str("title") ?: "Part ${index + 1}",
                    Modifier.weight(1f),
                )
                Icon(Icons.Filled.KeyboardArrowDown, if (expanded) "Collapse" else "Expand", Modifier.rotate(if (expanded) 180f else 0f))
            }
            if (reduced) {
                if (expanded) WidgetNode(item, fill = true, onAction = onAction)
            } else AnimatedVisibility(expanded) { WidgetNode(item, fill = true, onAction = onAction) }
        }
    }
}

@Composable
internal fun WidgetTable(node: JsonObject, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val header = node.arr("headers").takeUnless { it.isEmpty } ?: node.arr("columns")
    val rows = node.arr("rows").filterIsInstance<JsonArray>()
    Column(modifier.horizontalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        (listOf(header) + rows).filterNot { it.isEmpty }.forEachIndexed { index, row ->
            val heading = !header.isEmpty && index == 0
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                row.forEach { cell ->
                    Text(widgetDisplayText(cell), modifier = Modifier.widthIn(min = 100.dp, max = 160.dp)
                        .background(if (heading) colors.surfaceContainerHighest else colors.surfaceContainerLow,
                            RoundedCornerShape(4.dp)).padding(8.dp),
                        style = if (heading) MaterialTheme.typography.labelLarge else MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@Composable
internal fun WidgetIcon(node: JsonObject) {
    val icon = when (node.str("name") ?: node.str("icon")) {
        "check", "success" -> Icons.Filled.CheckCircle
        "warning", "alert" -> Icons.Filled.Warning
        "event", "calendar" -> Icons.Filled.Event
        "clock", "time" -> Icons.Filled.Schedule
        "chart", "analytics" -> Icons.Filled.BarChart
        "star" -> Icons.Filled.Star
        else -> Icons.Filled.Info
    }
    Icon(icon, node.str("label"), Modifier.size(node.num("size", 22f).coerceIn(14f, 48f).dp),
        tint = node.color("color") ?: MaterialTheme.colorScheme.primary)
}
