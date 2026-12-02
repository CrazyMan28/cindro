package com.cindro.app.ui.home

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.cindro.app.JarvisApp
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Session
import com.cindro.app.ui.canvas.CanvasItem
import com.cindro.app.widget.WidgetCatalog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class HomeUiState(
    val sessions: List<Session> = emptyList(),
    val latestCanvas: CanvasItem? = null,
    val creating: Boolean = false,
    /** "/" command palette catalog for the blank composer — same shape/lazy-load
     *  pattern as ChatViewModel's, since this screen is now the default place to
     *  start a chat and needs the same agent/skill picker. */
    val slashAgents: List<com.cindro.app.protocol.Agent> = emptyList(),
    val slashSkills: List<com.cindro.app.protocol.Skill> = emptyList(),
    /** Models offered by the brain currently picked in NewChatScreen's model
     *  chip (empty = daemon default) — same field SessionsUiState uses for its
     *  create-session dialog. */
    val models: List<com.cindro.app.protocol.ModelInfo> = emptyList(),
    /** E04.07 Devices card: devices.overview (server/laptop/phone, tools, waiting). */
    val devices: List<DeviceSummary> = emptyList(),
    val workWaiting: Int = 0,
    /** E11.04/E11.07: the latest incidents and the stop report. */
    val incidents: List<IncidentSummary> = emptyList(),
    /** E14.09: providers whose sign-in expired (only their work waits). */
    val authProblems: List<String> = emptyList(),
    /** E17.04: the active personal mode ("" = normal) + why + next change. */
    val modeLabel: String = "",
    val modeDetail: String = "",
    val stopReport: String? = null,
)

data class IncidentSummary(val kind: String, val summary: String, val evidence: String)

data class DeviceSummary(
    val id: String,
    val name: String,
    val kind: String,
    val online: Boolean,
    val tools: String,
    val waiting: Int,
)

/** One line per lent tool state, the same words the desktop card uses. */
internal fun parseDevicesOverview(ov: com.google.gson.JsonObject): Pair<List<DeviceSummary>, Int> {
    val out = mutableListOf<DeviceSummary>()
    ov.getAsJsonObject("server")?.let { s ->
        out += DeviceSummary("server", s.get("name")?.asString ?: "cindro-core", "server", true,
            "The bots' own desktops", ov.get("work_waiting")?.asInt ?: 0)
    }
    ov.getAsJsonArray("devices")?.forEach { el ->
        val d = el.asJsonObject
        val online = d.get("online")?.asBoolean ?: false
        val paused = d.getAsJsonObject("lend")?.get("paused")?.asBoolean ?: false
        val tools = d.getAsJsonArray("tools")?.mapNotNull {
            val t = it.takeIf { e -> e.isJsonObject }?.asJsonObject ?: return@mapNotNull null
            val name = t.get("tool")?.takeIf { e -> e.isJsonPrimitive }?.asString ?: return@mapNotNull null
            name.removePrefix("laptop.").removePrefix("phone.") +
                if (t.get("mode")?.takeIf { e -> e.isJsonPrimitive }?.asString == "asks") " (asks)" else ""
        }.orEmpty()
        val label = when {
            !online -> "Offline — tools paused"
            paused -> "Lending paused"
            tools.isEmpty() -> "Lends nothing"
            else -> tools.joinToString(" · ")
        }
        val id = d.get("id")?.takeIf { it.isJsonPrimitive }?.asString ?: return@forEach
        out += DeviceSummary(id, d.get("name")?.takeIf { it.isJsonPrimitive }?.asString ?: "device",
            d.get("kind")?.takeIf { it.isJsonPrimitive }?.asString ?: "device", online, label,
            d.get("work_waiting")?.takeIf { it.isJsonPrimitive }?.asInt ?: 0)
    }
    return out to (ov.get("work_waiting")?.asInt ?: 0)
}

