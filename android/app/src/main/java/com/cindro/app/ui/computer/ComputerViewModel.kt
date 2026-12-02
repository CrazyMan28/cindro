package com.cindro.app.ui.computer

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.google.gson.JsonObject
import com.cindro.app.JarvisApp
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Session
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import android.os.SystemClock
import kotlinx.coroutines.withContext

data class ComputerUiState(
    val sessions: List<Session> = emptyList(),
    val selected: String? = null,
    val mirroring: Boolean = false,
    val connecting: Boolean = false,
    val frame: Bitmap? = null,
    val sourceWidth: Int = 0,
    val sourceHeight: Int = 0,
    val status: String? = null,
    val error: String? = null,
    val userControl: Boolean = false,
    val heldByYou: Boolean = false,
    val inputReady: Boolean = false,
    val desktopState: String = "asleep",
    val diagnostic: String = "",
    val networkNotice: String = "",
    val applications: List<Pair<String, String>> = emptyList(),
    val usageLabel: String = "",
    val lowBandwidth: Boolean = false,
    val ownerName: String = "",
)

/**
 * Owns the live-video mirror for the COMPUTER page: lists mirrorable sessions, calls
 * `mirror.start` (biometric), decodes incoming binary `mirror.frame` JPEGs to bitmaps,
 * forwards input only under a user control lease, and keeps physical-screen take-over separate.
 */
class ComputerViewModel(private val repo: JarvisRepository, private val botSessionId: String = "") : ViewModel() {

    private val _uiState = MutableStateFlow(ComputerUiState(selected = botSessionId.ifBlank { null }))
    val uiState: StateFlow<ComputerUiState> = _uiState.asStateFlow()
    private var streamGeneration = 0L
    private var mirrorWanted = false
    private var lastFrameAt = 0L

    val connection: StateFlow<DeviceClient.State> =
        repo.connectionState.stateIn(
            viewModelScope, SharingStarted.WhileSubscribed(5_000), DeviceClient.State.DISCONNECTED,
        )

    init {
        refresh()
        // Decode binary mirror frames for the selected session into bitmaps.
        viewModelScope.launch {
            repo.frames.collect { frame ->
                val current = _uiState.value
                if (current.selected == frame.sessionId && (current.connecting || current.mirroring)) {
                    val bmp = withContext(Dispatchers.Default) {
                        runCatching { BitmapFactory.decodeByteArray(frame.jpeg, 0, frame.jpeg.size) }.getOrNull()
                    }
                    if (bmp != null) {
                        lastFrameAt = SystemClock.elapsedRealtime()
                        _uiState.update { latest ->
                            if (latest.selected == frame.sessionId && (latest.connecting || latest.mirroring)) {
                                latest.copy(
                                    frame = bmp, status = "Live", error = null,
                                    sourceWidth = bmp.width,
                                    sourceHeight = bmp.height,
                                )
                            } else latest
                        }
                    }
                }
            }
        }
        viewModelScope.launch {
            while (true) {
                delay(1000)
                val current = _uiState.value
                if (repo.connectionState.value != DeviceClient.State.CONNECTED) {
                    if (current.mirroring || current.connecting) {
                        streamGeneration++
                        _uiState.update { it.copy(mirroring = false, connecting = false, frame = null, status = "Offline", heldByYou = false, inputReady = false) }
                    }
                    continue
                }
                if (mirrorWanted && !current.mirroring && !current.connecting) startMirror()
                if (current.mirroring && lastFrameAt > 0 && SystemClock.elapsedRealtime() - lastFrameAt > 8000) {
                    repo.mirrorStop(current.selected ?: continue)
                    _uiState.update { it.copy(mirroring = false, frame = null, status = "Reconnecting") }
                    lastFrameAt = 0
                }
                current.selected?.let { sid ->
                    runCatching { repo.desktopControl(sid, "status") }.onSuccess { result ->
                        _uiState.update { latest -> if (latest.selected == sid) latest.copy(
                            ownerName = result.get("bot_name")?.asString.orEmpty(),
                            desktopState = result.get("state")?.asString ?: "unavailable",
                            diagnostic = result.get("diagnostic")?.asString.orEmpty(),
                            networkNotice = result.getAsJsonObject("network")?.getAsJsonArray("blocked_domains")
                                ?.map { it.asJsonObject }?.maxByOrNull { it.get("at")?.asLong ?: 0L }?.let { blocked ->
                                    val reason = blocked.get("reason")?.asString
                                    "Recent blocked browser request: ${blocked.get("host")?.asString}:${blocked.get("port")?.asInt}. " +
                                        when (reason) {
                                            "domain_not_authorized" -> "Ask the bot to request permission for this exact website if the task needs it."
                                            "connection_failed" -> "The website could not be reached. Try again later."
                                            else -> "This destination is outside the computer’s network boundary."
                                        }
                                }.orEmpty(),
                            usageLabel = result.getAsJsonObject("usage")?.let { usage ->
                                listOfNotNull(usage.get("cpu_percent")?.asDouble?.let { "%.1f%% CPU".format(it) },
                                    usage.get("memory_bytes")?.asLong?.let { "${it / 1048576} MiB" }).joinToString(" · ")
                            }.orEmpty(),
                            userControl = result.get("user_control")?.asBoolean == true,
                            heldByYou = result.get("held_by_you")?.asBoolean == true,
                            inputReady = result.get("input_ready")?.asBoolean == true,
                        ) else latest }
                    }
                }
            }
        }
    }

