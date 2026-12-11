package com.cindro.app.ui.chat

import androidx.compose.runtime.Immutable

/** A renderable chat item folded from the NormalizedBrainEvent stream (Contract B).
 *
 *  Every variant is @Immutable: once folded, an item's fields never mutate (an
 *  update produces a NEW instance with the same id). That lets Compose skip
 *  recomposing unchanged rows in the LazyColumn — important once a chat has 95+
 *  items, where ToolCall's `List<String>` would otherwise mark the type unstable
 *  and re-run every bubble on each new event. */
sealed interface ChatItem {
    val id: String

    /** A user or assistant text bubble. */
    @Immutable
    data class Message(
        override val id: String,
        val role: String,
        val text: String,
        /** True while this assistant reply is still arriving — drives the typewriter reveal. */
        val streaming: Boolean = false,
        val senderName: String = "",
    ) : ChatItem

    /** Streaming reasoning ("thinking") — shown dimmed, collapsible. [endedAtMs]
     *  is null while still accumulating for the current turn; stamped once the
     *  turn moves past thinking (see ChatViewModel.freezeThinking). */
    @Immutable
    data class Thinking(
        override val id: String,
        val text: String,
        val startedAtMs: Long,
        val endedAtMs: Long? = null,
    ) : ChatItem

    /** A tool invocation; [output] / [ok] fill in when the matching tool_result arrives.
     *  [images] holds any base64 image blobs found in the result (e.g. a screenshot
     *  tool returning PNGs) so the chat can render them instead of a wall of base64. */
    @Immutable
    data class ToolCall(
        override val id: String,
        val name: String,
        val argsJson: String?,
        val output: String? = null,
        val ok: Boolean? = null,
        val images: List<String> = emptyList(),
        val server: String? = null,
        /** E13.07 human label; E13.10 detail rows (shown in Detailed). */
        val label: String? = null,
        val detail: List<Pair<String, String>> = emptyList(),
    ) : ChatItem

    /** A code diff the brain produced. */
    @Immutable
    data class Diff(override val id: String, val path: String, val patch: String) : ChatItem

    /** An approval the daemon is waiting on — gated behind biometrics to respond. */
    @Immutable
    data class Approval(
        override val id: String,
        val approvalId: String,
        val summary: String,
        val risk: String,
        val resolved: String? = null, // null | "allow" | "deny" | "always"
        /** E08.09: the structured policy card (registry asks); null = legacy card. */
        val card: com.cindro.app.protocol.ApprovalCardEvent? = null,
        val action: com.cindro.app.protocol.ActionRecord? = null,
        val actionState: String? = null,
        val actionError: String? = null,
    ) : ChatItem

    @Immutable
    data class ConnectorSettings(
        override val id: String,
        val service: String = "",
        val botId: String = "",
        val purpose: String = "",
    ) : ChatItem

    @Immutable
    data class SetupReview(override val id: String, val name: String?, val specialistCardId: String? = null) : ChatItem

    /** A turn-level error. */
    @Immutable
    data class Error(override val id: String, val message: String) : ChatItem

    /** A file Cindro sent to the phone (jarvis_send_file -> file.offer). Images render
     *  inline; any other type shows a saveable file card. */
    @Immutable
    data class FileOffer(
        override val id: String,
        val name: String,
        val mime: String?,
        val size: Long?,
        val b64: String?,
    ) : ChatItem

    @Immutable
    data class Attachment(
        override val id: String,
        val fileId: String,
        val sessionId: String,
        val title: String,
    ) : ChatItem {
        companion object {
            fun from(event: com.cindro.app.protocol.BrainEvent, sessionId: String): Attachment? {
                if (event.str("mime") != "image/png" || sessionId.isBlank()) return null
                val fileId = event.str("file_id")?.takeIf { it.isNotBlank() } ?: return null
                return Attachment(
                    id = "attachment-$fileId",
                    fileId = fileId,
                    sessionId = sessionId,
                    title = event.str("caption")?.takeIf { it.isNotBlank() } ?: "Desktop screenshot",
                )
            }
        }
    }

    /** A canvas/widget the model rendered (render_widget -> widget.render). [specJson]
     *  is the raw DSL tree the phone draws via WidgetRenderer; a later event with the
     *  same [id] replaces it in place (live updates). */
    @Immutable
    data class Widget(
        override val id: String,
        val title: String,
        val specJson: String,
        val liveValues: String? = null,
        val serverOwned: Boolean = false,
        val sessionId: String? = null,
    ) : ChatItem
}

/** Locally-attached photo pending send (mime + base64 + a thumbnail uri string). */
data class PendingImage(val mime: String, val b64: String, val previewUri: String)

/** E13.10 Simple / Detailed chat (Detailed shows tool names + the detail record). */
val LocalDetailedChat = androidx.compose.runtime.compositionLocalOf { false }

/** Presentation only: the original items remain available when Detail is selected. */
internal fun showChatItem(item: ChatItem, detailed: Boolean): Boolean {
    if (detailed) return true
    return when (item) {
        is ChatItem.Thinking -> false
        is ChatItem.ToolCall -> item.ok == false || item.images.isNotEmpty()
        else -> true
    }
}

/** Only recorded labels and outcomes; arguments and tool output stay private. */
internal fun recentActivity(items: List<ChatItem>, limit: Int = 5): List<String> =
    items.asReversed().asSequence().take(200).filterIsInstance<ChatItem.ToolCall>()
        .take(limit.coerceIn(0, 5)).toList().asReversed().map { tool ->
        val label = tool.label?.trim()?.take(100)?.takeIf { it.isNotEmpty() } ?: "Operation"
        val status = when {
            tool.ok == false -> "Failed"
            tool.ok == true -> "Completed"
            tool.output != null -> "Recorded"
            else -> "No result recorded"
        }
        "$label · $status"
    }
