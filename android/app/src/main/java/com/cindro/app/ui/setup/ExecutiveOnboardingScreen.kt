package com.cindro.app.ui.setup

import androidx.compose.foundation.background
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.approvals.ApprovalActivity
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.protocol.BrainEvent
import com.cindro.app.ui.chat.AttachmentBubble
import com.cindro.app.ui.chat.ChatItem
import com.cindro.app.ui.chat.ChatMarkdown
import com.cindro.app.ui.chat.TypingIndicator
import com.cindro.app.ui.chat.WidgetBubble
import com.cindro.app.ui.brains.ChatgptLogin
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.face.FaceSignals
import com.cindro.app.ui.face.FaceStates
import com.cindro.app.ui.face.BotAppearancePicker
import com.cindro.app.ui.theme.ChoiceField
import com.cindro.app.ui.theme.TimeField
import com.cindro.app.ui.theme.TimeZoneField
import com.cindro.app.ui.theme.effortTitle
import com.cindro.app.ui.theme.effortDescription
import com.cindro.app.ui.util.Biometric
import com.google.gson.JsonObject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private fun JsonObject.text(key: String) = get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
private fun JsonObject.flag(key: String) = get(key)?.takeIf { it.isJsonPrimitive }?.asBoolean == true
private fun JsonObject.objects(key: String) = getAsJsonArray(key)?.mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }.orEmpty()
private fun JsonObject.strings(key: String) = getAsJsonArray(key)?.mapNotNull { it.takeIf { it.isJsonPrimitive }?.asString }.orEmpty()
private fun params(vararg pairs: Pair<String, String>) = JsonObject().apply {
    pairs.forEach { (key, value) -> addProperty(key, value) }
}

private suspend fun reviewProposal(
    repo: JarvisRepository, card: JsonObject, action: String, changes: JsonObject = JsonObject(), voice: String = "",
): JsonObject = repo.rpc("onboarding.card", params("card_id" to card.text("id"), "action" to action).apply {
    add("changes", changes)
    addProperty("card_revision", card.get("revision")?.asInt ?: 1)
    card.text("review_session").takeIf(String::isNotBlank)?.let { addProperty("review_session", it) }
    if (voice.isNotEmpty()) addProperty("voice", voice)
})

private fun displayOnboardingEvent(event: BrainEvent) = when (event.kind) {
    "message" -> !event.text.isNullOrEmpty()
    "chat_card" -> event.str("card_type") == "widget"
    "attachment" -> true
    else -> false
}

