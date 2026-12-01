package com.cindro.app.ui.memory

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.cindro.app.JarvisApp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.MemoryEntry
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class MemoryUiState(
    val entries: List<MemoryEntry> = emptyList(),
    val query: String = "",
    val loading: Boolean = false,
    val error: String? = null,
    // E16
    val tab: String = "memories",          // memories | timeline
    val openId: String = "",
    val revisions: List<String> = emptyList(),
    val episodes: List<com.google.gson.JsonObject> = emptyList(),
)

/** memory.list/search/add/remove from the phone. */
class MemoryViewModel(private val repo: JarvisRepository) : ViewModel() {

    private val _uiState = MutableStateFlow(MemoryUiState())
    val uiState: StateFlow<MemoryUiState> = _uiState.asStateFlow()

    private var searchJob: Job? = null

    init { refresh() }

    fun refresh() = search()

    fun setQuery(q: String) {
        _uiState.update { it.copy(query = q) }
        search(delayMs = 260L)
    }

    fun search(delayMs: Long = 0L) {
        val query = _uiState.value.query.trim()
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            if (delayMs > 0L) delay(delayMs)
            _uiState.update { it.copy(loading = true, error = null) }
            try {
                val entries = withContext(Dispatchers.IO) {
                    if (query.isBlank()) repo.listMemory() else repo.searchMemory(query)
                }
                _uiState.update { it.copy(entries = entries, loading = false) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { _uiState.update { it.copy(loading = false, error = e.message) } }
        }
    }

    fun add(content: String, onDone: () -> Unit) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.addMemory(content) } }
                .onSuccess { refresh(); onDone() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun remove(id: String) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.removeMemory(id) } }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun setTab(t: String) {
        _uiState.update { it.copy(tab = t) }
        if (t == "timeline") viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.rpc("memory.timeline", com.cindro.app.protocol.Params.of("limit" to 80)) } }
                .onSuccess { r -> _uiState.update { it.copy(episodes = r.getAsJsonArray("episodes")?.map { e -> e.asJsonObject }.orEmpty()) } }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    private fun op(method: String, vararg p: Pair<String, Any?>) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.rpc(method, com.cindro.app.protocol.Params.of(*p)) } }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun pin(e: MemoryEntry) = op("memory.pin", "id" to e.id, "pinned" to !e.pinned)
    fun share(e: MemoryEntry) = op("memory.share", "id" to e.id, "shared" to !e.shared)
    /** A correction: the old version stays in its history. */
    fun correct(e: MemoryEntry, text: String) = op("memory.supersede", "id" to e.id, "text" to text, "reason" to "corrected from the phone")
    fun edit(e: MemoryEntry, text: String) = op("memory.edit", "id" to e.id, "text" to text)

    fun toggleHistory(e: MemoryEntry) {
        if (_uiState.value.openId == e.id) { _uiState.update { it.copy(openId = "", revisions = emptyList()) }; return }
        _uiState.update { it.copy(openId = e.id, revisions = emptyList()) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.rpc("memory.revisions", com.cindro.app.protocol.Params.of("id" to e.id)) } }
                .onSuccess { r ->
                    val revs = r.getAsJsonArray("revisions")?.map { v -> "was: " + (v.asJsonObject.get("text")?.asString ?: "") }.orEmpty()
                    _uiState.update { if (it.openId == e.id) it.copy(revisions = revs.ifEmpty { listOf("No earlier versions.") }) else it }
                }
                .onFailure { e -> _uiState.update { if (it.openId == e.id) it.copy(revisions = listOf("Could not load history.")) else it } }
        }
    }

    companion object {
        fun factory(app: JarvisApp): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    MemoryViewModel(app.repository) as T
            }
    }
}
