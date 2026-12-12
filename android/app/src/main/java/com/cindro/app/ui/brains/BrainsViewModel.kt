package com.cindro.app.ui.brains

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Bot
import com.google.gson.JsonObject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class ModelProvider(val id: String, val name: String, val initials: String) {
    fun location(host: String) = when (id) {
        "claude" -> "Laptop"
        "server_claude" -> "cindro-core"
        "chatgpt" -> "$host · app server"
        "codex" -> "$host · command line"
        else -> "Provider cloud"
    }
}

internal val modelProviders = listOf(
    ModelProvider("chatgpt", "ChatGPT", "✦"),
    ModelProvider("codex", "Codex", ">_"),
    ModelProvider("server_claude", "Claude Code · Server", "✳"),
    ModelProvider("claude", "Claude Code · Laptop", "✳"),
    ModelProvider("api:openai", "OpenAI API", "O"),
    ModelProvider("api:anthropic", "Anthropic API", "A"),
    ModelProvider("api:gemini", "Gemini API", "✦"),
    ModelProvider("api:mistral", "Mistral API", "M"),
)

internal val profileTitles = mapOf(
    "executive" to "Executive default", "talker" to "Talker", "phone" to "Phone agent",
    "worker.default" to "General workers",
    "coding" to "Coding", "review" to "Review", "classifier" to "Classifier",
    "escalation" to "Escalation", "memory" to "Memory", "stt" to "Speech to text",
    "tts" to "Text to speech", "fallback.default" to "Dedicated fallback", "default" to "app defaults",
)

internal fun providerName(id: String) = modelProviders.find { it.id == id }?.name ?: id.ifBlank { "Not configured" }
internal fun modelName(id: String) = id.ifBlank { "Provider default" }
internal fun JsonObject.s(key: String) = get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
internal fun JsonObject.flag(key: String) = get(key)?.takeIf { it.isJsonPrimitive }?.asBoolean
internal fun JsonObject.n(key: String) = get(key)?.takeIf { it.isJsonPrimitive }?.asLong
internal fun JsonObject.obj(key: String) = get(key)?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
internal fun JsonObject.rows(key: String) = get(key)?.takeIf { it.isJsonArray }?.asJsonArray
    ?.mapNotNull { it.takeIf { v -> v.isJsonObject }?.asJsonObject }.orEmpty()
internal fun JsonObject.strings(key: String) = get(key)?.takeIf { it.isJsonArray }?.asJsonArray
    ?.mapNotNull { it.takeIf { v -> v.isJsonPrimitive }?.asString }.orEmpty()
internal fun payload(vararg values: Pair<String, String>) = JsonObject().apply {
    values.forEach { (key, value) -> addProperty(key, value) }
}
internal suspend fun <T> requestResult(block: suspend () -> T): Result<T> = try {
    Result.success(block())
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Result.failure(error)
}

internal data class BotModel(val bot: Bot, val settings: JsonObject)
internal class ModelOverview(val data: JsonObject) {
    val bots = data.rows("bots").map { BotModel(Bot.from(it), it.obj("brain_settings")) }
    val profiles = data.rows("profiles")
    val auth = data.obj("auth")
    val usage = data.obj("usage")
    val admission = data.obj("admission")
    val running = admission.obj("running")
    val capacity = admission.obj("capacity")
    val caps = capacity.obj("provider_caps")
    val host = data.s("host").ifBlank { "Inference host" }

    fun providerOptions(selected: String): List<String> = data.strings("providers").filter { provider ->
        provider == selected || when (provider) {
            "claude" -> host != "cindro-core"
            "server_claude" -> host == "cindro-core"
            else -> true
        }
    }

    fun catalog(provider: String) = data.rows("models").filter {
        it.s("provider") == provider && it.s("id").isNotBlank() && it.s("status") != "failed"
    }
    fun profile(key: String) = profiles.find { it.s("role_key") == key }
    fun roleName(key: String) = profileTitles[key] ?: bots.find { "agent:${it.bot.id}" == key }?.bot?.name ?: key
    fun usageFor(id: String) = usage.rows("rows").find { it.s("provider") == id }
}

internal data class ModelsState(
    val overview: ModelOverview? = null,
    val error: String? = null,
)

internal class BrainsViewModel(private val repo: JarvisRepository) : ViewModel() {
    private val _state = MutableStateFlow(ModelsState())
    val state = _state.asStateFlow()
    private var request = 0L

    init {
        viewModelScope.launch {
            repo.connectionState.collectLatest { connected ->
                if (connected != DeviceClient.State.CONNECTED) {
                    _state.value = ModelsState(error = "Connect to Cindro to see your bots and providers.")
                    return@collectLatest
                }
                refresh(true)
                while (true) {
                    delay(10_000)
                    refresh()
                }
            }
        }
        viewModelScope.launch {
            repo.modelEvents.collect { (name, _) ->
                if (name != "usage.chatgpt.limits" && name != "profile.test.result") refresh()
            }
        }
    }

    fun refresh(force: Boolean = false) {
        val sequence = ++request
        viewModelScope.launch {
            requestResult { ModelOverview(repo.modelsOverview(force)) }
                .onSuccess { if (sequence == request) _state.value = ModelsState(overview = it) }
                .onFailure { if (sequence == request) _state.update { state -> state.copy(error = it.message ?: "Could not load models") } }
        }
    }
}