@Composable
@OptIn(ExperimentalComposeUiApi::class)
fun ExecutiveOnboardingScreen(
    repo: JarvisRepository,
    activity: FragmentActivity,
    reopen: Boolean,
    onDone: () -> Unit,
    onCompleted: () -> Unit,
    onOpen: (String) -> Unit,
) {
    var setup by remember { mutableStateOf(JsonObject()) }
    val pushed by repo.onboarding.collectAsStateWithLifecycle()
    val connection by repo.connectionState.collectAsStateWithLifecycle()
    val online = connection == DeviceClient.State.CONNECTED
    var busy by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val approvals = remember { mutableStateMapOf<String, ApprovalCardEvent>() }
    var composer by remember { mutableStateOf("") }
    var partial by remember { mutableStateOf("") }
    var modelOpen by remember { mutableStateOf(false) }
    var login by remember { mutableStateOf(JsonObject()) }
    // ChatGPT sign-in status, shown beside "Get a new code" (not `error`, which is the chat's).
    var loginStatus by remember { mutableStateOf("") }
    var loginFailed by remember { mutableStateOf(false) }
    var didReopen by remember { mutableStateOf(false) }
    val sid = setup.text("session_id")
    val executive = setup.getAsJsonObject("executive") ?: JsonObject()
    val face = executive.getAsJsonObject("face") ?: JsonObject()
    val messages = remember(sid) { mutableStateMapOf<Int, BrainEvent>() }
    val activeTools = remember(sid) { mutableStateMapOf<String, Unit>() }
    val widgetState = remember(sid) { mutableStateMapOf<String, String>() }
    val ordered by remember(sid) {
        derivedStateOf {
            val widgets = mutableMapOf<String, Int>()
            val rows = mutableListOf<Pair<Int, BrainEvent>>()
            messages.toSortedMap().forEach { (seq, ev) ->
                val id = ev.str("card_id")?.takeIf { ev.kind == "chat_card" && ev.str("card_type") == "widget" }
                val index = id?.let { widgets.putIfAbsent(it, rows.size) }
                if (index == null) rows.add(seq to ev)
                else rows[index] = rows[index].first to ev
            }
            rows
        }
    }
    val proposals = setup.getAsJsonObject("cards") ?: JsonObject()
    val cards = setup.strings("card_order").mapNotNull { id ->
        proposals.getAsJsonObject(id)?.takeIf { it.text("status") == "pending" }
    }
    val providers = setup.objects("providers")
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    val list = rememberLazyListState()
    var progressOpen by remember { mutableStateOf(false) }
    val selection = setup.getAsJsonObject("selection") ?: JsonObject()

    fun accept(incoming: JsonObject) {
        if (incoming.text("phase").isEmpty()) return
        if ((incoming.get("rev")?.asLong ?: 0L) < (setup.get("rev")?.asLong ?: 0L)) return
        setup = incoming
        busy = incoming.flag("busy")
    }
    // F1: show only a code Codex still polls for (same rule as the desktop).
    fun applyLogin(result: JsonObject, failure: String = "") {
        val shown = login
        val next = ChatgptLogin.next(shown, result, failure)
        login = next
        if (next.text("userCode").isNotEmpty()) {
            loginStatus = ""
            loginFailed = false
        } else if (next !== shown) {
            val (text, failed) = ChatgptLogin.status(result, failure)
            loginStatus = text
            loginFailed = failed
        }
    }
    fun run(action: suspend () -> Unit) {
        scope.launch {
            error = ""
            try { action() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message.orEmpty().ifEmpty { "cindro-core could not complete the request." } }
        }
    }
    suspend fun refresh() = accept(repo.rpc("onboarding.get"))
    fun review(card: JsonObject, action: String, changes: JsonObject = JsonObject(), voice: String = "") = run {
        val result = reviewProposal(repo, card, action, changes, voice)
        accept(result)
        val approvalId = result.text("approval_id")
        if (approvalId.isNotEmpty()) {
            repo.approvalPending().objects("approvals").mapNotNull(ApprovalCardEvent::fromData)
                .firstOrNull { it.approvalId == approvalId }?.let { approvals[approvalId] = it }
        }
    }
    LaunchedEffect(pushed, online) { if (online) pushed?.let(::accept) }
    LaunchedEffect(online) {
        // A restarted daemon no longer polls for the shown code.
        if (!online) { login = JsonObject(); loginStatus = ""; loginFailed = false }
    }
    LaunchedEffect(repo) {
        repo.modelEvents.collect { (name, data) -> if (name == "auth.chatgpt.login") applyLogin(data) }
    }
    LaunchedEffect(login) {
        // Past expiresAt the code is dead even if its end event was missed (app in the background).
        while (login.text("userCode").isNotEmpty()) {
            if (ChatgptLogin.expired(login, System.currentTimeMillis())) {
                login = JsonObject()
                loginStatus = "That code expired. Press Get a new code."
                loginFailed = true
                break
            }
            delay(5000)
        }
    }
    LaunchedEffect(online) {
        if (!online) { sending = false; return@LaunchedEffect }
        try {
            refresh()
            if (!reopen && setup.text("phase") == "completed") {
                onCompleted()
                return@LaunchedEffect
            }
            if (reopen && !didReopen && setup.text("phase") in listOf("suspended", "completed")) {
                accept(repo.rpc("onboarding.reset"))
                didReopen = true
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.message.orEmpty() }
    }
    LaunchedEffect(online, modelOpen, sid) {
        if (!online || (sid.isNotEmpty() && !modelOpen)) return@LaunchedEffect
        while (true) {
            delay(10_500)
            try { refresh() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message.orEmpty() }
        }
    }
    LaunchedEffect(online, sid) {
        approvals.clear()
        if (!online || sid.isEmpty()) return@LaunchedEffect
        try {
            repo.approvalPending().objects("approvals").mapNotNull(ApprovalCardEvent::fromData)
                .filter { it.kind == "onboarding" && it.sessionId == sid }
                .forEach { approvals[it.approvalId] = it }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.message.orEmpty() }
    }
    LaunchedEffect(sid) {
        repo.approvalCards.collect {
            if (it.kind == "onboarding" && it.sessionId == sid) approvals[it.approvalId] = it
        }
    }
    LaunchedEffect(sid) {
        repo.approvalResolved.collect { approvals.remove(it) }
    }
    LaunchedEffect(sid) {
        if (sid.isEmpty()) return@LaunchedEffect
        repo.events.collect { frame ->
            if (frame.sessionId != sid) return@collect
            val ev = frame.event
            when (ev.kind) {
                "chat_card", "attachment" -> if (frame.seq >= 0 && displayOnboardingEvent(ev)) {
                    messages[frame.seq] = ev
                }
                "widget_state" -> {
                    val id = ev.str("card_id") ?: return@collect
                    val values = ev.fields.get("values")?.takeIf { it.isJsonObject } ?: return@collect
                    widgetState[id] = values.toString()
                }
                "message" -> {
                    if (ev.text.isNullOrEmpty()) return@collect
                    messages[frame.seq] = ev
                    if (ev.role == "user" && sending) {
                        if (ev.text?.trim() == composer.trim()) composer = ""
                        sending = false
                    }
                    if (ev.role == "assistant") partial = ""
                }
                "message_delta" -> partial = (partial + ev.text.orEmpty()).take(12_000)
                "tool_call" -> ev.callId?.let { activeTools[it] = Unit }
                "tool_result" -> ev.callId?.let { activeTools.remove(it) }
                "turn_started" -> { busy = true; partial = ""; error = ""; activeTools.clear() }
                "final", "error" -> {
                    activeTools.clear()
                    busy = false
                    sending = false
                    partial = ""
                    if (ev.kind == "error") error = ev.message ?: "The provider could not complete the turn."
                }
            }
        }
    }
    LaunchedEffect(sid, online) {
        if (sid.isEmpty() || !online) return@LaunchedEffect
        try {
            repo.watchOnboarding(sid)
            var cursor = messages.keys.maxOrNull() ?: -1
            do {
                val response = repo.rpc("session.history", params("session_id" to sid).apply {
                    addProperty("since_seq", cursor)
                    addProperty("limit", 500)
                })
                val rows = response.objects("events")
                rows.forEach { row ->
                    val event = BrainEvent.from(row.getAsJsonObject("ev"))
                    val seq = row.get("seq").asInt
                    if (displayOnboardingEvent(event)) messages[seq] = event
                    cursor = seq
                }
            } while (response.flag("has_more") && rows.isNotEmpty())
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.message.orEmpty() }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(sid, online, lifecycle) {
        if (!online || sid.isBlank()) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                repo.widgetViewing(sid, active = true, kind = "chat")
                delay(20_000)
            }
        }
    }
    LaunchedEffect(ordered.size) {
        if (ordered.isNotEmpty() && cards.isEmpty() &&
            (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= ordered.lastIndex - 2
        ) list.animateScrollToItem(ordered.lastIndex)
    }
    val latestCard = cards.lastOrNull()?.text("id")
    LaunchedEffect(latestCard) {
        if (latestCard != null && setup.text("phase") == "active") {
            val preceding = ordered.size + (if (partial.isNotEmpty() || busy) 1 else 0) +
                (if (modelOpen) 1 else 0) + (if (progressOpen) 1 else 0)
            list.scrollToItem(preceding + cards.lastIndex)
        }
    }

    Column(
        Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }
            .background(JarvisPalette.Background).statusBarsPadding().navigationBarsPadding()
            .imePadding().padding(horizontal = 14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            BotFace(body = face.text("body"), color = face.text("colour"),
                personality = face.text("personality"),
                state = FaceStates.from(FaceSignals(
                    available = online,
                    awaitingApproval = approvals.values.any { it.sessionId == sid },
                    toolRunning = activeTools.isNotEmpty(),
                    modelTurn = busy,
                )),
                size = 44.dp)
            Column(Modifier.weight(1f).padding(start = 8.dp)) {
                Text(executive.text("name").ifEmpty { "Executive setup" }, color = JarvisPalette.TextPrimary)
                val selectedProvider = providers.firstOrNull { it.text("id") == selection.text("provider") }
                val selectedModel = selectedProvider?.objects("models")?.firstOrNull { it.text("id") == selection.text("model") }
                Text(selectedModel?.text("label").orEmpty().ifEmpty { "Your AI companion" }, color = JarvisPalette.TextSecondary)
            }
            TextButton(enabled = online, onClick = {
                if (setup.text("phase") == "completed") onDone()
                else run { repo.rpc("onboarding.suspend"); onDone() }
            }) { Text("Finish later") }
        }

        LazyColumn(
            state = list, modifier = Modifier.weight(1f).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (setup.text("phase") == "completed" || setup.text("phase") == "suspended") {
                item {
                    Button(onClick = { run { accept(repo.rpc("onboarding.reset")) } }, enabled = online) {
                        Text(if (setup.text("phase") == "completed") "Reopen setup" else "Resume setup")
                    }
                }
            } else if (sid.isEmpty() && setup.text("phase").isNotEmpty()) {
                item {
                    AppearanceAndModel(face, providers, online) { value ->
                        run { accept(repo.rpc("onboarding.start", value)) }
                    }
                    TextButton(onClick = { modelOpen = !modelOpen }) { Text("Configure providers") }
                }
            }
            items(ordered, key = { it.first }) { (_, ev) ->
                when (ev.kind) {
                    "attachment" -> ChatItem.Attachment.from(ev, sid)?.let { AttachmentBubble(it) }
                    "chat_card" -> {
                        val id = ev.str("card_id").orEmpty()
                        val spec = ev.fields.get("spec")?.takeIf { it.isJsonObject }
                        if (id.isNotEmpty() && spec != null) WidgetBubble(
                            ChatItem.Widget("widget-$id", ev.str("title").orEmpty(), spec.toString(), widgetState[id], serverOwned = true),
                        ) {}
                    }
                    else -> {
                        Column(Modifier.fillMaxWidth().background(
                            if (ev.role == "user") JarvisPalette.SurfaceVariant else JarvisPalette.BackgroundElevated, RoundedCornerShape(12.dp),
                        ).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(if (ev.role == "user") "You" else executive.text("name").ifEmpty { "Executive" },
                                color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.labelMedium)
                            if (ev.role == "user") Text(ev.text.orEmpty(), color = JarvisPalette.TextPrimary)
                            else ChatMarkdown(ev.text.orEmpty())
                        }
                    }
                }
            }
            if (partial.isNotEmpty() || busy) item(key = "active-turn") {
                if (partial.isEmpty()) TypingIndicator()
                else ChatMarkdown(partial, Modifier.padding(12.dp))
            }
            if (modelOpen) item {
                if (sid.isNotEmpty())
                    ModelSelection(providers, selection, "Switch model", online && !busy) { value ->
                        run { accept(repo.rpc("onboarding.select_model", value)) }
                    }
                // fresh = "Get a new code": cancel the shown code and start a new one.
                fun chatgptSignIn(fresh: Boolean) {
                    scope.launch {
                        if (!Biometric.authenticate(activity, "Sign in to Codex", "Connect your ChatGPT account to cindro-core")) return@launch
                        loginStatus = ""
                        loginFailed = false
                        try {
                            applyLogin(repo.rpc("auth.chatgpt.login", JsonObject().apply {
                                addProperty("device", true)
                                addProperty("fresh", fresh)
                            }))
                        } catch (e: CancellationException) { throw e
                        } catch (e: Exception) {
                            applyLogin(JsonObject(), e.message.orEmpty().ifEmpty { "Sign-in did not start. Press Get a new code." })
                        }
                    }
                }
                Row {
                    if (login.text("userCode").isEmpty() && !loginFailed)
                        TextButton(onClick = { chatgptSignIn(false) }, enabled = online) { Text("Sign in to Codex") }
                    TextButton(onClick = { onOpen("brains") }) { Text("Model profiles") }
                }
                if (login.text("userCode").isNotEmpty()) {
                    Text("Enter this code in your browser: ${login.text("userCode")}", color = JarvisPalette.TextPrimary)
                    Text("If ChatGPT refuses the code, turn on device code sign-in in ChatGPT Settings, Security.",
                        color = JarvisPalette.TextSecondary)
                }
                if (loginStatus.isNotEmpty())
                    Text(loginStatus, color = if (loginFailed) JarvisPalette.Warning else JarvisPalette.TextPrimary)
                if (login.text("userCode").isNotEmpty() || loginFailed) Row {
                    val signInUrl = ChatgptLogin.signInUrl(login)
                    if (login.text("userCode").isNotEmpty())
                        TextButton(onClick = { uri.openUri(signInUrl) }, enabled = signInUrl.isNotEmpty()) { Text("Open sign-in") }
                    TextButton(onClick = { chatgptSignIn(true) }, enabled = online) { Text("Get a new code") }
                }
            }
            if (progressOpen) item {
                ProposalCard(params("kind" to "progress"), providers, setup.getAsJsonObject("objectives") ?: JsonObject(),
                    repo, activity, online, onApply = { _, _ -> }, onDismiss = { progressOpen = false }, onOpen = onOpen,
                    onObjective = { key, status -> run {
                        accept(repo.rpc("onboarding.objective", params("objective" to key, "status" to status)))
                    } },
                )
            }
            if (setup.text("phase") == "active") items(cards, key = { it.text("id") }) { card ->
                ProposalCard(card, providers, setup.getAsJsonObject("objectives") ?: JsonObject(), repo, activity, online && !busy,
                    onApply = { changes, voice -> review(card, "apply", changes, voice) },
                    onDismiss = { review(card, "dismiss") }, onOpen = onOpen,
                    onObjective = { key, status -> run {
                        accept(repo.rpc("onboarding.objective", params("objective" to key, "status" to status)))
                    } },
                )
            }
        }
        if (!online) Text("Waiting for cindro-core", color = JarvisPalette.TextSecondary)
        if (error.isNotEmpty()) Text(error, color = JarvisPalette.TextPrimary, modifier = Modifier.heightIn(max = 76.dp))
        if (setup.text("phase") == "active") {
            approvals.values.filter { it.sessionId == sid }.forEach { pending ->
                TextButton(onClick = { context.startActivity(ApprovalActivity.intent(context, pending)) }) {
                    Text(pending.question.ifBlank { "Review pending approval" })
                }
            }
        }
        if (sid.isNotEmpty() && setup.text("phase") == "active") {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(value = composer, onValueChange = { composer = it },
                    label = { Text("Message your executive") }, maxLines = 4,
                    modifier = Modifier.weight(1f).testTag("executive-setup-composer"))
                TextButton(enabled = online && (busy || (!sending && composer.isNotBlank())), onClick = {
                    if (busy) run { repo.cancel(sid) }
                    else {
                        val message = composer.trim()
                        sending = true
                        run {
                            try { repo.send(sid, message) }
                            finally { sending = false }
                            if (composer.trim() == message) composer = ""
                        }
                    }
                }) { Text(if (busy) "Stop" else "Send") }
            }
            Row {
                TextButton(onClick = { modelOpen = !modelOpen }) { Text("Model") }
                TextButton(onClick = { progressOpen = !progressOpen }) { Text("Progress") }
                if (!busy && (error.isNotEmpty() || setup.text("session_state") == "error"))
                    TextButton(onClick = { run { accept(repo.rpc("onboarding.retry")) } }, enabled = online) { Text("Retry") }
                TextButton(onClick = { run { repo.rpc("onboarding.finish"); onCompleted() } }, enabled = online) { Text("Finish setup") }
            }
        }
    }
}

