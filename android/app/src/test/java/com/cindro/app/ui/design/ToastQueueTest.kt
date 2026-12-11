package com.cindro.app.ui.design

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ToastQueueTest {

    @Test
    fun toastsStackOldestFirst() {
        val q = ToastQueue()
        q.show("one")
        q.show("two", icon = "check", kind = CindroKind.Ok)
        q.show("three")
        assertEquals(listOf("one", "two", "three"), q.items.value.map { it.text })
        val two = q.items.value[1]
        assertEquals("check", two.icon)
        assertEquals(CindroKind.Ok, two.kind)
    }

    @Test
    fun idsAreUniqueAndIncreasing() {
        val q = ToastQueue()
        val ids = (1..6).map { q.show("t$it")!! }
        assertEquals(ids.sorted(), ids)
        assertEquals(ids.size, ids.toSet().size)
    }

    @Test
    fun aFifthToastDropsTheOldest() {
        val q = ToastQueue(max = 4)
        (1..5).forEach { q.show("t$it") }
        assertEquals(listOf("t2", "t3", "t4", "t5"), q.items.value.map { it.text })
    }

    @Test
    fun dismissRemovesOnlyThatToast() {
        val q = ToastQueue()
        val a = q.show("a")!!
        val b = q.show("b")!!
        q.show("c")
        q.dismiss(b)
        assertEquals(listOf("a", "c"), q.items.value.map { it.text })
        q.dismiss(b) // already gone: no-op
        q.dismiss(a)
        assertEquals(listOf("c"), q.items.value.map { it.text })
        q.clear()
        assertTrue(q.items.value.isEmpty())
    }

    @Test
    fun blankTextShowsNothingAndBlankIconIsNone() {
        val q = ToastQueue()
        assertNull(q.show("   "))
        assertTrue(q.items.value.isEmpty())
        assertNotNull(q.show("saved", icon = ""))
        assertNull(q.items.value.single().icon)
    }

    @Test
    fun desktopKindStringsMap() {
        assertEquals(CindroKind.Ok, CindroKind.from("ok"))
        assertEquals(CindroKind.Warn, CindroKind.from("WARN"))
        assertEquals(CindroKind.Bad, CindroKind.from("bad"))
        assertEquals(CindroKind.Info, CindroKind.from(" info "))
        assertEquals(CindroKind.Neutral, CindroKind.from(""))
        assertEquals(CindroKind.Neutral, CindroKind.from(null))
        assertEquals(CindroKind.Neutral, CindroKind.from("sparkly"))
    }
}
