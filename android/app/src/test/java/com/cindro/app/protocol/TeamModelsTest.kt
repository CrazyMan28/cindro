package com.cindro.app.protocol

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Test

class TeamModelsTest {
    @Test
    fun detailRowsShowAllSix() {
        val d = JsonParser.parseString(
            """{"policy":{"decision":"allow","layer":"routine","rule_ids":["ALLOW-routine"]},
               "route":{"brain":"codex","reason":"session default"},"duration_ms":42,
               "model":"gpt-x","provider":"codex","tokens":{"input_tokens":10,"output_tokens":3},
               "evidence":["event:s/c1"]}""",
        ).asJsonObject
        val rows = toolDetailRows(d)
        assertEquals(listOf("Policy", "Route", "Time", "Model", "Tokens", "Evidence"), rows.map { it.first })
        assertEquals("allow · routine · ALLOW-routine", rows[0].second)
        assertEquals("42 ms", rows[2].second)
        assertEquals("10 in · 3 out", rows[4].second)
    }

    @Test
    fun botParsesIdentityAndFace() {
        val b = Bot.from(
            JsonParser.parseString(
                """{"id":"b_1","name":"Forge","kind":"specialist","stage":"supervised",
                   "identity":{"body":"star","colour":"#F28B50","personality":"engineer"},
                   "face":{"state":"working"},"standing_session_id":"sess_x"}""",
            ).asJsonObject,
        )
        assertEquals("star", b.body)
        assertEquals("working", b.faceState)
        assertEquals("sess_x", b.standingSessionId)
    }
}