@Composable
private fun AppearanceAndModel(
    face: JsonObject, providers: List<JsonObject>, enabled: Boolean, onStart: (JsonObject) -> Unit,
) {
    var body by remember(face) { mutableStateOf(face.text("body").ifEmpty { "blob" }) }
    var colour by remember(face) { mutableStateOf(face.text("colour").ifEmpty { "#f4f4f5" }) }
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Make your executive yours", style = MaterialTheme.typography.headlineSmall)
        Text("Pick a shape and color, then choose how your executive thinks.", color = JarvisPalette.TextSecondary)
        BotAppearancePicker(body, colour, face.text("personality"), onChange = { key, value ->
            if (key == "body") body = value else colour = value
        }, personalityEnabled = false)
        ModelSelection(providers, JsonObject(), "Wake executive", enabled) { value ->
            value.addProperty("body", body)
            value.addProperty("colour", colour)
            onStart(value)
        }
    }
}

@Composable
private fun ModelSelection(
    providers: List<JsonObject>, initial: JsonObject, submit: String, enabled: Boolean, onSubmit: (JsonObject) -> Unit,
) {
    val firstAvailable = providers.firstOrNull { it.flag("available") && it.objects("models").isNotEmpty() }
    val defaultProvider = initial.text("provider").ifEmpty { firstAvailable?.text("id").orEmpty() }
    var providerId by remember(defaultProvider) { mutableStateOf(defaultProvider) }
    val provider = providers.find { it.text("id") == providerId }
    val models = provider?.objects("models").orEmpty()
    val defaultModel = initial.text("model").takeIf { providerId == defaultProvider }.orEmpty()
        .ifEmpty { models.firstOrNull()?.text("id").orEmpty() }
    var modelId by remember(providerId, defaultModel) { mutableStateOf(defaultModel) }
    var effort by remember(modelId, initial.text("effort")) {
        mutableStateOf(initial.text("effort").takeIf { modelId == initial.text("model") }.orEmpty())
    }
    val model = models.find { it.text("id") == modelId }
    val efforts = model?.strings("efforts").orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ChoiceField("AI provider", providers.map { it.text("id") to it.text("label") }, providerId,
            description = { id -> providers.find { it.text("id") == id }?.takeUnless { it.flag("available") }
                ?.let { "Connection required" } },
        ) { providerId = it }
        ChoiceField("AI model", models.map { it.text("id") to it.text("label").ifEmpty { "Model option" } },
            modelId, searchable = true) { modelId = it }
        if (efforts.isNotEmpty()) ChoiceField(
            "Reasoning depth", (listOf("") + efforts).distinct().map { it to effortTitle(it) },
            effort, description = ::effortDescription,
        ) { effort = it }
        Button(
            onClick = { onSubmit(params("provider" to providerId, "model" to modelId, "effort" to effort)) },
            enabled = enabled && provider?.flag("available") == true && model != null && (effort.isEmpty() || effort in efforts),
        ) { Text(submit) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SpecialistReviewSheet(
    repo: JarvisRepository,
    activity: FragmentActivity,
    cardId: String,
    sessionId: String,
    onDismiss: () -> Unit,
) {
    var snapshot by remember(cardId) { mutableStateOf<JsonObject?>(null) }
    val pushed by repo.onboarding.collectAsStateWithLifecycle()
    val online by repo.connectionState.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var busy by remember(cardId) { mutableStateOf(false) }
    var message by remember(cardId) { mutableStateOf("") }
    var pending by remember(cardId) { mutableStateOf<ApprovalCardEvent?>(null) }
    val card = snapshot?.getAsJsonObject("cards")?.get(cardId)?.takeIf { it.isJsonObject }?.asJsonObject
        ?.takeIf { it.text("review_session") == sessionId && it.text("kind") in listOf("bot", "bot_update") }
    LaunchedEffect(cardId, online) {
        if (online != DeviceClient.State.CONNECTED) return@LaunchedEffect
        try { snapshot = repo.rpc("onboarding.get") }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { message = "Could not load this proposal." }
    }
    LaunchedEffect(pushed) {
        val update = pushed ?: return@LaunchedEffect
        if ((update.get("rev")?.asLong ?: 0L) >= (snapshot?.get("rev")?.asLong ?: -1L)) snapshot = update
    }
    LaunchedEffect(cardId) {
        repo.approvalResolved.collect { id ->
            if (pending?.approvalId == id) {
                pending = null
                snapshot = repo.onboarding.value ?: snapshot
                try { snapshot = repo.rpc("onboarding.get") }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { }
            }
        }
    }
    fun send(action: String, changes: JsonObject = JsonObject(), voice: String = "") {
        val current = card ?: return
        scope.launch {
            busy = true
            message = ""
            try {
                val result = reviewProposal(repo, current, action, changes, voice)
                snapshot = result
                val approvalId = result.text("approval_id")
                if (approvalId.isNotEmpty()) {
                    pending = repo.approvalPending().objects("approvals").mapNotNull(ApprovalCardEvent::fromData)
                        .firstOrNull { it.approvalId == approvalId && it.sessionId == sessionId }
                    if (pending == null) message = "Approval is pending. Check your inbox."
                    else pending?.let { context.startActivity(ApprovalActivity.intent(context, it)) }
                } else if (action == "dismiss") onDismiss()
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { message = e.message ?: "Could not save this proposal." }
            finally { busy = false }
        }
    }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp)) {
            if (card != null && card.text("status") == "pending") {
                ProposalCard(
                    card, snapshot?.objects("providers").orEmpty(), JsonObject(), repo, activity,
                    online == DeviceClient.State.CONNECTED && !busy && pending == null,
                    onApply = { changes, voice -> send("apply", changes, voice) },
                    onDismiss = { send("dismiss") }, onOpen = {}, onObjective = { _, _ -> },
                )
                pending?.let { approval ->
                    TextButton(onClick = { context.startActivity(ApprovalActivity.intent(context, approval)) }) {
                        Text("Review signed approval")
                    }
                }
            } else {
                val status = card?.text("status")
                Text(when {
                    status == "applied" -> "This proposal was approved."
                    status == "dismissed" -> "This proposal was dismissed."
                    snapshot == null && online == DeviceClient.State.CONNECTED -> "Loading proposal…"
                    snapshot == null -> "Connect to review this proposal."
                    else -> "This proposal is unavailable."
                }, Modifier.padding(16.dp))
            }
            if (message.isNotBlank()) Text(message, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(vertical = 8.dp))
            TextButton(onClick = onDismiss) { Text("Close") }
        }
    }
}

