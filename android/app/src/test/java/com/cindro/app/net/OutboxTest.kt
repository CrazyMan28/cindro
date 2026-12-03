package com.cindro.app.net

import com.google.gson.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

/** E05.05: held sends keep their request_id across an app restart; seq cursor resumes. */
class OutboxTest {

    private fun msg(text: String) = JsonObject().apply {
        addProperty("session_id", "s1"); addProperty("text", text)
    }

    @Test fun heldRequestsSurviveRestartAndAckOnce() {
        val dir = Files.createTempDirectory("outbox").toFile()
        val f = File(dir, "sub/outbox.json")
        val ob = Outbox(f)
        val r1 = ob.enqueue("session.send", msg("hello"))
        val r2 = ob.enqueue("session.send", msg("second"))
        assertNotEquals(r1, r2)
        assertEquals(r1, ob.items()[0].params.get("request_id").asString)
        // re-queueing the same id does not duplicate
        ob.enqueue("session.send", msg("hello").apply { addProperty("request_id", r1) })
        assertEquals(2, ob.size())
        ob.noteSeq("s1", 7); ob.noteSeq("s1", 3); ob.save()

        val again = Outbox(f) // process death while offline
        assertEquals(listOf(r1, r2), again.items().map { it.requestId })
        assertEquals(7, again.lastSeq("s1"))
        val since = again.sinceSeqFor(listOf("s1", "s2"))
        assertEquals(1, since.size()); assertEquals(7, since.get("s1").asInt)
        assertTrue(again.ack(r1)); assertFalse(again.ack(r1))
        assertEquals(listOf(r2), Outbox(f).items().map { it.requestId })
        dir.deleteRecursively()
    }

    @Test fun explicitTaskReplacementStaysBoundToTheSameOfflineMessage() {
        val dir = Files.createTempDirectory("outbox-task-scope").toFile()
        try {
            val file = File(dir, "outbox.json")
            val outbox = Outbox(file)
            val newTask = outbox.enqueue("session.send", msg("Fix CI and open a PR for project A").apply {
                addProperty("replace_task_scope", true)
            })
            val continuation = outbox.enqueue("session.send", msg("Use the existing test runner"))
            val resumed = Outbox(file)
            assertEquals(newTask, resumed.items()[0].requestId)
            assertTrue(resumed.items()[0].params.get("replace_task_scope").asBoolean)
            assertEquals("Fix CI and open a PR for project A", resumed.items()[0].params.get("text").asString)
            assertEquals(continuation, resumed.items()[1].requestId)
            assertFalse(resumed.items()[1].params.has("replace_task_scope"))
        } finally { dir.deleteRecursively() }
    }
}
