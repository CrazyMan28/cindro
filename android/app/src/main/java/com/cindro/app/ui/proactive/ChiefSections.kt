package com.cindro.app.ui.proactive

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Params
import com.cindro.app.ui.theme.ChoiceField
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date

private fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
private fun JsonObject.b(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asBoolean ?: false
private fun JsonObject.n(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asLong }.getOrNull() } ?: 0L
private fun JsonObject.list(k: String) = get(k)?.takeIf { it.isJsonArray }?.asJsonArray
    ?.mapNotNull { e -> e.takeIf { it.isJsonObject }?.asJsonObject }.orEmpty()
private fun JsonObject.strings(k: String) = get(k)?.takeIf { it.isJsonArray }?.asJsonArray
    ?.mapNotNull { e -> e.takeIf { it.isJsonPrimitive }?.asString }.orEmpty()

private fun whenText(ms: Long): String =
    if (ms <= 0) "" else DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(ms))

private fun sourceName(source: String) = when (source) {
    "gmail" -> "Email"
    "calendar" -> "Calendar"
    "github" -> "GitHub"
    "job" -> "Job"
    else -> "Heads-up"
}

private val LEVELS = listOf("off" to "Never", "urgent" to "Only urgent", "important" to "Important",
    "everything" to "Everything")
private val RULE_LEVELS = mapOf("alert" to "always tell me", "brief" to "only in the brief", "drop" to "muted")
private val AREAS = listOf("mail" to "Email", "calendar" to "Calendar", "code" to "Code and CI", "jobs" to "Jobs")

/**
 * E46 on the phone: what Cindro noticed on its own (alerts, held items, open
 * loose ends), how loudly each area may interrupt, and standing orders. The
 * same `proactive.*` calls as the desktop; anything that lets Cindro act on
 * its own goes through the fingerprint ([call] with a confirm text) and, for a
 * standing order, the normal signed approval prompt.
 */
