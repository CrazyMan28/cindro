package com.cindro.app.ui.phone

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.cindro.app.JarvisApp
import com.cindro.app.net.JarvisRepository
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A bot's phone line (phone.calls.settings → bots[]). */
data class PhoneLine(
    val botId: String,
    val name: String,
    val extension: String,
    val enabled: Boolean,
    val online: Boolean,
)

/** One call (live or recent) from phone.calls.list. */
data class PhoneCallRow(
    val id: String,
    val botName: String,
    val direction: String,
    val state: String,
    val outcome: String,
    val reason: String,
    val durationS: Int,
    val endedAt: Long,
    val transcript: List<String>,
) {
    val inbound: Boolean get() = direction == "inbound"
    /** A bot is ringing your phone and you have not picked up yet. */
    val ringingYou: Boolean get() = !inbound && state == "ringing"
}

data class PhoneCallsUiState(
    val configured: Boolean = true,
    val reachable: Boolean = true,
    val answerCalls: Boolean = true,
    val lines: List<PhoneLine> = emptyList(),
    val live: List<PhoneCallRow> = emptyList(),
    val recent: List<PhoneCallRow> = emptyList(),
    val loading: Boolean = false,
    val status: String? = null,
    val error: String? = null,
)

/**
 * Phone calls with bots on Android (docs/PHONE_CALLS_PLAN.md), over the device channel:
 * live and recent calls, whether bots answer, each bot's line, "Call me" and End.
 * Setting calling up (writing keys) stays on the desktop: phone.setup is control-only.
 * Audio itself goes through the vendored phone app (extension 100), opened with "Open phone".
 */
class PhoneCallsViewModel(private val repo: JarvisRepository) : ViewModel() {

    private val _uiState = MutableStateFlow(PhoneCallsUiState())
    val uiState: StateFlow<PhoneCallsUiState> = _uiState.asStateFlow()

    init {
        refresh()
        viewModelScope.launch { repo.phoneCallEvents.collect { refresh(quiet = true) } }
    }

    private fun JsonObject.str(k: String): String =
        get(k)?.takeIf { it.isJsonPrimitive }?.asString ?: ""

    private fun JsonObject.bool(k: String, def: Boolean): Boolean =
        get(k)?.takeIf { it.isJsonPrimitive }?.asBoolean ?: def

    private fun lines(obj: JsonObject): List<PhoneLine> =
        obj.getAsJsonArray("bots")?.mapNotNull { el ->
            val o = el.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
            PhoneLine(o.str("bot_id"), o.str("name"), o.str("extension"), o.bool("enabled", true), o.bool("online", false))
        } ?: emptyList()

    private fun calls(arr: Iterable<JsonElement>?): List<PhoneCallRow> =
        arr?.mapNotNull { el ->
            val o = el.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
            PhoneCallRow(
                id = o.str("call_id"),
                botName = o.str("bot_name").ifEmpty { o.str("bot_id") },
                direction = o.str("direction"),
                state = o.str("state"),
                outcome = o.str("outcome"),
                reason = o.str("reason"),
                durationS = o.get("duration_s")?.takeIf { it.isJsonPrimitive }?.asInt ?: 0,
                endedAt = o.get("ended_at")?.takeIf { it.isJsonPrimitive }?.asLong ?: 0L,
                transcript = o.getAsJsonArray("transcript")?.mapNotNull { t ->
                    t.takeIf { it.isJsonPrimitive }?.asString
                } ?: emptyList(),
            )
        } ?: emptyList()

    fun refresh(quiet: Boolean = false) {
        if (!quiet) _uiState.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) { repo.phoneCallSettings() to repo.phoneCallsList() }
            }.onSuccess { (settings, list) ->
                _uiState.update {
                    it.copy(
                        configured = settings.bool("configured", true),
                        answerCalls = settings.bool("answer_calls", true),
                        lines = lines(settings),
                        reachable = list.bool("reachable", false),
                        live = calls(list.getAsJsonArray("live")),
                        recent = calls(list.getAsJsonArray("recent")).sortedByDescending { c -> c.endedAt },
                        loading = false,
                    )
                }
            }.onFailure { e -> _uiState.update { it.copy(error = e.message, loading = false) } }
        }
    }

    private fun applySettings(block: suspend () -> JsonObject, busy: String) {
        _uiState.update { it.copy(status = busy, error = null) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { block() } }
                .onSuccess { s ->
                    _uiState.update {
                        it.copy(answerCalls = s.bool("answer_calls", it.answerCalls), lines = lines(s), status = null)
                    }
                }
                .onFailure { e -> _uiState.update { it.copy(error = e.message, status = null) } }
        }
    }

    fun setAnswerCalls(on: Boolean) = applySettings({ repo.phoneSetAnswerCalls(on) }, "Saving…")

    fun setLine(botId: String, on: Boolean) = applySettings({ repo.phoneSetBotLine(botId, on) }, "Saving…")

    fun callMe(line: PhoneLine) {
        _uiState.update { it.copy(status = "${line.name} is calling you…", error = null) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.phoneCallPlace(line.botId, "") } }
                .onSuccess { refresh(quiet = true) }
                .onFailure { e -> _uiState.update { it.copy(error = e.message, status = null) } }
        }
    }

    fun end(callId: String) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.phoneCallEnd(callId) } }
                .onSuccess { _uiState.update { it.copy(status = null) }; refresh(quiet = true) }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    companion object {
        fun factory(app: JarvisApp): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    PhoneCallsViewModel(app.repository) as T
            }
    }
}
