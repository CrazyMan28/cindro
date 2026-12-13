package com.cindro.app.ui.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.cindro.app.JarvisApp
import com.cindro.app.data.AppPrefs
import com.cindro.app.data.VoiceSettings
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.JarvisRpcException
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.protocol.ActionRecord
import com.cindro.app.protocol.BrainEvent
import com.cindro.app.ui.util.Haptics
import com.cindro.app.voice.VoiceController
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

data class ChatUiState(
    val sessionId: String,
    val items: List<ChatItem> = emptyList(),
    val pending: List<PendingImage> = emptyList(),
    val sending: Boolean = false,
    val partial: String = "",
    val historyLoading: Boolean = true,
    val completedAt: Long? = null,
    val busy: Boolean = false, // a turn is in flight (between turn_started and final)
    val error: String? = null,
    /** Multi-select mode in the message list (long-press a bubble to enter). */
    val selecting: Boolean = false,
    val selected: Set<String> = emptySet(),
    /** "/" command palette catalog (loaded lazily when the user types "/"). */
    val slashAgents: List<com.cindro.app.protocol.Agent> = emptyList(),
    val slashSkills: List<com.cindro.app.protocol.Skill> = emptyList(),
    /** Current provider and model, also used for the image attachment gate. */
    val brain: String? = null,
    val model: String? = null,
    /** E13.10: Detailed chat (shared with desktop's toggle semantics). */
    val detailed: Boolean = false,
    val hasOlder: Boolean = false,
    val loadingOlder: Boolean = false,
    /** This chat's active talker jobs (jobs.list on open + job.changed), for the status line. */
    val jobs: List<ChatJob> = emptyList(),
    /** Job ids whose Stop is in flight (their card's Stop stays disabled meanwhile). */
    val stoppingJobs: Set<String> = emptySet(),
    /** This chat's running helpers (child sessions that are not job workers, from
     *  session.list): Simple mode lists them nowhere, so the status line counts them. */
    val helpers: List<ChatHelper> = emptyList(),
    /** Open ask_user questions of this chat (a talker's or a worker's), shown as cards under the messages. */
    val questions: List<ChatQuestion> = emptyList(),
    /** The running turn's latest tool_call status ("what I'm doing"), reset at turn start. */
    val turnStatus: String = "",
    /** Suggested-reply chips under the latest talker message. */
    val suggestions: SuggestionSlot = SuggestionSlot.NONE,
)

/**
 * Owns one chat session. Loads history, subscribes to that session's live
 * NormalizedBrainEvent stream, and folds the events (Contract B kinds) into a flat
 * list of [ChatItem]s the UI renders. Outbound: send text + photos, cancel the turn,
 * respond to approvals (after the caller clears the BiometricPrompt).
 */
