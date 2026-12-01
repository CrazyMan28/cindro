package com.cindro.app.ui.chat

import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.staticCompositionLocalOf
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import kotlin.math.floor
import kotlin.math.pow

internal class WidgetState(
    private val defaults: JsonObject,
    private val bindings: Set<String>,
    private val edits: MutableMap<String, JsonElement> = mutableStateMapOf(),
) {
    fun get(key: String, live: JsonObject?): JsonElement {
        if (key in bindings) return live?.get(key) ?: JsonNull.INSTANCE
        val initial = defaults.get(key) ?: return JsonNull.INSTANCE
        return edits[key]?.takeIf { matchesDeclaredType(initial, it) } ?: initial
    }

    fun set(key: String, value: JsonElement) {
        val initial = defaults.get(key) ?: return
        if (key in bindings || !matchesDeclaredType(initial, value)) return
        edits[key] = if (value.isJsonPrimitive && value.asJsonPrimitive.isString)
            JsonPrimitive(value.asString.take(512)) else value
    }

    private fun matchesDeclaredType(initial: JsonElement, value: JsonElement): Boolean {
        if (value.isJsonNull) return true
        if (!value.isJsonPrimitive) return false
        val primitive = value.asJsonPrimitive
        if (primitive.isNumber && !primitive.asDouble.isFinite()) return false
        if (initial.isJsonNull) return true
        if (!initial.isJsonPrimitive) return false
        val declared = initial.asJsonPrimitive
        return primitive.isNumber == declared.isNumber &&
            primitive.isString == declared.isString && primitive.isBoolean == declared.isBoolean
    }

    fun isBound(key: String) = key in bindings
    val hasBindings: Boolean get() = bindings.isNotEmpty()
}

internal val LocalWidgetState = staticCompositionLocalOf<WidgetState?> { null }
internal val LocalWidgetValues = staticCompositionLocalOf<JsonObject?> { null }
internal val LocalWidgetLocalOnly = staticCompositionLocalOf { false }

private val widgetTemplate = Regex("""\${'$'}\{[^{}\n]+\}|\{\{[^{}\n]+\}\}|\{\s*["']?(?:get|op)["']?\s*:""")

internal fun widgetDisplay(
    source: JsonElement?, lookup: (String) -> JsonElement, isBound: (String) -> Boolean,
    hasBindings: Boolean, pending: String = "Waiting for data",
): String? {
    if (hasBindings && source != null && source.isJsonPrimitive && source.asJsonPrimitive.isString &&
        widgetTemplate.containsMatchIn(source.asString)) return "Invalid live binding"
    val result = widgetValue(source, lookup)
    if (result.isJsonPrimitive) return result.widgetText()
    return if (hasBindings && referencesBinding(source, isBound)) pending else null
}

private fun referencesBinding(value: JsonElement?, isBound: (String) -> Boolean, depth: Int = 0): Boolean {
    val obj = value as? JsonObject ?: return false
    if (depth > 12) return false
    val key = obj.get("get")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
    if (key != null) return isBound(key)
    val args = obj.get("args")?.takeIf { it.isJsonArray }?.asJsonArray ?: return false
    return args.size() <= 16 && args.any { referencesBinding(it, isBound, depth + 1) }
}

internal fun widgetValue(expression: JsonElement?, lookup: (String) -> JsonElement, depth: Int = 0): JsonElement {
    if (expression == null || depth > 12) return JsonNull.INSTANCE
    if (!expression.isJsonObject) return expression
    val objectValue = expression.asJsonObject
    if (objectValue.has("get")) {
        val key = objectValue.get("get")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
        return key?.let(lookup) ?: JsonNull.INSTANCE
    }
    val operation = objectValue.get("op")?.takeIf { it.isJsonPrimitive }?.asString ?: return JsonNull.INSTANCE
    val args = objectValue.get("args")?.takeIf { it.isJsonArray }?.asJsonArray ?: return JsonNull.INSTANCE
    if (args.size() > 16) return JsonNull.INSTANCE
    fun arg(index: Int) = if (index < args.size()) widgetValue(args[index], lookup, depth + 1) else JsonNull.INSTANCE
    if (operation == "if") return arg(if (arg(0).widgetTruthy()) 1 else 2)
    if (operation == "and") return JsonPrimitive(!args.isEmpty && (0 until args.size()).all { arg(it).widgetTruthy() })
    if (operation == "or") return JsonPrimitive((0 until args.size()).any { arg(it).widgetTruthy() })
    if (operation == "not") return JsonPrimitive(!arg(0).widgetTruthy())
    if (operation == "eq") return JsonPrimitive(arg(0) == arg(1))
    if (operation == "concat") return JsonPrimitive((0 until args.size()).joinToString("") { arg(it).widgetText() }.take(4_096))
    if (operation == "lt" || operation == "gt") {
        val a = arg(0).widgetNumber()
        val b = arg(1).widgetNumber()
        return JsonPrimitive(a != null && b != null && if (operation == "lt") a < b else a > b)
    }
    val nums = (0 until args.size()).map { arg(it).widgetNumber() ?: return JsonNull.INSTANCE }
    if (nums.isEmpty()) return JsonNull.INSTANCE
    val a = nums[0]
    val b = nums.getOrNull(1) ?: 0.0
    if (operation == "format_duration") {
        if (a < 0 || a > 1e9) return JsonNull.INSTANCE
        val minutes = floor(a * 60 + 1e-7).toLong()
        val days = minutes / (24 * 60)
        val hours = minutes / 60 % 24
        return JsonPrimitive(buildString {
            if (days > 0) append("${days}d ")
            if (days > 0 || hours > 0) append("${hours}h ")
            append("${minutes % 60}m")
        })
    }
    val value = when (operation) {
        "add" -> nums.sum()
        "subtract" -> if (nums.size >= 2) a - b else return JsonNull.INSTANCE
        "multiply" -> nums.fold(1.0, Double::times)
        "divide" -> if (b == 0.0) return JsonNull.INSTANCE else a / b
        "min" -> nums.min()
        "max" -> nums.max()
        "round" -> {
            val factor = 10.0.pow(b.coerceIn(0.0, 6.0))
            floor(a * factor + 0.5) / factor
        }
        else -> return JsonNull.INSTANCE
    }
    return if (value.isFinite()) JsonPrimitive(value) else JsonNull.INSTANCE
}

internal fun JsonElement.widgetTruthy(): Boolean = when {
    !isJsonPrimitive -> false
    asJsonPrimitive.isBoolean -> asBoolean
    asJsonPrimitive.isNumber -> asDouble != 0.0
    else -> asString.isNotEmpty()
}

internal fun JsonElement.widgetText(): String = if (isJsonPrimitive) {
    val number = if (asJsonPrimitive.isNumber) widgetNumber() else null
    if (number != null && number == number.toLong().toDouble()) number.toLong().toString() else asString
} else ""

internal fun JsonElement.widgetNumber(): Double? =
    takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asDouble?.takeIf(Double::isFinite)
