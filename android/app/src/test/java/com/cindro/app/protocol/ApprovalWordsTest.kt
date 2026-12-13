package com.cindro.app.protocol

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A bot asking to use the user's shared PC reads in plain words, same as the desktop card. */
class ApprovalWordsTest {
    private fun json(s: String): JsonObject = JsonParser.parseString(s).asJsonObject

    private val shellChanges = json(
        """{"device":"3709f1c2a4b84e5d","environment":"windows_terminal","device_name":"yourmom","place":"PowerShell",
           "where":"PowerShell/CMD on your Windows PC","tool":"shell_run",
           "arguments":{"shell":"powershell","command":"Get-ChildItem C:\\Users","cwd":"C:\\Users\\me",
                        "timeout_s":60,"elevated":true,"env":{"A":"b"}}}""",
    )

    @Test
    fun shellCommandGetsAPlainTitleAndTheCommand() {
        assertEquals("Cindro wants to run this on yourmom (PowerShell)", ApprovalWords.title("Cindro", shellChanges))
        assertEquals("Get-ChildItem C:\\Users", ApprovalWords.command(shellChanges))
        assertEquals(
            listOf("Folder: C:\\Users\\me", "Time limit (seconds): 60", "As administrator: yes"),
            ApprovalWords.argumentLines(shellChanges),
        )
    }

    @Test
    fun olderDaemonWithoutPlaceFallsBackToTheEnvironment() {
        val changes = json(
            """{"device":"3709","environment":"windows_terminal","tool":"shell_run",
               "arguments":{"shell":"cmd","command":"dir"}}""",
        )
        assertEquals("CMD", ApprovalWords.place(changes))
        assertEquals("Helper wants to run this on your device (CMD)", ApprovalWords.title("Helper", changes))
        assertEquals("Cindro wants to run this on your device (CMD)", ApprovalWords.title("", changes))
    }

    @Test
    fun otherToolsListSimpleArgumentsNeverJson() {
        val changes = json(
            """{"device":"3709","environment":"windows_workspace","device_name":"yourmom","tool":"read_file",
               "arguments":{"path":"C:\\Share\\notes.txt","max_bytes":4096,"options":{"raw":true}}}""",
        )
        assertEquals("Cindro wants to use “read file” on yourmom (shared folders)", ApprovalWords.title("Cindro", changes))
        assertEquals("", ApprovalWords.command(changes))
        assertEquals(listOf("Path: C:\\Share\\notes.txt", "Max bytes: 4096"), ApprovalWords.argumentLines(changes))
    }

    @Test
    fun nonDeviceApprovalsKeepTheirOwnTitle() {
        assertNull(ApprovalWords.title("Cindro", json("""{"text":"Create a managed workspace"}""")))
        assertNull(ApprovalWords.title("Cindro", null))
        assertTrue(ApprovalWords.isRawTarget("device:3709/windows_terminal"))
        assertFalse(ApprovalWords.isRawTarget("Work archive"))
    }

    @Test
    fun actionRecordAndCardUseThePlainTitle() {
        val record = ActionRecord.parse(json(
            """{"action_id":"act_1","status":"awaiting_approval","bot_name":"Cindro",
               "label":"Run a command on yourmom (PowerShell)","target":"device:3709f1c2a4b84e5d/windows_terminal",
               "changes":$shellChanges}""",
        ))!!
        assertEquals("Cindro wants to run this on yourmom (PowerShell)", record.plainTitle)
        val card = ApprovalCardEvent.from(json(
            """{"event":"approval.requested","data":{"approval_id":"ask_1","card":{"title":"Run a command on yourmom (PowerShell)",
               "what":"device.execute","target":"device:3709f1c2a4b84e5d/windows_terminal","choices":["once","task","deny"],
               "detail":$shellChanges}}}""",
        ))!!
        assertEquals("Cindro wants to run this on yourmom (PowerShell)", card.plainTitle)
        assertEquals("Get-ChildItem C:\\Users", ApprovalWords.command(card.detail))
        assertEquals("Always for this job", ApprovalCardEvent.label("task"))
    }
}
