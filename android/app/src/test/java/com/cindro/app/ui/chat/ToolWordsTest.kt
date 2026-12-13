package com.cindro.app.ui.chat

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

/**
 * Pure-JVM check that Android's tool-row words reproduce design/tool-words.json, the same
 * fixture the desktop's ToolWords.js is checked against (design/test_tool_words_qml.mjs),
 * so a tool row reads the same sentence on Linux, Windows and Android.
 */
class ToolWordsTest {

    // Unit tests run with the module dir (android/app) as the working directory.
    private val fixtures = File("../../design/tool-words.json")

    private val fx: JsonObject by lazy {
        if (!fixtures.exists()) fail("design/tool-words.json missing at ${fixtures.absolutePath}")
        JsonParser.parseString(fixtures.readText()).asJsonObject
    }

    @Test
    fun everyCaseReadsTheFixtureSentence() {
        for (entry in fx.getAsJsonArray("cases")) {
            val c = entry.asJsonObject
            val name = c.get("name").asString
            val args = if (c.has("argsText")) c.get("argsText").asString else c.get("args").toString()
            val label = if (c.has("label")) c.get("label").asString else null
            assertEquals("$name running", c.get("running").asString, ToolWords.describe(name, args, false, label))
            assertEquals("$name done", c.get("done").asString, ToolWords.describe(name, args, true, label))
        }
    }

    @Test
    fun shownArgumentsAreCleaned() {
        for (entry in fx.getAsJsonArray("clean")) {
            val c = entry.asJsonObject
            assertEquals("clean ${c.get("in")}", c.get("out").asString, ToolWords.clean(c.get("in").asString))
        }
    }

    @Test
    fun rawViewRevealsHiddenCharacters() {
        for (entry in fx.getAsJsonArray("reveal")) {
            val c = entry.asJsonObject
            assertEquals("reveal ${c.get("in")}", c.get("out").asString, ToolWords.reveal(c.get("in").asString))
        }
    }

    @Test
    fun groupsAndServersMatchTheFixture() {
        assertEquals("groups", fx.getAsJsonArray("groups").map { it.asString }.sorted(), ToolWords.knownGroups.sorted())
        assertEquals("servers", fx.getAsJsonArray("servers").map { it.asString }.sorted(), ToolWords.knownServers.sorted())
    }

    @Test
    fun knowsExactlyTheFixtureToolsWithTheSameWords() {
        val bare = fx.getAsJsonObject("bare")
        assertEquals("known tools == fixture bare table", bare.keySet().sorted(), ToolWords.knownTools.sorted())
        for ((tool, words) in bare.entrySet()) {
            val pair = words.asJsonArray
            assertEquals("bare $tool running", pair[0].asString, ToolWords.describe(tool, "", false))
            assertEquals("bare $tool done", pair[1].asString, ToolWords.describe(tool, "", true))
        }
    }
}
