package com.cindro.app.ui.brains

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.util.Biometric
import com.google.gson.JsonObject
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Date

private val modelStates = mapOf(
    "idle" to "Ready", "working" to "Working", "thinking" to "Thinking", "talking" to "Talking",
    "blocked" to "Needs you", "happy" to "Done", "sleeping" to "Paused", "alert" to "Urgent",
    "listening" to "Listening", "offline" to "Offline", "surprised" to "Active",
)

private val modelRoles = listOf(
    Triple("Default model profiles", "Set the models for the executive, general workers, memory and voice.",
        listOf("executive", "worker.default", "memory", "stt", "tts")),
    Triple("Conversation roles", "Each role can use its own provider and model: the talker you chat with, the phone agent that answers calls, and the workers that do jobs.",
        listOf("talker", "phone", "worker.default")),
    Triple("Coding and review", "Choose profiles for coding and reviewing work.", listOf("coding", "review")),
    Triple("Classifier and escalation", "Changes require fingerprint approval.", listOf("classifier", "escalation")),
    Triple("Fallback behavior", "Fallbacks run only when explicitly added to a profile.", listOf("fallback.default")),
)

private enum class ProviderHealth { Connected, NeedsSignIn, Unavailable }

private data class ProviderStatus(val label: String, val detail: String, val health: ProviderHealth) {
    val color @Composable get() = when (health) {
        ProviderHealth.Connected -> JarvisPalette.Success
        ProviderHealth.NeedsSignIn -> JarvisPalette.Warning
        ProviderHealth.Unavailable -> JarvisPalette.TextSecondary
    }
}

