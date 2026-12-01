package com.cindro.app.ui.shell

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Params
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import com.google.gson.JsonObject
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private fun JsonObject.value(key: String): String =
    get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()

private fun JsonObject.section(key: String): JsonObject? =
    get(key)?.takeIf { it.isJsonObject }?.asJsonObject

private fun JsonObject.rows(key: String): List<JsonObject> =
    get(key)?.takeIf { it.isJsonArray }?.asJsonArray?.mapNotNull {
        it.takeIf { row -> row.isJsonObject }?.asJsonObject
    }.orEmpty()

private fun JsonObject.strings(key: String): List<String> =
    get(key)?.takeIf { it.isJsonArray }?.asJsonArray?.mapNotNull {
        it.takeIf { item -> item.isJsonPrimitive && item.asJsonPrimitive.isString }?.asString
    }.orEmpty()

private data class AutoModeState(
    val mode: JsonObject?,
    val judge: JsonObject?,
    val grants: List<JsonObject>?,
    val decisions: List<JsonObject>?,
    val activeScopes: List<JsonObject>,
    val botNames: Map<String, String>,
) {
    companion object {
        suspend fun read(repo: JarvisRepository): AutoModeState = coroutineScope {
            suspend fun get(method: String, params: JsonObject = JsonObject()): JsonObject? =
                try {
                    repo.rpc(method, params)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    null
                }
            val mode = async { get("policy.mode.get") }
            val judge = async { get("judge.status") }
            val grants = async { get("grants.list") }
            val decisions = async { get("policy.decisions", Params.of("limit" to 25)) }
            val intents = async { get("intent.active") }
            val bots = async {
                try {
                    repo.listBots(false).associate { it.id to it.name }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    emptyMap()
                }
            }
            AutoModeState(mode.await(), judge.await(), grants.await()?.rows("standing"),
                decisions.await()?.rows("decisions"), intents.await()?.rows("intents").orEmpty(), bots.await())
        }
    }
}

