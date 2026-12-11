package com.cindro.app.ui.proactive

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.material3.Button
import androidx.compose.ui.platform.LocalContext
import androidx.fragment.app.FragmentActivity
import com.cindro.app.ui.theme.ChoiceField
import com.cindro.app.ui.theme.TimeField
import com.cindro.app.ui.theme.TimeZoneField
import com.cindro.app.ui.theme.formatScheduleTime
import com.cindro.app.ui.util.Biometric
import java.time.LocalTime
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
fun ProactiveScreen(repo: JarvisRepository, onBack: () -> Unit, onConnectors: () -> Unit) {
    val scope = rememberCoroutineScope()
    val activity = LocalContext.current as? FragmentActivity
    var tick by remember { mutableStateOf(0) }
    var cfg by remember { mutableStateOf<JsonObject?>(null) }
    var mode by remember { mutableStateOf<JsonObject?>(null) }
    var modes by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var checkins by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var proposals by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var schedulesOpen by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }

    fun call(method: String, p: JsonObject = JsonObject(), confirm: String? = null) = scope.launch {
        if (confirm != null && (activity == null || !Biometric.authenticate(activity, confirm, "Confirm this change."))) return@launch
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
            ChiefSections(repo, cfg, tick) { method, params, confirm -> call(method, params, confirm) }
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
                TextButton(onClick = { schedulesOpen = !schedulesOpen }) {
                    Text(if (schedulesOpen) "Hide timing controls" else "Change times and time zone")
                }
                AnimatedVisibility(schedulesOpen) {
                    val config = cfg
                    if (config != null) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        listOf("briefing_time" to "Morning briefing", "recap_time" to "Daily recap",
                            "prep_time" to "Preparation", "quiet_start" to "Quiet hours start",
                            "quiet_end" to "Quiet hours end").forEach { (key, label) ->
                            TimeField(label, config.s(key)) { value ->
                                call("proactive.set", Params.of(key to value), confirm = "Change $label")
                            }
                        }
                        ChoiceField("Briefing repeats", listOf("daily" to "Every day", "weekdays" to "On weekdays"),
                            config.s("briefing_days")) { value ->
                            call("proactive.set", Params.of("briefing_days" to value), confirm = "Change briefing days")
                        }
                        TimeZoneField(config.s("tz")) { value ->
                            call("proactive.set", Params.of("tz" to value), confirm = "Change time zone")
                        }
                    }
                }
                rules?.entrySet()?.forEach { (k, v) ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(k.replace('_', ' ').replaceFirstChar(Char::titlecase), modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                        Switch(checked = v.takeIf { it.isJsonPrimitive }?.asBoolean ?: false, onCheckedChange = { on ->
                            call("proactive.set", Params.of("rules" to JsonObject().apply { addProperty(k, on) }),
                                confirm = if (on) "Enable this rule" else "Pause this rule")
                        })
                    }
                }
            }
            Section("Check-ins and reminders") {
                if (checkins.isEmpty()) Text("None yet.", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                checkins.forEach { c ->
                    val id = c.s("id")
                    val schedule = simpleSchedule(c.s("cron"))
                    val reminder = c.s("kind") == "reminder"
                    val fired = c.b("one_off") && !c.b("enabled") && (c.get("last_run")?.asLong ?: 0) > 0
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(c.s("name"), style = MaterialTheme.typography.bodyMedium)
                            val summary = if (reminder) {
                                c.s("next_run_display").ifBlank { if (fired) "Ran" else "Paused" }
                            } else if (schedule != null) {
                                val repeat = if (schedule.second == "1-5") "Weekdays" else "Every day"
                                "$repeat · ${formatScheduleTime(schedule.first)}"
                            } else "Custom repeat"
                            Text(summary, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                        }
                        Switch(checked = c.b("enabled"), onCheckedChange = { on ->
                            call("checkin.update", Params.of("id" to id, "enabled" to on), confirm = "Change this schedule")
                        })
                    }
                    if (reminder)
                        TextButton(onClick = { call("checkin.remove", Params.of("id" to id)) }) { Text("Remove") }
                    if (c.s("kind") == "checkin") {
                        Row {
                            TextButton(onClick = { editing = if (editing == id) "" else id }) {
                                Text(if (editing == id) "Close schedule" else "Edit schedule")
                            }
                            TextButton(onClick = { call("checkin.remove", Params.of("id" to id)) }) { Text("Remove") }
                        }
                        AnimatedVisibility(editing == id) {
                            var time by remember(id) { mutableStateOf((schedule?.first ?: LocalTime.of(8, 0)).toString()) }
                            var repeats by remember(id) { mutableStateOf(schedule?.second ?: "*") }
                            Column {
                                TimeField("Time", time) { time = it }
                                ChoiceField("Repeats", listOf("*" to "Every day", "1-5" to "Weekdays"), repeats) { repeats = it }
                                Button(onClick = {
                                    val local = LocalTime.parse(time)
                                    call("checkin.update", Params.of("id" to id, "cron" to "${local.minute} ${local.hour} * * $repeats"),
                                        confirm = "Save check-in schedule")
                                }) { Text("Save schedule") }
                            }
                        }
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
                        TextButton(onClick = { call("review.approve", Params.of("id" to pid), confirm = "Approve this proposal") }) { Text("Approve") }
                        TextButton(onClick = { call("review.reject", Params.of("id" to pid)) }) { Text("Reject") }
                    }
                }
            }
            Section("Connected accounts") {
                Text("Manage account access from Connect accounts.", style = MaterialTheme.typography.bodySmall,
                    color = JarvisPalette.TextSecondary)
                TextButton(onClick = onConnectors) { Text("Open account settings") }
            }
        }
    }
}

private fun simpleSchedule(expression: String): Pair<LocalTime, String>? {
    val parts = expression.trim().split(Regex("\\s+"))
    if (parts.size != 5 || parts[2] != "*" || parts[3] != "*" || parts[4] !in listOf("*", "1-5")) return null
    val minute = parts[0].toIntOrNull() ?: return null
    val hour = parts[1].toIntOrNull() ?: return null
    return runCatching { LocalTime.of(hour, minute) to parts[4] }.getOrNull()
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
