package com.cindro.app.protocol

import com.google.gson.JsonObject

data class ToolAccess(val botId: String, val botName: String, val status: String, val reason: String)

data class NativeTool(
    val id: String,
    val label: String,
    val category: String,
    val description: String,
    val access: List<ToolAccess>,
    val executionTarget: String = "",
    val platforms: List<String> = emptyList(),
) {
    companion object {
        fun from(row: JsonObject): NativeTool {
            fun JsonObject.value(field: String) = get(field)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
            val access = row.getAsJsonArray("access")?.mapNotNull { element ->
                if (!element.isJsonObject) return@mapNotNull null
                val item = element.asJsonObject
                ToolAccess(item.value("bot_id"), item.value("bot"), item.value("status"), item.value("reason"))
            }.orEmpty()
            val platforms = row.getAsJsonArray("platforms")?.mapNotNull { element ->
                element.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
            }.orEmpty()
            return NativeTool(row.value("id"), row.value("label"), row.value("category"), row.value("description"),
                access, row.value("execution_target"), platforms)
        }
    }
}
