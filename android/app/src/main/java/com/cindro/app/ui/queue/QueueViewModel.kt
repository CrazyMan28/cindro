package com.cindro.app.ui.queue

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.cindro.app.JarvisApp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.DeviceClient
import com.cindro.app.protocol.QueuedTask
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicLong

data class QueueUiState(
    val tasks: List<QueuedTask> = emptyList(),
    val loading: Boolean = false,
    val queueing: Boolean = false,
    val error: String? = null,
)

/** The Tasks view (E06.10): task.list, task.queue, and hold/resume/retry/cancel/reassign. */
class QueueViewModel(private val repo: JarvisRepository) : ViewModel() {

    private val _uiState = MutableStateFlow(QueueUiState())
    val uiState: StateFlow<QueueUiState> = _uiState.asStateFlow()
    private val refreshGeneration = AtomicLong()

    init {
        refresh()
        viewModelScope.launch { repo.taskChanges.collect { refresh() } }
        viewModelScope.launch { repo.connectionState.collect { if (it == DeviceClient.State.CONNECTED) refresh() } }
    }

    fun refresh() {
        val generation = refreshGeneration.incrementAndGet()
        _uiState.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.listTasks() } }
                .onSuccess { list -> if (generation == refreshGeneration.get()) _uiState.update { it.copy(tasks = list, loading = false) } }
                .onFailure { e -> if (generation == refreshGeneration.get()) _uiState.update { it.copy(loading = false, error = e.message) } }
        }
    }

    fun queue(text: String, whenAt: Long?) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        _uiState.update { it.copy(queueing = true, error = null) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.queueTask(trimmed, whenAt) } }
                .onSuccess {
                    _uiState.update { it.copy(queueing = false) }
                    refresh()
                }
                .onFailure { e -> _uiState.update { it.copy(queueing = false, error = e.message) } }
        }
    }

    /** E06.10 controls call the real task.* API, then re-sync. */
    fun action(action: String, id: String) = mutate { repo.taskAction(action, id) }
    fun reconcile(id: String) = mutate { repo.taskReconcile(id) }
    fun revise(id: String, revision: Int, text: String) = mutate { repo.taskRevise(id, revision, text) }
    fun reassign(id: String, affinity: String) = mutate { repo.taskReassign(id, affinity) }

    private fun mutate(block: suspend () -> Unit) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { block() } }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    companion object {
        fun factory(app: JarvisApp): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    QueueViewModel(app.repository) as T
            }
    }
}