    fun refresh() {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.listSessions() } }
                .onSuccess { list ->
                    _uiState.update {
                        // Auto-select the most-recent session so "Start" is one tap
                        // away — most chats now have a nested agent desktop to mirror.
                        val sel = it.selected ?: list.firstOrNull()?.id
                        it.copy(sessions = if (botSessionId.isBlank()) list else list.filter { row -> row.id == botSessionId },
                            selected = sel, error = null)
                    }
                }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun select(sessionId: String) {
        if (_uiState.value.selected == sessionId) return
        stopMirror()
        _uiState.update { it.copy(selected = sessionId, frame = null, applications = emptyList(), usageLabel = "", networkNotice = "") }
    }

    /** Caller MUST have cleared the BiometricPrompt (mirror.start is biometric tier). */
    fun startMirror() {
        val current = _uiState.value
        val sid = current.selected ?: return
        mirrorWanted = true
        if (current.connecting || current.mirroring) return
        val generation = ++streamGeneration
        _uiState.update { it.copy(connecting = true, status = "Connecting", error = null) }
        viewModelScope.launch {
            val result = runCatching { withContext(Dispatchers.IO) { repo.mirrorStart(sid, if (_uiState.value.lowBandwidth) 640 else 960, if (_uiState.value.lowBandwidth) 2 else 4) } }
            if (generation != streamGeneration) {
                val latest = _uiState.value
                if (result.isSuccess && (latest.selected != sid || (!latest.connecting && !latest.mirroring))) {
                    repo.mirrorStop(sid)
                }
                return@launch
            }
            result.onSuccess { (w, h) ->
                lastFrameAt = SystemClock.elapsedRealtime()
                _uiState.update {
                    it.copy(connecting = false, mirroring = true, status = if (it.frame == null) "Waiting for first frame" else "Live", sourceWidth = w, sourceHeight = h)
                }
            }.onFailure { e ->
                _uiState.update { it.copy(connecting = false, frame = null, error = e.message, status = null) }
            }
        }
    }

    fun togglePreviewQuality() {
        val current = _uiState.value
        if (current.connecting) return
        _uiState.update { it.copy(lowBandwidth = !it.lowBandwidth) }
        val sid = current.selected ?: return
        if (!current.mirroring) return
        streamGeneration++
        _uiState.update { it.copy(connecting = true, mirroring = false, frame = null, status = "Changing preview quality") }
        viewModelScope.launch {
            repo.mirrorStop(sid)
            _uiState.update { it.copy(connecting = false) }
            if (mirrorWanted && _uiState.value.selected == sid) startMirror()
        }
    }

    fun stopMirror() {
        mirrorWanted = false
        streamGeneration++
        val current = _uiState.value
        if (current.selected != null && (current.mirroring || current.connecting || current.heldByYou))
            repo.releaseComputerViewing(current.selected, current.heldByYou)
        _uiState.update { it.copy(connecting = false, mirroring = false, status = null, frame = null, sourceWidth = 0, sourceHeight = 0, userControl = false, heldByYou = false, inputReady = false) }
    }

    /** Remote tap at source-normalized coords (0..1) -> leased desktop input. */
    fun remoteTap(nx: Float, ny: Float) {
        val current = _uiState.value
        val sid = current.selected?.takeIf { current.mirroring && current.inputReady } ?: return
        val w = current.sourceWidth
        val h = current.sourceHeight
        if (w <= 0 || h <= 0) return
        val params = JsonObject().apply {
            addProperty("nx", nx)
            addProperty("ny", ny)
            addProperty("button", "left")
        }
        viewModelScope.launch { runCatching { repo.remoteInput(sid, "click", params) }
            .onFailure { e -> _uiState.update { it.copy(error = e.message) } } }
    }

    fun remoteScroll(nx: Float, ny: Float, dy: Float) {
        val current = _uiState.value
        val sid = current.selected?.takeIf { current.mirroring && current.inputReady } ?: return
        val w = current.sourceWidth
        val h = current.sourceHeight
        if (w <= 0 || h <= 0) return
        val params = JsonObject().apply {
            addProperty("nx", nx)
            addProperty("ny", ny)
            addProperty("dy", dy.toInt())
        }
        viewModelScope.launch { runCatching { repo.remoteInput(sid, "scroll", params) }
            .onFailure { e -> _uiState.update { it.copy(error = e.message) } } }
    }

    fun remoteDrag(nx: Float, ny: Float, nx2: Float, ny2: Float) {
        val current = _uiState.value
        val sid = current.selected?.takeIf { current.inputReady } ?: return
        viewModelScope.launch { runCatching { repo.remoteInput(sid, "drag", JsonObject().apply {
            addProperty("nx", nx); addProperty("ny", ny); addProperty("nx2", nx2); addProperty("ny2", ny2)
        }) }.onFailure { e -> _uiState.update { it.copy(error = e.message) } } }
    }

    fun loadApplications() {
        val sid = _uiState.value.selected ?: return
        viewModelScope.launch {
            runCatching { repo.desktopApps(sid) }.onSuccess { result ->
                val apps = result.getAsJsonArray("apps")?.mapNotNull { value ->
                    val app = value.asJsonObject
                    val id = app.get("id")?.asString ?: return@mapNotNull null
                    id to (app.get("name")?.asString ?: id)
                }.orEmpty()
                _uiState.update { if (it.selected == sid) it.copy(applications = apps, error = null) else it }
            }.onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun launchApplication(app: String) {
        val current = _uiState.value
        val sid = current.selected?.takeIf { current.inputReady } ?: return
        viewModelScope.launch {
            runCatching { repo.desktopApps(sid, app) }.onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun controlDesktop() {
        val current = _uiState.value
        val sid = current.selected ?: return
        viewModelScope.launch {
            runCatching {
                repo.desktopControl(sid, if (current.userControl) "end" else "begin")
                repo.desktopControl(sid, "status")
            }.onSuccess { status ->
                    _uiState.update { it.copy(userControl = status.get("user_control")?.asBoolean == true,
                        heldByYou = status.get("held_by_you")?.asBoolean == true, inputReady = status.get("input_ready")?.asBoolean == true, error = null) }
                }.onFailure { error -> _uiState.update { it.copy(error = error.message) } }
        }
    }

    fun remoteType(text: String) {
        val current = _uiState.value
        val sid = current.selected?.takeIf { current.inputReady } ?: return
        viewModelScope.launch { runCatching { repo.remoteInput(sid, "type", JsonObject().apply { addProperty("text", text) }) }
            .onFailure { e -> _uiState.update { it.copy(error = e.message) } } }
    }

    fun remoteKey(key: String) {
        val current = _uiState.value
        val sid = current.selected?.takeIf { current.inputReady } ?: return
        viewModelScope.launch { runCatching { repo.remoteInput(sid, "key", JsonObject().apply { addProperty("key", key) }) }
            .onFailure { e -> _uiState.update { it.copy(error = e.message) } } }
    }

    /** Take over the laptop's REAL screen. Caller MUST clear the BiometricPrompt. */
    fun takeOver(onResult: (Boolean, String?) -> Unit) {
        val sid = _uiState.value.selected
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.takeOver(sid) } }
                .onSuccess { onResult(true, null) }
                .onFailure { e -> onResult(false, e.message) }
        }
    }

    override fun onCleared() {
        stopMirror()
        super.onCleared()
    }

    companion object {
        fun factory(app: JarvisApp, botSessionId: String = ""): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    ComputerViewModel(app.repository, botSessionId) as T
            }
    }
}
