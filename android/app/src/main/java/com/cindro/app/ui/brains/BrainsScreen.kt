package com.cindro.app.ui.brains

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * E14.07 / E14.08 on the phone — the same Brains page as desktop: sign-in
 * health, last-24h usage (reported / estimated), what is waiting for capacity,
 * and a model-profile card per role and bot (provider / model / effort, Test).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BrainsScreen(repo: JarvisRepository, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<BrainsData?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }
    // E14.14: Sign in with ChatGPT (device code; the token stays on the server)
    var gpt by remember { mutableStateOf<com.google.gson.JsonObject?>(null) }
    var gptLogin by remember { mutableStateOf<com.google.gson.JsonObject?>(null) }
    LaunchedEffect(tick) {
        gpt = runCatching { withContext(Dispatchers.IO) { repo.rpc("auth.chatgpt.status") } }.getOrNull()
    }
    LaunchedEffect(tick) {
        runCatching { withContext(Dispatchers.IO) { repo.brains() } }
            .onSuccess { data = it; error = null }.onFailure { error = it.message }
    }
    Scaffold(
        containerColor = JarvisPalette.Background,
        topBar = {
            TopAppBar(
                title = { Text("Brains") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                actions = { TextButton(onClick = { tick++ }) { Text("Refresh") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = JarvisPalette.Background,
                    titleContentColor = JarvisPalette.TextPrimary),
            )
        },
    ) { pad ->
        Column(
            Modifier.fillMaxSize().padding(pad).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            error?.let { Text(it, color = JarvisPalette.Error, style = MaterialTheme.typography.bodySmall) }
            notice?.let { Text(it, color = JarvisPalette.Success, style = MaterialTheme.typography.bodySmall) }
            val d = data ?: return@Column
            Section("ChatGPT plan") {
                val g = gpt
                val signed = g?.get("signed_in")?.takeIf { it.isJsonPrimitive }?.asBoolean ?: false
                Text(
                    if (signed) "Signed in as ${g?.get("email")?.takeIf { it.isJsonPrimitive }?.asString ?: "?"} · " +
                        (g?.get("plan")?.takeIf { it.isJsonPrimitive }?.asString ?: "plan")
                    else "Not signed in. ChatGPT-profile bots need your ChatGPT plan.",
                    style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary,
                )
                gptLogin?.let { l ->
                    Text("Open ${l.get("verificationUrl")?.asString.orEmpty()} and enter ${l.get("userCode")?.asString.orEmpty()}",
                        style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.Accent)
                }
                androidx.compose.foundation.layout.Row {
                    if (!signed) TextButton(onClick = {
                        scope.launch {
                            runCatching { withContext(Dispatchers.IO) { repo.rpc("auth.chatgpt.login", com.cindro.app.protocol.Params.of("device" to true)) } }
                                .onSuccess { gptLogin = it }.onFailure { error = it.message }
                        }
                    }) { Text("Sign in with ChatGPT") }
                    TextButton(onClick = { tick++ }) { Text("Refresh") }
                    if (signed) TextButton(onClick = {
                        scope.launch {
                            runCatching { withContext(Dispatchers.IO) { repo.rpc("auth.chatgpt.logout") } }
                            gptLogin = null; tick++
                        }
                    }) { Text("Sign out") }
                }
            }
            Section("Sign-in") {
                d.auth.forEach { (k, ok, detail) ->
                    Text("$k — $detail", color = if (ok) JarvisPalette.TextSecondary else JarvisPalette.Error,
                        style = MaterialTheme.typography.bodySmall)
                }
            }
            Section("Last 24 hours") {
                if (d.usage.isEmpty()) Text("No usage recorded yet.", style = MaterialTheme.typography.bodySmall,
                    color = JarvisPalette.TextSecondary)
                d.usage.forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextPrimary) }
                d.limits.forEach { Text("⚠ $it", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.Warning) }
            }
            if (d.deferred.isNotEmpty()) Section("Waiting") {
                d.deferred.forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary) }
            }
            Section("Model profiles") {
                d.cards.forEach { c ->
                    ProfileRow(c, d) { provider, model, effort ->
                        scope.launch {
                            runCatching { withContext(Dispatchers.IO) { repo.setProfile(c.roleKey, provider, model, effort) } }
                                .onSuccess { notice = it; tick++ }.onFailure { error = it.message }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    GlowCard(modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title.uppercase(), style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Accent)
            content()
        }
    }
}

@Composable
private fun ProfileRow(c: ProfileCardData, d: BrainsData, onSave: (String, String, String) -> Unit) {
    var provider by remember(c) { mutableStateOf(c.provider) }
    var model by remember(c) { mutableStateOf(c.model) }
    var effort by remember(c) { mutableStateOf(c.effort) }
    Column(Modifier.padding(vertical = 4.dp)) {
        Text(c.title, style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextPrimary)
        c.unsupported?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Error) }
        Row {
            Picker("provider", provider, listOf("") + d.providers) { provider = it; model = ""; effort = "" }
            Picker("model", model, listOf("") + d.models.filter { it.first == provider }.map { it.second }) { model = it }
            Picker("effort", effort, listOf("") + (d.efforts[provider] ?: emptyList())) { effort = it }
            TextButton(enabled = provider.isNotBlank(), onClick = { onSave(provider, model, effort) }) { Text("Save") }
        }
    }
}

@Composable
private fun Picker(label: String, value: String, options: List<String>, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.width(96.dp)) {
        TextButton(onClick = { open = true }) {
            Text(value.ifBlank { label }, maxLines = 1, style = MaterialTheme.typography.labelSmall)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { o ->
                DropdownMenuItem(text = { Text(o.ifBlank { "default" }) }, onClick = { onPick(o); open = false })
            }
        }
    }
}

data class ProfileCardData(
    val roleKey: String, val title: String, val provider: String, val model: String,
    val effort: String, val unsupported: String?,
)

data class BrainsData(
    val auth: List<Triple<String, Boolean, String>>,
    val usage: List<String>,
    val limits: List<String>,
    val deferred: List<String>,
    val providers: List<String>,
    val efforts: Map<String, List<String>>,
    val models: List<Pair<String, String>>,
    val cards: List<ProfileCardData>,
)

internal fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
