package com.cindro.app.widget

import com.google.gson.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetLauncherSnapshotTest {
    @Test
    fun displayOnlyPreviewUsesCurrentValuesAndStripsState() {
        val spec = """
            {"type":"card","state":{"cpu":12,"privateDraft":"not a row","show":true},
             "bindings":{"cpu":"core.cpu_percent","history":"core.cpu_samples"},"children":[
               {"type":"gauge","label":"CPU","value":{"get":"cpu"},"min":0,"max":100,"unit":"%"},
               {"type":"table","headers":["Metric","Value"],"rows":[["Response",{"op":"add","args":[2,3]}]]},
               {"type":"text","text":{"get":"privateDraft"},"visibleWhen":false},
               {"type":"chart","kind":"line","title":"CPU history","labels":["Morning","Now"],
                "series":[{"label":"CPU","values":{"get":"history"}}]}
             ]}
        """.trimIndent()
        val preview = WidgetLauncherSnapshot.create(spec, """{"cpu":42,"history":[12,42],"show":false}""", "Core health")
        assertNotNull(preview)
        val rows = textRows(preview!!)
        assertEquals(listOf(
            "Core health", "Read-only preview", "CPU · 42 %", "Metric · Value", "Response · 5",
            "CPU history", "CPU (Now) · 42",
        ), rows)
        assertFalse(preview.has("state"))
        assertFalse(preview.has("bindings"))
        assertFalse(preview.toString().contains("privateDraft"))
        assertEquals(0.42, preview.getAsJsonArray("children")[3].asJsonObject.get("value").asDouble, 0.0001)
    }

    @Test
    fun unavailableLiveReadingNeverUsesItsStateDefault() {
        val spec = """
            {"type":"progress","label":"CPU","value":{"get":"cpu"},"min":0,"max":100,
             "state":{"cpu":12},"bindings":{"cpu":"core.cpu_percent"}}
        """.trimIndent()
        assertEquals(
            listOf("Cindro widget", "Read-only preview", "CPU · Unavailable"),
            textRows(WidgetLauncherSnapshot.create(spec, null, "")!!),
        )
    }

    @Test
    fun interactiveAndMediaCardsStayInChatEvenWhenControlsAreHidden() {
        for (type in listOf("form", "switch", "input", "date", "button", "tabs", "image", "link", "video")) {
            val spec = """
                {"type":"column","children":[
                    {"type":"text","text":"Available"},
                    {"type":"$type","visibleWhen":false}
                ]}
            """.trimIndent()
            assertNull(type, WidgetLauncherSnapshot.create(spec, null, "Tools"))
        }
        assertNull(WidgetLauncherSnapshot.create("not JSON", null, "Invalid"))
    }

    @Test
    fun longContentRemainsBoundedAndMarkedAsPartial() {
        val rows = (1..20).joinToString(",") { """{"text":"Item $it"}""" }
        val title = "A\nB\u202E"
        val preview = WidgetLauncherSnapshot.create("""{"type":"timeline","rows":[$rows]}""", null, title)!!
        val summary = textRows(preview)
        assertEquals("A B", summary.first())
        assertEquals(15, summary.size)
        assertEquals("Open Cindro for more", summary.last())
        assertTrue(summary.contains("Item 12"))
        assertFalse(summary.contains("Item 13"))
    }

    private fun textRows(spec: JsonObject) = spec.getAsJsonArray("children").mapNotNull {
        it.asJsonObject.get("text")?.asString
    }
}