private fun health(id: String, overview: ModelOverview, account: JsonObject?, accountError: String?): ProviderStatus {
    if (id == "chatgpt") return when {
        accountError != null -> ProviderStatus("Unavailable", accountError, ProviderHealth.Unavailable)
        account?.flag("signed_in") == true -> ProviderStatus(
            "Connected", listOf(account.s("email"), account.s("plan")).filter { it.isNotBlank() }.joinToString(" · "), ProviderHealth.Connected,
        )
        account?.flag("signed_in") == false -> ProviderStatus("Sign-in required", "Sign in with your ChatGPT account.", ProviderHealth.NeedsSignIn)
        else -> ProviderStatus("Checking sign-in", "", ProviderHealth.Unavailable)
    }
    val status = overview.auth.obj(id)
    val detail = status.s("detail").ifBlank { "Health information unavailable" }
    return when {
        status.flag("ok") == null || status.flag("unknown") == true -> ProviderStatus("Unverified", detail, ProviderHealth.Unavailable)
        status.flag("ok") == true && id.startsWith("api:") -> ProviderStatus("Key configured", "Account access is checked when a request runs.", ProviderHealth.Connected)
        status.flag("ok") == true -> ProviderStatus("Credentials detected", detail, ProviderHealth.Connected)
        listOf("not installed", "cannot dispatch", "Requires", "guard_").any { it in detail } -> ProviderStatus("Unavailable", detail, ProviderHealth.Unavailable)
        else -> ProviderStatus("Sign-in required", detail, ProviderHealth.NeedsSignIn)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BrainsScreen(repo: JarvisRepository, onBack: () -> Unit) {
    val vm: BrainsViewModel = viewModel { BrainsViewModel(repo) }
    val state by vm.state.collectAsStateWithLifecycle()
    val motion by repo.uiPrefs.collectAsStateWithLifecycle()
    val connection by repo.connectionState.collectAsStateWithLifecycle()
    val reduced = motion?.s("motion") == "reduced"
    var advanced by remember { mutableStateOf(false) }
    var allProviders by remember { mutableStateOf(false) }
    var selectedProfile by remember { mutableStateOf<Pair<String, String>?>(null) }
    var selectedProvider by remember { mutableStateOf<ModelProvider?>(null) }
    var account by remember { mutableStateOf<JsonObject?>(null) }
    var accountError by remember { mutableStateOf<String?>(null) }
    var limits by remember { mutableStateOf(JsonObject()) }
    var login by remember { mutableStateOf(JsonObject()) }
    var loginStatus by remember { mutableStateOf("") }
    var reloadAccount by remember { mutableStateOf(0) }
    LaunchedEffect(repo, connection, reloadAccount) {
        if (connection != DeviceClient.State.CONNECTED) {
            account = null
            accountError = null
            limits = JsonObject()
            login = JsonObject()
            loginStatus = ""
            return@LaunchedEffect
        }
        requestResult { repo.rpc("auth.chatgpt.status") }.onSuccess {
            account = it
            accountError = null
            if (it.flag("signed_in") == true) {
                login = JsonObject()
                requestResult { repo.rpc("auth.chatgpt.limits") }.onSuccess { value -> limits = value.obj("rateLimits") }
            } else {
                limits = JsonObject()
            }
        }.onFailure { accountError = it.message ?: "Account status unavailable" }
    }
    LaunchedEffect(repo, login.s("loginId")) {
        if (login.s("loginId").isNotBlank()) while (true) {
            delay(2500)
            if (ChatgptLogin.expired(login, System.currentTimeMillis())) {
                login = JsonObject()
                loginStatus = "That code expired. Press Get a new code."
            }
            reloadAccount++
        }
    }
    LaunchedEffect(repo) {
        repo.modelEvents.collect { (name, data) ->
            if (name == "auth.chatgpt.login") {
                // F1: drop the code only when its own sign-in ended (or on sign-out);
                // a new code broadcast by the daemon replaces it.
                val shown = login
                login = ChatgptLogin.next(shown, data)
                if (login.s("userCode").isNotBlank()) loginStatus = ""
                else if (login !== shown) loginStatus = ChatgptLogin.status(data).first
                reloadAccount++
            } else if (name == "usage.chatgpt.limits") {
                limits = data.obj("rateLimits")
            }
        }
    }

    Scaffold(
        containerColor = JarvisPalette.Background,
        topBar = {
            TopAppBar(
                title = { Text("Models") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                actions = {
                    TextButton(onClick = { vm.refresh(true); reloadAccount++ }, enabled = connection == DeviceClient.State.CONNECTED) {
                        Text("Refresh", color = JarvisPalette.TextSecondary)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = JarvisPalette.Background, titleContentColor = JarvisPalette.TextPrimary,
                    navigationIconContentColor = JarvisPalette.TextPrimary),
            )
        },
    ) { padding ->
        BoxWithConstraints(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            val wide = maxWidth >= 640.dp
            Column(
                Modifier.widthIn(max = 880.dp).fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                ModelCopy("Choose how your bots think and see what’s available to run.")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ModelAction("Overview", primary = !advanced) { advanced = false }
                    ModelAction("Advanced", primary = advanced) { advanced = true }
                }
                state.error?.let { Text(it, color = DesignTokens.amber) }
                val overview = state.overview
                if (overview == null) {
                    if (state.error == null) LoadingModels(reduced)
                } else if (advanced) {
                    AdvancedModels(repo, overview, reduced, onSelect = { selectedProfile = it to overview.roleName(it) },
                        onProvider = { selectedProvider = it })
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        ModelSection("Your bots", "Select a bot to change its model, reasoning and fallback.")
                        if (overview.bots.isEmpty()) ModelCopy("No bots are available.")
                        overview.bots.forEach { item ->
                            val bot = item.bot
                            ModelCard(onClick = { selectedProfile = "agent:${bot.id}" to bot.name }) {
                                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.size(54.dp).background(JarvisPalette.SurfaceVariant, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                                        BotFace(body = bot.body, color = bot.colour, state = bot.faceState, size = 44.dp)
                                    }
                                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                        Text(bot.name, color = JarvisPalette.TextPrimary, fontWeight = FontWeight.SemiBold)
                                        ModelCopy((if (bot.kind == "executive") "Executive" else "Specialist") +
                                            " · " + (modelStates[bot.faceState] ?: "State unavailable"))
                                        Text("${providerName(item.settings.s("provider"))} · ${modelName(item.settings.s("model"))}",
                                            color = if (item.settings.s("unsupported").isBlank()) JarvisPalette.TextPrimary else DesignTokens.amber,
                                            style = MaterialTheme.typography.bodySmall)
                                        ModelCopy(if (item.settings.s("key") == item.settings.s("source")) "Bot override"
                                            else "Inherits ${overview.roleName(item.settings.s("source"))}")
                                    }
                                    Text("›", color = JarvisPalette.TextSecondary)
                                }
                            }
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        ModelSection("AI providers", "See where each provider runs and manage its connection.")
                        val shown = modelProviders.filterIndexed { index, item ->
                            index < 4 || allProviders || overview.auth.obj(item.id).flag("ok") == true
                        }
                        shown.chunked(if (wide) 2 else 1).forEach { row ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                row.forEach { item ->
                                    val status = health(item.id, overview, account, accountError)
                                    ModelCard(Modifier.weight(1f), onClick = { selectedProvider = item }) {
                                        val statusColor by animateColorAsState(status.color, tween(if (reduced) 0 else 250), label = "provider status")
                                        Row(horizontalArrangement = Arrangement.spacedBy(11.dp), verticalAlignment = Alignment.CenterVertically) {
                                            Box(Modifier.size(40.dp).background(JarvisPalette.SurfaceVariant, RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
                                                Text(item.initials, color = providerColor(item.id), fontWeight = FontWeight.Bold)
                                            }
                                            Column(Modifier.weight(1f)) {
                                                Text(item.name, color = JarvisPalette.TextPrimary, fontWeight = FontWeight.SemiBold)
                                                ModelCopy(item.location(overview.host))
                                            }
                                            Text("›", color = JarvisPalette.TextSecondary)
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
                                            Box(Modifier.size(7.dp).background(statusColor, CircleShape))
                                            Text(status.label, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodySmall)
                                        }
                                        val count = overview.catalog(item.id).size
                                        val usage = overview.usageFor(item.id)
                                        val used = usage?.takeIf { (it.n("reported") ?: 0) + (it.n("estimated") ?: 0) > 0 }
                                        ModelCopy(if (count == 0) "Model catalog unavailable" else "$count listed ${if (count == 1) "model" else "models"}")
                                        ModelCopy(used?.let { "${formatNumber((it.n("in_tokens") ?: 0) + (it.n("out_tokens") ?: 0))} tokens in 24h" }
                                            ?: if (item.id == "chatgpt" && limits.obj("primary").n("usedPercent") != null)
                                                "${limits.obj("primary").n("usedPercent")}% of usage window used" else "No usage data")
                                        Text(if (status.health == ProviderHealth.NeedsSignIn) "Connect" else "Manage", color = JarvisPalette.TextPrimary,
                                            fontWeight = FontWeight.Medium, style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                                if (wide && row.size == 1) Spacer(Modifier.weight(1f))
                            }
                        }
                        if (allProviders || shown.size < modelProviders.size)
                            ModelAction(if (allProviders) "Hide unconfigured APIs" else "Show more providers") { allProviders = !allProviders }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        ModelSection("Usage and capacity", "Live execution capacity and usage over the last 24 hours.")
                        val open = overview.caps.entrySet().filter { health(it.key, overview, account, accountError).health == ProviderHealth.Connected }
                        val active = overview.running.entrySet().sumOf { it.value.asLong }
                        val values = listOf(
                            "Active requests" to active.takeIf { overview.admission.has("running") },
                            "Open capped slots" to open.takeIf { it.isNotEmpty() }?.sumOf { (it.value.asLong - (overview.running.n(it.key) ?: 0)).coerceAtLeast(0) },
                            "Queued work" to overview.admission.n("queued"),
                            "Reserved per provider" to overview.capacity.n("reserved_interactive"),
                        )
                        values.chunked(2).forEach { row ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                row.forEach { (label, value) ->
                                    ModelCard(Modifier.weight(1f)) {
                                        Text(value?.let(::formatNumber) ?: "—", color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.headlineSmall)
                                        ModelCopy(label)
                                    }
                                }
                            }
                        }
                        overview.usage.obj("rate_limits").entrySet().forEach { (id, value) ->
                            val at = value.takeIf { it.isJsonObject }?.asJsonObject?.n("resets_at")
                            Text("${providerName(id)} reported a usage limit" + (at?.let { " · resets ${formatTime(it)}" } ?: ""),
                                color = DesignTokens.amber, style = MaterialTheme.typography.bodySmall)
                        }
                        listOf(limits.obj("primary"), limits.obj("secondary")).forEach { window ->
                            window.n("usedPercent")?.let { used ->
                                ModelCard {
                                    Text("ChatGPT · ${windowLabel(window.n("windowDurationMins"))}", color = JarvisPalette.TextPrimary)
                                    LinearProgressIndicator(progress = { (used / 100f).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth(),
                                        color = if (used >= 90) DesignTokens.amber else DesignTokens.green, trackColor = JarvisPalette.Outline2)
                                    ModelCopy("$used% used" + (window.n("resetsAt")?.let { " · resets ${formatTime(it * 1000)}" } ?: ""))
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                }
            }
        }
        val overview = state.overview
        selectedProfile?.let { (key, name) ->
            if (overview != null) ModelProfileSheet(repo, overview, key, name, onDismiss = { selectedProfile = null })
        }
        selectedProvider?.let { item ->
            if (overview != null) ProviderSheet(
                repo, overview, item, health(item.id, overview, account, accountError), account, login,
                onLogin = { login = it; loginStatus = "" }, loginStatus = loginStatus, onRefresh = { vm.refresh(true); reloadAccount++ }, onDismiss = { selectedProvider = null },
            )
        }
    }
}

@Composable
private fun AdvancedModels(
    repo: JarvisRepository,
    overview: ModelOverview,
    reduced: Boolean,
    onSelect: (String) -> Unit,
    onProvider: (ModelProvider) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val activity = LocalContext.current as? FragmentActivity
    var notice by remember { mutableStateOf("") }
    fun capacity(key: String, value: JsonObject, title: String) {
        scope.launch {
            if (activity == null || !Biometric.authenticate(activity, "Change capacity", title)) return@launch
            val params = JsonObject().apply {
                if (key == "reserved_interactive") addProperty(key, value.n("count"))
                else { add(key, value); addProperty("merge", true) }
            }
            requestResult { repo.rpc("capacity.set", params) }
                .onSuccess { notice = "Saved" }.onFailure { notice = it.message.orEmpty() }
        }
    }
    if (notice.isNotBlank()) ModelCopy(notice)
    modelRoles.forEach { (title, description, roles) ->
        AdvancedGroup(title, description, reduced) {
            roles.forEach { key ->
                val profile = overview.profile(key)
                ModelCard(onClick = { onSelect(key) }) {
                    Text(overview.roleName(key), color = JarvisPalette.TextPrimary)
                    ModelCopy(profile?.let { "${providerName(it.s("provider"))} · ${modelName(it.s("model"))}" } ?: "App defaults")
                }
            }
        }
    }
    AdvancedGroup("Security judge", "Independent security decisions and fingerprint-protected promotion.", reduced) {
        ModelCopy("Open Security policy on desktop to configure and promote the judge.")
    }
    AdvancedGroup("Worker capacity", "Set provider concurrency and per-bot daily token budgets.", reduced) {
        overview.caps.entrySet().forEach { (id, value) ->
            ModelPicker(providerName(id), value.asString, (1..12).map { it.toString() to "$it concurrent requests" }, value.asString) {
                capacity("provider_caps", JsonObject().apply { addProperty(id, it.toInt()) }, providerName(id))
            }
        }
        overview.bots.forEach { item ->
            val saved = overview.capacity.obj("agent_budgets").n(item.bot.id)
            var budget by remember(item.bot.id, saved) { mutableStateOf(saved?.toString().orEmpty()) }
            ModelNumberField("${item.bot.name} · daily tokens", budget) { budget = it }
            ModelAction(if (budget.isBlank()) "Use unlimited budget" else "Apply budget") {
                capacity("agent_budgets", JsonObject().apply { addProperty(item.bot.id, budget.toIntOrNull() ?: 0) }, item.bot.name)
            }
        }
    }
    AdvancedGroup("Interactive reserves", "Keep slots available while background work is running.", reduced) {
        ModelPicker("Slots reserved per provider", overview.capacity.s("reserved_interactive"),
            (0..4).map { it.toString() to "$it" }, "Select slots") {
            capacity("reserved_interactive", JsonObject().apply { addProperty("count", it.toInt()) }, "Interactive reserves")
        }
    }
    AdvancedGroup("Provider diagnostics", "Inspect provider usage and recent work held by capacity.", reduced) {
        modelProviders.forEach { item -> ModelAction(item.name) { onProvider(item) } }
        Text("Usage by bot", color = JarvisPalette.TextPrimary, fontWeight = FontWeight.SemiBold)
        overview.data.rows("by_bot").forEach { row ->
            ModelCopy("${overview.roleName("agent:" + row.s("agent"))} · ${formatNumber((row.n("in_tokens") ?: 0) + (row.n("out_tokens") ?: 0))} tokens")
        }
        Text("Recent deferrals", color = JarvisPalette.TextPrimary, fontWeight = FontWeight.SemiBold)
        val deferred = overview.admission.rows("deferred")
        if (deferred.isEmpty()) ModelCopy("No recent deferrals.")
        deferred.take(8).forEach { ModelCopy("${it.s("title").ifBlank { "Work" }} · ${it.s("reason")}") }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProviderSheet(
    repo: JarvisRepository,
    overview: ModelOverview,
    provider: ModelProvider,
    status: ProviderStatus,
    account: JsonObject?,
    login: JsonObject,
    onLogin: (JsonObject) -> Unit,
    loginStatus: String,
    onRefresh: () -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val activity = LocalContext.current as? FragmentActivity
    val uri = LocalUriHandler.current
    var token by remember { mutableStateOf("") }
    var notice by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val id = provider.id
    fun action(method: String, params: JsonObject, message: String) {
        scope.launch {
            if (activity == null || !Biometric.authenticate(activity, message, provider.name)) return@launch
            busy = true
            requestResult { repo.rpc(method, params) }.onSuccess {
                if (method == "auth.chatgpt.login") onLogin(it)
                else {
                    token = ""
                    onLogin(JsonObject())
                    onRefresh()
                }
                notice = ""
            }.onFailure { notice = it.message.orEmpty() }
            busy = false
        }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = JarvisPalette.BackgroundElevated) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 26.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(provider.name, style = MaterialTheme.typography.headlineSmall, color = JarvisPalette.TextPrimary)
            ModelCopy("${status.label} · ${provider.location(overview.host)}")
            if (status.detail.isNotBlank()) ModelCopy(status.detail)
            overview.auth.obj(id).s("device_detail").takeIf { it.isNotBlank() }?.let { ModelCopy(it) }
            overview.caps.n(id)?.let { ModelCopy("${overview.running.n(id) ?: 0} of $it concurrent slots in use") }
            Text("Models", color = JarvisPalette.TextPrimary, fontWeight = FontWeight.SemiBold)
            ModelCopy(overview.catalog(id).joinToString(" · ") { it.s("id") }.ifBlank { "No model catalog available." })
            overview.usageFor(id)?.let {
                val recorded = (it.n("reported") ?: 0) + (it.n("estimated") ?: 0) > 0
                if (recorded) ModelCopy("${formatNumber((it.n("in_tokens") ?: 0) + (it.n("out_tokens") ?: 0))} tokens in 24h")
                ModelCopy("${it.n("reported") ?: 0} reported · ${it.n("estimated") ?: 0} estimated · ${it.n("unavailable") ?: 0} unavailable")
            }
            overview.usage.obj("rate_limits").obj(id).n("resets_at")?.let { ModelCopy("Reported limit resets ${formatTime(it)}") }
            if (notice.isNotBlank()) Text(notice, color = DesignTokens.amber)
            if (id == "chatgpt") {
                if (account?.flag("signed_in") == true)
                    ModelAction("Sign out", enabled = !busy) { action("auth.chatgpt.logout", JsonObject(), "Sign out of ChatGPT") }
                else {
                    ModelCopy("Enable device-code sign-in in ChatGPT → Settings → Security.")
                    if (loginStatus.isNotBlank() && login.s("userCode").isBlank()) Text(loginStatus, color = DesignTokens.amber)
                    if (login.s("loginId").isNotBlank()) {
                        Text("Enter ${login.s("userCode")} in your browser", color = JarvisPalette.TextPrimary, fontWeight = FontWeight.SemiBold)
                        login.s("verificationUrl").takeIf { it.startsWith("https://") }?.let { url ->
                            ModelAction("Open sign-in", primary = true) { uri.openUri(url) }
                        }
                        // F1: cancel the shown code and start a new one.
                        ModelAction("Get a new code", enabled = !busy) {
                            action("auth.chatgpt.login", JsonObject().apply {
                                addProperty("device", true); addProperty("fresh", true)
                            }, "Connect ChatGPT")
                        }
                        ModelAction("Cancel", enabled = !busy) {
                            action("auth.chatgpt.cancel", payload("login_id" to login.s("loginId")), "Cancel ChatGPT sign-in")
                        }
                    } else if (account?.flag("signed_in") == false) {
                        ModelAction(if (loginStatus.isNotBlank()) "Get a new code" else "Connect ChatGPT", primary = true, enabled = !busy) {
                            action("auth.chatgpt.login", JsonObject().apply { addProperty("device", true) }, "Connect ChatGPT")
                        }
                    }
                }
            }
            if (id.startsWith("api:")) {
                OutlinedTextField(token, { token = it }, label = { Text("API key") }, visualTransformation = PasswordVisualTransformation(),
                    singleLine = true, modifier = Modifier.fillMaxWidth())
                ModelAction("Save API key", primary = true, enabled = token.isNotBlank() && !busy) {
                    val patch = JsonObject().apply { add("api_keys", payload(id.substring(4) to token.trim())) }
                    action("settings.set", JsonObject().apply { add("patch", patch) }, "Save API key")
                }
            }
            ModelAction("Check connection", enabled = !busy) { onRefresh() }
        }
    }
}

private fun providerColor(id: String) = when (id) {
    "chatgpt", "api:openai" -> Color(0xFF7CD9BA)
    "server_claude", "claude", "api:anthropic" -> Color(0xFFE6A787)
    "api:mistral" -> Color(0xFFF7AC72)
    else -> Color(0xFFA8AAFF)
}
private fun windowLabel(minutes: Long?) = when (minutes) {
    300L -> "5-hour window"
    10080L -> "Weekly window"
    null, 0L -> "Usage window"
    else -> "$minutes-minute window"
}
private fun formatNumber(value: Long) = NumberFormat.getIntegerInstance().format(value)
private fun formatTime(ms: Long) = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(ms))

@Composable
internal fun ModelCopy(text: String) {
    Text(text, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun ModelSection(title: String, subtitle: String) {
    Text(title, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
    ModelCopy(subtitle)
}

@Composable
internal fun ModelAction(label: String, enabled: Boolean = true, primary: Boolean = false, onClick: () -> Unit) {
    TextButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.background(if (primary && enabled) JarvisPalette.TextPrimary else JarvisPalette.Surface, RoundedCornerShape(30.dp)),
    ) {
        Text(label, color = if (!enabled) JarvisPalette.TextSecondary else if (primary) JarvisPalette.Background else JarvisPalette.TextPrimary)
    }
}

@Composable
private fun ModelCard(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Column(
        modifier.fillMaxWidth().background(JarvisPalette.BackgroundElevated, shape).border(1.dp, JarvisPalette.Outline, shape)
            .then(if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick))
            .padding(13.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp),
        content = content,
    )
}

@Composable
private fun AdvancedGroup(title: String, summary: String, reduced: Boolean, content: @Composable ColumnScope.() -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().then(if (reduced) Modifier else Modifier.animateContentSize())) {
        ModelCard(onClick = { open = !open }) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(title, color = JarvisPalette.TextPrimary, fontWeight = FontWeight.SemiBold)
                    ModelCopy(summary)
                }
                Text(if (open) "⌃" else "⌄", color = JarvisPalette.TextSecondary)
            }
        }
        if (open) Column(Modifier.fillMaxWidth().padding(start = 10.dp, top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

@Composable
private fun LoadingModels(reduced: Boolean) {
    ModelCopy("Loading models and provider status…")
    val alpha = if (reduced) 0.7f else {
        val transition = rememberInfiniteTransition(label = "models loading")
        val pulse by transition.animateFloat(0.5f, 0.9f, infiniteRepeatable(tween(750), RepeatMode.Reverse), label = "loading opacity")
        pulse
    }
    repeat(3) {
        Box(Modifier.fillMaxWidth().height(74.dp).graphicsLayer { this.alpha = alpha }
            .background(JarvisPalette.Surface, RoundedCornerShape(12.dp)))
    }
}