/** Backs the Home dashboard: recent sessions + the most recent live canvas + connection. */
class HomeViewModel(
    private val repo: JarvisRepository,
    private val appContext: Context,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        HomeUiState(
            // Never seed the "live widget" preview from a plan/checklist card
            // (id "__todo__:<session>") — those are session-private (see the
            // widgetEvents collector below).
            latestCanvas = WidgetCatalog.list(appContext)
                .firstOrNull { !it.id.startsWith("__todo__") }
                ?.let { CanvasItem(it.id, it.title, it.specJson) },
        ),
    )
    val uiState: StateFlow<HomeUiState> = _uiState.asStateFlow()

    val connection: StateFlow<DeviceClient.State> =
        repo.connectionState.stateIn(
            viewModelScope, SharingStarted.WhileSubscribed(5_000), DeviceClient.State.DISCONNECTED,
        )

    init {
        viewModelScope.launch {
            repo.connectionState.collect {
                if (it == DeviceClient.State.CONNECTED) refresh()
                else if (it == DeviceClient.State.DISCONNECTED || it == DeviceClient.State.ERROR)
                    com.cindro.app.widget.BotFaceWidgetProvider.push(appContext, "offline")
            }
        }
        // E04.07: the Devices card updates live.
        viewModelScope.launch { repo.devicesChanged.collect { refreshDevices() } }
        // E01.05: chats starting/finishing change the executive's face — re-read the
        // aggregate at most every 3 s while events stream in.
        viewModelScope.launch {
            var last = 0L
            repo.events.collect {
                val now = System.currentTimeMillis()
                if (now - last > 3_000) { last = now; refreshDevices() }
            }
        }
        viewModelScope.launch {
            repo.widgetEvents.collect { w ->
                // Skip the session-private plan/checklist card (id "__todo__:<session>")
                // — it belongs to its owning chat, not this session-neutral "live
                // widget" preview (Home + new-chat composer). A LIVE plan update from
                // any session would otherwise reappear here (the cross-session leak);
                // filtering only the on-disk seed above is not enough.
                if (w.op == "render" && w.spec != null && !w.id.startsWith("__todo__")) {
                    _uiState.update {
                        it.copy(latestCanvas = CanvasItem(w.id, w.title, w.spec.toString()))
                    }
                }
            }
        }
        refresh()
    }

    fun refresh() {
        refreshDevices()
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.listSessions() } }
                .onSuccess { list ->
                    // Subagent child sessions are not normal chats: they belong to
                    // their parent chat and disappear when done — never top-level
                    // rows, on any surface (jarvis#72; see SessionsViewModel for the
                    // same filter). The drawer's Recents list reads this state, so
                    // without it a running subagent would show up as an openable
                    // top-level chat in the sidebar.
                    _uiState.update { it.copy(sessions = list.filterNot(Session::isSubagent)) }
                }
        }
    }

    fun createSession(
        profile: String = "coworker",
        brain: String = "codex",
        model: String? = null,
        onCreated: (String) -> Unit,
        onError: (() -> Unit)? = null,
    ) {
        // Guarded here, not just at the call site: PendingFirstMessage is a
        // single-slot handoff, so two rapid createSession() calls before the
        // UI recomposes (the caller's own `state.creating` check hasn't taken
        // effect yet) could both fire session.create — the second stash()
        // would silently overwrite the first chat's typed message.
        if (_uiState.value.creating) return
        _uiState.update { it.copy(creating = true) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.createSession(profile, brain, model) } }
                .onSuccess { id -> _uiState.update { it.copy(creating = false) }; refresh(); onCreated(id) }
                .onFailure { _uiState.update { it.copy(creating = false) }; onError?.invoke() }
        }
    }

    /** Lazily load the "/" palette catalog (agents + skills) the first time the
     *  user opens it, so the dropdown has live data to filter — mirrors
     *  ChatViewModel.loadSlashCatalog() exactly. */
    fun loadSlashCatalog() {
        if (_uiState.value.slashAgents.isNotEmpty() || _uiState.value.slashSkills.isNotEmpty()) return
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.listAgents() } }
                .onSuccess { a -> _uiState.update { it.copy(slashAgents = a) } }
        }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.listSkills() } }
                .onSuccess { s -> _uiState.update { it.copy(slashSkills = s) } }
        }
    }

    /** Load the models a brain offers, for NewChatScreen's model chip — mirrors
     *  SessionsViewModel.loadModels() exactly. On failure just clears the list so
     *  the picker falls back to the daemon default — never blocks. */
    fun loadModels(brain: String) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.listModels(brain) } }
                .onSuccess { list -> _uiState.update { it.copy(models = list) } }
                .onFailure { _uiState.update { it.copy(models = emptyList()) } }
        }
    }

    /** E11.07: stop everything — no fingerprint, no model needed. */
    fun stopAll() {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.estop() } }
                .onSuccess { r ->
                    val rep = r.getAsJsonObject("report") ?: r.getAsJsonObject("last_report") ?: r
                    val clean = rep.getAsJsonObject("remaining")?.get("clean")?.asBoolean == true
                    val stopped = rep.getAsJsonArray("stopped_sessions")?.size() ?: 0
                    _uiState.update {
                        it.copy(stopReport = "Stopped: $stopped session(s). " +
                            if (clean) "Nothing is left running." else "Something is still running — check the desktop.")
                    }
                }
                .onFailure { e -> _uiState.update { it.copy(stopReport = "Stop failed: ${e.message}") } }
            loadIncidents()
        }
    }

    fun loadIncidents() {
        viewModelScope.launch {
            runCatching {
                val r = withContext(Dispatchers.IO) { repo.incidents() }
                r.getAsJsonArray("incidents")?.mapNotNull { e ->
                    val o = e.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
                    val ev = o.getAsJsonObject("evidence")
                    IncidentSummary(
                        kind = o.get("kind")?.asString.orEmpty(),
                        summary = o.get("summary")?.asString.orEmpty().take(160),
                        evidence = ev?.get("audit_id")?.let { "audit #${it.asLong}" } ?: ev?.get("grant_id")?.asString.orEmpty(),
                    )
                }?.take(5).orEmpty()
            }.onSuccess { list -> _uiState.update { it.copy(incidents = list) } }
            runCatching { withContext(Dispatchers.IO) { repo.authProblems() } }
                .onSuccess { p -> _uiState.update { it.copy(authProblems = p) } }
            runCatching { withContext(Dispatchers.IO) { repo.rpc("mode.get_active") } }
                .onSuccess { m ->
                    val mode = m.get("mode")?.asString.orEmpty()
                    val next = m.get("next_transition")?.asLong ?: 0L
                    _uiState.update {
                        it.copy(
                            modeLabel = if (mode.isBlank() || mode == "normal") "" else (m.get("label")?.asString ?: mode),
                            modeDetail = (m.get("reason")?.asString.orEmpty()) +
                                (if (next > 0) " · ${m.get("next_mode")?.asString.orEmpty()} at " +
                                    java.text.SimpleDateFormat("HH:mm").format(java.util.Date(next)) else ""),
                        )
                    }
                }
        }
    }

    fun clearMode() {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.rpc("mode.clear_override") } }
            loadIncidents()
        }
    }

    fun refreshDevices() {
        viewModelScope.launch {
            // Review fix: parsing runs INSIDE runCatching — a malformed overview
            // (older/other server, JSON nulls) must never crash the app.
            runCatching {
                val ov = withContext(Dispatchers.IO) { repo.devicesOverview() }
                val face = ov.getAsJsonObject("server")?.get("face_state")
                    ?.takeIf { it.isJsonPrimitive }?.asString
                parseDevicesOverview(ov) to face
            }.onSuccess { (parsed, face) ->
                val (list, waiting) = parsed
                _uiState.update { it.copy(devices = list, workWaiting = waiting) }
                // E01.05: the home-screen face follows the executive's state.
                face?.let { com.cindro.app.widget.BotFaceWidgetProvider.push(appContext, it) }
            }
        }
    }

    companion object {
        fun factory(app: JarvisApp): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    HomeViewModel(app.repository, app.applicationContext) as T
            }
    }
}
