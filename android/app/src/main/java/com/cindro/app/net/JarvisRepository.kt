package com.cindro.app.net

import com.cindro.app.files.MobileWorkspace
import com.cindro.app.files.WorkspaceEntry
import com.cindro.app.files.WorkspacePage
import com.cindro.app.files.WORKSPACE_FILE_LIMIT
import com.cindro.app.files.WORKSPACE_UPLOAD_LIMIT
import java.security.MessageDigest

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.cindro.app.crypto.DeviceIdentity
import com.cindro.app.data.HostPort
import com.cindro.app.data.PairingStore
import com.cindro.app.data.SecretStore
import com.cindro.app.protocol.Agent
import com.cindro.app.protocol.ActionRecord
import com.cindro.app.protocol.BrainEvent
import com.cindro.app.protocol.CliMcp
import com.cindro.app.protocol.FileOffer
import com.cindro.app.protocol.McpServer
import com.cindro.app.protocol.NativeTool
import com.cindro.app.protocol.DeviceProvider
import com.cindro.app.protocol.MemoryEntry
import com.cindro.app.protocol.MirrorFrame
import com.cindro.app.protocol.ModelInfo
import com.cindro.app.protocol.Params
import com.cindro.app.protocol.Plugin
import com.cindro.app.protocol.QueuedTask
import com.cindro.app.protocol.Session
import com.cindro.app.protocol.SessionEvent
import com.cindro.app.protocol.SessionOpened
import com.cindro.app.protocol.Skill
import com.cindro.app.protocol.Tier
import com.cindro.app.protocol.TodayItem
import com.cindro.app.protocol.TrustRule
import com.cindro.app.protocol.WsResponse
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import java.util.TimeZone

/**
 * Single process-wide gateway to the daemon over the authed device WebSocket. Owns the
 * [DeviceClient], exposes typed methods for the Contract C authed surface
 * (session.list/create/send/history/cancel, task.queue/list, push.register,
 * approval.respond), and re-publishes connection state + the session.event stream.
 */
