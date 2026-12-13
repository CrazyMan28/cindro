package com.cindro.app.ui.util

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context

/** The most text one copy puts on the clipboard. Android sends a clip to the system
 *  over Binder (about 1 MB a call), so a huge tool output would crash the app. */
internal const val MAX_CLIPBOARD_CHARS = 100_000

/** What a copy did: nothing, the whole text, or only the first [MAX_CLIPBOARD_CHARS]. */
internal enum class CopyOutcome { Nothing, Copied, CopiedStart }

/**
 * The text that is safe to put on the clipboard, and whether it was cut.
 * Tool output can carry hidden terminal control codes (an "end of paste" escape
 * plus a newline runs a command the moment it is pasted into a terminal), so every
 * control character except tab and newline is dropped; \r\n and \r become \n.
 */
internal fun clipboardText(text: String): Pair<String, Boolean> {
    val clean = StringBuilder(minOf(text.length, MAX_CLIPBOARD_CHARS))
    var i = 0
    while (i < text.length && clean.length < MAX_CLIPBOARD_CHARS) {
        val ch = text[i]
        when {
            ch == '\r' -> {
                clean.append('\n')
                if (i + 1 < text.length && text[i + 1] == '\n') i++
            }
            ch == '\n' || ch == '\t' -> clean.append(ch)
            ch.code < 0x20 || ch.code in 0x7F..0x9F -> Unit
            else -> clean.append(ch)
        }
        i++
    }
    // Never end on half of a surrogate pair.
    if (clean.isNotEmpty() && clean[clean.length - 1].isHighSurrogate()) {
        clean.setLength(clean.length - 1)
        i--
    }
    return clean.toString() to (i < text.length)
}

/** Puts [text] on the clipboard; never throws. */
internal fun copyPlainText(context: Context, text: String): CopyOutcome {
    if (text.isBlank()) return CopyOutcome.Nothing
    val (clean, cut) = clipboardText(text)
    if (clean.isBlank()) return CopyOutcome.Nothing
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return CopyOutcome.Nothing
    return runCatching { cm.setPrimaryClip(ClipData.newPlainText("Cindro chat", clean)) }
        .fold({ if (cut) CopyOutcome.CopiedStart else CopyOutcome.Copied }, { CopyOutcome.Nothing })
}
