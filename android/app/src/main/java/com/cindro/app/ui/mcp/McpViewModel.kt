package com.cindro.app.ui.mcp

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.cindro.app.JarvisApp
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.CliMcp
import com.cindro.app.protocol.DeviceProvider
import com.cindro.app.protocol.McpServer
import com.cindro.app.protocol.NativeTool
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class McpUiState(
    val servers: List<McpServer> = emptyList(),
    val nativeTools: List<NativeTool> = emptyList(),
    val nativeLoading: Boolean = false,
    val nativeError: String? = null,
    val providers: List<DeviceProvider> = emptyList(),
    val providersLoading: Boolean = false,
    val providersError: String? = null,
    // Per-brain CLI MCP servers (codex/claude CLI's own). Off = isolated (default).
    val cliServers: List<CliMcp> = emptyList(),
    val loading: Boolean = false,
    val testResults: Map<String, String> = emptyMap(),
    val error: String? = null,
)

/** mcp.list/add/remove/test/set_enabled from the phone. add = biometric tier. */
class McpViewModel(private val repo: JarvisRepository) : ViewModel() {

    private val _uiState = MutableStateFlow(McpUiState())
    val uiState: StateFlow<McpUiState> = _uiState.asStateFlow()
    private var providersVisible = false
    private val providerRefreshes = Channel<Unit>(Channel.CONFLATED)

    init {
        refresh()
        viewModelScope.launch {
            repo.policyGeneration.collect {
                if (_uiState.value.nativeTools.isNotEmpty()) refreshNativeTools()
                if (providersVisible) refreshProviders()
            }
        }
        viewModelScope.launch { repo.devicesChanged.collect { if (providersVisible) refreshProviders() } }
        viewModelScope.launch { repo.actions.collect { if (providersVisible) refreshProviders() } }
        viewModelScope.launch {
            repo.connectionState.collect {
                if (providersVisible && it == DeviceClient.State.CONNECTED) refreshProviders()
            }
        }
        viewModelScope.launch {
            for (event in providerRefreshes) {
                if (!providersVisible) continue
                _uiState.update { it.copy(providersLoading = true, providersError = null) }
                try {
                    val providers = repo.listDeviceProviders()
                    _uiState.update { it.copy(providers = providers, providersLoading = false) }
                } catch (error: CancellationException) {
                    throw error
                } catch (_: Exception) {
                    _uiState.update { it.copy(providersLoading = false, providersError = "Device inventory is unavailable.") }
                }
            }
        }
        viewModelScope.launch {
            repo.modelEvents.collect { (event, _) ->
                if (event in setOf("desktop.changed", "bots.changed") && _uiState.value.nativeTools.isNotEmpty()) refreshNativeTools()
            }
        }
    }

    fun refresh() {
        _uiState.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.listMcp() } }
                .onSuccess { list -> _uiState.update { it.copy(servers = list, loading = false) } }
                .onFailure { e -> _uiState.update { it.copy(loading = false, error = e.message) } }
        }
        // CLI per-brain servers load independently; a daemon without them just
        // yields an empty list (the section then hides) rather than failing the page.
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.cliListMcp() } }
                .onSuccess { list -> _uiState.update { it.copy(cliServers = list) } }
                .onFailure { /* leave cliServers as-is; section stays hidden if empty */ }
        }
    }

    fun refreshNativeTools() {
        if (_uiState.value.nativeLoading) return
        _uiState.update { it.copy(nativeLoading = true, nativeError = null) }
        viewModelScope.launch {
            runCatching { repo.listNativeTools() }
                .onSuccess { tools -> _uiState.update { it.copy(nativeTools = tools, nativeLoading = false) } }
                .onFailure { _uiState.update { it.copy(nativeLoading = false, nativeError = "Tool access is unavailable on this server.") } }
        }
    }

    fun setProvidersVisible(visible: Boolean) {
        providersVisible = visible
        if (visible) refreshProviders()
    }

    fun refreshProviders() {
        providerRefreshes.trySend(Unit)
    }

    fun setCliEnabled(brain: String, name: String, enabled: Boolean) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.cliSetMcpEnabled(brain, name, enabled) } }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    /** Caller MUST have cleared the BiometricPrompt (mcp.add is biometric). */
    fun add(
        name: String,
        transport: String,
        endpoint: String,
        token: String?,
        onDone: () -> Unit,
    ) {
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    repo.addMcp(name, transport, endpoint, token?.ifBlank { null })
                }
            }
                .onSuccess { refresh(); onDone() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun remove(name: String) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.removeMcp(name) } }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun setEnabled(name: String, enabled: Boolean) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.setMcpEnabled(name, enabled) } }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun test(name: String) {
        viewModelScope.launch {
            val result = runCatching { withContext(Dispatchers.IO) { repo.testMcp(name) } }
                .getOrElse { it.message ?: "error" }
            _uiState.update { it.copy(testResults = it.testResults + (name to result)) }
        }
    }

    companion object {
        fun factory(app: JarvisApp): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    McpViewModel(app.repository) as T
            }
    }
}
