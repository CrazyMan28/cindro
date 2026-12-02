package com.cindro.app.ui.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatPresentationTest {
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