@Composable
fun AutoModeScreen(repo: JarvisRepository, onBack: () -> Unit) {
    val connection by repo.connectionState.collectAsState()
    val policyGeneration by repo.policyGeneration.collectAsState()
    val connected = connection == DeviceClient.State.CONNECTED
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val refreshLock = remember { Mutex() }
    var state by remember { mutableStateOf<AutoModeState?>(null) }
    var error by remember { mutableStateOf("") }
    var judgeTesting by remember { mutableStateOf(false) }
    var toRevoke by remember { mutableStateOf<JsonObject?>(null) }
    var showActivity by remember { mutableStateOf(false) }

    fun expiryLabel(ms: Long): String {
        val date = Date(ms)
        return "Expires ${DateFormat.getMediumDateFormat(context).format(date)} ${DateFormat.getTimeFormat(context).format(date)}"
    }

    suspend fun refresh() = refreshLock.withLock {
        try {
            state = AutoModeState.read(repo)
            error = ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message.orEmpty().ifBlank { "Cindro Core could not load security settings." }
        }
    }

    LaunchedEffect(repo, connected, policyGeneration) { if (connected) refresh() }

    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PhoneHead("Auto mode")
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = onBack) { Text("Back") }
            TextButton(enabled = connected, onClick = { scope.launch { refresh() } }) { Text("Refresh") }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (!connected) Text("Cindro Core is offline.", color = JarvisPalette.Warning)
            if (error.isNotBlank()) Text(error, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.Error)
            val current = state
            if (current != null) {
                val mode = current.mode?.value("mode").orEmpty()
                val health = current.judge?.section("health")
                val profile = current.judge?.section("profile")
                GlowCard(Modifier.fillMaxWidth()) {
                    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        Text(when (mode) {
                            "Auto" -> "Auto mode is active"
                            "" -> "Current mode unavailable"
                            else -> "Current mode · $mode"
                        },
                            style = MaterialTheme.typography.titleMedium)
                        if (current.mode?.value("policy_down") == "true")
                            Text("Policy unavailable", color = JarvisPalette.Error)
                        Text(judgeHealthLabel(health?.value("state").orEmpty()), fontWeight = FontWeight.SemiBold)
                        val model = listOf(profile?.value("provider").orEmpty(), profile?.value("model").orEmpty(),
                            profile?.value("effort").orEmpty()).filter(String::isNotBlank).joinToString(" · ")
                        if (model.isNotBlank()) {
                            Text(model, style = MaterialTheme.typography.bodyMedium)
                            Text(if (current.judge?.value("shadow") == "false") "Active decisions" else "Shadow evaluation",
                                style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                        }
                        val reason = health?.value("reason").orEmpty()
                        if (reason.isNotBlank()) Text(reason, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                        if (!profile?.value("model").isNullOrBlank()) {
                            TextButton(enabled = connected && !judgeTesting, onClick = {
                                scope.launch {
                                    judgeTesting = true
                                    error = ""
                                    try {
                                        repo.testSecurityJudge()
                                        refresh()
                                    } catch (e: CancellationException) {
                                        throw e
                                    } catch (e: Exception) {
                                        refresh()
                                        error = e.message ?: "The security judge could not be tested."
                                    } finally {
                                        judgeTesting = false
                                    }
                                }
                            }) { Text(if (judgeTesting) "Testing judge…" else "Test configured judge") }
                        }
                    }
                }

                if (current.activeScopes.isNotEmpty()) {
                    Text("Active task scopes", style = MaterialTheme.typography.titleMedium)
                    current.activeScopes.forEach { intent ->
                        val labels = intent.section("target_labels")
                        fun target(id: String): String = labels?.value(id).orEmpty().ifBlank { id }
                        val operationMap = intent.section("routine_operations") ?: JsonObject()
                        GlowCard(Modifier.fillMaxWidth()) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                val actor = intent.value("bot_name").ifBlank { "Companion" }
                                Text(listOf(actor, intent.value("objective")).filter(String::isNotBlank).joinToString(" · "),
                                    fontWeight = FontWeight.SemiBold)
                                operationMap.keySet().forEach { operation ->
                                    val resources = operationMap.strings(operation).map { target(it) }
                                    Text(listOf(operation.replace('.', ' ').replace('_', ' '), resources.joinToString(", "))
                                        .filter(String::isNotBlank).joinToString(" · "),
                                        style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                                }
                                val workspaces = intent.strings("workspaces").map { target("workspace:$it") }
                                if (workspaces.isNotEmpty()) {
                                    Text("Workspaces · ${workspaces.joinToString(", ")}",
                                        style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                                }
                                val connectors = intent.strings("connector_scopes").map { target(it) }
                                if (connectors.isNotEmpty()) {
                                    Text("Connections · ${connectors.joinToString(", ")}",
                                        style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                                }
                                intent.value("expires_at").toLongOrNull()?.takeIf { it > 0 }?.let {
                                    Text(expiryLabel(it), style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextFaint)
                                }
                            }
                        }
                    }
                }

                Text("Standing permissions", style = MaterialTheme.typography.titleMedium)
                if (current.grants == null) Text("Standing permissions could not load.", color = JarvisPalette.Warning)
                else if (current.grants.isEmpty()) Text("No standing permissions.", color = JarvisPalette.TextSecondary)
                current.grants.orEmpty().forEach { grant ->
                    val actor = grant.value("actor")
                    val task = grant.value("task")
                    val expiry = grant.value("until").toLongOrNull()?.takeIf { it > 0 }?.let(::expiryLabel)
                    GlowCard(Modifier.fillMaxWidth()) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(grant.value("tool"), fontWeight = FontWeight.SemiBold)
                            val target = grant.value("target")
                            if (target.isNotBlank()) Text(target, style = MaterialTheme.typography.bodyMedium)
                            Text(listOfNotNull(
                                if (actor.isBlank()) "Legacy grant" else current.botNames[actor] ?: actor,
                                if (task.isBlank()) "Standing" else "For one task",
                                expiry,
                            ).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                            if (grant.value("id").isNotBlank()) {
                                TextButton(enabled = connected, onClick = { toRevoke = grant }) { Text("Revoke") }
                            }
                        }
                    }
                }

                Text("Recent security decisions", style = MaterialTheme.typography.titleMedium)
                if (current.decisions == null) {
                    Text("Recent decisions could not load.", color = JarvisPalette.Warning)
                } else if (current.decisions.isEmpty()) {
                    Text("No recent decisions.", color = JarvisPalette.TextSecondary)
                } else {
                    val counts = current.decisions.groupingBy { it.value("decision") }.eachCount()
                    Text("${counts["allow"] ?: 0} allowed · ${counts["deny"] ?: 0} denied · ${counts["ask"] ?: 0} requested approval",
                        style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextSecondary)
                    TextButton(onClick = { showActivity = !showActivity }) {
                        Text(if (showActivity) "Hide decisions" else "View decisions")
                    }
                    if (showActivity) current.decisions.forEach { item ->
                        val outcome = when (item.value("decision")) {
                            "allow" -> "Allowed"
                            "deny" -> "Denied"
                            "ask" -> "Approval requested"
                            else -> "Unknown decision"
                        }
                        val color = when (item.value("decision")) {
                            "allow" -> JarvisPalette.Success
                            "deny" -> JarvisPalette.Error
                            "ask" -> JarvisPalette.Warning
                            else -> JarvisPalette.TextSecondary
                        }
                        GlowCard(Modifier.fillMaxWidth()) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(outcome, style = MaterialTheme.typography.labelLarge, color = color)
                                Text(listOf(item.value("tool"), item.value("target")).filter(String::isNotBlank).joinToString(" · "),
                                    style = MaterialTheme.typography.bodyMedium)
                                val reason = item.value("reason")
                                if (reason.isNotBlank()) Text(reason, style = MaterialTheme.typography.bodySmall,
                                    color = JarvisPalette.TextSecondary)
                            }
                        }
                    }
                }
            }
        }
    }

    toRevoke?.let { grant ->
        AlertDialog(onDismissRequest = { toRevoke = null },
            title = { Text("Revoke standing permission?") },
            text = { Text(listOf(grant.value("tool"), grant.value("target")).filter(String::isNotBlank).joinToString(" · ")) },
            confirmButton = {
                TextButton(enabled = connected, onClick = {
                    toRevoke = null
                    scope.launch {
                        try {
                            repo.rpc("grants.revoke", Params.of("id" to grant.value("id")))
                            refresh()
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            error = e.message ?: "The permission could not be revoked."
                        }
                    }
                }) { Text("Revoke") }
            },
            dismissButton = { TextButton(onClick = { toRevoke = null }) { Text("Keep permission") } },
        )
    }
}

private fun judgeHealthLabel(state: String): String = when (state) {
    "ready" -> "Security judge ready"
    "checking" -> "Checking security judge"
    "degraded" -> "Security judge degraded"
    "configuration_error" -> "Judge configuration needs attention"
    "unavailable" -> "Security judge unavailable"
    "unconfigured" -> "Security judge is not configured"
    "untested" -> "Security judge awaiting first check"
    else -> "Security judge status unavailable"
}
