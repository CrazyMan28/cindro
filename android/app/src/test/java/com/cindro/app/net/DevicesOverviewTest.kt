package com.cindro.app.net

import com.cindro.app.ui.home.parseDevicesOverview
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Test

/** E04.07: the Android Devices card reads devices.overview the same way the desktop does. */
class DevicesOverviewTest {
    @Test fun parsesServerLaptopPhoneWithToolsAndWaiting() {
        val ov = JsonParser.parseString(
            """{"server":{"name":"cindro-core","kind":"server"},"work_waiting":2,
              "devices":[
               {"id":"p","name":"S25+","kind":"phone","online":true,"tools":[],"lend":{"paused":false}},
               {"id":"l","name":"victus","kind":"laptop","online":true,"work_waiting":2,"lend":{"paused":false},
                "tools":[{"tool":"laptop.files.read","mode":"on"},{"tool":"desktop.real.takeover","mode":"asks"}]},
               {"id":"w","name":"victus-win","kind":"laptop","online":false,"tools":[],"lend":{}}]}"""
        ).asJsonObject
        val (list, waiting) = parseDevicesOverview(ov)
        assertEquals(2, waiting)
        assertEquals(listOf("server", "p", "l", "w"), list.map { it.id })
        assertEquals("Lends nothing", list[1].tools)
        assertEquals("files.read · desktop.real.takeover (asks)", list[2].tools)
        assertEquals("Offline — tools paused", list[3].tools)
        assertEquals(2, list[2].waiting)
    }
}
