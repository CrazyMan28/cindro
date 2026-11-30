package com.cindro.app.protocol

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MemoryEntryTest {
    @Test fun parsesE16Fields() {
        val o = JsonParser.parseString(
            """{"id":"m1","text":"Collision tunnels at speed","kind":"engineering","provenance":"claude_code",
               "owner":"b_forge","shared":false,"pinned":true,"verified":true,"created":5}"""
        ).asJsonObject
        val e = MemoryEntry.from(o)
        assertEquals("engineering", e.kind)
        assertTrue(e.pinned && e.verified)
        assertFalse(e.shared)
        assertEquals("PINNED · ENGINEERING · verified · from claude_code · b_forge (private)", e.badge())
    }

    @Test fun oldDaemonDefaults() {
        val e = MemoryEntry.from(JsonParser.parseString("""{"id":"m2","text":"Lives in Toronto"}""").asJsonObject)
        assertEquals("FACT · from you · yours", e.badge())
    }
}
