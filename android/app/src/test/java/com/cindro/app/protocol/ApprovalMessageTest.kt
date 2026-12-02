package com.cindro.app.protocol

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Test

/** E10.03: the phone signs exactly the bytes core/src/ApprovalProof.cpp verifies. */
class ApprovalMessageTest {
    @Test
    fun canonicalIsSortedJcs() {
        assertEquals(
            """{"a":"x\"y","b":12,"c":"\u0001"}""".replace("\\u0001", "\\u0001"),
            ApprovalMessage.canonical(mapOf("c" to "\u0001", "b" to 12L, "a" to "x\"y")),
        )
    }

    @Test
    fun messageMatchesTheServerLayout() {
        val ch = JsonParser.parseString(
            """{"approval_id":"ask-1","nonce":"n0nce","action_hash":"abc","policy_rev":7,
               "expires_at":2000000,"scopes":["once"],"daemon_fp":"fp-core"}""",
        ).asJsonObject
        val msg = String(ApprovalMessage.message(ch, "once", "biometric", "dev-phone"), Charsets.UTF_8)
        assertEquals(
            "cindro-approval-v1\n" +
                """{"action_hash":"abc","approval_id":"ask-1","daemon_fp":"fp-core","device_id":"dev-phone",""" +
                """"expires_at":2000000,"method":"biometric","nonce":"n0nce","policy_rev":7,"scope":"once"}""",
            msg,
        )
        assertEquals(
            "cindro-approval-key-v1\nN\nd1\nbio",
            String(ApprovalMessage.enrolMessage("N", "d1", "bio"), Charsets.UTF_8),
        )
    }
}
