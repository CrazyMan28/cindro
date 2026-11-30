package com.cindro.app.protocol

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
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
}
