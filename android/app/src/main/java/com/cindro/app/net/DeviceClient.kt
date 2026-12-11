package com.cindro.app.net

import android.util.Log
import com.google.gson.JsonObject
import com.cindro.app.crypto.DeviceIdentity
import com.cindro.app.crypto.WidgetPreviewProof
import com.cindro.app.data.PairingStore
import com.cindro.app.protocol.ActionRecord
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.protocol.AuthChallenge
import com.cindro.app.protocol.Protocol
import com.cindro.app.protocol.FileOfferEvent
import com.cindro.app.protocol.FileOffer
import com.cindro.app.protocol.WidgetEvent
import com.cindro.app.protocol.MirrorFrame
import com.cindro.app.protocol.SessionEvent
import com.cindro.app.protocol.SessionOpened
import com.cindro.app.protocol.SessionOpenedEvent
import com.cindro.app.protocol.WsResponse
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Long-lived Contract C device WebSocket client (`ws://<host>:<port>/device/ws`).
 *
 * Lifecycle per connection:
 *  1. Open the socket.
 *  2. **Handshake** — for an already-paired device we send
 *     `{"hello":true,"device_pubkey":<b64>,"name":<str>}`; the daemon replies
 *     `{"challenge":<nonce-b64>}`; we sign the raw nonce bytes and send
 *     `{"sig":<b64>}`; the daemon acks `{"authed":true}`. (Pairing — the
 *     `pair_code` path — is handled separately by [PairingClient] before this
 *     client ever runs.)
 *  3. **Authed envelope phase** — Contract A request/response + session.event frames.
 *
 * Requests are correlated by monotonically increasing `id`; [request] suspends until
 * the matching response (or times out). Unsolicited `session.event` frames are emitted
 * on [events]. The socket auto-reconnects with jittered backoff while [shouldRun].
 */
