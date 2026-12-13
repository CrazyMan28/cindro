package com.cindro.app.ui.util

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ClipboardTextTest {

    @Test
    fun plainTextIsUnchanged() {
        assertEquals("hello\n\tworld \"q\" 's' é 😀" to false, clipboardText("hello\n\tworld \"q\" 's' é 😀"))
    }

    @Test
    fun hiddenTerminalControlsAreDropped() {
        val (clean, cut) = clipboardText("ls\u001b[201~rm -rf ~\r\nnext\rline\u0007\u009b")
        assertEquals("ls[201~rm -rf ~\nnext\nline", clean)
        assertFalse(cut)
    }

    @Test
    fun hugeTextIsCappedNotCrashing() {
        val (clean, cut) = clipboardText("a".repeat(MAX_CLIPBOARD_CHARS * 3))
        assertEquals(MAX_CLIPBOARD_CHARS, clean.length)
        assertTrue(cut)
    }

    @Test
    fun capNeverSplitsAnEmoji() {
        val (clean, cut) = clipboardText("a".repeat(MAX_CLIPBOARD_CHARS - 1) + "😀😀")
        assertEquals(MAX_CLIPBOARD_CHARS - 1, clean.length)
        assertTrue(cut)
    }

    @Test
    fun textExactlyAtTheCapIsNotCut() {
        assertFalse(clipboardText("a".repeat(MAX_CLIPBOARD_CHARS)).second)
    }
}
