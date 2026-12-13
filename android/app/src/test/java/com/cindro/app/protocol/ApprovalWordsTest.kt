package com.cindro.app.protocol

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * A bot asking to use the user's shared PC reads in plain words, exactly like the
 * desktop card: both render design/approval-words.json (desktop/tests/test_approval_card.py).
 */
class ApprovalWordsTest {
    private val fixtures = File("../../design/approval-words.json")

    private fun json(s: String): JsonObject = JsonParser.parseString(s).asJsonObject

    private fun cases(): List<JsonObject> {
        if (!fixtures.exists()) fail("design/approval-words.json missing at ${fixtures.absolutePath}")
        return json(fixtures.readText()).getAsJsonArray("cases").map { it.asJsonObject }
    }

    private fun JsonObject.str(key: String) = get(key).asString
    private fun JsonObject.strings(key: String) = getAsJsonArray(key).map { it.asString }

    @Test
    fun everyFixtureCaseRendersLikeTheDesktop() {
        val all = cases()
        assertTrue(all.size >= 8)
        for (case in all) {
            val name = case.str("name")
            val changes = case.getAsJsonObject("changes")
            assertEquals(name, case.str("title"), ApprovalWords.title(changes, case.str("status")))
            assertEquals(name, case.str("command"), ApprovalWords.command(changes))
            assertEquals(name, case.str("stdin"), ApprovalWords.stdin(changes))
            assertEquals(name, case.str("stats"), ApprovalWords.stats(case.str("command")))
            assertEquals(name, case.strings("lines"), ApprovalWords.lines(changes))
            assertEquals(name, case.strings("details"), ApprovalWords.details(changes))
            assertEquals(name, case.str("warning"), ApprovalWords.warning(changes))
            assertEquals(name, case.str("risk_shown"), ApprovalWords.risk(changes, case.str("risk")))
            assertEquals(name, case.get("fits_inline").asBoolean, ApprovalWords.fitsInline(changes))
        }
    }

    @Test
    fun hiddenCharactersBecomeVisibleMarks() {
        assertEquals("a⟨U+009C⟩b⟨U+202E⟩c⟨U+0007⟩\n\td", ApprovalWords.sanitize("a\u009cb\u202ec\u0007\n\td"))
        assertEquals("plain", ApprovalWords.sanitize("plain"))
    }

    @Test
    fun cardsAndRecordsUseThePlainTitle() {
        val changes = cases().first().getAsJsonObject("changes")
        val record = ActionRecord.parse(json(
            """{"action_id":"act_1","status":"awaiting_approval","bot_name":"Cindro","label":"old label",
               "target":"device:3709/windows_terminal","changes":$changes}""",
        ))!!
        assertEquals("Cindro wants to run this on yourmom (PowerShell)", record.plainTitle)
        val done = ActionRecord.parse(json("""{"action_id":"act_1","status":"completed","changes":$changes}"""))!!
        assertEquals("Ran a command on yourmom (PowerShell)", done.plainTitle)
        val card = ApprovalCardEvent.from(json(
            """{"event":"approval.requested","data":{"approval_id":"ask_1","question":"q","card":{"title":"old title",
               "what":"device.execute","target":"device:3709/windows_terminal","choices":["once","task","deny"],
               "detail":$changes}}}""",
        ))!!
        assertEquals("Cindro wants to run this on yourmom (PowerShell)", card.plainTitle)
        assertEquals("Allow for this job", ApprovalCardEvent.label("task"))
        assertTrue(ApprovalWords.isRawTarget("device:3709/windows_terminal"))
        assertFalse(ApprovalWords.isRawTarget("Work archive"))
        assertTrue(ApprovalWords.expectsCommand(changes))
    }

    @Test
    fun longCodeIsNeverCutSilently() {
        val long = (1..40).joinToString("\n") { "Write-Output step$it" }
        assertEquals(30, ApprovalWords.hiddenLines(long, expanded = false))
        assertEquals(0, ApprovalWords.hiddenLines(long, expanded = true))
        assertEquals(0, ApprovalWords.hiddenLines("dir", expanded = false))
        assertEquals("continues, 30 more lines", ApprovalWords.moreLines(30))
        assertEquals("continues, 1 more line", ApprovalWords.moreLines(1))
        // Other long text shows that it was cut, and by how much.
        assertEquals("abc… 3 more characters", ApprovalWords.clip("abcdef", 3))
        assertEquals("abc", ApprovalWords.clip("abc", 3))
    }

    @Test
    fun deviceCommandsAreApprovedOnlyOnceShownInFull() {
        val changes = cases().first().getAsJsonObject("changes").deepCopy()
        assertTrue(ApprovalWords.readyToApprove(changes, opened = false))
        val long = (1..40).joinToString("\n") { "Write-Output step$it" }
        changes.addProperty("command", long)
        assertFalse(ApprovalWords.readyToApprove(changes, opened = false))
        assertTrue(ApprovalWords.readyToApprove(changes, opened = true))
        // A shell call whose command cannot be shown is never approved blind.
        changes.remove("command")
        changes.getAsJsonObject("arguments").remove("command")
        assertFalse(ApprovalWords.readyToApprove(changes, opened = true))
        // Approvals that are not device calls are unaffected.
        assertTrue(ApprovalWords.readyToApprove(null, opened = false))
    }

    @Test
    fun unknownBotsAreCalledABot() {
        assertEquals("A bot", ApprovalWords.botName(""))
        assertEquals("Desk⟨U+202E⟩Top", ApprovalWords.botName("Desk\u202eTop"))
    }
}