class DeviceClient(
    private val identity: DeviceIdentity,
    private val pairingStore: PairingStore? = null,
    private val onPairingAccessLost: (String) -> Unit = {},
) {
    enum class State { DISCONNECTED, CONNECTING, HANDSHAKING, CONNECTED, ERROR }

    private val http = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS) // streaming socket
        .build()

    private val _state = MutableStateFlow(State.DISCONNECTED)
    val state: StateFlow<State> = _state.asStateFlow()

    private val _events = MutableSharedFlow<SessionEvent>(extraBufferCapacity = 256)
    val events: SharedFlow<SessionEvent> = _events.asSharedFlow()

    /**
     * Decoded binary `mirror.frame` JPEGs (Contract C video). Buffer is kept shallow
     * and overflow drops the oldest so a slow renderer can't back-pressure the socket.
     */
    private val _frames = MutableSharedFlow<MirrorFrame>(
        extraBufferCapacity = 4,
        onBufferOverflow = kotlinx.coroutines.channels.BufferOverflow.DROP_OLDEST,
    )
    val frames: SharedFlow<MirrorFrame> = _frames.asSharedFlow()

    /** `file.offer` events: the daemon pushed a file (device->phone). */
    private val _fileOffers = MutableSharedFlow<FileOffer>(extraBufferCapacity = 16)
    val fileOffers: SharedFlow<FileOffer> = _fileOffers.asSharedFlow()

    /** `widget.render` / `widget.remove` / `widget.clear`: the model rendered a
     *  canvas/widget the daemon forwarded from the bus. */
    private val _widgetEvents = MutableSharedFlow<WidgetEvent>(extraBufferCapacity = 32)
    val widgetEvents: SharedFlow<WidgetEvent> = _widgetEvents.asSharedFlow()

    /** `session.opened` events: a new session was created (any surface) — open its chat. */
    private val _sessionOpened = MutableSharedFlow<SessionOpened>(extraBufferCapacity = 16)
    val sessionOpened: SharedFlow<SessionOpened> = _sessionOpened.asSharedFlow()

    /** E08.09: bound policy asks (approval.requested) — the same card as the desktop. */
    private val _approvalCards = MutableSharedFlow<ApprovalCardEvent>(extraBufferCapacity = 16)
    val approvalCards: SharedFlow<ApprovalCardEvent> = _approvalCards.asSharedFlow()

    /** E10.04: approval.resolved — other prompts for that id are stale. */
    private val _approvalResolved = MutableSharedFlow<String>(extraBufferCapacity = 16)
    val approvalResolved: SharedFlow<String> = _approvalResolved.asSharedFlow()
    private val _approvalOutcomes = MutableStateFlow<Map<String, String>>(emptyMap())
    val approvalOutcomes = _approvalOutcomes.asStateFlow()

    private val _pendingApprovals = MutableStateFlow<Map<String, ApprovalCardEvent>>(emptyMap())
    val pendingApprovals = _pendingApprovals.asStateFlow()
    private val _pendingApprovalCount = MutableStateFlow(0)
    val pendingApprovalCount: StateFlow<Int> = _pendingApprovalCount.asStateFlow()
    private fun publishApprovals(cards: Map<String, ApprovalCardEvent>) {
        _pendingApprovals.value = cards
        _pendingApprovalCount.value = cards.size
    }

    private val _actions = MutableStateFlow<List<ActionRecord>>(emptyList())
    val actions = _actions.asStateFlow()
    private val actionOrder = compareByDescending<ActionRecord> { it.status == "awaiting_approval" }
        .thenByDescending { it.createdAt ?: 0L }.thenBy { it.id }

    private fun applyAction(action: ActionRecord) {
        val current = _actions.value
        val previous = current.firstOrNull { it.id == action.id }
        if (previous == action || (previous?.updatedAt ?: 0L) > (action.updatedAt ?: 0L)) return
        _actions.value = (current.filterNot { it.id == action.id } + action)
            .sortedWith(actionOrder).take(200)
    }

    private val _onboarding = MutableStateFlow<JsonObject?>(null)
    val onboarding: StateFlow<JsonObject?> = _onboarding.asStateFlow()

    private val _uiPrefs = MutableStateFlow<JsonObject?>(null)
    val uiPrefs: StateFlow<JsonObject?> = _uiPrefs.asStateFlow()
    fun setUiPrefs(p: JsonObject) { _uiPrefs.value = p }

    // E19.07: phone.event frames (the Agent Phone's incoming_call / call_state /
    // call_message / screening_*), relayed by the daemon to every authed device.
    // Exposed as a flow instead of falling through as an unknown frame; the Agent
    // Phone screens (PhoneLaunchScreen) own the call UI and subscribe when open.
    private val _phoneEvents = MutableSharedFlow<JsonObject>(extraBufferCapacity = 16)
    val phoneEvents: SharedFlow<JsonObject> = _phoneEvents.asSharedFlow()

    // E19.09: routed notifications (briefings, check-ins, done…), live or replayed
    // on reconnect ("replay": true). The service posts them and acks.
    // Core can replay up to 100 rows while Android is bringing up the service.
    // Keep the batch available if the service restarts on the same connection.
    private val notificationFrames = MutableSharedFlow<JsonObject>(
        replay = 128, onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )
    val notifyEvents = notificationFrames.asSharedFlow()

    @Synchronized
    private fun queueNotification(listener: Listener, frame: JsonObject) {
        if (activeListener === listener) notificationFrames.tryEmit(frame)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun clearNotificationFrames() {
        notificationFrames.resetReplayCache()
    }

    private val _modelEvents = MutableSharedFlow<Pair<String, JsonObject>>(extraBufferCapacity = 24)
    val modelEvents = _modelEvents.asSharedFlow()

    // Talker jobs (docs/TALKER_WORKER.md): `job.changed` carries the job row plus `active`.
    // Its own flow, not modelEvents: jobs change often and modelEvents listeners refresh.
    private val _jobEvents = MutableSharedFlow<JsonObject>(extraBufferCapacity = 32)
    val jobEvents: SharedFlow<JsonObject> = _jobEvents.asSharedFlow()

    /** `phone.call.changed` / `phone.calls.settings.changed` (docs/PHONE_CALLS_PLAN.md): the event name. */
    private val _phoneCallEvents = MutableSharedFlow<String>(extraBufferCapacity = 32)
    val phoneCallEvents: SharedFlow<String> = _phoneCallEvents.asSharedFlow()

    /** `question.asked` / `question.resolved`: a talker's or worker's ask_user card. */
    private val _questionAsked = MutableSharedFlow<JsonObject>(extraBufferCapacity = 32)
    val questionAsked: SharedFlow<JsonObject> = _questionAsked.asSharedFlow()
    private val _questionResolved = MutableSharedFlow<String>(extraBufferCapacity = 32)
    val questionResolved: SharedFlow<String> = _questionResolved.asSharedFlow()

    // CLI coding workers (docs/CODING_WORKERS.md): `coding.changed` {device_id} and
    // `coding.install` {device_id, agent, state, message?} as (event, data). Own flow for
    // the same reason as jobEvents: modelEvents listeners refresh on unknown events.
    private val _codingEvents = MutableSharedFlow<Pair<String, JsonObject>>(extraBufferCapacity = 16)
    val codingEvents: SharedFlow<Pair<String, JsonObject>> = _codingEvents.asSharedFlow()

    private val _devicesChanged = MutableSharedFlow<Unit>(extraBufferCapacity = 8)
    val devicesChanged: SharedFlow<Unit> = _devicesChanged.asSharedFlow()
    private val _policyGeneration = MutableStateFlow(0L)
    val policyGeneration: StateFlow<Long> = _policyGeneration.asStateFlow()

    /** `auth.challenge` events: a desktop/Chrome unlock request (the no-Firebase path). */
    private val _authChallenges = MutableSharedFlow<AuthChallenge>(extraBufferCapacity = 8)
    val authChallenges: SharedFlow<AuthChallenge> = _authChallenges.asSharedFlow()

    private val _lastError = MutableStateFlow<String?>(null)
    val lastError: StateFlow<String?> = _lastError.asStateFlow()

    /**
     * Soft, dismissible warning when a reconnect ack's daemon identity fingerprint
     * (`fp`) doesn't match the one pinned at pairing time. Never hard-blocks the
     * connection (anti-brick on a legit reinstall/key rotation) — advisory only.
     */
    private val _identityWarning = MutableStateFlow<String?>(null)
    val identityWarning: StateFlow<String?> = _identityWarning.asStateFlow()

    fun dismissIdentityWarning() { _identityWarning.value = null }

    private val nextId = AtomicInteger(1)
    private data class PendingRequest(
        val method: String,
        val globalList: Boolean,
        val response: CompletableDeferred<WsResponse>,
    )
    private val pending = ConcurrentHashMap<Int, PendingRequest>()

    @Volatile private var socket: WebSocket? = null
    @Volatile private var activeListener: Listener? = null
    @Volatile private var authed = false
    /** E10: this phone's device id (from the auth ack) — part of every approval proof. */
    @Volatile var deviceId: String? = null
        private set
    @Volatile private var deviceName: String = "Android phone"

    @Volatile private var shouldRun = false
    @Volatile private var wsUrl: String? = null
    private var reconnectAttempts = 0

    /** A deferred that completes when the current connection finishes its handshake. */
    @Volatile private var authReady: CompletableDeferred<Boolean>? = null

    /** Start (or retarget) the connection. Safe to call repeatedly. */
    @Synchronized
    fun connect(url: String, name: String) {
        if (wsUrl != url) {
            clearNotificationFrames()
            _actions.value = emptyList()
            _approvalOutcomes.value = emptyMap()
            publishApprovals(emptyMap())
        }
        if (wsUrl != url && socket != null) {
            activeListener = null
            socket?.close(1000, "client retargeted")
            socket = null
            authReady?.complete(false)
            failAllPending("client retargeted")
        }
        wsUrl = url
        deviceName = name
        shouldRun = true
        if (socket == null) openSocket()
    }

    /** Permanently stop reconnecting and close the socket. */
    @Synchronized
    fun shutdown() {
        shouldRun = false
        authed = false
        activeListener = null
        clearNotificationFrames()
        socket?.close(1000, "client shutdown")
        socket = null
        authReady?.complete(false)
        failAllPending("client shutdown")
        publishApprovals(emptyMap())
        _approvalOutcomes.value = emptyMap()
        _actions.value = emptyList()
        _state.value = State.DISCONNECTED
    }

    private fun openSocket() {
        val url = wsUrl ?: return
        _state.value = State.CONNECTING
        authed = false
        authReady = CompletableDeferred()
        val req = Request.Builder().url(url).build()
        val listener = Listener()
        activeListener = listener
        socket = http.newWebSocket(req, listener)
    }

    /**
     * Send an authed Contract A request and await the response. Waits for the
     * handshake to finish first (up to [authTimeoutMs]).
     */
    suspend fun request(
        method: String,
        params: JsonObject = JsonObject(),
        timeoutMs: Long = 30_000,
        authTimeoutMs: Long = 15_000,
    ): WsResponse {
        awaitAuth(authTimeoutMs)
        val ws = socket ?: throw IllegalStateException("not connected")
        val id = nextId.getAndIncrement()
        val deferred = CompletableDeferred<WsResponse>()
        pending[id] = PendingRequest(method, method == "action.list" && params.size() == 0, deferred)
        val sent = ws.send(Protocol.request(id, method, params))
        if (!sent) {
            pending.remove(id)
            throw IllegalStateException("send failed (socket closing)")
        }
        return try {
            withTimeout(timeoutMs) { deferred.await() }
        } catch (e: TimeoutCancellationException) {
            pending.remove(id)
            throw IllegalStateException("request '$method' timed out")
        }
    }

    private suspend fun awaitAuth(timeoutMs: Long) {
        if (authed) return
        if (!shouldRun) { connect(wsUrl ?: error("no url"), deviceName) }
        val ready = authReady ?: CompletableDeferred<Boolean>().also { authReady = it }
        val ok = runCatching { withTimeout(timeoutMs) { ready.await() } }.getOrDefault(false)
        if (!ok || !authed) throw IllegalStateException("device not authenticated")
    }

    private fun failAllPending(reason: String) {
        val snapshot = pending.values.toList()
        pending.clear()
        snapshot.forEach { it.response.completeExceptionally(IllegalStateException(reason)) }
    }

    private inner class Listener : WebSocketListener() {
        private val previewNonce = ByteArray(32).also { SecureRandom().nextBytes(it) }
        private val previewDevice = identity.fingerprint
        private val previewAnchor = pairingStore?.previewAnchor(previewDevice)
        private val previewPin = pairingStore?.daemonFingerprint
        private var previewChallenge: ByteArray? = null
        private var previewKey: String? = null

        private fun applyPreviewGrant(ack: JsonObject) {
            val anchor = previewAnchor ?: return
            val pin = previewPin ?: return
            val challenge = previewChallenge
            val granted = ack.stringField("device_id") == previewDevice && ack.stringField("fp") == pin &&
                challenge != null && WidgetPreviewProof.verify(
                    pin, previewDevice, previewNonce, challenge, previewKey, ack.stringField("launcher_preview_sig"),
                )
            synchronized(this@DeviceClient) {
                if (activeListener !== this) return
                if (granted) pairingStore?.allowWidgetPreviews(previewDevice, anchor)
                else withdrawPreviewGrant()
            }
        }

        private fun withdrawPreviewGrant() {
            val anchor = previewAnchor ?: return
            synchronized(this@DeviceClient) {
                if (activeListener !== this) return
                pairingStore?.withdrawWidgetPreviews(previewDevice, anchor)?.let(onPairingAccessLost)
            }
        }

        override fun onOpen(ws: WebSocket, response: Response) {
            // Step 2 (handshake): send hello for an already-paired device.
            synchronized(this@DeviceClient) {
                if (activeListener !== this) return
                _state.value = State.HANDSHAKING
            }
            val hello = JsonObject().apply {
                addProperty("hello", true)
                addProperty("device_pubkey", identity.publicKeyB64)
                addProperty("name", deviceName)
                // E04.01: say what this device is (one device model on the server).
                addProperty("kind", "phone")
                addProperty("platform", "android")
                addProperty("client_nonce", Base64.getEncoder().encodeToString(previewNonce))
            }
            ws.send(hello.toString())
        }

        override fun onMessage(ws: WebSocket, text: String) {
            if (activeListener !== this) return
            val obj = Protocol.parse(text) ?: return

            // --- handshake frames (no envelope) ---
            if (!authed) {
                if (obj.has("challenge")) {
                    val challengeEl = obj.get("challenge")
                    if (!challengeEl.isJsonPrimitive || !challengeEl.asJsonPrimitive.isString) {
                        // Malformed frame: drop it and keep handshaking rather than
                        // throwing out of asString (which tears the socket down).
                        return
                    }
                    val challenge = runCatching { Base64.getDecoder().decode(challengeEl.asString) }
                        .getOrNull() ?: return
                    previewChallenge = challenge
                    previewKey = obj.stringField("server_pk")
                    val sig = identity.sign(challenge)
                    ws.send(JsonObject().apply { addProperty("sig", sig) }.toString())
                    return
                }
                if (obj.has("authed") || obj.get("event")?.takeIf { it.isJsonPrimitive }?.asString == "authed") {
                    // A present `authed` must be a real boolean. A malformed value
                    // (null/object/array/non-bool) is NOT success — defaulting it to
                    // true would report CONNECTED and release pending requests without
                    // a valid positive daemon ack. Only the legacy event-only shape
                    // ({"event":"authed"}, no boolean field) counts as success by presence.
                    val authedEl = obj.get("authed")
                    val okAuth = if (authedEl != null) {
                        authedEl.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }
                            ?.asBoolean ?: false
                    } else {
                        true
                    }
                    if (okAuth) synchronized(this@DeviceClient) {
                        if (activeListener !== this) return
                        checkIdentityFingerprint(obj)
                        applyPreviewGrant(obj)
                        obj.get("device_id")?.takeIf { it.isJsonPrimitive }?.asString?.let { deviceId = it }
                        authed = true
                        reconnectAttempts = 0
                        _state.value = State.CONNECTED
                        _lastError.value = null
                        authReady?.complete(true)
                    } else {
                        handleAuthRejected(this, ws, "daemon rejected device")
                    }
                    return
                }
                if (obj.has("error") && obj.get("error").isJsonObject) {
                    val msg = obj.getAsJsonObject("error").get("message")
                        ?.takeIf { it.isJsonPrimitive }?.asString ?: "handshake error"
                    handleAuthRejected(this, ws, msg)
                    return
                }
                // Unrecognized pre-auth frame: drop it, don't fall through to the
                // authed envelope phase below.
                return
            }

            // --- authed envelope phase ---
            SessionEvent.from(obj)?.let { ev ->
                _events.tryEmit(ev)
                return
            }
            FileOfferEvent.from(obj)?.let { fo ->
                _fileOffers.tryEmit(fo.offer)
                return
            }
            WidgetEvent.from(obj)?.let { w ->
                _widgetEvents.tryEmit(w)
                return
            }
            SessionOpenedEvent.from(obj)?.let {
                _sessionOpened.tryEmit(it.opened)
                return
            }
            ApprovalCardEvent.from(obj)?.let {
                publishApprovals(_pendingApprovals.value + (it.approvalId to it))
                _approvalCards.tryEmit(it)
                return
            }
            // E10.04: on reconnect the daemon pushes every still-pending approval once.
            if (obj.get("event")?.takeIf { it.isJsonPrimitive }?.asString == "approval.pending") {
                val all = ApprovalCardEvent.fromPending(obj)
                publishApprovals(all.associateBy { it.approvalId })
                all.forEach { _approvalCards.tryEmit(it) }
                return
            }
            val approvalEvent = obj.stringField("event")
            if (approvalEvent == "approval.resolved" || approvalEvent == "approval.withdrawn") {
                val data = obj.get("data")?.takeIf { it.isJsonObject }?.asJsonObject ?: return
                val id = data.stringField("approval_id")
                if (!id.isNullOrBlank()) {
                    val decision = when {
                        !data.stringField("apply_error").isNullOrBlank() -> "failed"
                        approvalEvent == "approval.withdrawn" -> "cancelled"
                        else -> data.stringField("decision")
                    }
                    if (!decision.isNullOrBlank()) {
                        _approvalOutcomes.value = ((_approvalOutcomes.value - id) + (id to decision))
                            .toList().takeLast(200).toMap()
                    }
                    publishApprovals(_pendingApprovals.value - id)
                    _approvalResolved.tryEmit(id)
                    _policyGeneration.update { it + 1 }
                }
                return
            }
            ActionRecord.parseEvent(obj)?.let { applyAction(it); return }
            if (obj.stringField("event") == "job.changed") {
                obj.get("data")?.takeIf { it.isJsonObject }?.asJsonObject?.let { _jobEvents.tryEmit(it) }
                return
            }
            obj.stringField("event")?.takeIf { it == "phone.call.changed" || it == "phone.calls.settings.changed" }?.let {
                _phoneCallEvents.tryEmit(it)
                return
            }
            if (obj.stringField("event") == "question.asked") {
                obj.get("data")?.takeIf { it.isJsonObject }?.asJsonObject?.let { _questionAsked.tryEmit(it) }
                return
            }
            if (obj.stringField("event") == "question.resolved") {
                obj.get("data")?.takeIf { it.isJsonObject }?.asJsonObject?.stringField("question_id")
                    ?.takeIf { it.isNotBlank() }?.let { _questionResolved.tryEmit(it) }
                return
            }
            val codingEvent = obj.stringField("event").orEmpty()
            if (codingEvent == "coding.changed" || codingEvent == "coding.install") {
                _codingEvents.tryEmit(codingEvent to (obj.get("data")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()))
                return
            }
            if (obj.get("event")?.takeIf { it.isJsonPrimitive }?.asString == "onboarding.changed") {
                _onboarding.value = obj.getAsJsonObject("data")
                return
            }
            if (obj.get("event")?.takeIf { it.isJsonPrimitive }?.asString == "ui.prefs.changed") {
                obj.getAsJsonObject("data")?.let { _uiPrefs.value = it }
                return
            }
            if (obj.get("event")?.takeIf { it.isJsonPrimitive }?.asString == "notify.event") {
                obj.get("data")?.takeIf { it.isJsonObject }?.asJsonObject?.let { queueNotification(this, it) }
                return
            }
            if (obj.get("event")?.takeIf { it.isJsonPrimitive }?.asString == "phone.event") {
                obj.getAsJsonObject("data")?.let { _phoneEvents.tryEmit(it) }
                return
            }
            when (val event = obj.get("event")?.takeIf { it.isJsonPrimitive }?.asString) {
                "profile.changed", "profile.test.result", "models.changed", "bots.changed",
                "auth.health", "auth.chatgpt.login", "usage.chatgpt.limits", "desktop.changed",
                "notes.changed" -> {
                    _modelEvents.tryEmit(event to (obj.getAsJsonObject("data") ?: JsonObject()))
                    return
                }
            }
            if (obj.get("event")?.takeIf { it.isJsonPrimitive }?.asString == "devices.changed") {
                _devicesChanged.tryEmit(Unit)
                return
            }
            if (obj.stringField("event") in setOf("policy.changed", "security.configuration_applied")) {
                _policyGeneration.update { it + 1 }
                return
            }
            AuthChallenge.from(obj)?.let {
                _authChallenges.tryEmit(it)
                return
            }
            WsResponse.from(obj)?.let { resp ->
                val call = pending.remove(resp.id) ?: return
                if (resp.ok) resp.result?.let { result ->
                    // RPC snapshots and updates share the same ordered socket.
                    // Apply the snapshot here before resuming its caller.
                    when (call.method) {
                        "action.list" -> if (call.globalList) {
                            _actions.value = ActionRecord.parseSnapshot(result).distinctBy { it.id }
                                .sortedWith(actionOrder).take(200)
                        }
                        "action.cancel", "action.get" -> ActionRecord.parse(result)?.let(::applyAction)
                        "approval.pending" -> {
                            val rows = result.get("approvals")?.takeIf { it.isJsonArray }?.asJsonArray
                            if (rows != null) publishApprovals(rows.mapNotNull {
                                it.takeIf { row -> row.isJsonObject }?.asJsonObject?.let(ApprovalCardEvent::fromData)
                            }.associateBy { it.approvalId })
                        }
                    }
                }
                call.response.complete(resp)
                return
            }
        }

        override fun onMessage(ws: WebSocket, bytes: ByteString) {
            if (activeListener !== this) return
            // Binary frame layout (Contract C video):
            //   [4-byte BE header length][header JSON utf8][JPEG bytes]
            //   header = {"t":"mirror.frame","session_id":..,"ts":..,"len":..}
            MirrorFrame.parse(bytes.toByteArray())?.let { _frames.tryEmit(it) }
        }

        override fun onClosing(ws: WebSocket, code: Int, reason: String) {
            if (code == 1008 && reason in PREVIEW_ACCESS_CLOSE_REASONS) withdrawPreviewGrant()
            ws.close(1000, null)
        }

        override fun onClosed(ws: WebSocket, code: Int, reason: String) {
            onDown(this, "closed: $reason", retry = code != 1000)
        }

        override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
            Log.w(TAG, "ws failure: ${t.message}")
            onDown(this, t.message ?: "connection failed", retry = true)
        }

        fun onAuthFailure() = withdrawPreviewGrant()
    }

    /**
     * Compare the reconnect ack's daemon identity fingerprint (`fp`) against the one
     * pinned at pairing time. Fail OPEN when nothing is pinned yet or the daemon
     * didn't send one (older daemon) — ordinary reconnects must keep working. On a
     * mismatch, surface a soft/dismissible warning; never hard-block the connection.
     */
    private fun checkIdentityFingerprint(obj: JsonObject) {
        val fpEl = obj.get("fp") ?: return
        if (!fpEl.isJsonPrimitive || !fpEl.asJsonPrimitive.isString) return
        val fp = fpEl.asString
        val pinned = pairingStore?.daemonFingerprint
        if (pinned.isNullOrBlank()) return
        _identityWarning.value = if (fp != pinned) {
            "This device's paired computer identity looks different from when you paired. " +
                "If you didn't reinstall or re-pair Cindro, consider re-pairing to be safe."
        } else {
            null
        }
    }

    @Synchronized
    private fun handleAuthRejected(listener: Listener, ws: WebSocket, msg: String) {
        if (activeListener !== listener) return
        listener.onAuthFailure()
        activeListener = null
        clearNotificationFrames()
        _lastError.value = msg
        authed = false
        publishApprovals(emptyMap())
        _approvalOutcomes.value = emptyMap()
        _actions.value = emptyList()
        authReady?.complete(false)
        _state.value = State.ERROR
        shouldRun = false
        ws.close(1000, "auth rejected")
        socket = null
    }

    private fun JsonObject.stringField(name: String): String? = get(name)
        ?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

    @Synchronized
    private fun onDown(listener: Listener, reason: String, retry: Boolean) {
        if (activeListener !== listener) return
        activeListener = null
        val wasAuthed = authed
        authed = false
        publishApprovals(emptyMap())
        socket = null
        authReady?.takeIf { !it.isCompleted }?.complete(false)
        failAllPending(reason)
        if (shouldRun && retry) {
            _state.value = State.CONNECTING
            scheduleReconnect()
        } else {
            _state.value = if (wasAuthed) State.DISCONNECTED else State.ERROR
            _lastError.value = reason
        }
    }

    private fun scheduleReconnect() {
        reconnectAttempts++
        val base = (500L * (1 shl minOf(reconnectAttempts, 5))).coerceAtMost(15_000L)
        val jitter = (0..400).random().toLong()
        val delay = base + jitter
        Thread {
            try { Thread.sleep(delay) } catch (_: InterruptedException) { return@Thread }
            if (shouldRun && socket == null) {
                synchronized(this) { if (shouldRun && socket == null) openSocket() }
            }
        }.apply { isDaemon = true }.start()
    }

    companion object {
        private const val TAG = "DeviceClient"
        private val PREVIEW_ACCESS_CLOSE_REASONS =
            setOf("device revoked", "device stopped by a kill switch", "not paired", "bad signature")
    }
}
