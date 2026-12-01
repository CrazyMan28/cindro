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
)

/**
 * Owns the live-video mirror for the COMPUTER page: lists mirrorable sessions, calls
 * `mirror.start` (biometric), decodes incoming binary `mirror.frame` JPEGs to bitmaps,
 * forwards remote tap/scroll as `input.event`, and requests real-screen take-over.
 */
class ComputerViewModel(private val repo: JarvisRepository, private val botSessionId: String = "") : ViewModel() {

    private val _uiState = MutableStateFlow(ComputerUiState(selected = botSessionId.ifBlank { null }))
    val uiState: StateFlow<ComputerUiState> = _uiState.asStateFlow()
    private var streamGeneration = 0L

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
                        _uiState.update { latest ->
                            if (latest.selected == frame.sessionId && (latest.connecting || latest.mirroring)) {
                                latest.copy(
                                    frame = bmp,
                                    sourceWidth = bmp.width,
                                    sourceHeight = bmp.height,
                                )
                            } else latest
                        }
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
        _uiState.update { it.copy(selected = sessionId, frame = null) }
    }

    /** Caller MUST have cleared the BiometricPrompt (mirror.start is biometric tier). */
    fun startMirror() {
        val current = _uiState.value
        val sid = current.selected ?: return
        if (current.connecting || current.mirroring) return
        val generation = ++streamGeneration
        _uiState.update { it.copy(connecting = true, status = "Connecting", error = null) }
        viewModelScope.launch {
            val result = runCatching { withContext(Dispatchers.IO) { repo.mirrorStart(sid) } }
            if (generation != streamGeneration) {
                val latest = _uiState.value
                if (result.isSuccess && (latest.selected != sid || (!latest.connecting && !latest.mirroring))) {
                    repo.mirrorStop(sid)
                }
                return@launch
            }
            result.onSuccess { (w, h) ->
                _uiState.update {
                    it.copy(connecting = false, mirroring = true, status = "Live", sourceWidth = w, sourceHeight = h)
                }
            }.onFailure { e ->
                _uiState.update { it.copy(connecting = false, frame = null, error = e.message, status = null) }
            }
        }
    }

    fun stopMirror() {
        streamGeneration++
        val current = _uiState.value
        if (current.selected != null && current.mirroring) {
            viewModelScope.launch { repo.mirrorStop(current.selected) }
        }
        _uiState.update { it.copy(connecting = false, mirroring = false, status = null, frame = null, sourceWidth = 0, sourceHeight = 0) }
    }

    /** Remote tap at source-normalized coords (0..1) -> input.event into the desktop. */
    fun remoteTap(nx: Float, ny: Float) {
        val current = _uiState.value
        val sid = current.selected?.takeIf { current.mirroring } ?: return
        val w = current.sourceWidth
        val h = current.sourceHeight
        if (w <= 0 || h <= 0) return
        val params = JsonObject().apply {
            addProperty("x", (nx * w).toInt())
            addProperty("y", (ny * h).toInt())
            addProperty("button", "left")
        }
        viewModelScope.launch { runCatching { repo.remoteInput(sid, "click", params) } }
    }

    fun remoteScroll(nx: Float, ny: Float, dy: Float) {
        val current = _uiState.value
        val sid = current.selected?.takeIf { current.mirroring } ?: return
        val w = current.sourceWidth
        val h = current.sourceHeight
        if (w <= 0 || h <= 0) return
        val params = JsonObject().apply {
            addProperty("x", (nx * w).toInt())
            addProperty("y", (ny * h).toInt())
            addProperty("dy", dy.toInt())
        }
        viewModelScope.launch { runCatching { repo.remoteInput(sid, "scroll", params) } }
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