class JarvisRepository(
    private val identity: DeviceIdentity,
    private val pairingStore: PairingStore,
    private val secretStore: SecretStore,
    outboxFile: java.io.File? = null,
    onPairingAccessLost: (String) -> Unit = {},
) {
    private val client = DeviceClient(
        identity = identity,
        pairingStore = pairingStore,
        onPairingAccessLost = onPairingAccessLost,
    )

    // --- E05.05: server unreachable -> cached view + held outbox ---------------
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val outbox = Outbox(outboxFile)
    private val flushLock = Mutex()
    private val _outboxCount = MutableStateFlow(outbox.size())
    /** Messages typed while cindro-core was unreachable, waiting to be sent once. */
    val outboxCount: StateFlow<Int> = _outboxCount.asStateFlow()
    /** Sessions the UI is showing; on reconnect they resume from their last seq. */
    private val viewed = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    init {
        // Track the newest rendered seq per session (resume cursor).
        client.events.onEach { if (it.seq >= 0) outbox.noteSeq(it.sessionId, it.seq) }.launchIn(scope)
        // Every (re)authentication: resume viewed sessions, then flush the outbox.
        client.state.onEach { st ->
            if (st == DeviceClient.State.CONNECTED) {
                scope.launch { resumeAndFlush() }
                scope.launch { refreshActions() }
                startHeartbeat()
            } else {
                heartbeatJob?.cancel()
            }
        }.launchIn(scope)
    }

    // E04.02: tell the server this phone is alive every 30 s (3 missed => offline).
    private var heartbeatJob: kotlinx.coroutines.Job? = null
    private fun startHeartbeat() {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch {
            while (true) {
                val next = runCatching { client.request("device.heartbeat", JsonObject(), timeoutMs = 10_000) }
                    .getOrNull()?.result?.get("next_heartbeat_ms")?.takeIf { it.isJsonPrimitive }?.asLong
                kotlinx.coroutines.delay((next ?: 30_000L).coerceIn(5_000L, 60_000L))
            }
        }
    }

    private suspend fun resumeAndFlush() {
        val ids = viewed.toList()
        if (ids.isNotEmpty()) {
            val params = Params.of("mode" to "add")
            params.add("session_ids", JsonArray().apply { ids.forEach { add(it) } })
            val since = outbox.sinceSeqFor(ids)
            if (since.size() > 0) params.add("since_seq", since)
            runCatching { client.request("session.subscribe", params) }
        }
        flushOutbox()
    }

    private suspend fun flushOutbox() = flushLock.withLock {
        for (item in outbox.items()) {
            val resp = runCatching { client.request(item.method, item.params) }.getOrNull()
                ?: return@withLock // still unreachable: keep everything, retry next connect
            // A definite answer (accepted, idempotent replay, or refused) clears it.
            outbox.ack(item.requestId)
            _outboxCount.value = outbox.size()
        }
    }

    val connectionState: StateFlow<DeviceClient.State> get() = client.state
    val policyGeneration: StateFlow<Long> get() = client.policyGeneration
    val lastError: StateFlow<String?> get() = client.lastError
    val events: SharedFlow<SessionEvent> get() = client.events

    /** Soft, dismissible "daemon identity changed" warning (fp mismatch on reconnect). */
    val identityWarning: StateFlow<String?> get() = client.identityWarning
    fun dismissIdentityWarning() = client.dismissIdentityWarning()

    /** Decoded binary mirror.frame JPEGs (Contract C live video). */
    val frames: SharedFlow<MirrorFrame> get() = client.frames

    /** file.offer pushes (device->phone). */
    val fileOffers: SharedFlow<FileOffer> get() = client.fileOffers

    /** widget.render/remove/clear pushes: model-rendered canvases the daemon
     *  forwarded from the widget bus, for the phone to draw inline. */
    val widgetEvents: SharedFlow<com.cindro.app.protocol.WidgetEvent> get() = client.widgetEvents

    /** session.opened pushes: a new session was created (any surface) — open its chat. */
    val sessionOpened: SharedFlow<SessionOpened> get() = client.sessionOpened

    /** E10: this phone's device id (set once authed). */
    val deviceId: String? get() = client.deviceId
    val approvalResolved: SharedFlow<String> get() = client.approvalResolved
    val approvalOutcomes get() = client.approvalOutcomes
    val pendingApprovals get() = client.pendingApprovals
    val actions: StateFlow<List<ActionRecord>> get() = client.actions
    private val _actionError = MutableStateFlow<String?>(null)
    val actionError: StateFlow<String?> = _actionError.asStateFlow()

    suspend fun refreshActions() {
        try {
            client.request("action.list").orThrow()
            _actionError.value = null
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: JarvisRpcException) {
            _actionError.value = if (e.code == "unknown_method" || e.code == "forbidden")
                "Action history requires a newer version of Cindro Core." else e.message
        } catch (e: Exception) {
            _actionError.value = "Cindro Core could not load action history."
        }
    }

    suspend fun cancelAction(id: String) {
        client.request("action.cancel", Params.of("action_id" to id)).orThrow()
    }

    suspend fun getAction(id: String): ActionRecord? =
        ActionRecord.parse(client.request("action.get", Params.of("action_id" to id)).orThrow())

    suspend fun testSecurityJudge() {
        client.request("judge.profile.test", timeoutMs = 80_000).orThrow()
    }

    /** Unified security UI; Core remains the sole authority and enforces the caller role. */
    suspend fun securityRequest(method: String, params: JsonObject = JsonObject()): JsonObject {
        require(method in setOf("security.overview", "security.diagnostics", "security.activity", "policy.mode.get", "policy.mode.set", "policy.decisions", "policy.list", "policy.set_default",
            "constitution.list", "constitution.preview", "constitution.set", "constitution.remove", "judge.status",
            "judge.profile.get", "judge.profile.set", "judge.profile.test", "judge.eval.run",
            "judge.promote", "judge.demote", "grants.list", "grants.revoke", "intent.active"))
        return client.request(method, params, timeoutMs = if (method == "judge.profile.test") 80_000 else 30_000).orThrow()
    }

    /** E10.04: every pending approval with its challenge. */
    suspend fun approvalPending(): JsonObject = client.request("approval.pending").orThrow()

    /** E10.01: enrolment nonce (also the Keystore attestation challenge). */
    suspend fun approvalKeyChallenge(): JsonObject = client.request("device.approval_key.challenge").orThrow()

    suspend fun approvalKeyRegister(params: JsonObject): JsonObject =
        client.request("device.approval_key.register", params).orThrow()

    /** E10.07: allow WITH a signed proof {key, scope, sig}; a deny passes proof = null. */
    suspend fun respondApprovalProof(sessionId: String, approvalId: String, decision: String,
                                     proof: JsonObject?) {
        val p = Params.of("session_id" to sessionId, "approval_id" to approvalId, "decision" to decision)
        if (proof != null) p.add("proof", proof)
        client.request("approval.respond", p).orThrow()
    }

    /** E11.04: incidents with evidence links. */
    suspend fun incidents(): JsonObject = client.request("incidents.list", Params.of("limit" to 50)).orThrow()

    /** E10.08: stop everything — never behind a fingerprint. */
    suspend fun estop(reason: String = "stopped from the phone"): JsonObject =
        client.request("estop.trigger", Params.of("reason" to reason)).orThrow()

    /** E08.09: bound policy asks with the structured card. */
    val approvalCards: SharedFlow<com.cindro.app.protocol.ApprovalCardEvent> get() = client.approvalCards

    // ---- talker jobs (docs/TALKER_WORKER.md) --------------------------------------
    /** `job.changed` pushes: the job row (no instructions) plus `active`. */
    val jobEvents: SharedFlow<JsonObject> get() = client.jobEvents

    /** `jobs.list` → `{jobs:[...]}`; [activeOnly] keeps queued/running/needs_input jobs. */
    suspend fun listJobs(sessionId: String, activeOnly: Boolean = true): JsonObject =
        client.request("jobs.list", Params.of("session_id" to sessionId, "active_only" to activeOnly)).orThrow()

    /** `jobs.get` → `{job:{..., steps:[...]}}`. */
    suspend fun getJob(id: String): JsonObject =
        client.request("jobs.get", Params.of("id" to id)).orThrow()

    suspend fun cancelJob(id: String) {
        client.request("jobs.cancel", Params.of("id" to id)).orThrow()
    }

    /** `question.asked` pushes: an ask_user question card (talker or job worker). */
    val questionAsked: SharedFlow<JsonObject> get() = client.questionAsked

    /** `question.resolved` pushes: the question id whose card should go away. */
    val questionResolved: SharedFlow<String> get() = client.questionResolved

    /** `question.list` → `{questions:[...]}` for [sessionId]. */
    suspend fun listQuestions(sessionId: String): JsonObject =
        client.request("question.list", Params.of("session_id" to sessionId)).orThrow()

    /** Answer a question card with a tapped option or typed text. */
    suspend fun answerQuestion(questionId: String, answer: String) {
        client.request("question.answer", Params.of("question_id" to questionId, "answer" to answer)).orThrow()
    }

    // ---- CLI coding workers (docs/CODING_WORKERS.md › Contract for the apps) ------
    /** Answers a CLI job's open permission prompt (the job card's Allow / Deny). */
    suspend fun respondJob(id: String, allow: Boolean, message: String? = null) {
        val p = Params.of("id" to id, "allow" to allow)
        if (!message.isNullOrBlank()) p.addProperty("message", message)
        client.request("jobs.respond", p).orThrow()
    }

    /** The big view's composer: text typed into the running CLI session. */
    suspend fun messageJob(id: String, text: String) {
        client.request("jobs.message", Params.of("id" to id, "text" to text)).orThrow()
    }

    /** `coding.agents` → `{devices:[{device_id, name, online, agents:[...], sessions:[...]}]}`. */
    suspend fun codingAgents(): JsonObject = client.request("coding.agents").orThrow()

    /**
     * Install (`coding.install`) or open the sign-in of (`coding.login`) [agent] on a laptop.
     * Returns `{started, action, approval_id?}`; progress arrives as coding.install pushes.
     */
    suspend fun codingSetup(login: Boolean, deviceId: String, agent: String): JsonObject =
        client.request(if (login) "coding.login" else "coding.install",
            Params.of("device_id" to deviceId, "agent" to agent)).orThrow()

    /** `coding.changed` / `coding.install` pushes as (event, data). */
    val codingEvents: SharedFlow<Pair<String, JsonObject>> get() = client.codingEvents

    /** E04.07: devices.changed pushes (refresh the Devices card). */
    val devicesChanged: SharedFlow<Unit> get() = client.devicesChanged

    // ---- E18.01 interface prefs (server-side, synced across devices) ----------
    val uiPrefs: StateFlow<com.google.gson.JsonObject?> get() = client.uiPrefs
    /** E19.09: routed notifications (live + replayed on reconnect). */
    val notifyEvents: Flow<JsonObject> get() = client.notifyEvents
    /** E19.07: the Agent Phone's call/screening events relayed by the daemon. */
    val phoneEvents: kotlinx.coroutines.flow.SharedFlow<com.google.gson.JsonObject> get() = client.phoneEvents
    /** M4 / E19.10: approvals waiting on you (Home tab badge). */
    val pendingApprovalCount: StateFlow<Int> get() = client.pendingApprovalCount
    suspend fun loadUiPrefs() { runCatching { client.setUiPrefs(rpc("ui.prefs.get")) } }
    suspend fun setUiPrefs(patch: com.google.gson.JsonObject) {
        val cur = client.uiPrefs.value?.deepCopy() ?: com.google.gson.JsonObject()
        patch.entrySet().forEach { (k, v) -> cur.add(k, v) }
        client.setUiPrefs(cur) // optimistic
        runCatching { client.setUiPrefs(rpc("ui.prefs.set", com.google.gson.JsonObject().apply { add("prefs", patch) })) }
            .onFailure { loadUiPrefs() }
    }
    /** "simple" | "detailed" for one screen: its override, else the global level. */
    fun detailFor(screen: String): String {
        val p = client.uiPrefs.value ?: return "simple"
        return p.getAsJsonObject("screens")?.get(screen)?.takeIf { it.isJsonPrimitive }?.asString
            ?: p.get("detail")?.takeIf { it.isJsonPrimitive }?.asString ?: "simple"
    }

    /** E04.01: server + laptop + phone with lent tools and work waiting. */
    suspend fun devicesOverview(): JsonObject = client.request("devices.overview").orThrow()

    /** auth.challenge pushes (no-Firebase unlock requests) for the background service. */
    val authChallenges: SharedFlow<com.cindro.app.protocol.AuthChallenge> get() = client.authChallenges

    /** Open (or retarget) the device socket using the stored host:port. */
    fun connect() {
        val raw = pairingStore.hostPort ?: PairingStore.DEFAULT_HOST_PORT
        val hp = HostPort.parse(raw) ?: return
        client.connect(hp.wsUrl(), pairingStore.deviceName)
    }

    fun disconnect() = client.shutdown()

    /** Events scoped to one session, mapped to their BrainEvent payload. */
    val onboarding: StateFlow<JsonObject?> get() = client.onboarding

    suspend fun watchOnboarding(sessionId: String) {
        viewed += sessionId
        val params = Params.of("mode" to "add")
        params.add("session_ids", JsonArray().apply { add(sessionId) })
        client.request("session.subscribe", params).orThrow()
    }

    fun eventsFor(sessionId: String): Flow<SessionEvent> {
        viewed += sessionId
        return events.filter { it.sessionId == sessionId }
    }

    // --- read tier ---------------------------------------------------------

    suspend fun listSessions(): List<Session> {
        val r = client.request("session.list").orThrow()
        return r.getAsJsonArray("sessions")?.toObjects()?.map(Session::from) ?: emptyList()
    }

    suspend fun historyPage(sessionId: String, beforeSeq: Int? = null): ChatHistoryPage {
        if (beforeSeq == null) {
            client.request("session.subscribe", Params.of(
                "mode" to "add",
                "session_ids" to JsonArray().apply { add(sessionId) },
            )).orThrow()
        }
        val r = client.request("session.history", Params.of(
            "session_id" to sessionId, "limit" to 80, "compact" to true, "before_seq" to beforeSeq,
        )).orThrow()
        val rows = r.getAsJsonArray("events")?.toObjects().orEmpty()
        val latest = r.get("last_seq")?.asInt ?: rows.maxOfOrNull { it.get("seq")?.asInt ?: -1 } ?: -1
        if (beforeSeq == null && latest >= 0) outbox.noteSeq(sessionId, latest)
        viewed += sessionId
        val session = r.getAsJsonObject("session")
        return ChatHistoryPage(
            rows.map { row ->
                // The row's unix-ms `ts` rides along as `_ts` (the who-line time).
                BrainEvent.from(row.getAsJsonObject("ev") ?: row).also { ev ->
                    row.get("ts")?.takeIf { it.isJsonPrimitive }?.let { ev.fields.add("_ts", it) }
                }
            },
            r.get("oldest_seq")?.asInt?.takeIf { it >= 0 && r.get("has_more")?.asBoolean == true },
            latest,
            session?.get("state")?.asString,
            session?.get("standing_bot_id")?.takeIf { it.isJsonPrimitive }?.asString?.isNotBlank() == true ||
                session?.get("target_ref")?.asString == "executive-onboarding",
        )
    }

    suspend fun listTasks(): List<QueuedTask> {
        val r = client.request("task.list").orThrow()
        return r.getAsJsonArray("tasks")?.toObjects()?.map(QueuedTask::from) ?: emptyList()
    }

    // --- Trust policies (jarvis#71) -----------------------------------------

    data class TrustPolicies(val default: String, val rules: List<TrustRule>)

    suspend fun policyList(): TrustPolicies {
        val r = client.request("policy.list").orThrow()
        val rules = r.getAsJsonArray("rules")?.toObjects()?.map(TrustRule::from) ?: emptyList()
        return TrustPolicies(r.get("default")?.asString ?: "allow", rules)
    }

    suspend fun policyAdd(tool: String, app: String, action: String, note: String) {
        client.request(
            "policy.add",
            Params.of("tool" to tool, "app" to app, "action" to action, "note" to note),
        ).orThrow()
    }

    suspend fun policyUpdate(id: String, action: String) {
        client.request("policy.update", Params.of("id" to id, "action" to action)).orThrow()
    }

    suspend fun policyRemove(id: String) {
        client.request("policy.remove", Params.of("id" to id)).orThrow()
    }

    suspend fun policySetDefault(action: String) {
        client.request("policy.set_default", Params.of("action" to action)).orThrow()
    }

    // --- Phone Permissions (phone.policy.*, device-exposed) -----------------
    // "What Cindro may do over the phone." list/set/reset each return the
    // enriched capability map {version, capabilities:[{id,label,value,choices,
    // choiceLabels,enforcement,note}]} so the caller updates from the response.
    suspend fun phonePolicyList(): JsonObject =
        client.request("phone.policy.list").orThrow()

    suspend fun phonePolicySet(id: String, value: String): JsonObject =
        client.request("phone.policy.set", Params.of("id" to id, "value" to value)).orThrow()

    suspend fun phonePolicyReset(): JsonObject =
        client.request("phone.policy.reset").orThrow()

    // --- Phone calls (custom path, docs/PHONE_CALLS_PLAN.md) ------------------
    /** Pushed when a call starts/ends or the call settings change: refresh. */
    val phoneCallEvents: SharedFlow<String> get() = client.phoneCallEvents

    /** `{live:[...], recent:[...]}` */
    suspend fun phoneCallsList(): JsonObject = client.request("phone.calls.list").orThrow()

    /** `{answer_calls, bots:[{bot_id,name,extension,enabled,connected}]}` */
    suspend fun phoneCallSettings(): JsonObject = client.request("phone.calls.settings").orThrow()

    suspend fun phoneSetAnswerCalls(on: Boolean): JsonObject =
        client.request("phone.calls.settings", Params.of("action" to "set", "answer_calls" to on)).orThrow()

    suspend fun phoneSetBotLine(botId: String, on: Boolean): JsonObject =
        client.request("phone.calls.settings", Params.of("action" to "set", "bot_id" to botId, "enabled" to on)).orThrow()

    /** The bot rings your phone now (you asked, so no approval card). */
    suspend fun phoneCallPlace(botId: String, reason: String): JsonObject =
        client.request("phone.call.place", Params.of("bot_id" to botId, "reason" to reason)).orThrow()

    suspend fun phoneCallEnd(callId: String): JsonObject =
        client.request("phone.call.end", Params.of("call_id" to callId)).orThrow()

    // --- action tier -------------------------------------------------------

    suspend fun createSession(
        profile: String = "coworker",
        brain: String = "codex",
        model: String? = null,
    ): String {
        val r = client.request(
            "session.create",
            Params.of("profile" to profile, "brain" to brain, "model" to model),
        ).orThrow()
        return r.get("session_id")?.asString ?: error("no session_id returned")
    }

    /** Send a turn; [images] are (mime, base64) pairs attached as session.send images. */
    suspend fun send(
        sessionId: String, text: String, images: List<Pair<String, String>> = emptyList(),
        messageId: String? = null,
        replaceTaskScope: Boolean = false,
    ) {
        val params = Params.of(
            "session_id" to sessionId, "text" to text,
            "request_id" to messageId, "client_message_id" to messageId,
            "time_zone" to TimeZone.getDefault().id,
        )
        if (replaceTaskScope) params.addProperty("replace_task_scope", true)
        if (images.isNotEmpty()) {
            val arr = JsonArray()
            images.forEach { (mime, b64) ->
                arr.add(JsonObject().apply {
                    addProperty("mime", mime)
                    addProperty("b64", b64)
                })
            }
            params.add("images", arr)
        }
        // E05.05: every send carries a request_id and sits in the outbox until the
        // server answers. Unreachable => it stays held (no error) and is sent once
        // after reconnecting; the daemon deduplicates by request_id (E05.02).
        val rid = outbox.enqueue("session.send", params)
        _outboxCount.value = outbox.size()
        viewed += sessionId
        val resp = runCatching { client.request("session.send", params) }.getOrNull() ?: return
        outbox.ack(rid)
        _outboxCount.value = outbox.size()
        resp.orThrow()
    }

    suspend fun cancel(sessionId: String) {
        client.request("session.cancel", Params.of("session_id" to sessionId)).orThrow()
    }

    /** Permanently delete a session (daemon cancels/tears it down first, then drops the row). */
    suspend fun deleteSession(sessionId: String) {
        client.request("session.delete", Params.of("session_id" to sessionId)).orThrow()
    }

    /** E06.10: hold | resume | retry | cancel on a task of the fabric. */
    suspend fun taskAction(action: String, id: String) {
        require(action in setOf("hold", "resume", "retry", "cancel")) { "bad task action" }
        client.request("task.$action", Params.of("id" to id)).orThrow()
    }

    /** E06.10: pin a task to a device ("" = anywhere, "server", "laptop"). */
    suspend fun taskReassign(id: String, affinity: String) {
        client.request("task.reassign", Params.of("id" to id, "device_affinity" to affinity)).orThrow()
    }

    suspend fun queueTask(text: String, whenAt: Long? = null) {
        client.request("task.queue", Params.of("text" to text, "when" to whenAt)).orThrow()
    }

    suspend fun registerPush(fcmToken: String) {
        client.request("push.register", Params.of("fcm_token" to fcmToken)).orThrow()
    }

    // --- biometric tier ----------------------------------------------------

    /** Respond to an approval card. Caller MUST have passed the BiometricPrompt first. */
    suspend fun respondApproval(sessionId: String, approvalId: String, decision: String,
                                scope: String? = null) {
        client.request(
            "approval.respond",
            Params.of(
                "session_id" to sessionId,
                "approval_id" to approvalId,
                "decision" to decision,
                // E08.09: task | standing turn the approval into a grant.
                "scope" to scope?.takeIf { it == "task" || it == "standing" },
            ),
        ).orThrow()
    }

    /**
     * 2FA + fingerprint cross-device unlock: approve a desktop sign-in challenge.
     * The caller MUST have cleared a fresh BiometricPrompt first (biometric tier,
     * matching [respondApproval]); the device WS auth (ed25519) is the possession
     * factor. The daemon flips the challenge to "approved" and the desktop unlocks.
     */
    suspend fun approveAuth(challengeId: String) {
        client.request(
            "auth.approve",
            Params.of("challenge_id" to challengeId),
        ).orThrow()
    }

    /** Deny a desktop sign-in challenge (e.g. on biometric failure / wrong device). */
    suspend fun denyAuth(challengeId: String) {
        client.request(
            "auth.deny",
            Params.of("challenge_id" to challengeId),
        ).orThrow()
    }

    // --- voice (Mistral Voxtral, daemon-proxied) ---------------------------

    /** STT: send recorded audio (base64) -> transcript. */
    suspend fun voiceStt(audioB64: String, mime: String = "audio/wav", lang: String? = null): String {
        val r = client.request(
            "voice.stt",
            Params.of("audio_b64" to audioB64, "mime" to mime, "lang" to lang),
            timeoutMs = 60_000,
        ).orThrow()
        return r.get("text")?.takeIf { !it.isJsonNull }?.asString.orEmpty()
    }

    /** TTS: text -> {audioB64, mime}. Defaults to mp3 (ExoPlayer/MediaPlayer plays it). */
    suspend fun voiceTts(text: String, fallbackVoice: String? = null, format: String = "mp3", sessionId: String? = null): Pair<String, String>? {
        val r = client.request(
            "voice.tts",
            Params.of("text" to text, "fallback_voice" to fallbackVoice, "format" to format, "session_id" to sessionId),
            timeoutMs = 60_000,
        ).orThrow()
        val b64 = r.get("audio_b64")?.takeIf { !it.isJsonNull }?.asString ?: return null
        val mime = r.get("mime")?.takeIf { !it.isJsonNull }?.asString ?: "audio/mpeg"
        return b64 to mime
    }

    // --- named voice library (record/upload, name, set-default) ------------

    /** Full voice catalog: {voices:[{id,label,custom,is_default,source,raw}], default}. */
    suspend fun voiceListVoices(): JsonObject = client.request("voice.list_voices").orThrow()

    /** Create (or replace) a named cloned voice from a recorded/uploaded clip. */
    suspend fun voiceCreateClone(
        name: String,
        audioB64: String,
        format: String,
        clean: Boolean,
        source: String = "upload",
    ): JsonObject = client.request(
        "voice.create_clone",
        Params.of(
            "name" to name, "audio_b64" to audioB64, "format" to format,
            "clean" to clean, "source" to source,
        ),
        timeoutMs = 60_000,
    ).orThrow()

    /** Make a voice the default everywhere Cindro speaks (also propagates to calls). */
    suspend fun voiceSetDefault(voice: String): JsonObject =
        client.request("voice.set_default", Params.of("voice" to voice)).orThrow()

    suspend fun voiceDeleteClone(id: String): JsonObject =
        client.request("voice.delete_clone", Params.of("id" to id)).orThrow()

    /** Synthesize a short sample in `voice` -> {audioB64, mime} to play it. */
    suspend fun voicePreviewClone(voice: String): Pair<String, String>? {
        val r = client.request(
            "voice.preview_clone",
            Params.of("voice" to voice),
            timeoutMs = 60_000,
        ).orThrow()
        val b64 = r.get("audio_b64")?.takeIf { !it.isJsonNull }?.asString ?: return null
        val mime = r.get("mime")?.takeIf { !it.isJsonNull }?.asString ?: "audio/mpeg"
        return b64 to mime
    }

    suspend fun workspaceRoots(): List<MobileWorkspace> =
        client.request("workspace.mobile.roots").orThrow().getAsJsonArray("roots").map {
            MobileWorkspace.from(it.asJsonObject)
        }

    suspend fun workspaceEntries(rootId: String, directory: String, after: String = ""): WorkspacePage {
        val response = client.request("workspace.mobile.entries", Params.of(
            "root_id" to rootId, "directory" to directory, "after" to after,
        )).orThrow()
        val entries = response.getAsJsonArray("entries").map { WorkspaceEntry.from(it.asJsonObject) }
        return WorkspacePage(entries, response.get("next").asString)
    }

    suspend fun workspaceBytes(rootId: String, path: String): ByteArray {
        val response = client.request("workspace.mobile.read", Params.of("root_id" to rootId, "path" to path),
            timeoutMs = 45_000).orThrow()
        val encoded = response.get("data_b64").asString
        require(encoded.length <= ((WORKSPACE_FILE_LIMIT + 2) / 3) * 4) { "File exceeds the download limit." }
        val bytes = android.util.Base64.decode(encoded, android.util.Base64.NO_WRAP)
        val sha = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        require(sha == response.get("sha256").asString) { "Downloaded file could not be verified." }
        return bytes
    }

    suspend fun uploadWorkspaceFile(rootId: String, directory: String, name: String, bytes: ByteArray) {
        require(bytes.size <= WORKSPACE_UPLOAD_LIMIT) { "Files can be uploaded up to 11 MiB." }
        val encoded = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
        client.request("workspace.mobile.upload", Params.of(
            "root_id" to rootId, "directory" to directory, "name" to name, "data_b64" to encoded,
        ), timeoutMs = 45_000).orThrow()
    }

    // --- settings / models (parity with desktop) ---------------------------

    suspend fun getSettings(): JsonObject = client.request("settings.get").orThrow()

    suspend fun desktopBudget(): JsonObject = client.request("desktop.budget.get").orThrow()

    suspend fun setDesktopBudget(cpuPercent: Int, memoryMiB: Int, activeCap: Int? = null): JsonObject =
        client.request("desktop.budget.set", Params.of("cpu_percent" to cpuPercent, "memory_mib" to memoryMiB).apply {
            activeCap?.let { addProperty("active_cap", it) }
        }).orThrow()

    suspend fun desktopResourceUsage(): JsonObject = client.request("desktop.list").orThrow()

    /** Apply a settings patch (biometric tier). Caller MUST clear the BiometricPrompt. */
    suspend fun setSettings(patch: JsonObject) {
        client.request("settings.set", Params.of("patch" to patch)).orThrow()
    }

    suspend fun listModels(brain: String): List<ModelInfo> {
        val r = client.request("model.list", Params.of("brain" to brain)).orThrow()
        val arr = r.getAsJsonArray("models") ?: return emptyList()
        // The daemon's model.list returns a flat array of plain id STRINGS, not
        // objects — toObjects() (which filters to JsonObject elements only) would
        // silently drop every entry here, leaving the picker permanently empty
        // ("No models reported."). Handle both: a raw string synthesizes a bare
        // ModelInfo; an object (if the daemon ever richens the shape) still goes
        // through ModelInfo.from.
        return arr.mapNotNull { el ->
            when {
                el.isJsonObject -> ModelInfo.from(el.asJsonObject)
                el.isJsonPrimitive && el.asJsonPrimitive.isString ->
                    ModelInfo(id = el.asString, label = null, brain = brain)
                else -> null
            }
        }
    }

    // --- MCP servers -------------------------------------------------------

    suspend fun listNativeTools(): List<NativeTool> {
        val result = client.request("mcp.studio.native").orThrow()
        return result.getAsJsonArray("native_tools")?.toObjects()?.map(NativeTool::from).orEmpty()
    }

    suspend fun listDeviceProviders(): List<DeviceProvider> =
        DeviceProvider.from(client.request("mcp.studio.devices").orThrow())

    suspend fun listMcp(): List<McpServer> {
        val r = client.request("mcp.list").orThrow()
        return r.getAsJsonArray("servers")?.toObjects()?.map(McpServer::from) ?: emptyList()
    }

    /**
     * Add an MCP server (biometric tier). The daemon wants transport/endpoint/token
     * (NOT url/command); [token] is applied as an `Authorization: Bearer` header for
     * http transports. Pass null/blank token to omit it.
     */
    suspend fun addMcp(
        name: String,
        transport: String,
        endpoint: String,
        token: String?,
        enabled: Boolean = true,
        risk: String = "medium",
    ) {
        client.request(
            "mcp.add",
            Params.of(
                "name" to name,
                "transport" to transport,
                "endpoint" to endpoint,
                "token" to token?.ifBlank { null },
                "enabled" to enabled,
                "risk" to risk,
            ),
        ).orThrow()
    }

    suspend fun removeMcp(name: String) {
        client.request("mcp.remove", Params.of("name" to name)).orThrow()
    }

    suspend fun setMcpEnabled(name: String, enabled: Boolean) {
        client.request("mcp.set_enabled", Params.of("name" to name, "enabled" to enabled)).orThrow()
    }

    /** Returns a human-readable test result (status/error string). */
    suspend fun testMcp(name: String): String {
        val r = client.request("mcp.test", Params.of("name" to name), timeoutMs = 45_000).orThrow()
        return r.get("status")?.takeIf { !it.isJsonNull }?.asString
            ?: r.get("ok")?.let { if (it.asBoolean) "ok" else "failed" }
            ?: r.toString()
    }

    // --- CLI MCP servers (per brain) ---------------------------------------
    // The codex/claude CLI's OWN MCP servers. Off = brain runs isolated (default);
    // toggling on imports the server into the Cindro registry so it's injected.

    suspend fun cliListMcp(): List<CliMcp> {
        val r = client.request("mcp.cli_list").orThrow()
        return r.getAsJsonArray("servers")?.toObjects()?.map(CliMcp::from) ?: emptyList()
    }

    suspend fun cliSetMcpEnabled(brain: String, name: String, enabled: Boolean) {
        client.request(
            "mcp.cli_set_enabled",
            Params.of("brain" to brain, "name" to name, "enabled" to enabled),
        ).orThrow()
    }

    // --- plugins -----------------------------------------------------------

    suspend fun pluginCatalog(): List<Plugin> {
        val r = client.request("plugins.catalog").orThrow()
        return r.getAsJsonArray("plugins")?.toObjects()?.map(Plugin::from) ?: emptyList()
    }

    suspend fun installPlugin(id: String) {
        client.request("plugins.install", Params.of("id" to id), timeoutMs = 60_000).orThrow()
    }

    suspend fun setPluginEnabled(id: String, enabled: Boolean) {
        client.request("plugins.set_enabled", Params.of("id" to id, "enabled" to enabled)).orThrow()
    }

    suspend fun removePlugin(id: String) {
        client.request("plugins.remove", Params.of("id" to id)).orThrow()
    }

    // --- memory ------------------------------------------------------------

    suspend fun listMemory(): List<MemoryEntry> {
        val r = client.request("memory.list").orThrow()
        return r.getAsJsonArray("memories")?.toObjects()?.map(MemoryEntry::from) ?: emptyList()
    }

    suspend fun searchMemory(query: String): List<MemoryEntry> {
        // include_agent_scoped: the phone's memory screen is a human deliberately
        // searching their own memory (not automatic LLM-context injection), so
        // it should see agent-scoped facts too — same as empty-query listMemory().
        val r = client.request(
            "memory.search",
            Params.of("q" to query, "include_agent_scoped" to true),
        ).orThrow()
        return r.getAsJsonArray("memories")?.toObjects()?.map(MemoryEntry::from) ?: emptyList()
    }

    suspend fun addMemory(content: String, target: String = "memory") {
        val params = Params.of("text" to content)
        // The daemon takes free-form tags; surface a non-default target as a single tag.
        if (target.isNotBlank() && target != "memory") {
            params.add("tags", JsonArray().apply { add(target) })
        }
        client.request("memory.add", params).orThrow()
    }

    suspend fun removeMemory(id: String) {
        client.request("memory.remove", Params.of("id" to id)).orThrow()
    }

    // --- skills ------------------------------------------------------------

    suspend fun listSkills(): List<Skill> {
        val r = client.request("skills.list").orThrow()
        return r.getAsJsonArray("skills")?.toObjects()?.map(Skill::from) ?: emptyList()
    }

    suspend fun getSkill(name: String): Skill? {
        val r = client.request("skills.get", Params.of("name" to name)).orThrow()
        // Daemon returns {frontmatter:{name,description,tags}, body, path} — no "skill" key.
        if (!r.has("frontmatter") && !r.has("body")) return null
        return Skill.fromGet(r)
    }

    suspend fun createSkill(name: String, description: String, body: String) {
        client.request(
            "skills.create",
            Params.of("name" to name, "description" to description, "body" to body),
        ).orThrow()
    }

    suspend fun invokeSkill(name: String, args: String, sessionId: String?) {
        client.request(
            "skills.invoke",
            Params.of("name" to name, "args" to args, "session_id" to sessionId),
        ).orThrow()
    }

    /** Invoke a skill and return its rendered message (to send as the next turn). */
    suspend fun invokeSkillText(name: String, args: String): String {
        val r = client.request("skills.invoke", Params.of("name" to name, "args" to args)).orThrow()
        return r.get("message")?.takeIf { !it.isJsonNull }?.asString.orEmpty()
    }

    suspend fun removeSkill(name: String) {
        client.request("skills.remove", Params.of("name" to name)).orThrow()
    }

    // Lifecycle curation (jarvis#76 item 2).
    suspend fun listArchivedSkills(): List<Skill> {
        val r = client.request("skills.list_archived").orThrow()
        return r.getAsJsonArray("skills")?.toObjects()?.map(Skill::from) ?: emptyList()
    }

    suspend fun unarchiveSkill(name: String) {
        client.request("skills.unarchive", Params.of("name" to name)).orThrow()
    }

    suspend fun pinSkill(name: String, pinned: Boolean) {
        client.request("skills.pin", Params.of("name" to name, "pinned" to pinned)).orThrow()
    }

    // --- agents (custom subagents) -----------------------------------------

    // ---- E15 / E17 / E45: one generic call for the proactive screen ---------------
    suspend fun rpc(method: String, params: com.google.gson.JsonObject = com.google.gson.JsonObject()): com.google.gson.JsonObject =
        client.request(method, params).orThrow()

    // ---- E14 brains ---------------------------------------------------------------
    val modelEvents get() = client.modelEvents

    // ---- Shared notes: short facts every agent reads at the start of a task ----
    /** notes.list: every note, plus the used size and the cap in characters. */
    suspend fun listNotes(): NotesSnapshot {
        val r = client.request("notes.list").orThrow()
        val notes = r.getAsJsonArray("notes")?.toObjects().orEmpty().map { o ->
            SharedNote(
                id = o.get("id")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty(),
                title = o.get("title")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty(),
                body = o.get("body")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty(),
                updated = o.get("updated")?.takeIf { it.isJsonPrimitive }?.asLong ?: 0L,
                updatedBy = o.get("updated_by")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty(),
            )
        }
        return NotesSnapshot(
            notes = notes,
            size = r.get("size")?.takeIf { it.isJsonPrimitive }?.asInt ?: 0,
            max = r.get("max")?.takeIf { it.isJsonPrimitive }?.asInt ?: 0,
        )
    }

    /**
     * notes.put: creates a note when [id] is null, else replaces it. Returns the
     * note id. Throws [JarvisRpcException] with code "too_large" when the notes
     * would go over the cap, "bad_request" for a missing title or text that
     * looks like a credential.
     */
    suspend fun putNote(id: String?, title: String, body: String): String {
        val params = Params.of("title" to title, "body" to body)
        if (!id.isNullOrEmpty()) params.addProperty("id", id)
        return client.request("notes.put", params).orThrow().get("id")?.takeIf { it.isJsonPrimitive }?.asString ?: id.orEmpty()
    }

    suspend fun removeNote(id: String) {
        client.request("notes.remove", Params.of("id" to id)).orThrow()
    }

    /** Fires when any client or agent changes the shared notes. */
    val notesChanged: Flow<Unit> get() = client.modelEvents.filter { it.first == "notes.changed" }.map { }

    suspend fun modelsOverview(refresh: Boolean = false): JsonObject =
        client.request("models.overview", Params.of("refresh" to refresh)).orThrow()

    suspend fun authProblems(): List<String> {
        val a = client.request("auth.health").orThrow()
        return a.entrySet().filter { !it.key.startsWith("_") && it.value.isJsonObject &&
            it.value.asJsonObject.get("ok")?.takeIf { v -> v.isJsonPrimitive }?.asBoolean == false }
            .map { (k, v) -> "$k: ${v.asJsonObject.get("detail")?.asString.orEmpty()}" }
    }

    // ---- E13 the team -------------------------------------------------------------
    suspend fun listBots(detailed: Boolean): List<com.cindro.app.protocol.Bot> {
        val r = client.request("bots.list", Params.of("detailed" to detailed)).orThrow()
        return r.getAsJsonArray("bots")?.toObjects()?.map(com.cindro.app.protocol.Bot::from) ?: emptyList()
    }

    suspend fun botPanel(id: String): com.cindro.app.protocol.BotPanel =
        com.cindro.app.protocol.BotPanel.from(client.request("bots.panel", Params.of("id" to id)).orThrow())

    suspend fun botStanding(id: String): String =
        client.request("bots.standing", Params.of("id" to id)).orThrow().get("session_id")?.asString.orEmpty()

    suspend fun botConversation(id: String): BotConversation {
        val result = client.request("bots.standing", Params.of("id" to id)).orThrow()
        val sid = result.get("session_id")?.asString.orEmpty()
        check(sid.isNotBlank()) { "The server returned no conversation." }
        val bot = result.getAsJsonObject("bot")
        val identity = bot ?: client.request("bots.get", Params.of("id" to id)).orThrow()
        return BotConversation(sid, com.cindro.app.protocol.Bot.from(identity), serverEcho = bot != null)
    }

    suspend fun botStage(id: String, stage: String): String? =
        client.request("bots.stage.set", Params.of("id" to id, "stage" to stage)).orThrow()
            .get("approval_id")?.takeIf { it.isJsonPrimitive }?.asString

    suspend fun botArchive(id: String, archive: Boolean) {
        client.request(if (archive) "bots.archive" else "bots.restore", Params.of("id" to id)).orThrow()
    }

    suspend fun hideSuggestion(bot: String, id: String) {
        client.request("bots.suggestion.hide", Params.of("id" to bot, "suggestion_id" to id)).orThrow()
    }

    suspend fun listAgents(): List<Agent> {
        val r = client.request("agents.list").orThrow()
        return r.getAsJsonArray("agents")?.toObjects()?.map(Agent::from) ?: emptyList()
    }

    suspend fun getAgent(name: String): Agent? {
        val r = client.request("agents.get", Params.of("name" to name)).orThrow()
        if (!r.has("frontmatter") && !r.has("system_prompt")) return null
        return Agent.fromGet(r)
    }

    suspend fun createAgent(
        name: String,
        description: String,
        whenToUse: String,
        systemPrompt: String,
        brain: String = "",
        model: String = "",
        profile: String = "",
    ) {
        client.request(
            "agents.create",
            Params.of(
                "name" to name, "description" to description, "when_to_use" to whenToUse,
                "system_prompt" to systemPrompt, "brain" to brain, "model" to model,
                "profile" to profile,
            ),
        ).orThrow()
    }

    suspend fun removeAgent(name: String) {
        client.request("agents.remove", Params.of("name" to name)).orThrow()
    }

    /** Dispatch a task to an agent; returns the spawned child session id. */
    suspend fun dispatchAgent(agent: String, task: String, parentSessionId: String? = null): String {
        val r = client.request(
            "agents.dispatch",
            Params.of("agent" to agent, "task" to task, "parent_session_id" to parentSessionId),
        ).orThrow()
        return r.get("session_id")?.takeIf { !it.isJsonNull }?.asString.orEmpty()
    }

    suspend fun today(): List<TodayItem> {
        val r = client.request("skills.today").orThrow()
        // Daemon returns {"digest": "<markdown>"} — flatten headings + bullets to items.
        val digest = r.get("digest")?.takeIf { !it.isJsonNull }?.asString.orEmpty()
        if (digest.isBlank()) return emptyList()
        return digest.lineSequence()
            .mapNotNull { raw ->
                val line = raw.trim()
                when {
                    line.isEmpty() -> null
                    line.startsWith("## ") -> TodayItem(title = line.removePrefix("## ").trim(), detail = null)
                    line.startsWith("# ") -> TodayItem(title = line.removePrefix("# ").trim(), detail = null)
                    line.startsWith("- ") -> TodayItem(title = line.removePrefix("- ").trim(), detail = null)
                    line.startsWith("* ") -> TodayItem(title = line.removePrefix("* ").trim(), detail = null)
                    else -> null
                }
            }
            .toList()
    }

    // --- computer: mirror + remote drive + take-over -----------------------

    /** Start the live video mirror for a session (biometric tier). Returns {width,height}. */
    suspend fun mirrorStart(sessionId: String, width: Int = 960, fps: Int = 4): Pair<Int, Int> {
        val r = client.request("mirror.start", Params.of("session_id" to sessionId, "width" to width, "fps" to fps)).orThrow()
        val w = r.get("width")?.takeIf { !it.isJsonNull }?.asInt ?: 0
        val h = r.get("height")?.takeIf { !it.isJsonNull }?.asInt ?: 0
        return w to h
    }

    /** Cleanup must survive the Computer ViewModel's coroutine cancellation. */
    fun releaseComputerViewing(sessionId: String, handBack: Boolean) {
        scope.launch {
            if (handBack) runCatching { desktopControl(sessionId, "end") }
            mirrorStop(sessionId)
        }
    }

    suspend fun mirrorStop(sessionId: String) {
        runCatching { client.request("mirror.stop", Params.of("session_id" to sessionId)).orThrow() }
    }

    /** Remote-drive: forward a tap/scroll into the session's nested desktop. */
    suspend fun remoteInput(sessionId: String, kind: String, params: JsonObject) {
        params.addProperty("kind", kind)
        client.request("desktop.input", Params.of("session_id" to sessionId).apply { add("event", params) }).orThrow()
    }

    suspend fun desktopApps(sessionId: String, app: String? = null): JsonObject =
        client.request("desktop.apps", Params.of("session_id" to sessionId, "operation" to if (app == null) "list" else "launch").apply {
            app?.let { addProperty("app", it) }
        }).orThrow()

    suspend fun desktopControl(sessionId: String, operation: String): JsonObject =
        client.request("desktop.takeover.$operation", Params.of("session_id" to sessionId)).orThrow()

    /** Take over the laptop's real screen (biometric). Caller MUST clear the prompt. */
    suspend fun takeOver(sessionId: String?) {
        client.request("take_over.request", Params.of("session_id" to sessionId)).orThrow()
    }

    // --- phone subsystem (phone.mcp Contract A proxy) ---------------------

    /**
     * Invoke any phone-subsystem MCP tool via the `phone.mcp` Contract A method.
     * Request: {method:"phone.mcp", params:{name, arguments:{...}}}
     * Response result: {tool, data:<object|array>, text, error?}
     */
    suspend fun phoneMcp(name: String, arguments: JsonObject = JsonObject()): JsonObject {
        return client.request(
            "phone.mcp",
            Params.of("name" to name, "arguments" to arguments),
            timeoutMs = 60_000,
        ).orThrow()
    }

    /**
     * Proxy a REST call to the phone server via the `phone.http` Contract A method.
     * Request: {method:"phone.http", params:{method, path, body?}}
     * Response result: {status:Int, data:<object|array>, text?}
     */
    suspend fun phoneHttp(method: String, path: String, body: JsonObject? = null): JsonObject {
        val params = Params.of("method" to method, "path" to path)
        body?.let { params.add("body", it) }
        return client.request(
            "phone.http",
            params,
            timeoutMs = 60_000,
        ).orThrow()
    }

    // --- live widgets: viewer leases + home-screen pins --------------------
    // Best-effort (a dropped heartbeat must not crash the UI). The daemon records
    // a lease so the engine's live-widget supervisor only runs a widget someone is
    // watching; a pin keeps a home-screen widget alive at a 60s floor.

    /** Tell the daemon this phone is (or stopped) viewing a live-widget scope —
     *  a chat session id ("chat"), so that session's live widgets keep updating. */
    suspend fun widgetViewing(scope: String, active: Boolean, kind: String = "chat") {
        runCatching {
            client.request("widget.viewing",
                Params.of("scope" to scope, "kind" to kind, "active" to active)).orThrow()
        }
    }

    /** Keep a home-screen-pinned widget alive (active=true heartbeat while the phone
     *  is unlocked); active=false lets it idle. */
    suspend fun widgetPin(id: String, active: Boolean = true) {
        runCatching {
            client.request("widget.pin", Params.of("id" to id, "active" to active)).orThrow()
        }
    }

    /** Drop a home-screen pin entirely (the widget was removed from the home screen). */
    suspend fun widgetUnpin(id: String) {
        runCatching { client.request("widget.unpin", Params.of("id" to id)).orThrow() }
    }

    /** Push a file device->phone (the daemon delivers it as a file.offer). Unused on-phone. */
    suspend fun pushFile(name: String, b64: String, sessionId: String?) {
        client.request(
            "file.push",
            Params.of("name" to name, "b64" to b64, "session_id" to sessionId),
        ).orThrow()
    }

    private fun WsResponse.orThrow(): JsonObject {
        if (!ok) throw JarvisRpcException(errorCode ?: "error", errorMessage ?: "request failed")
        return result ?: JsonObject()
    }

    private fun JsonArray.toObjects(): List<JsonObject> =
        mapNotNull { if (it.isJsonObject) it.asJsonObject else null }

    companion object {
        /**
         * The capability tier each Contract C method requires. The phone gates
         * [Tier.BIOMETRIC] methods behind a device BiometricPrompt.
         */
        fun tierOf(method: String): Tier = when (method) {
            "session.list", "session.history", "task.list",
            "settings.get", "model.list", "mcp.list", "mcp.cli_list",
            "plugins.catalog", "plugins.list",
            "models.overview", "auth.chatgpt.status", "auth.chatgpt.limits",
            "memory.list", "memory.search",
            "memory.get", "memory.revisions", "memory.timeline", "memory.usage", "memory.compactions",
            "memory.expand", "memory.life", "memory.bots", "context.budget", "history.expand",
            "skills.list", "skills.get", "skills.today",
            "jobs.list", "jobs.get", "coding.agents", "question.list" -> Tier.READ

            "session.create", "session.send", "session.cancel", "session.delete",
            "task.queue", "push.register", "voice.stt", "voice.tts",
            "plugins.install", "plugins.set_enabled", "plugins.remove",
            "memory.add", "memory.remove",
            "skills.create", "skills.invoke", "skills.remove",
            "mcp.remove", "mcp.set_enabled", "mcp.test", "mcp.cli_set_enabled",
            "input.event",
            // Deliberately not biometric here: Core turns each into an approval card, and
            // Allow on that card is where the fingerprint is asked (docs/CODING_WORKERS.md).
            "coding.install", "coding.login" -> Tier.ACTION

            // Biometric: anything that changes config/secrets or seizes the screen.
            "approval.respond", "settings.set", "mcp.add",
            "policy.mode.set", "constitution.set", "constitution.remove",
            "judge.profile.set", "judge.promote", "judge.demote", "judge.eval.run",
            "profile.set", "profile.remove", "capacity.set",
            "auth.chatgpt.login", "auth.chatgpt.cancel", "auth.chatgpt.logout",
            "take_over.request", "file.push",
            "mirror.start", "mirror.stop" -> Tier.BIOMETRIC

            else -> Tier.ACTION
        }
    }
}

data class ChatHistoryPage(
    val events: List<BrainEvent>, val beforeSeq: Int?, val lastSeq: Int, val state: String?,
    val serverEcho: Boolean,
)

data class BotConversation(val sessionId: String, val bot: com.cindro.app.protocol.Bot, val serverEcho: Boolean)

class JarvisRpcException(val code: String, message: String) : Exception(message)

/** One shared note (notes.list). [updatedBy] is "user" for notes written in Settings. */
data class SharedNote(val id: String, val title: String, val body: String, val updated: Long, val updatedBy: String)

data class NotesSnapshot(val notes: List<SharedNote>, val size: Int, val max: Int)