class ChatViewModel(
    private val repo: JarvisRepository,
    private val voice: VoiceController,
    private val voiceSettings: VoiceSettings,
    private val appPrefs: AppPrefs,
    private val haptics: Haptics,
    sessionId: String,
    private val serverEcho: Boolean = false,
) : ViewModel() {

    private val liveState = MutableStateFlow(ChatUiState(sessionId = sessionId))
    private var replayState: MutableStateFlow<ChatUiState>? = null
    private val _uiState get() = replayState ?: liveState
    val uiState: StateFlow<ChatUiState> = liveState.asStateFlow()
    private var lastSeenSeq = -1
    private var beforeSeq: Int? = null
    private var sessionEcho = serverEcho
    private val pendingCards = mutableMapOf<String, ApprovalCardEvent>()
    private val closedCards = mutableSetOf<String>()
    private val inspectedActions = mutableMapOf<String, ActionRecord>()
    private val inspectingActions = mutableSetOf<String>()

    /** Push-to-talk / TTS phase, surfaced to the mic button. */
    val voicePhase = voice.phase.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), VoiceController.Phase.IDLE)
    val voiceLevel = voice.level
    val connectionState = repo.connectionState

    /** Whether subtle chat haptics are on (Settings toggle; default ON). */
    val hapticsEnabled: Boolean get() = appPrefs.hapticsEnabled

    /** Soft micro-vibration fired by the bubble as it reveals streamed characters. */
    fun onStreamReveal() = haptics.streamTick(appPrefs.hapticsEnabled)

    private val seq = AtomicLong(0)
    private fun nextId() = "item-${seq.incrementAndGet()}"

    /** Buffers the latest assistant message of the in-flight turn for spoken read-back. */
    private var lastAssistantText: String? = null

    /** id of the ChatItem.Thinking currently accumulating this turn's reasoning
     *  chunks, or null when no thinking block is open. Set on the first "thinking"
     *  event of a turn; cleared (via freezeThinking) on the first non-thinking
     *  event, so later "thinking" chunks append to the SAME item instead of each
     *  starting a new bubble. */
    private var currentThinkingId: String? = null

    /** Read-back only applies to live events, never to the history replay on open. */
    @Volatile private var historyReplayed = false

    /** Completes once [loadHistory] has folded the transcript. [subscribe] awaits this
     *  before folding any LIVE event, so a live event that races in during the history
     *  fetch can't be applied out of order and scramble the transcript. */
    private val historyReady = kotlinx.coroutines.CompletableDeferred<Unit>()

    /** This session's brain/model (for the vision gate below); loaded once, best-effort. */
    @Volatile private var sessionBrain: String? = null
    @Volatile private var sessionModel: String? = null

    init {
        // E18.01: Simple/Detailed follows the server-side prefs (every device)
        viewModelScope.launch {
            repo.uiPrefs.collect { _uiState.update { s -> s.copy(detailed = repo.detailFor("chat") == "detailed") } }
        }
        viewModelScope.launch { if (repo.uiPrefs.value == null) repo.loadUiPrefs() }
        loadHistory()
        loadSessionInfo()
        subscribe()
        watchHelpers()
    }

    /** Polls session.list for this chat's running helpers while a turn runs (a model can
     *  start one mid-turn), once more as it ends, and while any helper still runs. */
    private fun watchHelpers() {
        viewModelScope.launch {
            var wasBusy = false
            while (true) {
                val s = liveState.value
                if (repo.connectionState.value == DeviceClient.State.CONNECTED &&
                    (s.busy || wasBusy || s.helpers.isNotEmpty())
                ) refreshHelpers()
                wasBusy = s.busy
                delay(3_000)
            }
        }
    }

    private suspend fun refreshHelpers() {
        val sid = liveState.value.sessionId
        if (sid.isBlank()) return
        runCatching { withContext(Dispatchers.IO) { repo.listSessions() } }.onSuccess { sessions ->
            val rows = sessions.map {
                ChatHelper(
                    id = it.id,
                    parentId = it.parentSessionId.orEmpty(),
                    state = it.state.orEmpty(),
                    title = it.title?.takeIf { t -> t.isNotBlank() } ?: it.agent.orEmpty(),
                    updated = it.updatedAt ?: 0L,
                )
            }
            liveState.update { it.copy(helpers = runningHelpers(rows, it.sessionId, it.jobs)) }
        }
    }

    private fun loadSessionInfo() {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.listSessions() } }
                .onSuccess { sessions ->
                    sessions.firstOrNull { it.id == _uiState.value.sessionId }?.let {
                        sessionBrain = it.brain
                        sessionModel = it.model
                        _uiState.update { st -> st.copy(brain = it.brain, model = it.model) }
                    }
                }
        }
    }

    /** The currently visible chat renews its lease. Hidden destinations let it expire. */
    suspend fun watchLiveWidgets() {
        val sid = liveState.value.sessionId
        if (sid.isBlank()) return
        while (true) {
            repo.widgetViewing(sid, active = true, kind = "chat")
            delay(20_000)
        }
    }

    // --- voice (push-to-talk) ---------------------------------------------

    fun startRecording(): Boolean = voice.startRecording()

    fun cancelRecording() = voice.cancelRecording()

    /** Stop recording, transcribe via voice.stt; [onText] receives the transcript draft. */
    fun stopAndTranscribe(onText: (String) -> Unit) {
        viewModelScope.launch {
            val text = voice.stopAndTranscribe()
            if (text != null) onText(text) else _uiState.update { it.copy(error = "No speech recognized") }
        }
    }

    fun stopSpeaking() = voice.stopSpeaking()

    private fun loadHistory() {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.historyPage(_uiState.value.sessionId) } }
                .onSuccess { page ->
                    sessionEcho = sessionEcho || page.serverEcho
                    page.events.forEach(::fold)
                    lastSeenSeq = page.lastSeq
                    beforeSeq = page.beforeSeq
                    _uiState.update { it.copy(hasOlder = beforeSeq != null, busy = page.state == "running", historyLoading = false) }
                }
                .onFailure { e -> _uiState.update { it.copy(error = e.message, historyLoading = false) } }
            historyReplayed = true
            // Signal in BOTH outcomes so a failed history load can't wedge the live
            // stream forever.
            historyReady.complete(Unit)
        }
    }

    fun loadOlder() {
        val cursor = beforeSeq ?: return
        if (_uiState.value.loadingOlder) return
        _uiState.update { it.copy(loadingOlder = true) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.historyPage(_uiState.value.sessionId, cursor) } }
                .onSuccess { page ->
                    val older = renderOlder(page.events, cursor)
                    beforeSeq = page.beforeSeq
                    val ids = older.mapTo(mutableSetOf()) { it.id }
                    _uiState.update { state ->
                        val currentWidgets = state.items.filterIsInstance<ChatItem.Widget>().associateBy { it.id }
                        val earlierRows = older.map { if (it is ChatItem.Widget) currentWidgets[it.id] ?: it else it }
                        state.copy(items = earlierRows + state.items.filterNot { row -> row.id in ids },
                            hasOlder = beforeSeq != null)
                    }
                }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
            _uiState.update { it.copy(loadingOlder = false) }
        }
    }

    // Fold synchronously into a scratch transcript so a history page can't
    // finish an active turn or speak an old reply.
    private fun renderOlder(events: List<BrainEvent>, cursor: Int): List<ChatItem> {
        val oldThinking = currentThinkingId
        val oldAssistant = lastAssistantText
        val scratch = MutableStateFlow(ChatUiState(sessionId = liveState.value.sessionId))
        replayState = scratch
        currentThinkingId = null
        lastAssistantText = null
        try {
            events.forEach(::fold)
            return scratch.value.items.map {
                if (it is ChatItem.ToolCall) it.copy(id = "$cursor:${it.id}") else it
            }
        } finally {
            replayState = null
            currentThinkingId = oldThinking
            lastAssistantText = oldAssistant
        }
    }

    private fun subscribe() {
        viewModelScope.launch {
            // Subscribe immediately (so no live event is missed), but hold folding until
            // history is applied — the collector suspends on await() while the flow
            // buffers, then folds buffered events in order after the transcript loads.
            repo.eventsFor(_uiState.value.sessionId).collect { ev ->
                if (!historyReady.isCompleted) historyReady.await()
                if (ev.seq >= 0 && ev.seq <= lastSeenSeq) return@collect
                lastSeenSeq = maxOf(lastSeenSeq, ev.seq)
                fold(ev.event)
            }
        }
        // Files Cindro sends (jarvis_send_file -> file.offer) land in THIS chat when
        // they target this session (or carry no session id). Shown only when the model
        // actually sends one.
        viewModelScope.launch {
            repo.fileOffers
                .filter { it.sessionId == null || it.sessionId == _uiState.value.sessionId }
                .collect { fo ->
                    appendItem(
                        ChatItem.FileOffer(
                            id = fo.id.ifBlank { nextId() },
                            name = fo.name,
                            mime = fo.mime,
                            size = fo.size,
                            b64 = fo.b64,
                        ),
                    )
                }
        }
        // Registry state supplies current challenges. The transcript only
        // carries display data and can be opened long after an approval closed.
        viewModelScope.launch {
            repo.approvalCards.collect(::showPendingApproval)
        }
        viewModelScope.launch {
            repo.actions.collect { actions ->
                val byApproval = actions.filter { it.approvalId.isNotBlank() }.associateBy { it.approvalId }
                liveState.update { state ->
                    state.copy(items = state.items.map { item ->
                        if (item is ChatItem.Approval) byApproval[item.approvalId]?.let { item.copy(action = it) } ?: item
                        else item
                    })
                }
            }
        }
        viewModelScope.launch {
            repo.approvalResolved.collect { id ->
                closedCards += id
                pendingCards.remove(id)
                val decision = repo.approvalOutcomes.value[id]
                liveState.update { state ->
                    state.copy(items = state.items.map {
                        if (it is ChatItem.Approval && it.approvalId == id && (it.resolved == null || decision != null))
                            it.copy(resolved = decision ?: "closed")
                        else it
                    })
                }
            }
        }
        // ask_user question cards: pushed live, replayed from question.list on every (re)connect.
        viewModelScope.launch {
            repo.questionAsked.collect { obj ->
                val q = ChatQuestion.from(obj) ?: return@collect
                if (q.sessionId == liveState.value.sessionId) questionsAskedInFlight?.add(q)
                liveState.update { it.copy(questions = questionsAfterAsked(it.questions, q, it.sessionId)) }
            }
        }
        viewModelScope.launch {
            repo.questionResolved.collect { id ->
                questionsResolvedInFlight?.add(id)
                liveState.update { it.copy(questions = questionsAfterResolved(it.questions, id)) }
            }
        }
        // Talker jobs: one live row per job (job.changed) for the status line.
        viewModelScope.launch {
            repo.jobEvents.collect { obj ->
                val job = ChatJob.from(obj) ?: return@collect
                jobChangesInFlight?.add(job)
                liveState.update { it.copy(jobs = applyJobChange(it.jobs, job, it.sessionId)) }
            }
        }
        viewModelScope.launch {
            repo.connectionState.collect { connection ->
                if (connection != DeviceClient.State.CONNECTED) return@collect
                refreshJobs()
                refreshQuestions()
                liveState.value.items.filterIsInstance<ChatItem.Approval>().forEach { item ->
                    if (item.action == null) inspectApprovalAction(item.card)
                }
                val before = pendingCards.keys.toSet()
                runCatching { repo.approvalPending() }.onSuccess { result ->
                    val active = result.getAsJsonArray("approvals")?.mapNotNull {
                        it.takeIf { row -> row.isJsonObject }?.asJsonObject?.let(ApprovalCardEvent::fromData)
                    }.orEmpty()
                    val ids = active.mapTo(mutableSetOf()) { it.approvalId }
                    val removed = before - ids
                    pendingCards.keys.removeAll(removed)
                    liveState.update { state ->
                        state.copy(items = state.items.map {
                            if (it is ChatItem.Approval && it.card?.inTranscript == true &&
                                it.approvalId in removed && it.resolved == null) it.copy(resolved = "closed") else it
                        })
                    }
                    active.forEach(::showPendingApproval)
                }
            }
        }
        // Canvases/widgets the model renders (widget.render). Same id replaces in
        // place (live updates); remove/clear drop one/all. Scoped to this session.
        viewModelScope.launch {
            repo.widgetEvents.collect { w ->
                if (w.sessionId != null && w.sessionId != _uiState.value.sessionId) return@collect
                when (w.op) {
                    "render" -> {
                        if (w.target !in listOf("chat", "both")) return@collect
                        if (w.spec == null) return@collect
                        upsertWidget(
                            ChatItem.Widget(
                                id = w.id.ifBlank { nextId() },
                                title = w.title,
                                specJson = w.spec.toString(),
                            ),
                        )
                    }
                    "remove" -> _uiState.update { st ->
                        st.copy(items = st.items.filterNot { it is ChatItem.Widget && !it.serverOwned && it.id == w.id })
                    }
                    "clear" -> _uiState.update { st ->
                        st.copy(items = st.items.filterNot { it is ChatItem.Widget && !it.serverOwned })
                    }
                }
            }
        }
    }

    private fun refreshQuestions() {
        val sid = liveState.value.sessionId
        if (sid.isBlank()) return
        // Only the latest request's reply counts, and pushes that arrived while it was in
        // flight are newer than its snapshot: merge them instead of overwriting.
        val gen = ++questionFetchGen
        val asked = mutableListOf<ChatQuestion>().also { questionsAskedInFlight = it }
        val resolved = mutableSetOf<String>().also { questionsResolvedInFlight = it }
        viewModelScope.launch {
            // An older daemon has no question.list: nothing to replay.
            val result = runCatching { withContext(Dispatchers.IO) { repo.listQuestions(sid) } }
            if (gen != questionFetchGen) return@launch
            result.onSuccess { r ->
                liveState.update {
                    it.copy(questions = mergeQuestionSnapshot(ChatQuestion.listFrom(r, sid), asked, resolved))
                }
            }
            questionsAskedInFlight = null
            questionsResolvedInFlight = null
        }
    }

    private var questionsAskedInFlight: MutableList<ChatQuestion>? = null
    private var questionsResolvedInFlight: MutableSet<String>? = null
    private var questionFetchGen = 0

    /** A question card was answered (an option or typed text): the daemon routes it back to whoever asked. */
    fun answerQuestion(question: ChatQuestion, answer: String) {
        val text = answer.trim()
        if (text.isEmpty()) return
        // First answer wins: the card goes away now; a failure puts it back with the error.
        liveState.update { it.copy(questions = questionsAfterResolved(it.questions, question.id)) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.answerQuestion(question.id, text) } }
                .onFailure { e ->
                    val stale = (e as? JarvisRpcException)?.code in setOf("stale", "job_ended", "not_found")
                    if (!stale) liveState.update {
                        it.copy(questions = questionsAfterAsked(it.questions, question, it.sessionId),
                            error = "Answer failed: ${e.message}")
                    }
                }
        }
    }

    /** `jobs.list` for this chat (on open and every reconnect). Older daemons have no
     *  jobs RPCs; that just leaves the list empty. */
    private fun refreshJobs() {
        val sid = liveState.value.sessionId
        if (sid.isBlank()) return
        // Only the latest request's reply counts: an older snapshot arriving
        // late must not replace a newer one or the changes replayed onto it.
        val gen = ++jobFetchGen
        val changes = mutableListOf<ChatJob>().also { jobChangesInFlight = it }
        viewModelScope.launch {
            val result = runCatching { withContext(Dispatchers.IO) { repo.listJobs(sid, activeOnly = true) } }
            if (gen != jobFetchGen) return@launch
            // job.changed pushes that arrived while the request was in flight are
            // newer than the snapshot: replay them on top instead of losing them.
            result.onSuccess { r ->
                liveState.update { it.copy(jobs = mergeJobSnapshot(ChatJob.listFrom(r, sid), changes, sid)) }
            }
            jobChangesInFlight = null
        }
    }

    /** `job.changed` rows seen since the latest `jobs.list` began (main thread only). */
    private var jobChangesInFlight: MutableList<ChatJob>? = null
    private var jobFetchGen = 0

    /** Append a widget, or replace an existing one with the same id in place. */
    private fun showPendingApproval(card: ApprovalCardEvent) {
        // A job worker's or helper's ask shows in its bot's chat (chat_session_id);
        // approval.respond from this chat resolves it (the daemon accepts either session).
        if (card.approvalId in closedCards || !card.belongsTo(liveState.value.sessionId)) return
        pendingCards[card.approvalId] = card
        val existing = liveState.value.items.filterIsInstance<ChatItem.Approval>()
            .firstOrNull { it.approvalId == card.approvalId }
        if (existing?.card?.inTranscript == true) {
            upsertApproval(existing.copy(
                card = existing.card.copy(challenge = card.challenge, choices = card.choices,
                    actionId = card.actionId.ifBlank { existing.card.actionId },
                    jobTitle = existing.card.jobTitle.ifBlank { card.jobTitle }),
                resolved = null,
            ))
        } else if (!card.inTranscript) {
            upsertApproval(ChatItem.Approval("approval-${card.approvalId}", card.approvalId,
                card.question.ifBlank { card.title }, card.risk, card = card,
                action = findApprovalAction(card.approvalId)))
        }
    }

    private fun findApprovalAction(id: String): ActionRecord? =
        repo.actions.value.firstOrNull { it.approvalId == id } ?: inspectedActions[id]

    private fun inspectApprovalAction(card: ApprovalCardEvent?) {
        if (card == null || card.actionId.isBlank() ||
            repo.connectionState.value != DeviceClient.State.CONNECTED ||
            findApprovalAction(card.approvalId) != null || !inspectingActions.add(card.actionId)) return
        viewModelScope.launch {
            try {
                val action = repo.getAction(card.actionId)
                if (action != null && action.approvalId == card.approvalId) {
                    inspectedActions[card.approvalId] = action
                    liveState.update { state ->
                        state.copy(items = state.items.map { item ->
                            if (item is ChatItem.Approval && item.approvalId == card.approvalId && item.action == null)
                                item.copy(action = action)
                            else item
                        })
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                // A missing legacy action leaves its display-only approval card intact.
            } finally {
                inspectingActions.remove(card.actionId)
            }
        }
    }

    private fun upsertApproval(item: ChatItem.Approval) = _uiState.update { state ->
        val index = state.items.indexOfFirst { it is ChatItem.Approval && it.approvalId == item.approvalId }
        state.copy(items = if (index < 0) state.items + item else
            state.items.toMutableList().apply { set(index, item) })
    }

    private fun upsertWidget(item: ChatItem.Widget) = _uiState.update { st ->
        val idx = st.items.indexOfFirst { it is ChatItem.Widget && it.id == item.id }
        if (idx >= 0) st.copy(items = st.items.toMutableList().also { it[idx] = item.copy(liveValues = (st.items[idx] as ChatItem.Widget).liveValues) })
        else st.copy(items = st.items + item)
    }

    /** Vision-gated with a friendly inline notice — never a silent drop (see VisionSupport). */
    fun attach(image: PendingImage) {
        if (!VisionSupport.supportsVision(sessionBrain, sessionModel)) {
            _uiState.update {
                it.copy(error = "This session's brain/model can't see images — switch to codex or claude (or a vision-capable model) to attach photos.")
            }
            return
        }
        _uiState.update { it.copy(pending = it.pending + image) }
    }

    fun removeAttachment(previewUri: String) =
        _uiState.update { it.copy(pending = it.pending.filterNot { p -> p.previewUri == previewUri }) }

    /** Lazily load the "/" palette catalog (agents + skills) the first time the
     *  user opens it, so the dropdown has live data to filter. */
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

    /** Handle a "/"-prefixed message. Returns true if it was a slash command (so
     *  send() shouldn't also forward it as plain chat text). "/dispatch <agent>
     *  <task>" spawns a subagent; "/<skill> <args>" invokes a skill and sends its
     *  rendered text; "/clear" just drops the draft. */
    private fun handleSlash(t: String): Boolean {
        val parts = t.split(Regex("\\s+"))
        val cmd = parts.firstOrNull().orEmpty()
        val rest = t.removePrefix(cmd).trim()
        when (cmd) {
            "/clear" -> return true
            "/dispatch" -> {
                val agent = parts.getOrNull(1).orEmpty()
                val task = rest.removePrefix(agent).trim()
                if (agent.isNotBlank() && task.isNotBlank()) {
                    viewModelScope.launch {
                        runCatching { withContext(Dispatchers.IO) { repo.dispatchAgent(agent, task, _uiState.value.sessionId) } }
                            .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
                    }
                }
                return true
            }
            else -> {
                // A skill invocation ("/name args"): let it through as a NORMAL user
                // message — the model loads it via the skill_load tool (per the system
                // prompt). So just "/name" shows; we don't dump the skill body.
                return false
            }
        }
    }

    fun send(text: String, replaceTaskScope: Boolean = false) {
        val trimmed = text.trim()
        val images = _uiState.value.pending
        if (trimmed.isEmpty() && images.isEmpty()) return

        // Slash command? Consume it (dispatch a subagent / invoke a skill / clear).
        if (trimmed.startsWith("/") && handleSlash(trimmed)) {
            _uiState.update { it.copy(pending = emptyList()) }
            return
        }

        // Light tick on send (ChatGPT-style).
        haptics.send(appPrefs.hapticsEnabled)

        val messageId = UUID.randomUUID().toString()
        val bubbleId = "message-$messageId"
        // Busy from the moment we send (Stop shows immediately), not only once the
        // brain's first event arrives.
        _uiState.update {
            it.copy(sending = true, busy = true, pending = emptyList(), error = null, suggestions = SuggestionSlot.NONE)
        }

        viewModelScope.launch {
            historyReady.await()
            if (!sessionEcho && trimmed.isNotEmpty()) {
                appendItem(ChatItem.Message(bubbleId, role = "user", text = trimmed))
            }
            runCatching {
                withContext(Dispatchers.IO) {
                    repo.send(
                        sessionId = _uiState.value.sessionId,
                        text = trimmed,
                        images = images.map { it.mime to it.b64 },
                        messageId = messageId,
                        replaceTaskScope = replaceTaskScope,
                    )
                }
            }.onFailure { e ->
                _uiState.update { state ->
                    state.copy(error = e.message, busy = false, items = state.items.filterNot { it.id == bubbleId })
                }
            }
            _uiState.update { it.copy(sending = false) }
        }
    }

    /** A suggested-reply chip was tapped: send its text (send() clears the chips). */
    fun pickSuggestion(text: String) {
        if (_uiState.value.suggestions.replies.none { it == text }) return
        send(text)
    }

    /** Stop: cancel every active job of this chat (jobs.cancel) and, if a turn or a
     *  helper is running, the existing turn stop: session.cancel on this chat also stops
     *  its running helpers, so it goes out for them even while the bot itself is idle. */
    fun stopAll() {
        val state = liveState.value
        val jobs = state.jobs.filter { it.active }
        jobs.forEach { stopJob(it.id) }
        if (state.busy || jobs.isEmpty() || state.helpers.isNotEmpty()) cancel()
    }

    /** Stop one job (jobs.cancel). A second tap while it is in flight does nothing. A job
     *  that already ended replies `cancelled: false` (not an error), and an unknown or
     *  removed job (`not_found`) is also what Stop wanted, so neither shows an error. */
    fun stopJob(id: String) {
        if (id in liveState.value.stoppingJobs) return
        liveState.update { it.copy(stoppingJobs = it.stoppingJobs + id) }
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { repo.cancelJob(id) }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                stopFailedText((e as? JarvisRpcException)?.code)?.let { msg -> _uiState.update { it.copy(error = msg) } }
            } finally {
                liveState.update { it.copy(stoppingJobs = it.stoppingJobs - id) }
            }
        }
    }

    fun cancel() {
        // Flip back to idle right away (the daemon also broadcasts final{cancelled});
        // a failed cancel surfaces as an error instead of silently doing nothing.
        freezeThinking()
        finishStreaming(hapticComplete = false)
        lastAssistantText = null
        _uiState.update { it.copy(busy = false) }
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.cancel(_uiState.value.sessionId) } }
                .onFailure { e ->
                    stopFailedText((e as? JarvisRpcException)?.code)?.let { msg -> _uiState.update { it.copy(error = msg) } }
                }
        }
    }

    /**
     * E10: allow = a Keystore signature over the server's challenge (fingerprint,
     * or the device-PIN key only after the fingerprint failed). Deny needs neither.
     * [choice]: once | task | standing | allow | always | deny.
     */
    fun decideApproval(activity: androidx.fragment.app.FragmentActivity, approval: ChatItem.Approval, choice: String) {
        if (repo.connectionState.value != DeviceClient.State.CONNECTED) return
        if (choice == "deny") {
            respondApproval(approval.approvalId, "deny")
            return
        }
        val scope = when (choice) {
            "task", "standing" -> choice
            "always" -> "standing"
            else -> "once"
        }
        viewModelScope.launch {
            val out = com.cindro.app.approvals.ApprovalFlow.approve(
                activity, repo, _uiState.value.sessionId, approval.approvalId,
                approval.card?.challenge, scope, approval.summary,
            )
            when (out) {
                is com.cindro.app.approvals.ApprovalFlow.Outcome.Approved -> _uiState.update { st ->
                    st.copy(items = st.items.map {
                        if (it is ChatItem.Approval && it.approvalId == approval.approvalId) it.copy(resolved = choice) else it
                    })
                }
                is com.cindro.app.approvals.ApprovalFlow.Outcome.Failed -> _uiState.update { it.copy(error = out.message) }
                else -> Unit
            }
        }
    }

    /** Deny path (no proof needed); an allow here is refused by the daemon without a proof. */
    fun respondApproval(approvalId: String, decision: String) {
        // E08.09 card choices arrive as once|task|standing|deny.
        val scope = decision.takeIf { it == "task" || it == "standing" }
        val wire = when (decision) {
            "once", "task", "standing" -> "allow"
            else -> decision
        }
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    repo.respondApproval(_uiState.value.sessionId, approvalId, wire, scope)
                }
            }.onSuccess {
                _uiState.update { st ->
                    st.copy(items = st.items.map {
                        if (it is ChatItem.Approval && it.approvalId == approvalId) {
                            it.copy(resolved = decision)
                        } else it
                    })
                }
            }.onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun clearError() = _uiState.update { it.copy(error = null) }

    /** A button/link inside a rendered widget fired its action. Fixed allow-set:
     *  send -> send that text as a message; skill -> invoke it. (open is handled by
     *  the screen, which has a Context.) Nothing is ever evaluated. */
    fun onWidgetAction(action: com.google.gson.JsonObject) {
        action.get("send")?.asString?.takeIf { it.isNotBlank() }?.let { send(it); return }
        action.get("skill")?.asString?.takeIf { it.isNotBlank() }?.let { name ->
            val args = action.get("args")?.asString.orEmpty()
            send("/" + name + if (args.isNotBlank()) " $args" else "")
        }
    }

    // --- event folding -----------------------------------------------------

    private fun fold(ev: BrainEvent) {
        val live = historyReplayed && replayState == null
        val standaloneMessage = ev.kind == "message" && (ev.role == "teammate" || ev.str("source") == "reminder")
        // Any live, non-terminal event means the model is working — don't rely on
        // turn_started alone (older daemons never sent one for Claude brains).
        if (live && !standaloneMessage && ev.kind != "final" && ev.kind != "error" && ev.kind !in listOf("usage", "chat_card", "widget_state", "attachment")
            && !_uiState.value.busy) {
            _uiState.update { it.copy(busy = true) }
        }
        when (ev.kind) {
            "turn_started" -> {
                // A new turn shouldn't carry over a stale accumulation ref — but if
                // one is somehow still open, leave that item's endedAtMs untouched
                // (don't fabricate a freeze time for it here).
                currentThinkingId = null
                _uiState.update {
                    it.copy(busy = true, partial = "", completedAt = null, turnStatus = if (live) "" else it.turnStatus)
                }
            }
            "message_delta" -> if (live && !ev.text.isNullOrEmpty()) {
                freezeThinking()
                _uiState.update { it.copy(partial = (it.partial + ev.text).take(12_000)) }
            }
            "thinking" -> ev.text?.let { chunk -> appendOrAppendThinking(chunk) }
            "message" -> {
                val role = ev.role ?: "assistant"
                val turnReply = role == "assistant" && !standaloneMessage
                if (!standaloneMessage) freezeThinking()
                // Asides are Detailed-only notes, never read back.
                if (turnReply && ev.bool("aside") != true) lastAssistantText = ev.text
                // Live assistant replies stream in with a typewriter reveal; the
                // history replay (and user echoes) render fully at once.
                val streaming = live && turnReply && _uiState.value.partial.isEmpty()
                val messageId = ev.str("message_id")?.takeIf { it.isNotBlank() }
                val aside = ev.bool("aside") == true
                val at = ev.fields.get("_ts")?.takeIf { it.isJsonPrimitive }
                    ?.let { runCatching { it.asLong }.getOrNull() }
                    ?: if (live) System.currentTimeMillis() else 0L
                val item = ChatItem.Message(
                    id = messageId?.let { "message-$it" } ?: nextId(),
                    role = role,
                    text = ev.text.orEmpty(),
                    streaming = streaming && !aside,
                    senderName = ev.str("sender_name").orEmpty(),
                    aside = aside,
                    via = ev.str("via"),
                    atMs = at,
                    source = if (role == "assistant") proactiveSourceLabel(ev.fields) else "",
                )
                val replies = if (role == "assistant") parseSuggestedReplies(ev.fields) else emptyList()
                _uiState.update { state ->
                    val index = if (messageId == null) -1 else state.items.indexOfFirst { it.id == item.id }
                    state.copy(
                        partial = if (turnReply) "" else state.partial,
                        items = if (index < 0) state.items + item else
                            state.items.toMutableList().apply { set(index, item) },
                        suggestions = suggestionsAfterMessage(
                            state.suggestions, role, aside, standaloneMessage, item.id, replies,
                        ),
                    )
                }
            }
            "tool_call" -> {
                freezeThinking()
                // The status line's turn source: the model's "what I'm doing" phrase,
                // falling back to the tool's label.
                if (live) {
                    val status = ev.str("status")?.trim()?.takeIf { it.isNotEmpty() } ?: ev.label?.trim().orEmpty()
                    _uiState.update { it.copy(turnStatus = status) }
                }
                appendItem(
                    ChatItem.ToolCall(
                        id = ev.callId ?: nextId(),
                        name = ev.name ?: "tool",
                        argsJson = ev.argsJson,
                        server = ev.server,
                        label = ev.label,
                    ),
                )
            }
            "tool_result" -> mergeToolResult(ev)
            "diff" -> {
                freezeThinking()
                appendItem(
                    ChatItem.Diff(nextId(), path = ev.path ?: "(file)", patch = ev.patch.orEmpty()),
                )
            }
            "attachment" -> ChatItem.Attachment.from(ev, _uiState.value.sessionId)?.let { attachment ->
                _uiState.update { state ->
                    if (state.items.any { it.id == attachment.id }) state else state.copy(items = state.items + attachment)
                }
            }
            "widget_state" -> {
                val id = ev.str("card_id") ?: return
                val values = ev.fields.get("values")?.takeIf { it.isJsonObject }?.toString() ?: return
                _uiState.update { state ->
                    state.copy(items = state.items.map { item ->
                        if (item is ChatItem.Widget && item.id == "widget-$id") item.copy(liveValues = values) else item
                    })
                }
            }
            "chat_card" -> {
                freezeThinking()
                val id = ev.str("card_id") ?: return
                when (ev.str("card_type")) {
                    "widget" -> {
                        val spec = ev.fields.get("spec")?.takeIf { it.isJsonObject } ?: return
                        upsertWidget(ChatItem.Widget(
                            "widget-$id", ev.str("title").orEmpty(), spec.toString(),
                            serverOwned = true, sessionId = _uiState.value.sessionId,
                        ))
                    }
                    "connectors" -> {
                        val card = ev.fields.get("card")?.takeIf { it.isJsonObject }?.asJsonObject
                        appendItem(ChatItem.ConnectorSettings(
                            "card-$id", card?.str("service").orEmpty(), card?.str("bot_id").orEmpty(), card?.str("purpose").orEmpty(),
                        ))
                    }
                    "call" -> {
                        val card = ev.obj("card") ?: return
                        val item = ChatItem.Call(
                            "call-$id",
                            card.get("bot_name")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty(),
                            card.get("direction")?.takeIf { it.isJsonPrimitive }?.asString == "inbound",
                            card.get("outcome")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty(),
                            card.get("duration_s")?.takeIf { it.isJsonPrimitive }?.asInt ?: 0,
                            card.getAsJsonArray("transcript")?.mapNotNull { it.takeIf { e -> e.isJsonPrimitive }?.asString }
                                ?: emptyList(),
                        )
                        _uiState.update { state ->
                            val index = state.items.indexOfFirst { it.id == item.id }
                            state.copy(items = if (index < 0) state.items + item else
                                state.items.toMutableList().apply { set(index, item) })
                        }
                    }
                    "setup_review", "specialist_review" -> {
                        val name = ev.obj("card")?.get("name")?.asString?.takeIf { it.isNotBlank() }
                        val reviewId = id.takeIf { ev.str("card_type") == "specialist_review" }
                        _uiState.update { state ->
                            val item = ChatItem.SetupReview("card-$id", name, reviewId)
                            val index = state.items.indexOfFirst { it.id == item.id }
                            state.copy(items = if (index < 0) state.items + item else
                                state.items.toMutableList().apply { set(index, item) })
                        }
                    }
                    "approval" -> {
                        val data = com.google.gson.JsonObject().apply {
                            addProperty("approval_id", id)
                            addProperty("chat_transcript", true)
                            add("card", ev.obj("card"))
                            // A job worker's or helper's card in this chat: the job it is for.
                            for (key in listOf("chat_session_id", "job_id", "job_title"))
                                ev.str(key)?.let { addProperty(key, it) }
                        }
                        val actionState = ev.str("action_state")
                        val previous = if (actionState != null)
                            _uiState.value.items.filterIsInstance<ChatItem.Approval>()
                                .firstOrNull { it.approvalId == id }?.card
                        else null
                        val display = previous ?: ApprovalCardEvent.fromData(data) ?: return
                        val pending = pendingCards[id]
                        val card = display.copy(challenge = pending?.challenge,
                            choices = pending?.choices ?: display.choices,
                            actionId = display.actionId.ifBlank { pending?.actionId.orEmpty() },
                            jobTitle = display.jobTitle.ifBlank { pending?.jobTitle.orEmpty() })
                        upsertApproval(ChatItem.Approval("approval-$id", id, card.why.ifBlank { card.title },
                            card.risk, resolved = if (pending == null) repo.approvalOutcomes.value[id] ?: "closed" else null, card = card,
                            action = findApprovalAction(id), actionState = actionState, actionError = ev.str("action_error")))
                        inspectApprovalAction(card)
                    }
                }
            }
            "approval" -> {
                freezeThinking()
                appendItem(
                    ChatItem.Approval(
                        id = nextId(),
                        approvalId = ev.approvalId ?: nextId(),
                        summary = ev.summary ?: "Cindro needs approval",
                        risk = ev.risk ?: "medium",
                    ),
                )
            }
            "error" -> {
                freezeThinking()
                appendItem(ChatItem.Error(nextId(), ev.message ?: "error"))
                finishStreaming(hapticComplete = false)
                _uiState.update { it.copy(busy = false, partial = "", turnStatus = "") }
            }
            "final" -> {
                freezeThinking()
                finishStreaming(hapticComplete = live && ev.bool("cancelled") != true)
                _uiState.update { st ->
                    val completed = live && ev.bool("cancelled") != true && ev.bool("success") != false &&
                        st.items.lastOrNull() !is ChatItem.Error
                    st.copy(busy = false, partial = "", turnStatus = "",
                        completedAt = if (completed) System.currentTimeMillis() else null)
                }
                // Speak the turn's final assistant message if read-back is on.
                val reply = lastAssistantText
                lastAssistantText = null
                // final{cancelled:true} = the user hit Stop: don't read out a partial reply.
                val cancelled = ev.bool("cancelled") == true
                if (live && !cancelled && voiceSettings.readBackEnabled && !reply.isNullOrBlank()) {
                    viewModelScope.launch { voice.speak(reply, voiceSettings.ttsVoice) }
                }
            }
            // thread_started / usage / unknown: nothing to render directly.
        }
    }

    /** Append a "thinking" chunk: if a thinking item is already accumulating this
     *  turn, append the chunk to its existing text in place; otherwise start a new
     *  one and remember its id so subsequent chunks fold into it too. */
    private fun appendOrAppendThinking(chunk: String) {
        val id = currentThinkingId
        if (id != null) {
            _uiState.update { st ->
                st.copy(items = st.items.map {
                    if (it is ChatItem.Thinking && it.id == id) it.copy(text = it.text + chunk) else it
                })
            }
        } else {
            val newId = nextId()
            currentThinkingId = newId
            appendItem(ChatItem.Thinking(newId, chunk, startedAtMs = System.currentTimeMillis()))
        }
    }

    /** Stamp endedAtMs on the currently-accumulating thinking item (if any) and
     *  clear the ref, so the NEXT "thinking" event (if any) starts a fresh block
     *  instead of appending to this now-closed one. Called at the top of every
     *  non-thinking branch, before that branch's own logic runs. */
    private fun freezeThinking() {
        val id = currentThinkingId ?: return
        currentThinkingId = null
        val now = System.currentTimeMillis()
        _uiState.update { st ->
            st.copy(items = st.items.map {
                if (it is ChatItem.Thinking && it.id == id) it.copy(endedAtMs = now) else it
            })
        }
    }

    private val _modelOptions = MutableStateFlow<List<com.cindro.app.protocol.ModelInfo>>(emptyList())
    val modelOptions = _modelOptions.asStateFlow()
    private var modelLoad: kotlinx.coroutines.Job? = null

    fun loadModels(brain: String) {
        modelLoad?.cancel()
        _modelOptions.value = emptyList()
        modelLoad = viewModelScope.launch {
            try {
                _modelOptions.value = repo.listModels(brain)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                _uiState.update { it.copy(error = e.message) }
            }
        }
    }

    fun switchModel(brain: String, model: String) {
        viewModelScope.launch {
            runCatching { repo.rpc("session.switch_brain", com.cindro.app.protocol.Params.of(
                "session_id" to _uiState.value.sessionId, "brain" to brain, "model" to model,
            )) }.onSuccess { loadSessionInfo() }
                .onFailure { e -> _uiState.update { it.copy(error = e.message) } }
        }
    }

    fun toggleDetailed() {
        val next = if (_uiState.value.detailed) "simple" else "detailed"
        _uiState.update { it.copy(detailed = next == "detailed") }
        viewModelScope.launch { repo.setUiPrefs(com.google.gson.JsonObject().apply { addProperty("detail", next) }) }
    }

    // ---- E16.05 / E16.24: context meter + "why did it know that?" ----------------
    private val _memInfo = MutableStateFlow<Pair<com.google.gson.JsonObject?, List<com.google.gson.JsonObject>>>(null to emptyList())
    val memInfo: StateFlow<Pair<com.google.gson.JsonObject?, List<com.google.gson.JsonObject>>> = _memInfo.asStateFlow()

    fun loadMemInfo() {
        val sid = _uiState.value.sessionId
        viewModelScope.launch {
            val budget = runCatching {
                withContext(Dispatchers.IO) { repo.rpc("context.budget", com.cindro.app.protocol.Params.of("session" to sid)) }
            }.getOrNull()
            val usage = runCatching {
                withContext(Dispatchers.IO) { repo.rpc("memory.usage", com.cindro.app.protocol.Params.of("session" to sid, "limit" to 60)) }
            }.getOrNull()?.getAsJsonArray("usage")?.map { it.asJsonObject }.orEmpty()
            _memInfo.value = budget to usage
        }
    }

    private fun mergeToolResult(ev: BrainEvent) {
        val callId = ev.callId ?: return
        val images = extractImages(ev.output)
        _uiState.update { st ->
            val existing = st.items.indexOfFirst { it is ChatItem.ToolCall && it.id == callId }
            if (existing >= 0) {
                val tc = st.items[existing] as ChatItem.ToolCall
                val updated = tc.copy(output = ev.output, ok = ev.bool("ok") ?: true, images = images,
                                      label = tc.label ?: ev.label, detail = ev.detailRows)
                st.copy(items = st.items.toMutableList().apply { set(existing, updated) })
            } else {
                // Orphan result (no preceding call) — codex reports a completed call
                // as one item, so the result carries the name/args/server too: show
                // them as a full card (input + output), not just output.
                st.copy(
                    items = st.items + ChatItem.ToolCall(
                        id = ev.callId ?: nextId(),
                        name = ev.name ?: "result",
                        argsJson = ev.argsJson,
                        output = ev.output,
                        ok = ev.bool("ok") ?: true,
                        images = images,
                        server = ev.server,
                        label = ev.label,
                        detail = ev.detailRows,
                    ),
                )
            }
        }
    }

    /**
     * Pull base64 image blobs out of a tool result so the chat can render them as
     * pictures instead of a wall of base64 (e.g. the screenshot / computer-use tools
     * return MCP image content). Finds a known image magic (PNG/JPEG/GIF/WebP) and
     * walks the base64 run with a plain loop — NO regex, because a greedy
     * `{64,}` over a 600KB+ screenshot can StackOverflow Android's java.util.regex.
     * Works regardless of how the MCP envelope is quoted/nested.
     */
    private fun extractImages(output: String?): List<String> {
        if (output.isNullOrBlank()) return emptyList()
        return runCatching {
            val magics = listOf("iVBORw0KGg", "/9j/", "R0lGOD", "UklGR")
            val out = ArrayList<String>()
            var i = 0
            while (i < output.length && out.size < 6) {
                var start = -1
                for (m in magics) {
                    val idx = output.indexOf(m, i)
                    if (idx >= 0 && (start < 0 || idx < start)) start = idx
                }
                if (start < 0) break
                var j = start
                while (j < output.length) {
                    val c = output[j]
                    if (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' ||
                        c == '+' || c == '/' || c == '='
                    ) j++ else break
                }
                if (j - start >= 128) out.add(output.substring(start, j))
                i = j + 1
            }
            out.distinct()
        }.getOrDefault(emptyList())
    }

    private fun appendItem(item: ChatItem) =
        _uiState.update { it.copy(items = it.items + item) }

    /**
     * Turn ended: clear the streaming flag on any in-flight assistant bubble (so it
     * renders fully) and, for a live turn, fire the completion tick.
     */
    private fun finishStreaming(hapticComplete: Boolean) {
        var hadStreaming = false
        _uiState.update { st ->
            st.copy(items = st.items.map {
                if (it is ChatItem.Message && it.streaming) {
                    hadStreaming = true
                    it.copy(streaming = false)
                } else it
            })
        }
        if (hapticComplete && hadStreaming) haptics.complete(appPrefs.hapticsEnabled)
    }

    // --- selection + delete / copy ----------------------------------------

    /** Enter multi-select with [id] selected (from a long-press). */
    fun startSelection(id: String) =
        _uiState.update { it.copy(selecting = true, selected = setOf(id)) }

    fun toggleSelection(id: String) = _uiState.update { st ->
        val next = if (id in st.selected) st.selected - id else st.selected + id
        st.copy(selecting = next.isNotEmpty(), selected = next)
    }

    fun clearSelection() = _uiState.update { it.copy(selecting = false, selected = emptySet()) }

    /** Delete one item locally (and best-effort from session.history on the daemon). */
    fun deleteItems(ids: Set<String>) {
        if (ids.isEmpty()) return
        _uiState.update { st ->
            st.copy(
                items = st.items.filterNot { it.id in ids },
                selecting = false,
                selected = emptySet(),
            )
        }
    }

    companion object {
        fun factory(app: JarvisApp, sessionId: String, serverEcho: Boolean = false): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    ChatViewModel(
                        repo = app.repository,
                        voice = VoiceController(app.repository, app.ttsPlayer, sessionId),
                        voiceSettings = app.voiceSettings,
                        appPrefs = app.appPrefs,
                        haptics = Haptics(app),
                        sessionId = sessionId,
                        serverEcho = serverEcho,
                    ) as T
            }
    }
}
