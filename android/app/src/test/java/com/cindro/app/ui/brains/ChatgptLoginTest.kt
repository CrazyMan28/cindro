package com.cindro.app.ui.brains

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * F1: the ChatGPT device code the phone shows must be one Codex still polls
 * for. Mirrors desktop/tests/tst_chatgpt_login.qml (ModelSettings.js).
 */
class ChatgptLoginTest {
    private fun obj(json: String): JsonObject = JsonParser.parseString(json).asJsonObject
    private val live = obj("""{"loginId":"L2","userCode":"AB12-CD345","type":"chatgptDeviceCode",
        "verificationUrl":"https://auth.openai.com/codex/device","expiresAt":5000}""")

    @Test fun aReplyOrBroadcastWithACodeIsShown() {
        assertEquals("AB12-CD345", ChatgptLogin.next(JsonObject(), live).get("userCode").asString)
        val newer = obj("""{"loginId":"L3","userCode":"ZZ99-YY888"}""")
        assertSame(newer, ChatgptLogin.next(live, newer))
    }

    @Test fun anEndedSignInDropsItsCode() {
        for (end in listOf("""{"loginId":"L2","success":true,"error":null}""",
                           """{"loginId":"L2","success":false,"error":"Sign-in stopped. Press Get a new code."}""",
                           """{"loginId":"L2","success":false,"error":"That code expired. Press Get a new code."}""")) {
            assertEquals(JsonObject(), ChatgptLogin.next(live, obj(end)))
        }
    }

    @Test fun anOlderSignInEndingKeepsTheLiveCode() {
        assertSame(live, ChatgptLogin.next(live, obj("""{"loginId":"L1","success":false,"error":"Sign-in stopped."}""")))
    }

    @Test fun signOutOrAFailedStartShowsNoCode() {
        assertEquals(JsonObject(), ChatgptLogin.next(live, JsonObject()))
        assertEquals(JsonObject(), ChatgptLogin.next(live, live, "ChatGPT did not answer."))
    }

    @Test fun whatTheScreenSaysAfterTheCodeEnds() {
        assertEquals("Sign-in stopped. Press Get a new code." to true,
            ChatgptLogin.status(obj("""{"loginId":"L2","success":false,"error":"Sign-in stopped. Press Get a new code."}""")))
        assertEquals("Signed in to ChatGPT." to false, ChatgptLogin.status(obj("""{"loginId":"L2","success":true,"error":null}""")))
        assertEquals("ChatGPT did not answer." to true, ChatgptLogin.status(JsonObject(), "ChatGPT did not answer."))
        assertEquals("" to false, ChatgptLogin.status(JsonObject()))
    }

    @Test fun aCodePastItsExpiryIsDead() {
        assertFalse(ChatgptLogin.expired(live, 4999))
        assertTrue(ChatgptLogin.expired(live, 5000))
        assertFalse(ChatgptLogin.expired(JsonObject(), Long.MAX_VALUE))
    }

    @Test fun onlyAnHttpsPageOpens() {
        assertEquals("https://auth.openai.com/codex/device", ChatgptLogin.signInUrl(live))
        assertEquals("", ChatgptLogin.signInUrl(obj("""{"verificationUrl":"file:///etc/passwd"}""")))
        assertEquals("", ChatgptLogin.signInUrl(JsonObject()))
    }
}
