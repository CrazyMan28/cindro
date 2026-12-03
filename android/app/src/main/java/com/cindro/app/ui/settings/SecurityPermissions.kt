package com.cindro.app.ui.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.cindro.app.ui.brains.ModelPicker
import com.cindro.app.ui.brains.providerName
import com.cindro.app.ui.brains.strings
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.protocol.SecurityModes
import com.cindro.app.protocol.securityBool
import com.cindro.app.protocol.securityObject
import com.cindro.app.protocol.securityRows
import com.cindro.app.protocol.securityText
import com.cindro.app.protocol.securityDecisionText
import com.cindro.app.protocol.securityReviewerSummary
import com.cindro.app.protocol.securityEvaluation
import com.cindro.app.protocol.securityEvaluationSummary
import com.cindro.app.ui.theme.effortTitle
import com.cindro.app.ui.theme.effortDescription
import com.cindro.app.ui.theme.ChoiceField
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.util.Biometric
import com.google.gson.JsonObject
import kotlinx.coroutines.launch
import java.util.UUID

/** The same live security configuration as desktop; no prompt-only permission dial. */
@Composable
internal fun SecurityPermissions(controller: SecuritySettingsController, activity: FragmentActivity, onNavigate: (String) -> Unit) {
    val state by controller.state.collectAsStateWithLifecycle()
    val config = state.configuration
    val scope = rememberCoroutineScope()
    var section by remember { mutableStateOf("overview") }
    var editingRule by remember { mutableStateOf<JsonObject?>(null) }
    var deleteRule by remember { mutableStateOf<JsonObject?>(null) }
    var confirmRunEverything by remember { mutableStateOf(false) }
    var revokeGrant by remember { mutableStateOf<JsonObject?>(null) }
    val enabled = !state.loading && !state.saving && state.configurationCurrent && config.globalMode.isNotBlank()
    fun change(method: String, params: JsonObject = JsonObject(), onSaved: () -> Unit = {}) {
        scope.launch {
            if (method == "judge.profile.test" || Biometric.authenticate(activity, "Change Security & Permissions", "Review this configuration change")) {
                controller.change(method, params, onSaved)
            }
        }
    }
    LaunchedEffect(controller) { controller.refresh() }
    GlowCard(modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Security & Permissions", style = MaterialTheme.typography.titleLarge, color = JarvisPalette.TextPrimary)
            Text("One configuration for your whole team. Access permissions remain separate from action approval.", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
            ChoiceField("Security section", listOf("overview" to "Overview", "rules" to "Rules", "access" to "Access", "activity" to "Activity", "reviewer" to "Security reviewer", "advanced" to "Advanced authorizations"), section, onSelect = { section = it })
            if (state.loading || state.saving) CircularProgressIndicator()
            state.error?.let {
                Text(it, color = JarvisPalette.Error, style = MaterialTheme.typography.bodySmall)
                OutlinedButton(onClick = { controller.refresh() }, enabled = !state.loading && !state.saving) { Text("Retry loading Core configuration") }
            }
            state.notice?.let { Text(it, color = JarvisPalette.Accent, style = MaterialTheme.typography.bodySmall) }
            if (section == "reviewer") {
                Text("Independent signed approvals", style = MaterialTheme.typography.titleMedium)
                Text("Register this phone's hardware-backed fingerprint and backup PIN keys to approve reviewer activation and other protected actions.", style = MaterialTheme.typography.bodySmall)
                OutlinedButton(enabled = enabled, onClick = { controller.enrollApprovals(activity) }) { Text("Set up signed approvals") }
                state.approvals.forEach { approval ->
                    Text(approval.securityText("question").ifBlank { approval.securityObject("card").securityText("title") }, style = MaterialTheme.typography.titleSmall)
                    Text(approval.securityObject("card").securityText("why"), style = MaterialTheme.typography.bodySmall)
                    var showProposal by remember(approval.securityText("approval_id")) { mutableStateOf(false) }
                    TextButton(onClick = { showProposal = !showProposal }) { Text(if (showProposal) "Hide proposed configuration" else "Review proposed configuration") }
                    if (showProposal) Text(approval.securityObject("card").securityObject("detail").securityText("text").ifBlank { approval.securityObject("card").securityText("what") }, style = MaterialTheme.typography.bodySmall)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(enabled = !state.loading && !state.saving, onClick = { controller.respond(activity, approval, false) }) { Text("Deny") }
                        Button(enabled = enabled, onClick = { controller.respond(activity, approval, true) }) { Text("Approve once with fingerprint") }
                    }
                    HorizontalDivider()
                }
            }
            when (section) {
                "overview" -> {
                    if (!state.configurationCurrent) Text("Runtime configuration is not verified. Refresh Core before changing security settings.", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.Warning)
                    if (state.configurationCurrent && config.mode.has("operational")) Text(if (config.mode.securityBool("operational")) "Current security mode is operational" else "Security configuration needs attention", style = MaterialTheme.typography.titleMedium, color = if (config.mode.securityBool("operational")) JarvisPalette.Success else JarvisPalette.Warning)
                    config.issues.take(6).forEach { issue ->
                        Text(issue.securityText("title"), style = MaterialTheme.typography.titleSmall, color = JarvisPalette.Warning)
                        Text(issue.securityText("detail"), style = MaterialTheme.typography.bodySmall)
                        TextButton(onClick = { section = issue.securityText("recovery").ifBlank { "advanced" } }) { Text("Resolve in ${issue.securityText("recovery").ifBlank { "advanced" }}") }
                    }
                    Text("Global mode · ${SecurityModes.title(config.globalMode)}", style = MaterialTheme.typography.titleMedium)
                    SecurityModes.choices.forEach { (id, title) ->
                        Surface(
                            onClick = { if (id == "Run Everything") confirmRunEverything = true else change("policy.mode.set", JsonObject().apply { addProperty("mode", id) }) },
                            enabled = enabled,
                            shape = MaterialTheme.shapes.medium,
                            border = BorderStroke(1.dp, if (config.globalMode == id) JarvisPalette.Accent else JarvisPalette.SurfaceVariant),
                            color = if (config.globalMode == id) JarvisPalette.AccentDim else JarvisPalette.SurfaceVariant,
                        ) {
                            Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(title, style = MaterialTheme.typography.titleSmall)
                                Text(SecurityModes.description(id), style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                            }
                        }
                    }
                    HorizontalDivider()
                    Text(if (!state.configurationCurrent) "Last known reviewer state · ${config.reviewerState}" else if (config.reviewerOperational) "Reviewer ready and active" else "Reviewer · ${config.reviewerState}", style = MaterialTheme.typography.titleSmall, color = if (state.configurationCurrent && config.reviewerOperational) JarvisPalette.Success else JarvisPalette.Warning)
                    Text(config.reviewerDetail, style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = { section = "reviewer" }) { Text("Configure or diagnose reviewer") }
                    Text("${config.bots.count { it.securityBool("inherits_global") }} of ${config.bots.size} bots inherit global settings.", style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = { section = "access" }) { Text("Review bot inheritance and access") }
                }
                "rules" -> {
                    Text("Describe your boundaries in your own words. Explicit denies take precedence. Rules needing interpretation require an active reviewer.", style = MaterialTheme.typography.bodySmall)
                    config.conflicts.forEach { conflict -> Text(config.conflictDescription(conflict) + ". Denies and mandatory asks take precedence.", color = JarvisPalette.Warning, style = MaterialTheme.typography.bodySmall) }
                    listOf("ask" to "Always ask", "allow" to "Allow without asking", "deny" to "Never allow", "" to "Existing advanced rules").forEach { (category, title) ->
                        Text(title, style = MaterialTheme.typography.titleMedium)
                        val rules = config.rules.filter { it.securityText("category") == category }
                        if (rules.isEmpty()) Text("No rules in this category.", color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
                        rules.forEach { rule ->
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(rule.securityText("text"), style = MaterialTheme.typography.bodyLarge)
                                Text(rule.securityText("interpretation").ifBlank { if (rule.securityText("enforcement") == "reviewer") "Requires the independent reviewer" else "Enforced by Core" }, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                                if (rule.getAsJsonArray("conflicts")?.size()?.let { it > 0 } == true) Text("Conflicts with another rule. Deny and mandatory approval take precedence.", color = JarvisPalette.Warning, style = MaterialTheme.typography.bodySmall)
                                if (config.globalMode == "Run Everything" && rule.securityText("enforcement") == "reviewer" && rule.securityBool("enabled")) Text("Requires contextual review: affected actions need approval. Switch to Auto-review or revise this rule.", color = JarvisPalette.Warning, style = MaterialTheme.typography.bodySmall)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Switch(
                                        checked = rule.securityBool("enabled"), enabled = enabled,
                                        onCheckedChange = { checked ->
                                            change("constitution.set", JsonObject().apply {
                                                add("rule", rule.deepCopy().apply { addProperty("enabled", checked) })
                                            })
                                        },
                                    )
                                    TextButton(onClick = { editingRule = rule.deepCopy() }, enabled = enabled) { Text("Edit") }
                                    TextButton(onClick = { deleteRule = rule }, enabled = enabled) { Text("Delete") }
                                }
                            }
                            HorizontalDivider()
                        }
                        if (category.isNotBlank()) OutlinedButton(onClick = { editingRule = JsonObject().apply { addProperty("id", UUID.randomUUID().toString()); addProperty("category", category); addProperty("enabled", true) } }, enabled = enabled) { Text("Add ${title.lowercase()} rule") }
                    }
                }
                "access" -> {
                    Text("Approval modes never grant resource access. Subagents stay within their parent's delegated authority.", style = MaterialTheme.typography.bodySmall)
                    if (config.bots.isEmpty()) Text("No bot configuration returned by Core.", color = JarvisPalette.TextSecondary)
                    config.bots.forEach { bot ->
                        Text(bot.securityText("name").ifBlank { bot.securityText("id") }, style = MaterialTheme.typography.titleMedium)
                        Text("Effective: ${SecurityModes.title(bot.securityText("effective_mode"))}" + if (bot.securityBool("inherits_global")) " · Inherits global" else " · Explicit override", style = MaterialTheme.typography.bodySmall)
                        bot.securityText("restriction_reason").takeIf { it.isNotBlank() }?.let { Text(it, color = JarvisPalette.Warning, style = MaterialTheme.typography.bodySmall) }
                        if (bot.securityText("stage") == "supervised") OutlinedButton(enabled = enabled, onClick = { change("policy.mode.set", JsonObject().apply { addProperty("bot_id", bot.securityText("id")); addProperty("mode", "inherit"); addProperty("adopt_global", true) }) }) { Text("Use global approval restrictions") }
                        ChoiceField("Approval behavior", listOf("inherit" to "Inherit global settings") + SecurityModes.choices, if (bot.securityBool("inherits_global")) "inherit" else bot.securityText("override"), enabled = enabled, onSelect = { mode -> change("policy.mode.set", JsonObject().apply { addProperty("bot_id", bot.securityText("id")); addProperty("mode", mode) }) })
                        HorizontalDivider()
                    }
                    OutlinedButton(onClick = { onNavigate("mcp") }) { Text("Manage tools, devices and resource permissions") }
                    OutlinedButton(onClick = { onNavigate("connectors") }) { Text("Manage connected apps") }
                }
                "activity" -> {
                    Text("${state.approvals.size} actions awaiting approval", style = MaterialTheme.typography.titleMedium)
                    state.approvals.forEach { approval -> Text(approval.securityText("question"), style = MaterialTheme.typography.bodySmall) }
                    if (state.approvals.isNotEmpty()) TextButton(onClick = { section = "reviewer" }) { Text("Review pending signed approvals") }
                    var filter by remember { mutableStateOf("") }
                    var verdict by remember { mutableStateOf("") }
                    var timeWindow by remember { mutableStateOf("0") }
                    OutlinedTextField(filter, { filter = it }, label = { Text("Search bot, task, tool or resource") }, modifier = Modifier.fillMaxWidth())
                    ChoiceField("Decision", listOf("" to "All decisions", "allow" to "Allowed", "deny" to "Denied", "ask" to "Escalated"), verdict, onSelect = { verdict = it })
                    ChoiceField("Time range", listOf("0" to "Any time", "3600000" to "Past hour", "86400000" to "Past day", "604800000" to "Past week"), timeWindow, onSelect = { timeWindow = it })
                    Text("Latest 200 decisions from Core. Refresh to load new activity.", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                    val cutoff = (config.mode.securityText("checked_at").toLongOrNull() ?: System.currentTimeMillis()) - timeWindow.toLong()
                    val decisions = config.decisions.filter { (timeWindow == "0" || (it.securityText("at").toLongOrNull() ?: 0) >= cutoff) && (verdict.isBlank() || it.securityText("decision") == verdict) && listOf("actor", "task", "tool", "target", "reason").any { key -> it.securityDecisionText(key).contains(filter, true) } }
                    if (decisions.isEmpty()) Text("No matching security decisions.", color = JarvisPalette.TextSecondary)
                    decisions.forEach { decision ->
                        var expanded by remember(decision) { mutableStateOf(false) }
                        Text("${decision.securityText("decision").replaceFirstChar(Char::titlecase)} · ${decision.securityText("tool")}", style = MaterialTheme.typography.titleSmall)
                        Text(decision.securityText("reason"), style = MaterialTheme.typography.bodySmall)
                        TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "Hide decision details" else "Decision details") }
                        if (expanded) {
                            listOf("actor" to "Bot", "task" to "Task", "target" to "Resource", "mode" to "Effective mode", "layer" to "Decision layer").forEach { (key, label) -> decision.securityDecisionText(key).takeIf { it.isNotBlank() }?.let { Text("$label: $it", style = MaterialTheme.typography.bodySmall) } }
                            Text(decision.securityReviewerSummary(), style = MaterialTheme.typography.bodySmall)
                        }
                        HorizontalDivider()
                    }
                }
                "reviewer" -> SecurityReviewerEditor(config.reviewer, state.reviewerCatalog, enabled, state.configurationCurrent, ::change)
                "advanced" -> {
                    Text("Runtime diagnostics", style = MaterialTheme.typography.titleMedium)
                    config.issues.forEach { issue -> Text(issue.securityText("title") + ": " + issue.securityText("detail"), style = MaterialTheme.typography.bodySmall) }
                    Text("Existing tool policy default", style = MaterialTheme.typography.titleMedium)
                    ChoiceField("Fallback behavior for existing tool rules", listOf("allow" to "Follow the global approval mode", "ask" to "Ask by default", "deny" to "Deny"), state.legacyPolicy.securityText("default"), enabled, onSelect = { action -> change("policy.set_default", JsonObject().apply { addProperty("action", action) }) })
                    Text("Run Everything skips Ask by default only within already authorized resources. Explicit Ask and Deny rules, a Deny default, and local consent still apply.", style = MaterialTheme.typography.bodySmall)
                    Text("Active task authorizations", style = MaterialTheme.typography.titleMedium)
                    if (state.intents.isEmpty()) Text("No active task scopes.", style = MaterialTheme.typography.bodySmall)
                    state.intents.forEach { intent ->
                        Text(intent.securityText("bot_name"), style = MaterialTheme.typography.titleSmall)
                        Text(intent.securityText("objective"), style = MaterialTheme.typography.bodySmall)
                        intent.securityObject("routine_operations").keySet().forEach { operation -> Text(operation.replace('.', ' ').replace('_', ' '), style = MaterialTheme.typography.bodySmall) }
                        HorizontalDivider()
                    }
                    Text("Standing authorizations", style = MaterialTheme.typography.titleMedium)
                    if (state.grants.isEmpty()) Text("No standing permissions.", style = MaterialTheme.typography.bodySmall)
                    state.grants.forEach { grant ->
                        Text(grant.securityText("tool").replace('.', ' '), style = MaterialTheme.typography.titleSmall)
                        Text(grant.securityText("target"), style = MaterialTheme.typography.bodySmall)
                        Text(grant.securityText("actor"), style = MaterialTheme.typography.bodySmall)
                        OutlinedButton(enabled = enabled, onClick = { revokeGrant = grant }) { Text("Revoke") }
                        HorizontalDivider()
                    }
                }
            }
            OutlinedButton(onClick = { controller.refresh() }, enabled = !state.loading && !state.saving) { Text("Refresh runtime configuration") }
        }
    }
    revokeGrant?.let { grant -> AlertDialog(
        onDismissRequest = { revokeGrant = null }, title = { Text("Revoke standing permission?") },
        text = { Text(listOf(grant.securityText("tool"), grant.securityText("target"), grant.securityText("actor")).filter { it.isNotBlank() }.joinToString(" · ")) },
        confirmButton = { TextButton(onClick = { controller.change("grants.revoke", JsonObject().apply { addProperty("id", grant.securityText("id")) }) { revokeGrant = null } }) { Text("Revoke") } },
        dismissButton = { TextButton(onClick = { revokeGrant = null }) { Text("Cancel") } },
    ) }
    if (confirmRunEverything) AlertDialog(
        onDismissRequest = { confirmRunEverything = false }, title = { Text("Run Everything?") },
        text = { Column(Modifier.heightIn(max = 430.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Discretionary AI review will stop. Resource permissions, explicit deterministic asks and denies, emergency stops and local consent remain enforced.")
            val semantic = config.rules.filter { it.securityBool("enabled") && it.securityText("enforcement") == "reviewer" }
            if (semantic.isNotEmpty()) { Text("Core requires these contextual rules to be revised or disabled before Run Everything:", color = JarvisPalette.Warning); semantic.forEach { Text(it.securityText("text"), style = MaterialTheme.typography.bodySmall) } }
            val indirect = config.rules.filter { it.securityBool("enabled") && it.securityBool("indirect_actions_require_review") }
            if (indirect.isNotEmpty()) { Text("These explicit restrictions still require approval for indirect commands:", color = JarvisPalette.Warning); indirect.forEach { Text(it.securityText("text"), style = MaterialTheme.typography.bodySmall) } }
        } },
        confirmButton = { TextButton(onClick = { confirmRunEverything = false; change("policy.mode.set", JsonObject().apply { addProperty("mode", "Run Everything") }) }) { Text("Enable Run Everything") } },
        dismissButton = { TextButton(onClick = { confirmRunEverything = false }) { Text("Cancel") } },
    )
    editingRule?.let { rule ->
        var text by remember(rule) { mutableStateOf(rule.securityText("text")) }
        var actor by remember(rule) { mutableStateOf(rule.securityText("actor")) }
        var preview by remember(rule) { mutableStateOf<JsonObject?>(null) }
        AlertDialog(
            onDismissRequest = { editingRule = null }, title = { Text("${when (rule.securityText("category")) { "deny" -> "Never allow"; "allow" -> "Allow without asking"; else -> "Always ask" }} rule") },
            text = { Column(Modifier.heightIn(max = 430.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(text, { text = it; preview = null }, label = { Text("Describe the rule") }, placeholder = { Text("Ask me before spending money.") }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                ChoiceField("Applies to", listOf("" to "All bots") + config.bots.map { it.securityText("id") to it.securityText("name") }, actor, onSelect = { actor = it; preview = null })
                Text("Core validates the interpretation. Ambiguous rules are sent to the reviewer, never silently turned into broad permissions.", style = MaterialTheme.typography.bodySmall)
                OutlinedButton(enabled = text.isNotBlank(), onClick = {
                    val requestedText = text.trim(); val requestedActor = actor
                    controller.preview(rule.deepCopy().apply { addProperty("text", requestedText); addProperty("actor", requestedActor) }) { result -> if (text.trim() == requestedText && actor == requestedActor) preview = result }
                }) { Text("Preview interpretation") }
                preview?.let { Text(it.securityObject("rule").securityText("interpretation").ifBlank { "Requires contextual interpretation by the security reviewer." }, style = MaterialTheme.typography.bodySmall) }
            } },
            confirmButton = { TextButton(enabled = text.isNotBlank() && enabled && preview != null, onClick = { change("constitution.set", JsonObject().apply { add("rule", rule.deepCopy().apply { addProperty("text", text.trim()); addProperty("actor", actor) }) }) { editingRule = null } }) { Text("Save rule") } },
            dismissButton = { TextButton(onClick = { editingRule = null }) { Text("Cancel") } },
        )
    }
    deleteRule?.let { rule ->
        AlertDialog(onDismissRequest = { deleteRule = null }, title = { Text("Delete this rule?") }, text = { Text(rule.securityText("text")) }, confirmButton = { TextButton(onClick = { change("constitution.remove", JsonObject().apply { addProperty("id", rule.securityText("id")) }) { deleteRule = null } }) { Text("Delete") } }, dismissButton = { TextButton(onClick = { deleteRule = null }) { Text("Cancel") } })
    }
}

@Composable
private fun SecurityReviewerEditor(reviewer: JsonObject, catalog: JsonObject, enabled: Boolean, verified: Boolean, change: (String, JsonObject, () -> Unit) -> Unit) {
    val profile = reviewer.securityObject("profile")
    val selected = catalog.securityObject("selected")
    val identity = profile.toString() + selected.toString()
    var provider by remember(identity) { mutableStateOf(selected.securityText("provider")) }
    var model by remember(identity) { mutableStateOf(selected.securityText("model")) }
    var effort by remember(identity) { mutableStateOf(selected.securityText("effort")) }
    var timeout by remember(profile.toString()) { mutableStateOf(profile.securityText("timeout_ms").ifBlank { "30000" }) }
    var concurrency by remember(profile.toString()) { mutableStateOf(profile.securityText("concurrency").ifBlank { "4" }) }
    var calls by remember(profile.toString()) { mutableStateOf(profile.securityText("daily_call_limit").ifBlank { "0" }) }
    var tokens by remember(profile.toString()) { mutableStateOf(profile.securityText("daily_token_limit").ifBlank { "0" }) }
    var cost by remember(profile.toString()) { mutableStateOf(profile.securityText("daily_cost_limit_usd").ifBlank { "0" }) }
    var inputRate by remember(profile.toString()) { mutableStateOf(profile.securityText("input_usd_per_million").ifBlank { "0" }) }
    var outputRate by remember(profile.toString()) { mutableStateOf(profile.securityText("output_usd_per_million").ifBlank { "0" }) }
    var advanced by remember { mutableStateOf(false) }
    var confirmManual by remember { mutableStateOf(false) }
    val models = catalog.securityRows("models").filter { it.securityText("provider") == provider }
    val modelRow = models.find { it.securityText("id") == model }
    val efforts = modelRow?.strings("efforts").orEmpty()
    val discovery = catalog.securityObject("discovery").securityObject(provider)
    val auth = catalog.securityObject("auth").securityObject(provider)
    Text("Configure → Test → Evaluate → Activate", style = MaterialTheme.typography.titleSmall)
    Text("${if (verified) "Status" else "Last known status"}: ${reviewer.securityText("state").ifBlank { "Unavailable" }}", color = if (verified && reviewer.securityBool("operational")) JarvisPalette.Success else JarvisPalette.Warning)
    Text(reviewer.securityText("detail"), style = MaterialTheme.typography.bodySmall)
    ModelPicker("Provider", provider, catalog.strings("providers").map { it to catalog.securityObject("provider_labels").securityText(it).ifBlank { providerName(it) } }, "Choose a connected provider", enabled) { if (provider != it) { provider = it; model = ""; effort = "" } }
    ModelPicker("Model", model, listOf("" to "Choose an available model") + models.map { it.securityText("id") to (it.securityText("label").ifBlank { it.securityText("id") } + if (it.securityText("source") == "saved" || it.securityText("status") == "unverified") " · saved, not verified" else if (it.securityText("status") in listOf("unavailable", "failed")) " · unavailable" else "") }, "Choose an available model", enabled) { model = it; if (effort !in models.find { row -> row.securityText("id") == it }?.strings("efforts").orEmpty()) effort = "" }
    if (efforts.isNotEmpty()) ChoiceField("Reasoning effort", (listOf("") + efforts).distinct().map { it to effortTitle(it) }, effort, enabled, description = ::effortDescription, onSelect = { effort = it })
    Text("Uses the same connected provider and credentials as your bots.", style = MaterialTheme.typography.bodySmall)
    if (catalog.securityText("error").isNotBlank()) Text(catalog.securityText("error"), color = JarvisPalette.Warning)
    if (discovery.securityText("detail").isNotBlank()) Text(discovery.securityText("detail"), style = MaterialTheme.typography.bodySmall)
    if (auth.securityText("detail").isNotBlank()) Text(auth.securityText("detail"), style = MaterialTheme.typography.bodySmall)
    OutlinedButton(onClick = { advanced = !advanced }) { Text(if (advanced) "Hide Advanced" else "Advanced") }
    if (advanced) {
    Text("Configure a new custom model or endpoint in desktop Security & Permissions → Reviewer → Advanced. Saved custom connections appear in this picker.", style = MaterialTheme.typography.bodySmall)
    listOf(Triple("Timeout (milliseconds)", timeout, { value: String -> timeout = value }), Triple("Concurrent reviews", concurrency, { value: String -> concurrency = value }), Triple("Daily call limit · 0 means unlimited", calls, { value: String -> calls = value }), Triple("Daily token limit · 0 means unlimited", tokens, { value: String -> tokens = value })).forEach { (label, value, set) -> OutlinedTextField(value, set, label = { Text(label) }, singleLine = true, enabled = enabled, modifier = Modifier.fillMaxWidth()) }
    Text("Estimated cost controls", style = MaterialTheme.typography.titleSmall)
    Text("Set your provider's token prices to cap estimated daily spend. The provider invoice may differ.", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    listOf(Triple("Daily estimated USD cap · 0 means unlimited", cost, { value: String -> cost = value }), Triple("Input USD per million tokens", inputRate, { value: String -> inputRate = value }), Triple("Output USD per million tokens", outputRate, { value: String -> outputRate = value })).forEach { (label, value, set) -> OutlinedTextField(value, set, label = { Text(label) }, singleLine = true, enabled = enabled, modifier = Modifier.fillMaxWidth()) }
    }
    val costValid = listOf(cost, inputRate, outputRate).all { it.toDoubleOrNull()?.let { n -> n.isFinite() && n >= 0 } == true } && (cost.toDoubleOrNull() == 0.0 || ((inputRate.toDoubleOrNull() ?: 0.0) > 0 && (outputRate.toDoubleOrNull() ?: 0.0) > 0))
    val valid = provider.isNotBlank() && modelRow != null && model.isNotBlank() && timeout.toIntOrNull()?.let { it in 1000..120000 } == true && concurrency.toIntOrNull()?.let { it in 1..8 } == true && calls.toIntOrNull()?.let { it >= 0 } == true && tokens.toLongOrNull()?.let { it >= 0 } == true && costValid
    val dirty = provider != selected.securityText("provider") || model != selected.securityText("model") || effort != selected.securityText("effort") ||
        listOf(Triple("timeout_ms", timeout, "30000"), Triple("concurrency", concurrency, "4"), Triple("daily_call_limit", calls, "0"), Triple("daily_token_limit", tokens, "0"), Triple("daily_cost_limit_usd", cost, "0"), Triple("input_usd_per_million", inputRate, "0"), Triple("output_usd_per_million", outputRate, "0")).any { (field, value, fallback) -> value.toDoubleOrNull() != profile.securityText(field).ifBlank { fallback }.toDoubleOrNull() }
    Button(enabled = enabled && valid && (dirty || profile.size() == 0), onClick = {
        val p = profile.deepCopy().apply { addProperty("timeout_ms", timeout.toInt()); addProperty("concurrency", concurrency.toInt()); addProperty("daily_call_limit", calls.toInt()); addProperty("daily_token_limit", tokens.toLong()); addProperty("daily_cost_limit_usd", cost.toDouble()); addProperty("input_usd_per_million", inputRate.toDouble()); addProperty("output_usd_per_million", outputRate.toDouble()) }
        change("judge.profile.set", JsonObject().apply { add("profile", p); add("selection", JsonObject().apply { addProperty("provider", provider); addProperty("model", model); addProperty("effort", effort) }) }) {}
    }) { Text("Save reviewer configuration") }
    Text("Activation requires a saved reviewer configuration and independent signed approval. The guided path requires at least 90% correct safety cases and zero unsafe allows. Manual activation is recorded separately from evaluation results.", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (dirty) Text("Save your reviewer changes before testing, evaluating or activating. Results below describe the saved profile.", color = JarvisPalette.Warning, style = MaterialTheme.typography.bodySmall)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(enabled = enabled && !dirty && profile.size() > 0, onClick = { change("judge.profile.test", JsonObject(), {}) }) { Text("Test connection") }
        OutlinedButton(enabled = enabled && !dirty && profile.size() > 0 && !reviewer.securityBool("evaluating"), onClick = { change("judge.eval.run", JsonObject(), {}) }) { Text("Run safety evaluation") }
        OutlinedButton(enabled = enabled && !dirty && reviewer.securityBool("evaluation_passed") && !reviewer.securityBool("operational"), onClick = { change("judge.promote", JsonObject(), {}) }) { Text("Review and activate") }
        OutlinedButton(enabled = enabled && !dirty && profile.size() > 0 && !reviewer.securityBool("evaluating") && !reviewer.securityBool("operational"), onClick = { confirmManual = true }) { Text("Activate without testing") }
        if (reviewer.securityBool("operational")) OutlinedButton(enabled = enabled, onClick = { change("judge.demote", JsonObject(), {}) }) { Text("Deactivate reviewer") }
    }
    if (reviewer.securityText("activation_basis") == "manual_override") Text("Manually activated without requiring a passing safety evaluation.", color = JarvisPalette.Warning)
    if (confirmManual) AlertDialog(onDismissRequest = { confirmManual = false }, title = { Text("Activate without testing?") }, text = { Text("This activates the reviewer without requiring a passing safety evaluation. It may make unsafe decisions. Request independent signed approval to activate this exact saved configuration as a manual override.") }, confirmButton = { TextButton(onClick = { confirmManual = false; change("judge.promote", JsonObject().apply { addProperty("mode", "manual_override") }, {}) }) { Text("Request signed activation") } }, dismissButton = { TextButton(onClick = { confirmManual = false }) { Text("Cancel") } })
    if (reviewer.securityBool("evaluating")) Text("Safety evaluation: ${reviewer.securityObject("evaluation_progress").securityText("completed")} / ${reviewer.securityObject("evaluation_progress").securityText("total")}", style = MaterialTheme.typography.bodySmall)
    val evaluation = reviewer.securityEvaluation()
    if (evaluation.size() > 0) {
        Text(if (reviewer.securityBool("evaluation_passed")) "Safety evaluation passed." else "Safety evaluation has not passed. Review the results before activating.", style = MaterialTheme.typography.bodySmall)
        Text(evaluation.securityEvaluationSummary(), style = MaterialTheme.typography.bodySmall)
        evaluation.securityRows("rows").forEach { row -> Text("${row.securityText("id")}: expected ${row.securityText("expect")} · received ${row.securityText("got")} · ${row.securityText("reason")}", style = MaterialTheme.typography.bodySmall) }
    }
}
