package com.cindro.app.protocol

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Test

/** E08.09: the phone parses the SAME structured card the desktop renders. */
class ApprovalCardTest {
    private fun parse(s: String) = ApprovalCardEvent.from(JsonParser.parseString(s).asJsonObject)

    @Test
    fun parsesTheDaemonCard() {
        val c = parse(
            """{"v":1,"event":"approval.requested","data":{"approval_id":"ask-1","session_id":"s1",
              "question":"send it?","risk":"high","card":{"title":"cindro wants to send","why":"Sending asks first",
              "what":"mail.send","target":"mail:alice","detail":{"kind":"args","text":"{}"},
              "destinations":["alice"],"risk":"high","safer":["Save it as a draft"],
              "choices":["once","standing","deny"],"action_hash":"abc123","policy_rev":4}}}""",
        )!!
        assertEquals("ask-1", c.approvalId)
        assertEquals("mail.send", c.what)
        assertEquals(listOf("alice"), c.destinations)
        assertEquals(listOf("once", "standing", "deny"), c.choices)
        assertEquals(4, c.policyRev)
        assertEquals("Always allow", ApprovalCardEvent.label("standing"))
        assertEquals("Allow once", ApprovalCardEvent.label("once"))
    }

    @Test
    fun cardlessAskGetsOnceAndDenyAndUnknownChoicesDrop() {
        val c = parse("""{"event":"approval.requested","data":{"approval_id":"ask-2","question":"q"}}""")!!
        assertEquals(listOf("once", "deny"), c.choices)
        val d = parse(
            """{"event":"approval.requested","data":{"approval_id":"a","card":{"choices":["once","yolo"]}}}""",
        )!!
        assertEquals(listOf("once", "deny"), d.choices)
        assertNull(parse("""{"event":"approval.resolved","data":{"approval_id":"a"}}"""))
        assertNull(parse("""{"event":"approval.requested","data":{}}"""))
    }

    /** A job worker's or helper's approval carries the bot chat it shows in (docs/TALKER_WORKER.md). */
    @Test
    fun workerApprovalCarriesItsChatAndJob() {
        val c = parse(
            """{"event":"approval.requested","data":{"approval_id":"ask-9","session_id":"worker-a",
              "chat_session_id":"chat-a","job_id":"job_1","job_title":"Post the update","question":"q",
              "card":{"title":"Post it","choices":["once","deny"]}}}""",
        )!!
        assertEquals("chat-a", c.chatSessionId)
        assertEquals("job_1", c.jobId)
        assertEquals("Post the update", c.jobTitle)
        assertTrue(c.belongsTo("chat-a"))    // the bot's chat shows it
        assertTrue(c.belongsTo("worker-a"))  // so does the worker's own session
        assertFalse(c.belongsTo("chat-b"))   // never another bot's chat
        assertFalse(c.belongsTo(null))
        val plain = parse("""{"event":"approval.requested","data":{"approval_id":"a","session_id":"s1"}}""")!!
        assertNull(plain.chatSessionId)
        assertEquals("", plain.jobTitle)
        assertTrue(plain.belongsTo("s1"))
        assertFalse(plain.belongsTo("s2"))
        val global = parse("""{"event":"approval.requested","data":{"approval_id":"g"}}""")!!
        assertTrue(global.belongsTo("s2"))   // no session: shown in any open chat
    }
}
