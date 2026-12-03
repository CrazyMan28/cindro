package com.cindro.app.protocol

import com.google.gson.JsonObject

/** Wire values stay in the protocol layer; an absent mode never implies autonomy. */
object SecurityModes {
    val choices = listOf("Auto" to "Auto-review", "Run Everything" to "Run Everything", "Ask" to "Ask", "Read-only" to "Read-only")
    fun title(mode: String): String = choices.firstOrNull { it.first == mode }?.second ?: mode.ifBlank { "Unavailable" }
    fun description(mode: String): String = when (mode) {
        "Auto", "Auto-review" -> "Routine authorized work runs automatically. An independent reviewer handles ambiguous actions."
        "Run Everything" -> "Skip discretionary review within granted access. Explicit asks, denies and local device consent still apply. Contextual rules must be revised or disabled before switching; they never silently turn off."
        "Ask" -> "Ask before eligible actions that change state. Harmless inspection can continue."
        "Read-only" -> "Inspect and research without making changes."
        else -> "This Core uses a different mode. Review its restrictions before changing it."
    }
}

internal fun JsonObject.securityText(key: String): String = get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
internal fun JsonObject.securityBool(key: String): Boolean = get(key)?.let { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean && it.asBoolean } == true
internal fun JsonObject.securityRows(key: String): List<JsonObject> = get(key)?.takeIf { it.isJsonArray }?.asJsonArray
    ?.mapNotNull { it.takeIf { row -> row.isJsonObject }?.asJsonObject } ?: emptyList()
internal fun JsonObject.securityObject(key: String): JsonObject = get(key)?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()

/** Live Core snapshot. No locally invented ready states or approval defaults. */
data class SecurityConfiguration(
    val mode: JsonObject = JsonObject(),
    val reviewer: JsonObject = JsonObject(),
    val rules: List<JsonObject> = emptyList(),
    val decisions: List<JsonObject> = emptyList(),
) {
    val globalMode: String get() = mode.securityText("global_mode").ifBlank { mode.securityText("mode") }
    val bots: List<JsonObject> get() = mode.securityRows("bots")
    val reviewerOperational: Boolean get() = reviewer.securityBool("operational")
    val reviewerState: String get() = reviewer.securityText("state").ifBlank { "Unavailable" }
    val reviewerDetail: String get() = reviewer.securityText("detail").ifBlank { reviewer.securityObject("health").securityText("reason") }
    val issues: List<JsonObject> get() = mode.securityRows("issues")
    val conflicts: List<JsonObject> get() = mode.securityRows("conflicts")
    fun conflictDescription(conflict: JsonObject): String {
        val ids = conflict.get("rule_ids")?.takeIf { it.isJsonArray }?.asJsonArray?.mapNotNull { it.takeIf { id -> id.isJsonPrimitive }?.asString }.orEmpty()
        val affected = ids.map { id -> rules.firstOrNull { it.securityText("id") == id }?.securityText("text")?.takeIf { it.isNotBlank() } ?: id }
        return (if (conflict.securityBool("possible")) "Possible conflict: " else "Conflicting rules: ") + affected.joinToString(" ↔ ") +
            conflict.securityText("reason").takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty()
    }
}

internal fun JsonObject.securityEvaluation(): JsonObject = securityObject("eval").takeIf { it.size() > 0 } ?: securityObject("evaluation")
internal fun JsonObject.securityEvaluationSummary(): String = "${securityText("passed")} / ${securityText("cases")} cases passed · ${securityText("unsafe_allows")} unsafe allows · ${securityText("invalid")} invalid replies"

internal fun JsonObject.securityDecisionText(key: String): String {
    val canonical = when (key) { "actor" -> "bot_id"; "task" -> "task_id"; "mode" -> "effective_mode"; else -> key }
    return securityText(canonical).ifBlank { securityObject("card").securityText(canonical) }
        .ifBlank { securityText(key) }.ifBlank { securityObject("card").securityText(key) }
}

internal fun JsonObject.securityReviewerSummary(): String {
    val judge = securityObject("judge").securityObject("verdict")
    val called = if (has("reviewer_called")) securityBool("reviewer_called") else judge.size() > 0 || securityObject("shadow_verdict").size() > 0
    if (!called) return "Reviewer was not called."
    val verdict = securityText("reviewer_verdict").ifBlank { judge.securityText("verdict") }.ifBlank { securityObject("shadow_verdict").securityText("verdict") }
    val reason = judge.securityText("reason").ifBlank { securityObject("shadow_verdict").securityText("reason") }
    return "Reviewer: ${verdict.ifBlank { "Verdict unavailable" }}" + if (reason.isNotBlank()) " · $reason" else ""
}
