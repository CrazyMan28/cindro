package com.cindro.app.protocol

import com.google.gson.JsonObject

data class DeviceProvider(
    val id: String,
    val name: String,
    val platform: String,
    val kind: String,
    val version: String,
    val state: String,
    val lastSeen: Long,
    val readyTools: Int,
    val runningOperations: Int,
    val catalogApproved: Boolean,
    val access: List<ProviderBotAccess>,
    val environments: List<ProviderEnvironment>,
) {
    companion object {
        fun from(result: JsonObject): List<DeviceProvider> {
            val bots = result.objects("bots").associate { it.text("id") to it.text("name") }
            return result.objects("devices").mapNotNull { row ->
                val id = row.text("device_id")
                if (id.isEmpty() || row.get("protocol_version")?.asInt?.let { it > 0 } != true) return@mapNotNull null
                val grants = row.getAsJsonObject("grants")
                DeviceProvider(
                    id, row.text("name"), row.text("platform"), row.text("kind"), row.text("provider_version"),
                    row.text("state"), row.get("last_seen")?.asLong ?: 0L, row.get("ready_tools")?.asInt ?: 0,
                    row.getAsJsonArray("running_operations")?.size() ?: 0, row.get("pinned")?.asBoolean == true,
                    bots.map { (bot, name) -> ProviderBotAccess(name.ifEmpty { bot }, grants?.text(bot).orEmpty()) },
                    row.objects("environments").map { environment ->
                        ProviderEnvironment(environment.text("id"), environment.text("type"),
                            environment.objects("tools").map { tool ->
                                ProviderTool(tool.text("name"), tool.text("description"), tool.text("state"),
                                    tool.strings("dependencies"), tool.strings("permissions"))
                            })
                    },
                )
            }
        }
    }
}

data class ProviderBotAccess(val name: String, val grant: String)

data class ProviderEnvironment(val id: String, val type: String, val tools: List<ProviderTool>)

data class ProviderTool(
    val name: String,
    val description: String,
    val state: String,
    val dependencies: List<String>,
    val permissions: List<String>,
)

private fun JsonObject.text(key: String) = get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()

private fun JsonObject.objects(key: String) = getAsJsonArray(key)?.mapNotNull {
    it.takeIf { item -> item.isJsonObject }?.asJsonObject
}.orEmpty()

private fun JsonObject.strings(key: String) = getAsJsonArray(key)?.mapNotNull {
    it.takeIf { item -> item.isJsonPrimitive && item.asJsonPrimitive.isString }?.asString
}.orEmpty()