@Composable
private fun ProposalCard(
    card: JsonObject,
    providers: List<JsonObject>,
    objectives: JsonObject,
    repo: JarvisRepository,
    activity: FragmentActivity,
    enabled: Boolean,
    onApply: (JsonObject, String) -> Unit,
    onDismiss: () -> Unit,
    onOpen: (String) -> Unit,
    onObjective: (String, String) -> Unit,
) {
    val kind = card.text("kind")
    val specialist = kind == "bot" || kind == "bot_update"
    val descriptionLimits = mapOf("responsibilities" to 4000, "personality" to 240)
    val titles = mapOf(
        "identity" to "Executive identity", "model" to "Executive model", "memory" to "Review a memory",
        "bot" to "Proposed specialist", "briefing" to "Morning briefing", "connections" to "Connect accounts",
        "pair" to "Pair a device", "device" to "Manage devices", "voice" to "Choose a voice",
        "workspace" to "Workspace folders", "permissions" to "Review permissions", "automation" to "Automations",
        "memory_review" to "Review memories", "objective" to "Setup objective", "progress" to "Setup progress",
        "memory_edit" to "Correct a memory", "memory_remove" to "Remove a memory",
        "bot_update" to "Update specialist", "connector_access" to "Connector access",
        "bot_permission" to "Specialist tool permission",
    )
    val fields = when (kind) {
        "identity" -> listOf("name", "user_name").filter { card.has(it) }
        "memory", "memory_edit" -> listOf("text")
        "memory_remove" -> listOf("reason")
        "bot_update" -> listOf("name", "responsibilities", "personality").filter { card.has(it) }
        "bot" -> listOf("name", "responsibilities", "personality")
        else -> emptyList()
    }
    val initialEdits = if (kind == "bot") mapOf(
        "body" to card.text("body").ifEmpty { "blob" },
        "colour" to card.text("colour").ifEmpty { "#8ab4f8" },
        "personality" to card.text("personality").ifEmpty { "calm" },
    ).filterKeys { card.text(it).isEmpty() } else emptyMap()
    val edits = remember(card.text("id")) { mutableStateMapOf<String, String>().apply { putAll(initialEdits) } }
    var source by remember(card.text("id")) { mutableStateOf(card) }
    LaunchedEffect(card) {
        edits.keys.toList().filter { card.get(it) != source.get(it) }.forEach { edits.remove(it) }
        source = card
    }
    fun current(key: String) = edits[key] ?: card.text(key)
    fun edited(): JsonObject = JsonObject().apply { edits.forEach { (key, value) -> addProperty(key, value) } }
    val descriptionsFit = !specialist || descriptionLimits.all { (field, limit) ->
        current(field).trim().length <= limit
    }

    Surface(
        Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
    ) {
      Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(titles[kind] ?: "Setup action", style = MaterialTheme.typography.titleLarge)
        if (kind == "memory") Text(card.text("reason").ifEmpty { "From this conversation" }, color = JarvisPalette.TextSecondary)
        val showAppearance = kind == "bot" || (kind in listOf("bot_update", "identity") &&
            listOf("body", "colour", "personality").any(card::has))
        var appearanceOpen by remember(card.text("id")) { mutableStateOf(false) }
        if (showAppearance) {
            Row(
                Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(14.dp)).padding(10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BotFace(body = current("body"), color = current("colour"), personality = current("personality"), size = 68.dp)
                Column(Modifier.weight(1f)) {
                    Text(current("name").ifBlank { "Your specialist" }, fontWeight = FontWeight.SemiBold)
                    TextButton(onClick = { appearanceOpen = !appearanceOpen }) {
                        Text(if (appearanceOpen) "Hide appearance controls" else "Customize appearance")
                    }
                }
            }
        }
        if (specialist && fields.isNotEmpty()) {
            Text("Role and behavior", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
        }
        for (field in fields) {
            val label = when (field) {
                "name" -> if (kind == "identity") "Executive name" else "Specialist name"
                "user_name" -> "Your name"
                "personality" -> "Communication style"
                "reason" -> "Reason"
                "responsibilities" -> "Responsibilities"
                else -> "Memory"
            }
            val limit = descriptionLimits[field]
            val tooLong = limit != null && current(field).trim().length > limit
            val hint = when (field) {
                "responsibilities" -> "What should this specialist take care of?"
                "personality" -> "How should this specialist communicate?"
                else -> ""
            }
            OutlinedTextField(
                value = current(field), onValueChange = { edits[field] = it },
                label = { Text(label) },
                modifier = Modifier.fillMaxWidth().testTag("proposal-${kind}-${field}"),
                minLines = if (limit != null) 3 else 1,
                maxLines = if (limit != null) 6 else 4,
                placeholder = if (hint.isNotEmpty()) ({ Text(hint) }) else null,
                isError = tooLong,
                supportingText = if (tooLong) ({ Text("Use at most $limit characters.") }) else null,
            )
        }
        if (kind == "bot") {
            var showReason by remember(card.text("id")) { mutableStateOf(false) }
            val reason = current("reason")
            if (reason.isNotBlank() && !showReason) {
                Text(reason, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
            }
            TextButton(onClick = { showReason = !showReason }) {
                Text(if (showReason) "Hide reason" else if (reason.isBlank()) "Add a reason" else "Edit reason")
            }
            if (showReason) OutlinedTextField(
                reason, { edits["reason"] = it.take(500) }, label = { Text("Reason") }, modifier = Modifier.fillMaxWidth(), maxLines = 3,
            )
        }
        if (showAppearance) {
            val customize: @Composable () -> Unit = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    BotAppearancePicker(
                        current("body"), current("colour"), current("personality"),
                        name = current("name"),
                        onChange = { key, value -> edits[key] = value },
                    )
                    if (!specialist) {
                        var showNotes by remember { mutableStateOf(false) }
                        TextButton(onClick = { showNotes = !showNotes }) {
                            Text(if (showNotes) "Hide personality notes" else "Add personality notes")
                        }
                        if (showNotes) OutlinedTextField(
                            current("personality"), { edits["personality"] = it.take(240) },
                            label = { Text("How they should communicate") }, modifier = Modifier.fillMaxWidth(), maxLines = 3,
                        )
                    }
                }
            }
            if (com.cindro.app.ui.theme.LocalAppearance.current.reducedMotion) {
                if (appearanceOpen) customize()
            } else AnimatedVisibility(appearanceOpen) { customize() }
        }
        if (kind == "bot" || (kind == "bot_update" && card.has("voice_id"))) {
            ProposalVoice(repo, current("voice_id"), enabled, allowDefault = true) { edits["voice_id"] = it }
        }
        when (kind) {
            "briefing" -> BriefingOptions(current("time"), current("days"), current("tz")) { key, value -> edits[key] = value }
            "bot_permission", "connector_access" -> AccessOptions(card, repo, ::current) { key, value -> edits[key] = value }
            "objective" -> {
                ChoiceField("Setup step", objectives.keySet().sorted().map { it to readable(it) }, current("objective")) {
                    edits["objective"] = it
                }
                ChoiceField("Progress", listOf("open" to "To do", "addressed" to "Done", "skipped" to "Skipped"), current("status")) {
                    edits["status"] = it
                }
            }
        }
        val requiresModel = kind == "bot" || kind == "model" || (kind == "bot_update" && card.has("provider"))
        when {
            requiresModel -> ModelSelection(providers, card, if (kind == "bot") "Request hire approval" else "Review model", enabled && descriptionsFit) {
                val changes = edited()
                it.entrySet().forEach { (key, value) -> changes.add(key, value) }
                onApply(changes, "")
            }
            kind == "voice" -> VoiceControls(repo, enabled, onApply)
            kind == "connections" -> OnboardingConnections(repo, activity, enabled, card)
            kind == "progress" -> objectives.entrySet().sortedBy { it.key }.forEach { (key, value) ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("${key.replaceFirstChar(Char::uppercaseChar)} · ${value.asString}", color = JarvisPalette.TextPrimary,
                        modifier = Modifier.weight(1f))
                    val skipped = value.asString == "skipped"
                    TextButton(onClick = { onObjective(key, if (skipped) "open" else "skipped") }, enabled = enabled) {
                        Text(if (skipped) "Revisit" else "Skip")
                    }
                }
            }
            kind in listOf("workspace", "permissions", "automation", "memory_review", "device", "pair") -> {
                val route = when (kind) {
                    "workspace" -> "files"
                    "permissions" -> "phone_permissions"
                    "automation" -> "proactive"
                    "memory_review" -> "memory"
                    else -> "settings"
                }
                TextButton(onClick = { onOpen(route) }) { Text("Open settings") }
            }
            else -> if (showAppearance || fields.isNotEmpty() || kind in listOf("briefing", "bot_permission", "connector_access", "objective"))
                Button(onClick = { onApply(edited(), "") }, enabled = enabled && descriptionsFit) {
                    Text(if (kind == "briefing") "Request schedule approval" else "Apply")
                }
        }
        TextButton(onClick = onDismiss, enabled = enabled) { Text("Dismiss") }
      }
    }
}

