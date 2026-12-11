package com.cindro.app.ui.design

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.util.concurrent.atomic.AtomicLong

/** The status kinds shared by chips and toasts (desktop: "" | ok | warn | bad | info). */
internal enum class CindroKind {
    Neutral, Ok, Warn, Bad, Info;

    companion object {
        /** Desktop-style kind strings; anything unknown (including "") is [Neutral]. */
        fun from(value: String?): CindroKind = when (value?.trim()?.lowercase()) {
            "ok" -> Ok
            "warn" -> Warn
            "bad" -> Bad
            "info" -> Info
            else -> Neutral
        }
    }
}

internal data class ToastItem(
    val id: Long,
    val text: String,
    val icon: String? = null,
    val kind: CindroKind = CindroKind.Neutral,
)

/**
 * The toasts on screen, oldest first (the host stacks them upward from the bottom, so the
 * newest sits lowest). At most [max] are kept: showing one more drops the oldest, like the
 * desktop ToastHost. The host removes each toast with [dismiss] once it has faded out.
 */
internal class ToastQueue(private val max: Int = 4) {
    init {
        require(max > 0) { "max must be positive" }
    }

    private val nextId = AtomicLong(1)
    private val _items = MutableStateFlow<List<ToastItem>>(emptyList())
    val items: StateFlow<List<ToastItem>> = _items.asStateFlow()

    /** Queues a toast and returns its id, or null for blank text (nothing is shown). */
    fun show(text: String, icon: String? = null, kind: CindroKind = CindroKind.Neutral): Long? {
        if (text.isBlank()) return null
        val item = ToastItem(nextId.getAndIncrement(), text, icon?.takeIf { it.isNotBlank() }, kind)
        _items.update { (it + item).takeLast(max) }
        return item.id
    }

    fun dismiss(id: Long) {
        _items.update { list -> list.filterNot { it.id == id } }
    }

    fun clear() {
        _items.value = emptyList()
    }
}

/**
 * App-wide toasts, drawn by the single [ToastHost] mounted at the app root.
 *
 *     Toasts.show("Saved", icon = "check", kind = CindroKind.Ok)
 *
 * Safe to call from any thread.
 */
internal object Toasts {
    val queue = ToastQueue()

    fun show(text: String, icon: String? = null, kind: CindroKind = CindroKind.Neutral): Long? =
        queue.show(text, icon, kind)

    /** Desktop-style overload: `Toasts.show("Saved", "check", "ok")`. */
    fun show(text: String, icon: String?, kind: String?): Long? =
        queue.show(text, icon, CindroKind.from(kind))
}
