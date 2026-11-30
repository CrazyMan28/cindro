package com.cindro.app.net

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.File
import java.util.UUID

/**
 * E05.05 — the phone half of "server unreachable": the chat keeps its cached view
 * and a message typed while cindro-core cannot be reached is HELD here instead of
 * failing. Each held request gets a `request_id` the first time it is queued; after
 * reconnecting the outbox is flushed in order with those same ids, so the daemon's
 * idempotency (E05.02) runs each one exactly once even if the flush is repeated.
 * A request leaves only when the server gave a definite answer.
 *
 * Also keeps the newest per-session `seq` the phone rendered, so a reconnect can
 * `session.subscribe{since_seq}` and receive exactly the missed events.
 *
 * Same rules and wire shape as the desktop's core ClientOutbox (one spec, two
 * renderers — DECISIONS.md parity).
 */
class Outbox(private val file: File? = null) {

    data class Item(val requestId: String, val method: String, val params: JsonObject, val queuedAt: Long)

    private val items = mutableListOf<Item>()
    private val lastSeq = mutableMapOf<String, Int>()

    init { load() }

    @Synchronized fun enqueue(method: String, params: JsonObject): String {
        val rid = params.get("request_id")?.takeIf { it.isJsonPrimitive }?.asString
            ?: newRequestId().also { params.addProperty("request_id", it) }
        if (items.none { it.requestId == rid }) items += Item(rid, method, params, System.currentTimeMillis())
        save()
        return rid
    }

    @Synchronized fun items(): List<Item> = items.toList()
    @Synchronized fun size(): Int = items.size

    @Synchronized fun ack(requestId: String): Boolean {
        val removed = items.removeAll { it.requestId == requestId }
        if (removed) save()
        return removed
    }

    @Synchronized fun noteSeq(sessionId: String, seq: Int) {
        if (sessionId.isEmpty() || seq < 0) return
        if (seq > (lastSeq[sessionId] ?: -1)) lastSeq[sessionId] = seq
    }

    @Synchronized fun lastSeq(sessionId: String): Int = lastSeq[sessionId] ?: -1

    /** since_seq object for session.subscribe, only for sessions with a cursor. */
    @Synchronized fun sinceSeqFor(sessionIds: Collection<String>): JsonObject =
        JsonObject().apply { sessionIds.forEach { sid -> lastSeq[sid]?.let { addProperty(sid, it) } } }

    @Synchronized fun save() {
        val f = file ?: return
        val root = JsonObject()
        root.add("items", com.google.gson.JsonArray().apply {
            items.forEach {
                add(JsonObject().apply {
                    addProperty("request_id", it.requestId)
                    addProperty("method", it.method)
                    add("params", it.params)
                    addProperty("queued_at", it.queuedAt)
                })
            }
        })
        root.add("last_seq", JsonObject().apply { lastSeq.forEach { (k, v) -> addProperty(k, v) } })
        f.parentFile?.mkdirs()
        val tmp = File(f.path + ".tmp")
        tmp.writeText(root.toString())
        if (!tmp.renameTo(f)) { f.writeText(root.toString()); tmp.delete() }
    }

    private fun load() {
        val f = file ?: return
        if (!f.exists()) return
        val root = runCatching { JsonParser.parseString(f.readText()).asJsonObject }.getOrNull() ?: return
        root.getAsJsonArray("items")?.forEach { el ->
            val o = el.takeIf { it.isJsonObject }?.asJsonObject ?: return@forEach
            val rid = o.get("request_id")?.asString ?: return@forEach
            val method = o.get("method")?.asString ?: return@forEach
            items += Item(rid, method, o.getAsJsonObject("params") ?: JsonObject(), o.get("queued_at")?.asLong ?: 0L)
        }
        root.getAsJsonObject("last_seq")?.entrySet()?.forEach { (k, v) -> lastSeq[k] = v.asInt }
    }

    companion object {
        fun newRequestId(): String = "rq-" + UUID.randomUUID().toString()
    }
}
