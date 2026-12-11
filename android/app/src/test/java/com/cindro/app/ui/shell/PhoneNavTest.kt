package com.cindro.app.ui.shell

import com.cindro.app.ui.design.CindroIcons
import com.cindro.app.ui.design.CindroKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneNavTest {

    @Test
    fun fourTabsInPrototypeOrder() {
        assertEquals(listOf("Home", "Bots", "Inbox", "More"), PhoneTab.entries.map { it.label })
        assertEquals(listOf("home", "chat", "inbox", "grid"), PhoneTab.entries.map { it.icon })
        assertEquals(4, PhoneTab.entries.map { it.graph }.toSet().size)
    }

    @Test
    fun tabIconsAreRealCindroIcons() {
        PhoneTab.entries.forEach { assertTrue(it.icon, CindroIcons.has(it.icon)) }
    }

    @Test
    fun eachTabRootMapsToItsTab() {
        assertEquals(PhoneTab.HOME, PhoneRoutes.tabFor(PhoneRoutes.TAB_HOME, "g_home", null))
        assertEquals(PhoneTab.BOTS, PhoneRoutes.tabFor(PhoneRoutes.TAB_BOTS, "g_bots"))
        assertEquals(PhoneTab.INBOX, PhoneRoutes.tabFor(PhoneRoutes.TAB_INBOX, "g_inbox"))
        assertEquals(PhoneTab.MORE, PhoneRoutes.tabFor(PhoneRoutes.TAB_MORE, "g_more"))
    }

    @Test
    fun searchAndSettingsBelongToMore() {
        assertEquals(PhoneTab.MORE, PhoneRoutes.tabFor(PhoneRoutes.TAB_SEARCH, "g_more"))
        assertEquals(PhoneTab.MORE, PhoneRoutes.tabFor(PhoneRoutes.TAB_SETTINGS, "g_more"))
        assertEquals(PhoneTab.MORE, PhoneRoutes.tabFor("set_appearance", "g_more"))
        // Without the graph in the hierarchy (or under the old graph names) they are still More's.
        assertEquals(PhoneTab.MORE, PhoneRoutes.tabFor(PhoneRoutes.TAB_SEARCH))
        assertEquals(PhoneTab.MORE, PhoneRoutes.tabFor("tab_settings", "g_settings"))
        assertEquals(PhoneTab.MORE, PhoneRoutes.tabFor("tab_search", "g_search"))
    }

    @Test
    fun routesOutsideTheTabsHaveNoTab() {
        assertNull(PhoneRoutes.tabFor("chat/{sessionId}?archive={archive}"))
        assertNull(PhoneRoutes.tabFor("pair", null))
        assertNull(PhoneRoutes.tabFor())
    }

    @Test
    fun barShowsOnTabRootsAndMoreListsOnlyWhenUnlocked() {
        listOf("tab_home", "tab_bots", "tab_inbox", "tab_more", "tab_search", "tab_settings").forEach {
            assertTrue(it, PhoneRoutes.showsBar(it, unlocked = true))
            assertFalse(it, PhoneRoutes.showsBar(it, unlocked = false))
        }
        listOf("settings", "set_appearance", "bot/{botId}/chat?wake={wake}", "pair", "setup").forEach {
            assertFalse(it, PhoneRoutes.showsBar(it, unlocked = true))
        }
        assertFalse(PhoneRoutes.showsBar(null, unlocked = true))
    }

    @Test
    fun routeNamesStayStable() {
        // Saved back stacks and navigate() calls elsewhere use these strings.
        assertEquals("tab_home", PhoneRoutes.TAB_HOME)
        assertEquals("tab_bots", PhoneRoutes.TAB_BOTS)
        assertEquals("tab_inbox", PhoneRoutes.TAB_INBOX)
        assertEquals("tab_search", PhoneRoutes.TAB_SEARCH)
        assertEquals("tab_settings", PhoneRoutes.TAB_SETTINGS)
        assertEquals(listOf("g_home", "g_bots", "g_inbox"), PhoneTab.entries.take(3).map { it.graph })
    }

    @Test
    fun badgeTextCapsAt99() {
        assertNull(phoneBadgeText(0))
        assertNull(phoneBadgeText(-3))
        assertEquals("1", phoneBadgeText(1))
        assertEquals("9", phoneBadgeText(9))
        assertEquals("10", phoneBadgeText(10))
        assertEquals("99", phoneBadgeText(99))
        assertEquals("99+", phoneBadgeText(100))
        assertEquals("99+", phoneBadgeText(4321))
    }

    @Test
    fun badgeGrowsIntoAPillFromTwoCharacters() {
        assertFalse(isPillBadge("7"))
        assertTrue(isPillBadge("12"))
        assertTrue(isPillBadge("99+"))
    }

    @Test
    fun moreHubHasSearchSettingsAndRealIcons() {
        val routes = MORE_ROWS.map { it.route }
        assertTrue(PhoneRoutes.TAB_SEARCH in routes)
        assertTrue(PhoneRoutes.TAB_SETTINGS in routes)
        assertEquals(routes.size, routes.toSet().size)
        MORE_ROWS.forEach { assertTrue(it.icon, CindroIcons.has(it.icon)) }
        CALL_WAYS.forEach { assertTrue(it.icon, CindroIcons.has(it.icon)) }
        assertEquals(listOf("voice", "wake", "widget"), CALL_WAYS.map { it.action })
    }

    @Test
    fun everySettingsRowHasARealIcon() {
        SETTINGS_ROWS.forEach { row ->
            assertTrue(row.route, CindroIcons.has(row.icon))
        }
        SETTINGS_ICONS.values.forEach { assertTrue(it, CindroIcons.has(it)) }
        assertEquals("sliders", SETTINGS_ROWS.first { it.route == "set_appearance" }.icon)
        assertEquals("dot3", SettingsRow("unknown_route", "X", "y").icon)
    }

    @Test
    fun inlineAllowUsesTheFirstNonDenyChoice() {
        assertEquals("once", inlineAllowScope(listOf("once", "task", "standing", "deny")))
        assertEquals("task", inlineAllowScope(listOf("deny", "task")))
        assertEquals("once", inlineAllowScope(emptyList()))
        assertNull(inlineAllowScope(listOf("deny")))
    }

    @Test
    fun riskChipKind() {
        assertEquals(CindroKind.Bad, approvalRiskKind("high"))
        assertEquals(CindroKind.Bad, approvalRiskKind(""))
        assertEquals(CindroKind.Warn, approvalRiskKind("Medium"))
        assertEquals(CindroKind.Neutral, approvalRiskKind("low"))
    }

    @Test
    fun homeBotRowsShowAStateLine() {
        assertEquals("Working · Drafting the brief", botStateLine("working", "Drafting the brief"))
        assertEquals("Idle", botStateLine("Idle", ""))
        assertEquals("Idle", botStateLine("Idle", null))
        assertEquals("Working", botStateLine("Working", "working"))
        assertEquals("Busy", botStateLine("", "Busy"))
    }
}
