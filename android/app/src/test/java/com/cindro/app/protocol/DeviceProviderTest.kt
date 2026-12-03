package com.cindro.app.protocol

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class DeviceProviderTest {
    @Test fun offlineProviderRetainsInventoryAndCompanionGrants() {
        val payload = JsonParser.parseString("""
            {
              "bots": [{"id":"exec", "name":"Executive"}, {"id":"worker", "name":"Specialist"}],
              "devices": [
                {"device_id":"phone", "protocol_version":0},
                {"device_id":"laptop", "protocol_version":1, "name":"Victus", "state":"offline",
                 "last_seen":123456789, "pinned":false, "ready_tools":0, "grants":{"exec":"a"},
                 "environments":[{"id":"windows_real", "type":"real", "tools":[
                   {"name":"screen_ocr", "state":"offline", "dependencies":["OCR"], "permissions":["local consent"]}
                 ]}]}
              ]
            }
        """.trimIndent()).asJsonObject
        val provider = DeviceProvider.from(payload).single()
        assertEquals("laptop", provider.id)
        assertEquals("offline", provider.state)
        assertEquals(123456789L, provider.lastSeen)
        assertEquals(0, provider.readyTools)
        assertFalse(provider.catalogApproved)
        assertEquals(listOf(ProviderBotAccess("Executive", "a"), ProviderBotAccess("Specialist", "")), provider.access)
        val tool = provider.environments.single().tools.single()
        assertEquals("screen_ocr", tool.name)
        assertEquals("offline", tool.state)
        assertEquals(listOf("OCR"), tool.dependencies)
        assertEquals(listOf("local consent"), tool.permissions)
    }
}
