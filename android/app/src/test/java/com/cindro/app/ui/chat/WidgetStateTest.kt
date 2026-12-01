package com.cindro.app.ui.chat

import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetStateTest {
    private fun evaluate(source: String, initial: JsonObject = JsonObject()): JsonElement =
        widgetValue(JsonParser.parseString(source), { initial.get(it) ?: JsonNull.INSTANCE })

    @Test
    fun decimalCalculationsMatchTheDesktopContract() {
        val values = JsonObject().apply { addProperty("total", 17.257) }
        assertEquals(17.26, evaluate("""{"op":"round","args":[{"get":"total"},2]}""", values).asDouble, 0.000001)
        assertEquals(-1.0, evaluate("""{"op":"round","args":[-1.5]}""").asDouble, 0.000001)
        assertTrue(evaluate("""{"op":"divide","args":[33,0]}""").isJsonNull)
        assertTrue(evaluate("""{"op":"add","args":["001",2]}""").isJsonNull)
        assertEquals("001", JsonPrimitive("001").widgetText())
    }

    @Test
    fun durationAndLegacyTemplateFollowTheLiveDisplayContract() {
        val duration = JsonParser.parseString("""{"op":"format_duration","args":[{"get":"uptime"}]}""")
        val isBound: (String) -> Boolean = { it == "uptime" }
        assertEquals("Waiting for data", widgetDisplay(duration, { JsonNull.INSTANCE }, isBound, true))
        assertEquals("0m", widgetDisplay(duration, { JsonPrimitive(0) }, isBound, true))
        assertEquals("1d 2h 30m", widgetDisplay(duration, { JsonPrimitive(26.5) }, isBound, true))
        val raw = JsonPrimitive("Uptime: {{uptime}}")
        assertEquals("Invalid live binding", widgetDisplay(raw, { JsonNull.INSTANCE }, isBound, true))
        assertEquals(raw.asString, widgetDisplay(raw, { JsonNull.INSTANCE }, { false }, false))
    }

    @Test
    fun localEditsPreserveTypesAndNeverReplaceLiveValues() {
        val initial = JsonObject().apply {
            addProperty("tasks", 1)
            add("cpu", JsonNull.INSTANCE)
        }
        val state = WidgetState(initial, setOf("cpu"))
        state.set("tasks", JsonPrimitive("20"))
        assertEquals(1, state.get("tasks", null).asInt)
        state.set("tasks", JsonPrimitive(2))
        assertEquals(2, state.get("tasks", null).asInt)
        state.set("cpu", JsonPrimitive(99))
        assertTrue(state.get("cpu", null).isJsonNull)
        assertEquals(36, state.get("cpu", JsonObject().apply { addProperty("cpu", 36) }).asInt)
    }
}
