package com.cindro.app.ui.setup

import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.approvals.ApprovalActivity
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.protocol.BrainEvent
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.face.BotFace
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
private val bodies = listOf("blob", "circle", "drop", "star", "flower", "cloud", "clover")
private val colours = listOf("#f4f4f5", "#8ab4f8", "#c7a3ff", "#fb7185", "#fbbf24", "#74d7ad")
private val colourPattern = Regex("^#[0-9a-fA-F]{6}$")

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
    var didReopen by remember { mutableStateOf(false) }
    val sid = setup.text("session_id")
    val executive = setup.getAsJsonObject("executive") ?: JsonObject()
    val face = executive.getAsJsonObject("face") ?: JsonObject()
    val messages = remember(sid) { mutableStateMapOf<Int, BrainEvent>() }
    val ordered = messages.entries.sortedBy { it.key }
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
        val result = repo.rpc("onboarding.card", params("card_id" to card.text("id"), "action" to action).apply {
            add("changes", changes)
            if (voice.isNotEmpty()) addProperty("voice", voice)
        })
        accept(result)
        val approvalId = result.text("approval_id")
        if (approvalId.isNotEmpty()) {
            repo.approvalPending().objects("approvals").mapNotNull(ApprovalCardEvent::fromData)
                .firstOrNull { it.approvalId == approvalId }?.let { approvals[approvalId] = it }
        }
    }
    LaunchedEffect(pushed, online) { if (online) pushed?.let(::accept) }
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
                "message" -> {
                    if (ev.text.isNullOrEmpty()) return@collect
                    messages[frame.seq] = ev
                    if (ev.role == "user" && sending) {
                        if (ev.text?.trim() == composer.trim()) composer = ""
                        sending = false
                    }
                    if (ev.role == "assistant") partial = ""
                }
                "message_delta" -> partial = ev.text.orEmpty()
                "turn_started" -> { busy = true; partial = ""; error = "" }
                "final", "error" -> {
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
                    if (event.kind == "message" && !event.text.isNullOrEmpty()) messages[seq] = event
                    cursor = seq
                }
            } while (response.flag("has_more") && rows.isNotEmpty())
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.message.orEmpty() }
    }
    LaunchedEffect(ordered.size) {
        if (ordered.isNotEmpty() && cards.isEmpty()) list.scrollToItem(ordered.lastIndex)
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
            .background(DesignTokens.bg).statusBarsPadding().navigationBarsPadding()
            .imePadding().padding(horizontal = 14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            BotFace(body = face.text("body"), color = face.text("colour"),
                state = if (!online) "offline" else if (busy) "thinking" else "idle", size = 44.dp)
            Column(Modifier.weight(1f).padding(start = 8.dp)) {
                Text(executive.text("name").ifEmpty { "Executive setup" }, color = DesignTokens.fg)
                Text(selection.text("model").ifEmpty { "cindro-core" }, color = DesignTokens.mut)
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
            items(ordered, key = { it.key }) { entry ->
                val ev = entry.value
                Column(Modifier.fillMaxWidth().background(
                    if (ev.role == "user") DesignTokens.s3 else DesignTokens.s1, RoundedCornerShape(12.dp),
                ).padding(12.dp)) {
                    Text(if (ev.role == "user") "You" else executive.text("name").ifEmpty { "Executive" }, color = DesignTokens.mut)
                    Text(ev.text.orEmpty(), color = DesignTokens.fg)
                }
            }
            if (partial.isNotEmpty() || busy)
                item { Text(partial.ifEmpty { "Thinking…" }, color = DesignTokens.fg, modifier = Modifier.padding(12.dp)) }
            if (modelOpen) item {
                if (sid.isNotEmpty())
                    ModelSelection(providers, selection, "Switch model", online && !busy) { value ->
                        run { accept(repo.rpc("onboarding.select_model", value)) }
                    }
                Row {
                    TextButton(onClick = {
                        run {
                            if (Biometric.authenticate(activity, "Sign in to Codex", "Connect your ChatGPT account to cindro-core")) {
                                login = repo.rpc("auth.chatgpt.login", JsonObject().apply { addProperty("device", true) })
                            }
                        }
                    }, enabled = online) { Text("Sign in to Codex") }
                    TextButton(onClick = { onOpen("brains") }) { Text("Model profiles") }
                }
                if (login.text("userCode").isNotEmpty()) {
                    Text("Enter this code in your browser: ${login.text("userCode")}", color = DesignTokens.fg)
                    TextButton(onClick = { uri.openUri(login.text("verificationUrl")) },
                        enabled = login.text("verificationUrl").startsWith("https://")) { Text("Open sign-in") }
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
        if (!online) Text("Waiting for cindro-core", color = DesignTokens.mut)
        if (error.isNotEmpty()) Text(error, color = DesignTokens.fg, modifier = Modifier.heightIn(max = 76.dp))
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
    var body by remember { mutableStateOf(face.text("body").ifEmpty { "blob" }) }
    var colour by remember { mutableStateOf(face.text("colour").ifEmpty { "#f4f4f5" }) }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        BotFace(body = body, color = colour, state = "sleeping", size = 112.dp)
        Text("Choose your executive’s appearance and model", color = DesignTokens.fg)
    }
    SetupPicker("Body", bodies.map { it to it }, body) { body = it }
    SetupPicker("Colour", colours.map { it to it }, colour) { colour = it }
    OutlinedTextField(colour, { colour = it }, label = { Text("Hex colour") }, singleLine = true, modifier = Modifier.fillMaxWidth())
    ModelSelection(providers, JsonObject(), "Wake executive", enabled && colourPattern.matches(colour)) { value ->
        value.addProperty("body", body)
        value.addProperty("colour", colour)
        onStart(value)
    }
}

@Composable
private fun ModelSelection(
    providers: List<JsonObject>, initial: JsonObject, submit: String, enabled: Boolean, onSubmit: (JsonObject) -> Unit,
) {
    var providerId by remember(initial) { mutableStateOf(initial.text("provider")) }
    var modelId by remember(initial) { mutableStateOf(initial.text("model")) }
    var effort by remember(initial) { mutableStateOf(initial.text("effort")) }
    val provider = providers.find { it.text("id") == providerId }
    val models = provider?.objects("models").orEmpty()
    val model = models.find { it.text("id") == modelId }
    val efforts = model?.strings("efforts").orEmpty()
    SetupPicker("AI provider", providers.map { it.text("id") to it.text("label") }, providerId) {
        providerId = it; modelId = ""; effort = ""
    }
    provider?.text("status")?.takeIf(String::isNotEmpty)?.let { Text(it, color = DesignTokens.mut) }
    SetupPicker("AI model", models.map { it.text("id") to it.text("label").ifEmpty { it.text("id") } }, modelId) {
        modelId = it; effort = ""
    }
    if (efforts.isNotEmpty()) SetupPicker("Reasoning effort", listOf("" to "Default") + efforts.map { it to it }, effort) { effort = it }
    Button(onClick = { onSubmit(params("provider" to providerId, "model" to modelId, "effort" to effort)) },
        enabled = enabled && provider?.flag("available") == true && model != null && (effort.isEmpty() || effort in efforts)) {
        Text(submit)
    }
}

@Composable
private fun SetupPicker(label: String, choices: List<Pair<String, String>>, value: String, onSelect: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val selected = choices.firstOrNull { it.first == value }?.second
    Column(Modifier.fillMaxWidth()) {
        TextButton(onClick = { open = true }, enabled = choices.isNotEmpty()) {
            Text(selected?.let { "$label · $it" } ?: label)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            choices.forEach { (id, text) ->
                DropdownMenuItem(text = { Text(text) }, onClick = { open = false; onSelect(id) })
            }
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
        "identity" -> listOf("name", "user_name", "personality", "body", "colour").filter { card.has(it) }
        "memory", "memory_edit" -> listOf("text")
        "memory_remove" -> listOf("reason")
        "bot_update" -> listOf("name", "body", "colour", "personality", "responsibilities").filter { card.has(it) }
        "connector_access" -> listOf("bot_id", "scope", "decision")
        "bot_permission" -> listOf("bot_id", "tool", "decision")
        "briefing" -> listOf("time", "days", "tz")
        "bot" -> listOf("name", "personality", "body", "colour", "reason", "responsibilities")
        "objective" -> listOf("objective", "status")
        else -> emptyList()
    }
    val edits = remember(card.text("id")) { mutableStateMapOf<String, String>() }
    fun edited(): JsonObject = JsonObject().apply { edits.forEach { (key, value) -> addProperty(key, value) } }

    Column(Modifier.fillMaxWidth().background(DesignTokens.s2, RoundedCornerShape(12.dp)).padding(12.dp)) {
        Text(titles[kind] ?: "Setup action", color = DesignTokens.fg)
        if (kind == "memory")
            Text(card.text("reason").ifEmpty { "From this conversation" }, color = DesignTokens.mut)
        for (field in fields) {
            val label = field.replace('_', ' ').replaceFirstChar(Char::uppercaseChar)
            OutlinedTextField(
                value = edits[field] ?: card.text(field), onValueChange = { edits[field] = it },
                label = { Text(label) },
                modifier = Modifier.fillMaxWidth().testTag("proposal-${kind}-${field}"), maxLines = 4,
            )
        }
        if (kind == "bot" || (kind == "bot_update" && card.has("voice_id"))) {
            var voices by remember { mutableStateOf(emptyList<JsonObject>()) }
            LaunchedEffect(Unit) {
                try { voices = repo.voiceListVoices().objects("voices") }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { }
            }
            SetupPicker("Specialist voice", listOf("" to "Default voice") +
                voices.map { it.text("id") to it.text("label") }, edits["voice_id"] ?: card.text("voice_id")) {
                edits["voice_id"] = it
            }
        }
        val requiresModel = kind == "bot" || kind == "model" || (kind == "bot_update" && card.has("provider"))
        when {
            requiresModel -> ModelSelection(providers, card, if (kind == "bot") "Request hire approval" else "Review model", enabled) {
                val changes = edited()
                it.entrySet().forEach { (key, value) -> changes.add(key, value) }
                onApply(changes, "")
            }
            kind == "voice" -> VoiceControls(repo, enabled, onApply)
            kind == "connections" -> OnboardingConnections(repo, activity, enabled)
            kind == "progress" -> objectives.entrySet().sortedBy { it.key }.forEach { (key, value) ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("${key.replaceFirstChar(Char::uppercaseChar)} · ${value.asString}", color = DesignTokens.fg,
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
            else -> if (fields.isNotEmpty())
                Button(onClick = { onApply(edited(), "") }, enabled = enabled) {
                    Text(if (kind == "briefing") "Request schedule approval" else "Apply")
                }
        }
        TextButton(onClick = onDismiss, enabled = enabled) { Text("Dismiss") }
    }
}

@Composable
private fun VoiceControls(repo: JarvisRepository, enabled: Boolean, onApply: (JsonObject, String) -> Unit) {
    val app = LocalContext.current.applicationContext as com.cindro.app.JarvisApp
    val scope = rememberCoroutineScope()
    var voices by remember { mutableStateOf(emptyList<JsonObject>()) }
    var voice by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    LaunchedEffect(Unit) {
        try { voices = repo.voiceListVoices().objects("voices") }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.message.orEmpty() }
    }
    SetupPicker("Voice", voices.map { it.text("id") to it.text("label") }, voice) { voice = it }
    Row {
        TextButton(onClick = {
            scope.launch {
                try {
                    val preview = repo.voicePreviewClone(voice)
                    if (preview == null) error = "Voice preview is unavailable."
                    else app.ttsPlayer.play(preview.first, preview.second)
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { error = e.message.orEmpty() }
            }
        }, enabled = enabled && voice.isNotEmpty()) { Text("Preview") }
        TextButton(onClick = { onApply(JsonObject(), voice) }, enabled = enabled && voice.isNotEmpty()) { Text("Use voice") }
    }
    if (error.isNotEmpty()) Text(error, color = DesignTokens.mut)
}