@Composable
internal fun ChiefSections(
    repo: JarvisRepository,
    cfg: JsonObject?,
    tick: Int,
    call: (method: String, params: JsonObject, confirm: String?) -> Job,
) {
    var items by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var loops by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var orders by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var rules by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var usage by remember { mutableStateOf<JsonObject?>(null) }
    var note by remember { mutableStateOf("") }

    LaunchedEffect(tick) {
        // Each list loads on its own: an older Core without E46 simply shows nothing here.
        withContext(Dispatchers.IO) {
            runCatching { items = repo.rpc("proactive.items.list", Params.of("limit" to 40)).list("items") }
            runCatching { loops = repo.rpc("proactive.loops.list").list("loops") }
            runCatching { orders = repo.rpc("proactive.orders.list").list("orders") }
            runCatching { rules = repo.rpc("proactive.rules.list").list("rules") }
            runCatching { usage = repo.rpc("proactive.usage") }
        }
    }
    // Core says when something changed (a new alert, an order approved elsewhere).
    LaunchedEffect(Unit) {
        while (true) {
            kotlinx.coroutines.delay(20_000)
            withContext(Dispatchers.IO) {
                runCatching { items = repo.rpc("proactive.items.list", Params.of("limit" to 40)).list("items") }
                runCatching { orders = repo.rpc("proactive.orders.list").list("orders") }
            }
        }
    }

    ChiefCard("Briefs and alerts") {
        val shown = items.filter { it.s("state") in setOf("told", "held", "new") && it.s("level") != "drop" }.take(15)
        if (shown.isEmpty())
            Text("Nothing new. Cindro will tell you when something needs you.",
                style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
        shown.forEach { it ->
            val id = it.n("id")
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(it.s("summary").ifBlank { it.s("subject") }, style = MaterialTheme.typography.bodyMedium,
                    color = JarvisPalette.TextPrimary, maxLines = 3)
                val state = when (it.s("state")) {
                    "told" -> "Told you ${whenText(it.n("told_at"))}"
                    "held" -> if (it.s("level") == "brief") "In the next brief" else "Waiting for a good moment"
                    else -> "Being checked"
                }
                Text(listOf(sourceName(it.s("source")), it.s("sender").replace(Regex("<.*>"), "").trim(), state)
                    .filter(String::isNotBlank).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary, maxLines = 2)
                if (it.s("reason").isNotBlank())
                    Text(it.s("reason"), style = MaterialTheme.typography.bodySmall,
                        color = JarvisPalette.TextSecondary, maxLines = 2)
                Row(Modifier.horizontalScroll(rememberScrollState())) {
                    fun act(action: String) = call("proactive.items.act", Params.of("id" to id, "action" to action), null)
                    TextButton(onClick = { act("done") }) { Text("Done") }
                    if (it.s("state") != "held" || it.s("level") != "brief")
                        TextButton(onClick = { act("later") }) { Text("Later") }
                    TextButton(onClick = { act("not_important") }) { Text("Not important") }
                    if (it.s("sender").isNotBlank()) {
                        TextButton(onClick = {
                            call("proactive.items.act", Params.of("id" to id, "action" to "important_sender"),
                                "Always tell you about this sender")
                        }) { Text("Always tell me") }
                        TextButton(onClick = {
                            call("proactive.items.act", Params.of("id" to id, "action" to "mute_sender"),
                                "Mute this sender")
                        }) { Text("Mute sender") }
                    }
                }
            }
        }
        TextButton(onClick = { call("proactive.checkin_now", JsonObject(), null) }) { Text("Check in now") }
    }

    val open = loops.filter { it.s("state") == "open" }
    if (open.isNotEmpty()) ChiefCard("Still open") {
        open.take(12).forEach { l ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(l.s("title"), style = MaterialTheme.typography.bodyMedium, maxLines = 2)
                    val due = l.n("due_at")
                    Text(listOf(if (l.s("owner") == "cindro") "Cindro is following up" else "Waiting on you",
                        if (due > 0) "due ${whenText(due)}" else "").filter(String::isNotBlank).joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                }
                TextButton(onClick = { call("proactive.loops.close", Params.of("id" to l.n("id")), null) }) { Text("Done") }
            }
        }
    }

    ChiefCard("How Cindro interrupts") {
        val c = cfg
        if (c != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Pause everything proactive", style = MaterialTheme.typography.bodyMedium)
                    Text("No alerts, check-ins or standing orders while paused.",
                        style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                }
                Switch(checked = c.b("paused"), onCheckedChange = { on ->
                    call("proactive.set", Params.of("paused" to on), if (on) null else "Resume proactive work")
                })
            }
            val levels = c.get("alert_levels")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
            AREAS.forEach { (key, label) ->
                ChoiceField(label, LEVELS, levels.s(key).ifBlank { "important" }) { value ->
                    val all = JsonObject()
                    AREAS.forEach { (k, _) -> all.addProperty(k, if (k == key) value else levels.s(k).ifBlank { "important" }) }
                    call("proactive.set", Params.of("alert_levels" to all), "Change $label alerts")
                }
            }
            ChoiceField("Check in", listOf("0" to "Never", "60" to "Every hour", "120" to "Every 2 hours",
                "180" to "Every 3 hours", "240" to "Every 4 hours", "360" to "Every 6 hours"),
                c.n("checkin_every_min").toString()) { value ->
                call("proactive.set", Params.of("checkin_every_min" to value.toInt()), "Change check-ins")
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Morning brief when quiet hours end", modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.bodyMedium)
                Switch(checked = c.b("briefing_follow_quiet"), onCheckedChange = { on ->
                    call("proactive.set", Params.of("briefing_follow_quiet" to on), "Change the brief time")
                })
            }
            ChoiceField("During quiet hours, let through", listOf("none" to "Nothing",
                "vips" to "Only the people below", "urgent" to "Anything urgent"),
                c.s("break_quiet").ifBlank { "vips" }) { value ->
                call("proactive.set", Params.of("break_quiet" to value), "Change quiet hours")
            }
            var vips by remember(c.strings("vips")) { mutableStateOf(c.strings("vips").joinToString(", ")) }
            OutlinedTextField(value = vips, onValueChange = { vips = it }, modifier = Modifier.fillMaxWidth(),
                label = { Text("People who always get through") }, singleLine = true,
                supportingText = { Text("Email addresses or domains, separated by commas") })
            if (vips != c.strings("vips").joinToString(", "))
                TextButton(onClick = {
                    val a = JsonArray()
                    vips.split(',').map(String::trim).filter(String::isNotBlank).forEach { a.add(it) }
                    call("proactive.set", Params.of("vips" to a), "Change who always gets through")
                }) { Text("Save people") }
        }
        usage?.let { u ->
            val tokens = u.n("tokens")
            Text("Today: ${u.n("auto_jobs_today")} of ${u.n("max_auto_jobs_per_day")} own jobs, " +
                "${u.n("alerts_last_hour")} alerts in the last hour" +
                (if (tokens > 0) ", $tokens of ${u.n("daily_token_budget")} tokens for sorting" else "") + ".",
                style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
            if (!u.b("triage_model"))
                Text("No reviewer model is set, so Cindro sorts with fixed rules only.",
                    style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
        }
    }

    ChiefCard("Standing orders") {
        Text("Work Cindro starts on its own. Each order runs only after you approve it, and any edit needs a new approval.",
            style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
        if (note.isNotBlank()) Text(note, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.Accent)
        orders.forEach { o ->
            val id = o.s("id")
            val state = o.s("state")
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(o.s("title"), style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextPrimary)
                val what = if (o.s("kind") == "ready_issue")
                    "Every ${o.n("every_min")} min: next issue labelled \"${o.s("label")}\" in ${o.s("repo")}"
                else "Every ${o.n("every_min")} min: ${o.s("instructions").take(120)}"
                Text(what, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary, maxLines = 3)
                val stateText = when (state) {
                    "active" -> "Running" + (o.n("next_run").takeIf { it > 0 }?.let { " · next ${whenText(it)}" } ?: "")
                    "paused" -> "Paused"
                    else -> "Needs your approval"
                }
                Text(listOf(stateText, "${o.n("runs_today")} of ${o.n("max_per_day")} today", o.s("last_note"))
                    .filter(String::isNotBlank).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary, maxLines = 2)
                Row(Modifier.horizontalScroll(rememberScrollState())) {
                    when (state) {
                        "active" -> {
                            TextButton(onClick = { call("proactive.orders.pause", Params.of("id" to id), null) }) { Text("Pause") }
                            TextButton(onClick = {
                                call("proactive.orders.run_now", Params.of("id" to id), "Run this order now")
                            }) { Text("Run now") }
                        }
                        "paused" -> TextButton(onClick = {
                            call("proactive.orders.resume", Params.of("id" to id), "Resume this order")
                        }) { Text("Resume") }
                        else -> Button(onClick = {
                            // Core answers with an approval prompt; the fingerprint is
                            // asked there, on the signed approval, not here.
                            call("proactive.orders.approve", Params.of("id" to id), null)
                            note = "Approve the prompt Cindro just sent to start \"${o.s("title")}\"."
                        }) { Text("Approve") }
                    }
                    TextButton(onClick = {
                        call("proactive.orders.remove", Params.of("id" to id), "Remove this order")
                    }) { Text("Remove") }
                }
            }
        }
        var adding by remember { mutableStateOf(false) }
        TextButton(onClick = { adding = !adding }) { Text(if (adding) "Cancel" else "Add an order") }
        if (adding) {
            var kind by remember { mutableStateOf("ready_issue") }
            var title by remember { mutableStateOf("") }
            var repoName by remember { mutableStateOf("") }
            var label by remember { mutableStateOf("ready") }
            var instructions by remember { mutableStateOf("") }
            var every by remember { mutableStateOf("60") }
            ChoiceField("What", listOf("ready_issue" to "Take the next labelled issue", "prompt" to "Do a task"), kind) { kind = it }
            OutlinedTextField(title, { title = it }, Modifier.fillMaxWidth(), label = { Text("Name") }, singleLine = true)
            if (kind == "ready_issue") {
                OutlinedTextField(repoName, { repoName = it }, Modifier.fillMaxWidth(),
                    label = { Text("Repository (owner/name)") }, singleLine = true)
                OutlinedTextField(label, { label = it }, Modifier.fillMaxWidth(), label = { Text("Label") }, singleLine = true)
            } else {
                OutlinedTextField(instructions, { instructions = it }, Modifier.fillMaxWidth(),
                    label = { Text("What should Cindro do each time?") }, minLines = 2)
            }
            ChoiceField("How often", listOf("30" to "Every 30 minutes", "60" to "Every hour", "120" to "Every 2 hours",
                "240" to "Every 4 hours", "1440" to "Once a day"), every) { every = it }
            val ready = title.isNotBlank() &&
                (if (kind == "ready_issue") repoName.contains('/') && label.isNotBlank() else instructions.isNotBlank())
            Button(enabled = ready, onClick = {
                call("proactive.orders.put", Params.of("title" to title.trim(), "kind" to kind,
                    "every_min" to every.toInt(), "repo" to repoName.trim(), "label" to label.trim(),
                    "instructions" to instructions.trim()), "Save this standing order")
                note = "Saved. It will not run until you approve it."
                adding = false
            }) { Text("Save order") }
        }
    }

    if (rules.isNotEmpty()) ChiefCard("What you taught Cindro") {
        rules.forEach { r ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                val level = RULE_LEVELS[r.s("level")] ?: r.s("level")
                Text("${r.s("pattern")}: $level", modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.bodySmall, maxLines = 2)
                TextButton(onClick = {
                    call("proactive.rules.remove", Params.of("id" to r.n("id")), "Remove this rule")
                }) { Text("Remove") }
            }
        }
    }
}

@Composable
private fun ChiefCard(title: String, content: @Composable () -> Unit) {
    GlowCard(modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title.uppercase(), style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Accent)
            content()
        }
    }
}