private fun readable(value: String): String = value.replace(Regex("[._:-]+"), " ").trim()
    .replaceFirstChar(Char::titlecase)

@Composable
private fun AccessOptions(
    card: JsonObject,
    repo: JarvisRepository,
    current: (String) -> String,
    change: (String, String) -> Unit,
) {
    val connector = card.text("kind") == "connector_access"
    var bots by remember { mutableStateOf(emptyList<Pair<String, String>>()) }
    var scopes by remember { mutableStateOf(emptyList<Pair<String, String>>()) }
    LaunchedEffect(connector) {
        try {
            bots = repo.listBots(false).filter { connector || it.kind == "specialist" }.map { it.id to it.name }
            if (connector) scopes = repo.rpc("connector.list").strings("scopes").map { it to connectorAccessTitle(it) }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { }
    }
    ChoiceField("Specialist", bots, current("bot_id")) { change("bot_id", it) }
    if (connector) {
        ChoiceField("Account access", scopes, current("scope"), searchable = true) { change("scope", it) }
    } else {
        Text("Tool", style = MaterialTheme.typography.labelLarge)
        Text(readable(current("tool")), style = MaterialTheme.typography.bodyLarge)
    }
    val decisions = if (connector) listOf("grant" to "Allow access", "revoke" to "Remove access")
        else listOf("ask" to "Ask me every time", "deny" to "Keep this tool blocked")
    ChoiceField("Permission", decisions, current("decision")) { change("decision", it) }
}

internal fun connectorAccessTitle(scope: String): String {
    val parts = scope.split(Regex("[.:]"))
    val service = when (parts.firstOrNull()) {
        "calendar" -> "Google Calendar"
        "gmail" -> "Gmail"
        "drive" -> "Google Drive"
        "github" -> "GitHub"
        else -> readable(parts.firstOrNull().orEmpty())
    }
    val access = when (parts.lastOrNull()) {
        "read" -> "View"
        "write" -> "View and change"
        "send" -> "Send"
        else -> readable(parts.drop(1).joinToString(" "))
    }
    return listOf(service, access).filter(String::isNotBlank).joinToString(" · ")
}

@Composable
private fun BriefingOptions(time: String, days: String, zone: String, change: (String, String) -> Unit) {
    TimeField("Time", time) { change("time", it) }
    ChoiceField("Repeats", listOf("daily" to "Every day", "weekdays" to "Weekdays"), days) { change("days", it) }
    TimeZoneField(zone) { change("tz", it) }
}

@Composable
private fun VoiceControls(repo: JarvisRepository, enabled: Boolean, onApply: (JsonObject, String) -> Unit) {
    var voice by remember { mutableStateOf("") }
    ProposalVoice(repo, voice, enabled, allowDefault = false) { voice = it }
    Button(onClick = { onApply(JsonObject(), voice) }, enabled = enabled && voice.isNotEmpty()) { Text("Use voice") }
}

@Composable
private fun ProposalVoice(
    repo: JarvisRepository,
    voice: String,
    enabled: Boolean,
    allowDefault: Boolean,
    onSelect: (String) -> Unit,
) {
    val app = LocalContext.current.applicationContext as com.cindro.app.JarvisApp
    val scope = rememberCoroutineScope()
    var voices by remember { mutableStateOf(emptyList<JsonObject>()) }
    var error by remember { mutableStateOf("") }
    var previewing by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        try { voices = repo.voiceListVoices().objects("voices") }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.message.orEmpty() }
    }
    ChoiceField(
        "Voice", (if (allowDefault) listOf("" to "Default voice") else emptyList()) +
            voices.map { it.text("id") to it.text("label").ifEmpty { "Voice option" } },
        voice, enabled,
        onSelect = onSelect,
    )
    TextButton(onClick = {
        scope.launch {
            previewing = true
            error = ""
            try {
                val preview = repo.voicePreviewClone(voice)
                if (preview == null) error = "Voice preview is unavailable."
                else app.ttsPlayer.play(preview.first, preview.second)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message.orEmpty() }
            finally { previewing = false }
        }
    }, enabled = enabled && voice.isNotEmpty() && !previewing) {
        Text(if (previewing) "Loading sample…" else "Play voice sample")
    }
    if (error.isNotEmpty()) Text(error, color = JarvisPalette.TextSecondary)
}
