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
            assertEquals(name, case.str("stats"), ApprovalWords.commandStats(changes))
            assertEquals(name, case.strings("lines"), ApprovalWords.lines(changes))
            assertEquals(name, case.strings("lines_all"), ApprovalWords.lines(changes, all = true))
            assertEquals(name, case.strings("details"), ApprovalWords.details(changes))
            assertEquals(name, case.str("warning"), ApprovalWords.warning(changes))
            assertEquals(name, case.str("risk_shown"), ApprovalWords.risk(changes, case.str("risk")))
            assertEquals(name, case.get("fits_inline").asBoolean, ApprovalWords.fitsInline(changes))
            assertEquals(name, case.get("cut").asBoolean, ApprovalWords.isCut(case.str("command"), expanded = false))
            assertEquals(name, case.get("ready").asBoolean, ApprovalWords.readyToApprove(changes, codeOpen = false, detailsOpen = false))
            assertEquals(name, case.get("ready_open").asBoolean, ApprovalWords.readyToApprove(changes, codeOpen = true, detailsOpen = true))
            assertEquals(name, case.str("block_reason"), ApprovalWords.blockReason(changes, codeOpen = false, detailsOpen = false))
        }
    }

    @Test
    fun hiddenCharactersBecomeVisibleMarks() {
        assertEquals("a⟨U+009C⟩b⟨U+202E⟩c⟨U+0007⟩\n\td", ApprovalWords.sanitize("a\u009cb\u202ec\u0007\n\td"))
        assertEquals("plain", ApprovalWords.sanitize("plain"))
        // Characters outside the BMP (tag characters) are marked by their whole code point.
        assertEquals("x⟨U+E0041⟩⟨U+2060⟩y", ApprovalWords.sanitize("x\uDB40\uDC41\u2060y"))
    }

    @Test
    fun cardsAndRecordsUseThePlainTitle() {
        val changes = cases().first().getAsJsonObject("changes")
        val record = ActionRecord.parse(json(
            """{"action_id":"act_1","status":"awaiting_approval","bot_name":"Cindro","label":"old label",
               "target":"device:3709/windows_terminal","changes":$changes}""",
        ))!!
        assertEquals("Cindro wants to run this on Work PC (PowerShell)", record.plainTitle)
        val done = ActionRecord.parse(json("""{"action_id":"act_1","status":"completed","changes":$changes}"""))!!
        assertEquals("Ran a command on Work PC (PowerShell)", done.plainTitle)
        val card = ApprovalCardEvent.from(json(
            """{"event":"approval.requested","data":{"approval_id":"ask_1","question":"q","card":{"title":"old title",
               "what":"device.execute","target":"device:3709/windows_terminal","choices":["once","task","deny"],
               "detail":$changes}}}""",
        ))!!
        assertEquals("Cindro wants to run this on Work PC (PowerShell)", card.plainTitle)
        assertEquals("Allow for this job", ApprovalCardEvent.label("task"))
        assertTrue(ApprovalWords.isRawTarget("device:3709/windows_terminal"))
        assertFalse(ApprovalWords.isRawTarget("Work archive"))
        assertTrue(ApprovalWords.expectsCommand(changes))
    }

    @Test
    fun longCodeIsNeverCutSilently() {
        val long = (1..40).joinToString("\n") { "Write-Output step$it" }
        assertTrue(ApprovalWords.isCut(long, expanded = false))
        assertFalse(ApprovalWords.isCut(long, expanded = true))
        assertEquals(10, ApprovalWords.collapsed(long).split("\n").size)
        assertEquals("continues, 30 more lines", ApprovalWords.more(long))
        val line = "x".repeat(1500)
        assertTrue(ApprovalWords.isCut(line, expanded = false))
        assertEquals("continues, 500 more characters", ApprovalWords.more(line))
        assertFalse(ApprovalWords.isCut("dir", expanded = false))
        // Other long text shows that it was cut, and by how much.
        assertEquals("abc… 3 more characters", ApprovalWords.clip("abcdef", 3))
        assertEquals("abc", ApprovalWords.clip("abc", 3))
    }

    @Test
    fun aJobWorkerCardNamesTheBotThatStartedTheJob() {
        val changes = cases().first().getAsJsonObject("changes")
        val record = ActionRecord.parse(json(
            """{"action_id":"act_1","status":"awaiting_approval","bot_name":"job: Hold for names","changes":$changes}""",
        ))!!
        assertEquals("Cindro", record.shownBotName)
        val plain = ActionRecord.parse(json("""{"action_id":"act_2","status":"completed","bot_name":"Ledger"}"""))!!
        assertEquals("Ledger", plain.shownBotName)
    }

    @Test
    fun unknownBotsAreCalledABot() {
        assertEquals("A bot", ApprovalWords.botName(""))
        assertEquals("Desk⟨U+202E⟩Top", ApprovalWords.botName("Desk\u202eTop"))
    }
}
