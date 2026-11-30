package com.cindro.app.ui.proactive

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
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
import androidx.compose.ui.unit.dp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Params
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
private fun JsonObject.b(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asBoolean ?: false

/**
 * E15.13 / E17.04 / E45.05 on the phone — the same settings as desktop: the
 * active mode (override / back to normal), every proactive rule pausable,
 * check-ins (pause / remove), the review queue, and connections (each bot's
 * scopes + revoke; connecting a new account happens on the laptop).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProactiveScreen(repo: JarvisRepository, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    var cfg by remember { mutableStateOf<JsonObject?>(null) }
    var mode by remember { mutableStateOf<JsonObject?>(null) }
    var modes by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var checkins by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var proposals by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var conns by remember { mutableStateOf<JsonObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    fun call(method: String, p: JsonObject = JsonObject()) = scope.launch {
        runCatching { withContext(Dispatchers.IO) { repo.rpc(method, p) } }
            .onSuccess { tick++ }.onFailure { error = it.message }
    }
    LaunchedEffect(tick) {
        runCatching {
            withContext(Dispatchers.IO) {
                cfg = repo.rpc("proactive.get")
                mode = repo.rpc("mode.get_active")
                modes = repo.rpc("mode.list").getAsJsonArray("modes")?.map { it.asJsonObject }.orEmpty()
                checkins = repo.rpc("checkin.list").getAsJsonArray("checkins")?.map { it.asJsonObject }.orEmpty()
                proposals = repo.rpc("review.list").getAsJsonArray("proposals")?.map { it.asJsonObject }.orEmpty()
                conns = repo.rpc("connector.list")
            }
        }.onFailure { error = it.message }
    }
    Scaffold(
        containerColor = JarvisPalette.Background,
        topBar = {
            TopAppBar(
                title = { Text("Proactive") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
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
            Section("Mode") {
                val m = mode
                Text(
                    if (m == null || m.s("mode") == "normal") "Normal"
                    else "${m.s("label").ifBlank { m.s("mode") }} — ${m.s("reason")}",
                    style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextPrimary,
                )
                Row {
                    modes.filter { it.s("name") != "normal" }.take(5).forEach { md ->
                        TextButton(onClick = { call("mode.set_override", Params.of("mode" to md.s("name"), "minutes" to 60)) }) {
                            Text(md.s("label"), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
                TextButton(onClick = { call("mode.clear_override") }) { Text("Back to normal") }
            }
            Section("Rules") {
                val rules = cfg?.getAsJsonObject("rules")
                Text("Briefing ${cfg?.s("briefing_time")} · recap ${cfg?.s("recap_time")} · prep ${cfg?.s("prep_time")} · quiet ${cfg?.s("quiet_start")}–${cfg?.s("quiet_end")}",
                    style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                rules?.entrySet()?.forEach { (k, v) ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(k.replace('_', ' '), modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                        Switch(checked = v.takeIf { it.isJsonPrimitive }?.asBoolean ?: false, onCheckedChange = { on ->
                            call("proactive.set", Params.of("rules" to JsonObject().apply { addProperty(k, on) }))
                        })
                    }
                }
            }
            Section("Check-ins") {
                if (checkins.isEmpty()) Text("None yet.", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                checkins.forEach { c ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(c.s("name"), style = MaterialTheme.typography.bodyMedium)
                            Text(c.s("cron"), style = MaterialTheme.typography.labelSmall, color = JarvisPalette.TextSecondary)
                        }
                        Switch(checked = c.b("enabled"), onCheckedChange = { on ->
                            call("checkin.update", Params.of("id" to c.s("id"), "enabled" to on))
                        })
                        if (c.s("kind") == "checkin") TextButton(onClick = { call("checkin.remove", Params.of("id" to c.s("id"))) }) { Text("Remove") }
                    }
                }
            }
            if (proposals.isNotEmpty()) Section("Waiting for your review") {
                proposals.forEach { p ->
                    val payload = p.getAsJsonObject("payload") ?: JsonObject()
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("${p.s("kind")}: ${payload.s("text").ifBlank { payload.s("name").ifBlank { payload.s("summary") } }}",
                            modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, maxLines = 2)
                        val pid = p.get("id")?.takeIf { it.isJsonPrimitive }?.asLong ?: 0L
                        TextButton(onClick = { call("review.approve", Params.of("id" to pid)) }) { Text("Approve") }
                        TextButton(onClick = { call("review.reject", Params.of("id" to pid)) }) { Text("Reject") }
                    }
                }
            }
            Section("Connections") {
                val c = conns
                c?.getAsJsonArray("connections")?.map { it.asJsonObject }?.forEach { x ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("${x.s("provider")} — ${x.s("account")} (${x.s("status")})", modifier = Modifier.weight(1f),
                            style = MaterialTheme.typography.bodySmall)
                        if (x.s("status") == "connected")
                            TextButton(onClick = { call("connector.revoke", Params.of("id" to x.s("id"))) }) { Text("Revoke") }
                    }
                }
                val grants = c?.getAsJsonObject("grants")
                grants?.entrySet()?.forEach { (bot, arr) ->
                    (arr as? com.google.gson.JsonArray)?.forEach { sc ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("$bot · ${sc.asString}", modifier = Modifier.weight(1f), style = MaterialTheme.typography.labelSmall)
                            TextButton(onClick = { call("connector.ungrant", Params.of("bot" to bot, "scope" to sc.asString)) }) { Text("Revoke") }
                        }
                    }
                }
                Text("Connect new accounts from Settings on your laptop.", style = MaterialTheme.typography.labelSmall,
                    color = JarvisPalette.TextSecondary)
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
