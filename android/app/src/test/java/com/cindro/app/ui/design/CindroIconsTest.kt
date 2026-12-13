package com.cindro.app.ui.design

import androidx.compose.ui.graphics.vector.PathNode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

/**
 * Pure-JVM checks of the generated line icons: the Kotlin map is the desktop's Icons.js, and
 * Compose's path parser turns every path into drawable nodes.
 */
class CindroIconsTest {

    // Unit tests run with the module dir (android/app) as the working directory.
    private val desktopIcons = File("../../desktop/qml/Icons.js")

    @Test
    fun pathsMatchTheDesktopIcons() {
        if (!desktopIcons.exists()) fail("desktop/qml/Icons.js missing at ${desktopIcons.absolutePath}")
        val entry = Regex("""^\s*"([A-Za-z0-9_]+)"\s*:\s*"([^"]*)"\s*,?\s*$""")
        val desktop = LinkedHashMap<String, String>()
        desktopIcons.readLines().forEach { line -> entry.find(line)?.let { desktop[it.groupValues[1]] = it.groupValues[2] } }
        assertTrue("no icons parsed from Icons.js", desktop.isNotEmpty())
        assertEquals(
            "CindroIconPaths.kt drifted from desktop/qml/Icons.js — run python3 design/gen_tokens.py",
            desktop,
            CindroIconPaths.all,
        )
    }

    @Test
    fun everyIconParsesToNodesStartingWithAMove() {
        for (name in CindroIcons.names) {
            val nodes = CindroIcons.nodes(name)
            assertTrue("$name parsed to no nodes", nodes.isNotEmpty())
            val first = nodes.first()
            assertTrue("$name starts with $first", first is PathNode.MoveTo || first is PathNode.RelativeMoveTo)
            // every subpath beyond the first also needs drawing commands after its move
            assertTrue("$name has only moves", nodes.any { it !is PathNode.MoveTo && it !is PathNode.RelativeMoveTo })
        }
    }

    @Test
    fun theIconsTheComponentsUseExist() {
        for (name in listOf("check", "x", "hand", "dot3", "alert", "plus", "copy")) {
            assertTrue("missing icon $name", CindroIcons.has(name))
        }
    }

    @Test
    fun unknownNamesFallBackToDot3() {
        assertFalse(CindroIcons.has("no-such-icon"))
        assertEquals(CindroIconPaths.all.getValue("dot3"), CindroIcons.pathData("no-such-icon"))
        assertEquals(CindroIcons["dot3"], CindroIcons["no-such-icon"])
    }

    @Test
    fun vectorsUseThe24GridAndAreCached() {
        val v = CindroIcons["check"]
        assertEquals(24f, v.viewportWidth)
        assertEquals(24f, v.viewportHeight)
        assertTrue(v === CindroIcons["check"])
    }
}
