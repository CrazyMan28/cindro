package com.cindro.app.ui.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatPresentationTest {
    @Test fun recentActivityIsBoundedAndDoesNotExposeToolData() {
        val tools = (0..6).map { i -> ChatItem.ToolCall("$i", "private-name", "secret input", output = "secret output", ok = i != 6, label = "Step $i") }
        val activity = recentActivity(tools)
        assertEquals(5, activity.size)
        assertEquals("Step 2 · Completed", activity.first())
        assertEquals("Step 6 · Failed", activity.last())
        assertFalse(activity.joinToString().contains("secret"))
        assertEquals("Operation · No result recorded", recentActivity(listOf(ChatItem.ToolCall("run", "tool", null))).single())
        assertTrue(recentActivity(listOf(tools.first()) + (0 until 200).map { ChatItem.Message("m$it", "user", "message") }).isEmpty())
    }
    @Test fun simpleHidesRoutineToolsButKeepsFailuresAndImages() {
        val tool = ChatItem.ToolCall("call", "tool", "{}", output = "ok", ok = true)
        assertFalse(showChatItem(tool, detailed = false))
        assertTrue(showChatItem(tool, detailed = true))
        assertFalse(showChatItem(tool.copy(output = null, ok = null), detailed = false))
        assertTrue(showChatItem(tool.copy(ok = false), detailed = false))
        assertTrue(showChatItem(tool.copy(images = listOf("image")), detailed = false))
        assertFalse(showChatItem(ChatItem.Thinking("think", "", 1), detailed = false))
        assertTrue(showChatItem(ChatItem.Message("msg", "assistant", "hello"), detailed = false))
    }
}
