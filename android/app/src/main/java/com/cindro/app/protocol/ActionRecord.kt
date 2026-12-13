package com.cindro.app.protocol

import com.google.gson.JsonObject

/** User-visible state of a Core action. Authorization tokens are held by the approval registry. */
data class ActionRecord(
    val id: String,
    val approvalId: String,
    val status: String,
    val continuation: String,
    val botId: String,
    val botName: String,
    val label: String,
    val target: String,
    val targetLabel: String,
    val reason: String,
    val decisionSource: String,
    val risk: String,
    val changes: String,
    val tool: String,
    val operation: String,
    val taskId: String,
    val createdAt: Long?,
    val updatedAt: Long?,
    val expiresAt: Long?,
    val approvalRequired: Boolean,
    val canCancel: Boolean,
    val resultSummary: String,
    val result: JsonObject?,
    val error: String,
    /** The daemon's structured `changes` (device, tool, arguments) for plain-words approvals. */
    val changeDetail: JsonObject? = null,
) {
    /** The title a person reads: plain words for device calls, the daemon's label otherwise. */
    val plainTitle: String get() = ApprovalWords.title(changeDetail, status).ifEmpty { label }

    /**
     * The bot a person reads: for a device call, the bot whose permission it uses
     * (for a job, the bot that started it, not the job's worker); "A bot" if unknown.
     */
    val shownBotName: String get() = ApprovalWords.botName(changeDetail, botName)

    val stateLabel: String get() = when (status) {
        "requested" -> "Requested"
        "evaluating_policy" -> "Checking permissions"
        "awaiting_approval" -> "Waiting for your approval"
        "authorized" -> "Authorized"
        "queued" -> if (approvalRequired) "Approved · queued for execution" else "Queued for execution"
        "executing" -> "Executing"
        "completed" -> "Completed"
        "denied" -> "Denied"
        "expired" -> "Expired"
        "canceled" -> "Canceled"
        "failed" -> "Failed"
        "uncertain", "uncertain_execution" -> "Execution outcome uncertain"
        else -> "Status unavailable"
    }

    val continuationLabel: String get() = when (continuation) {
        "wait" -> if (status == "awaiting_approval") "Task suspended until this action resolves" else "Resume the task with the outcome"
        "notify" -> "Bot can continue · notify it of the outcome"
        "silent" -> "Bot can continue · save the outcome without waking it"
        else -> ""
    }

    val problem: Boolean get() = status in setOf("failed", "uncertain", "uncertain_execution")
    val decisionLabel: String get() = when (decisionSource) {
        "routine" -> "Routine authorization"
        "allow" -> "Policy rule"
        "standing_grant" -> "Standing permission"
        "classifier" -> "Security judge"
        "hard_deny" -> "Security policy block"
        "mandatory_ask" -> "Required approval"
        "fail_closed" -> "Approval required while judge is unavailable"
        "mode" -> "Current security mode"
        else -> ""
    }

    companion object {
        private fun JsonObject.text(key: String): String =
            get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString.orEmpty()

        private fun JsonObject.obj(key: String): JsonObject? =
            get(key)?.takeIf { it.isJsonObject }?.asJsonObject

        private fun JsonObject.time(key: String): Long? =
            get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }
                ?.let { runCatching { it.asLong }.getOrNull() }?.takeIf { it > 0 }

        private fun JsonObject.flag(key: String): Boolean =
            get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean == true

        fun parseEvent(frame: JsonObject): ActionRecord? =
            if (frame.text("event") == "action.updated") frame.obj("data")?.let(::parse) else null

        fun parseSnapshot(result: JsonObject): List<ActionRecord> =
            result.get("actions")?.takeIf { it.isJsonArray }?.asJsonArray
                ?.mapNotNull { if (it.isJsonObject) parse(it.asJsonObject) else null }.orEmpty()

        fun parse(payload: JsonObject): ActionRecord? {
            val data = payload.obj("action") ?: payload
            val id = data.text("action_id").ifBlank { return null }
            val status = data.text("status").ifBlank { return null }
            return ActionRecord(
                id = id,
                approvalId = data.text("approval_id"),
                status = status,
                continuation = data.text("continuation"),
                botId = data.text("bot_id"),
                botName = data.text("bot_name"),
                label = data.text("label").ifBlank { "Bot action" },
                target = data.text("target"),
                targetLabel = data.text("target_label"),
                reason = data.text("reason"),
                decisionSource = data.text("decision_source"),
                risk = data.text("risk"),
                changes = data.obj("changes")?.text("text").orEmpty(),
                tool = data.text("tool"),
                operation = data.text("operation"),
                taskId = data.text("task_id"),
                createdAt = data.time("created_at"),
                updatedAt = data.time("updated_at"),
                expiresAt = data.time("expires_at"),
                approvalRequired = data.flag("approval_required"),
                canCancel = data.flag("can_cancel"),
                resultSummary = data.text("result_summary"),
                result = data.obj("result"),
                error = data.text("error").ifBlank { data.obj("error")?.text("message").orEmpty() },
                changeDetail = data.obj("changes"),
            )
        }
    }
}
