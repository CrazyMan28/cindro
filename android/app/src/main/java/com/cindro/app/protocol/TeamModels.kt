package com.cindro.app.protocol

import androidx.compose.runtime.Immutable
import com.google.gson.JsonObject

/** E13: one bot (executive / specialist / worker) as bots.list returns it. */
@Immutable
data class Bot(
    val id: String,
    val name: String,
    val kind: String,
    val stage: String,
    val body: String,
    val colour: String,
    val personality: String,
    val faceState: String,
    val archived: Boolean,
    val standingSessionId: String,
) {
    companion object {
        private fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        fun from(o: JsonObject): Bot {
            val id = o.get("identity")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
            val face = o.get("face")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
            return Bot(
                id = o.s("id"), name = o.s("name"), kind = o.s("kind"), stage = o.s("stage"),
                body = id.s("body").ifBlank { "blob" }, colour = id.s("colour").ifBlank { "#f4f4f5" },
                personality = id.s("personality"), faceState = face.s("state").ifBlank { "idle" },
                archived = o.get("archived")?.takeIf { it.isJsonPrimitive }?.asBoolean ?: false,
                standingSessionId = o.s("standing_session_id"),
            )
        }
    }
}

/** E13.11: the bot panel — every row comes from the server (bots.panel). */
@Immutable
data class BotPanel(val bot: Bot, val rows: List<Pair<String, String>>, val suggestions: List<Pair<String, String>>) {
    companion object {
        private fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        private fun JsonObject.o(k: String) = get(k)?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
        fun from(p: JsonObject): BotPanel {
            val bot = Bot.from(p.o("bot").apply { add("face", p.o("face")) })
            val lib = p.o("library")
            val vb = p.o("voice_brain")
            val comp = p.o("computer")
            val tasks = p.get("tasks")?.takeIf { it.isJsonArray }?.asJsonArray
                ?.joinToString(" · ") { t -> t.asJsonObject.let { "${it.s("title")} (${it.s("status")})" } }.orEmpty()
            val files = lib.get("files")?.takeIf { it.isJsonArray }?.asJsonArray?.size() ?: 0
            val skills = lib.get("skills")?.takeIf { it.isJsonArray }?.asJsonArray?.size() ?: 0
            val rows = listOf(
                "Now" to p.o("activity").s("label").ifBlank { "Idle" },
                "Computer" to (comp.s("state").ifBlank { "none" } + comp.s("app").takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty()),
                "Tasks" to tasks.ifBlank { "none" },
                "Library" to "$files files · ${lib.s("memories").ifBlank { "0" }} memories · $skills skills",
                "Brain" to "${vb.s("brain").ifBlank { "default" }} · ${vb.s("model").ifBlank { "default" }}",
                "Voice" to vb.s("voice").ifBlank { "default" },
            )
            val sugg = p.get("suggestions")?.takeIf { it.isJsonArray }?.asJsonArray
                ?.map { it.asJsonObject.let { o -> o.s("id") to o.s("text") } }.orEmpty()
            return BotPanel(bot, rows, sugg)
        }
    }
}
