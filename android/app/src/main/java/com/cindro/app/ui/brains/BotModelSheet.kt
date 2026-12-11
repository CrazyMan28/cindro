package com.cindro.app.ui.brains

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.design.CindroButton
import com.cindro.app.ui.design.CindroButtonVariant
import com.cindro.app.ui.design.CindroSheet
import com.cindro.app.ui.design.Seg
import com.cindro.app.ui.design.SheetSkeleton
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.ChoiceField
import com.cindro.app.ui.theme.effortTitle
import com.cindro.app.ui.theme.effortDescription
import androidx.compose.material3.Switch
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.util.Biometric
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BotModelSheet(repo: JarvisRepository, botId: String, title: String, onDismiss: () -> Unit) {
    var data by remember(botId) { mutableStateOf<ModelOverview?>(null) }
    var error by remember(botId) { mutableStateOf<String?>(null) }
    LaunchedEffect(botId) {
        requestResult { ModelOverview(repo.modelsOverview(refresh = true)) }
            .onSuccess { data = it }
            .onFailure { error = it.message }
        repo.modelEvents.collect { (event, _) ->
            if (event == "profile.changed" || event == "models.changed" || event == "bots.changed")
                requestResult { ModelOverview(repo.modelsOverview()) }.onSuccess { data = it }
        }
    }
    val overview = data
    if (overview != null) {
        ModelProfileSheet(repo, overview, "agent:$botId", title, onDismiss = onDismiss)
    } else {
        CindroSheet(onDismissRequest = onDismiss) {
            val failure = error
            if (failure != null) {
                Text(failure, Modifier.padding(22.dp), color = JarvisPalette.TextPrimary)
            } else {
                SheetSkeleton(Modifier.navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 24.dp))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ModelProfileSheet(
    repo: JarvisRepository,
    overview: ModelOverview,
    key: String,
    title: String,
    onDismiss: () -> Unit,
) {
    val activity = LocalContext.current as? FragmentActivity
    val scope = rememberCoroutineScope()
    val bot = overview.bots.find { it.settings.s("key") == key }
    val saved = overview.profile(key)
    val base = saved ?: bot?.settings?.obj("profile") ?: JsonObject()
    val technical = bot == null
    val security = key == "classifier" || key == "escalation"
    var provider by remember(key) { mutableStateOf(base.s("provider").ifBlank { bot?.settings?.s("provider").orEmpty() }) }
    var model by remember(key) { mutableStateOf(if (base.has("model")) base.s("model") else bot?.settings?.s("model").orEmpty()) }
    var effort by remember(key) { mutableStateOf(base.s("effort")) }
    var chatOnly by remember(key) { mutableStateOf(base.flag("chat_only") == true) }
    var fallback by remember(key) { mutableStateOf(base.strings("fallback").filter { it != key }) }
    var ctx by remember(key) { mutableStateOf(base.n("ctx_budget")?.takeIf { it > 0 }?.toString().orEmpty()) }
    var concurrency by remember(key) { mutableStateOf(base.n("concurrency")?.takeIf { it > 0 }?.toString().orEmpty()) }
    var executionLimits by remember(key) { mutableStateOf(false) }
    var busy by remember(key) { mutableStateOf(false) }
    var feedback by remember(key) { mutableStateOf("") }
    var failed by remember(key) { mutableStateOf(false) }
    var testTarget by remember(key) { mutableStateOf<Pair<String, String>?>(null) }
    val catalog = overview.catalog(provider)
    val selected = catalog.find { it.s("id") == model }
    val efforts = selected?.strings("efforts") ?: overview.data.obj("efforts").strings(provider)
    val chatRequired = provider in setOf("api:anthropic", "api:gemini") || selected?.flag("tools") == false
    val valid = provider.isNotBlank() && (!chatRequired || chatOnly)
    val availableFallbacks = overview.profiles.filter {
        it.s("role_key") != key && it.s("role_key") !in fallback && it.s("unsupported").isBlank()
    }
    LaunchedEffect(repo) {
        repo.modelEvents.collect { (name, data) ->
            if (name == "profile.test.result" && testTarget == (data.s("provider") to data.s("model"))) {
                failed = data.flag("ok") != true
                feedback = data.s("detail").ifBlank { if (failed) "Provider test failed" else "Provider test passed" }
                testTarget = null
            }
        }
    }
    fun apply(remove: Boolean) {
        scope.launch {
            if (activity == null || !Biometric.authenticate(activity, if (remove) "Reset model profile" else "Save model profile", title)) return@launch
            busy = true
            val next = base.deepCopy().apply {
                addProperty("role_key", key)
                addProperty("provider", provider)
                addProperty("model", model.trim())
                addProperty("effort", effort)
                addProperty("chat_only", chatOnly)
                add("fallback", JsonArray().apply { fallback.forEach { add(it) } })
                addProperty("ctx_budget", ctx.toIntOrNull() ?: 0)
                if (!technical) addProperty("concurrency", concurrency.toIntOrNull() ?: 0)
            }
            requestResult {
                if (remove) repo.rpc("profile.remove", payload("role_key" to key))
                else repo.rpc("profile.set", JsonObject().apply { add("profile", next) })
            }.onSuccess {
                failed = false
                feedback = if (it.s("state") == "needs_approval") "Approve the change with your fingerprint." else "Saved"
                if (remove && it.s("state") != "needs_approval") onDismiss()
            }.onFailure {
                failed = true
                feedback = it.message ?: "Could not save the model"
            }
            busy = false
        }
    }

    CindroSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(13.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                if (bot != null) BotFace(body = bot.bot.body, color = bot.bot.colour, state = bot.bot.faceState, size = 44.dp)
                Column {
                    Text(title, style = MaterialTheme.typography.headlineSmall, color = JarvisPalette.TextPrimary)
                    ModelCopy(when {
                        security -> "Changes require fingerprint approval"
                        technical -> "Role profile"
                        saved != null -> "Bot override"
                        else -> "Inherits ${overview.roleName(bot.settings.s("source"))}"
                    })
                }
            }

            ModelPicker("Provider", provider, overview.providerOptions(provider).map { it to providerName(it) }, "Select a provider") {
                if (provider != it) { provider = it; model = ""; effort = ""; chatOnly = false }
            }
            if (provider.isNotBlank()) {
                val modelOptions = listOf("" to "Provider default") + catalog.map {
                    it.s("id") to it.s("label").ifBlank { modelName(it.s("id")) }
                } + if (model.isNotBlank() && selected == null) listOf(model to "Current custom model") else emptyList()
                ModelPicker("Model", model, modelOptions, "Provider default") {
                    model = it
                    val nextEfforts = catalog.find { row -> row.s("id") == it }?.strings("efforts")
                        ?: overview.data.obj("efforts").strings(provider)
                    if (effort !in nextEfforts) effort = ""
                }
                if ((technical || executionLimits) && provider.startsWith("api:"))
                    OutlinedTextField(model, { model = it }, label = { Text("Custom model ID") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                if (efforts.isNotEmpty())
                    ChoiceField("Reasoning depth", (listOf("") + efforts).distinct().map { it to effortTitle(it) },
                        effort, description = ::effortDescription) { effort = it }
                if (chatRequired || chatOnly)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        ModelCopy("Allow conversation without tool access")
                        Switch(chatOnly, { chatOnly = it })
                    }
                else if (selected != null)
                    ModelCopy(if (selected.flag("vision") == true) "Tools and image input supported" else "Tools supported")
                if (!security) {
                    fallback.forEachIndexed { index, item ->
                        val entry = overview.profile(item)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "${index + 1}. " + (entry?.let { "${providerName(it.s("provider"))} · ${modelName(it.s("model"))}" }
                                    ?: "${overview.roleName(item)} · missing profile"),
                                color = JarvisPalette.TextPrimary, modifier = Modifier.weight(1f),
                            )
                            CindroButton(
                                "Remove",
                                onClick = { fallback = fallback.filterIndexed { i, _ -> i != index } },
                                variant = CindroButtonVariant.Ghost,
                                small = true,
                            )
                        }
                    }
                    ModelPicker(
                        "Fallback provider and model", "", availableFallbacks.map {
                            it.s("role_key") to "${providerName(it.s("provider"))} · ${modelName(it.s("model"))} · ${overview.roleName(it.s("role_key"))}"
                        }, if (fallback.isEmpty()) "No fallback" else "Add another fallback",
                    ) { fallback = fallback + it }
                    ModelCopy("Choose from saved profiles. Set up a dedicated fallback in Advanced.")
                }
                Seg(
                    options = listOf(false to "Basic", true to "Advanced"),
                    value = executionLimits,
                    onPick = { executionLimits = it },
                )
                if (executionLimits) {
                    ModelNumberField("Memory context budget · tokens", ctx) { ctx = it }
                    if (!technical) ModelNumberField("Parallel background turns", concurrency) { concurrency = it }
                }
            }

            val message = feedback.ifBlank { saved?.s("unsupported") ?: bot?.settings?.s("unsupported").orEmpty() }
            if (message.isNotBlank())
                Text(message, color = if (failed || feedback.isBlank()) JarvisPalette.Warning else JarvisPalette.Success)
            CindroButton(
                if (busy) "Saving…" else "Save model",
                onClick = { apply(false) },
                variant = CindroButtonVariant.Pri,
                enabled = valid && !busy,
                fillWidth = true,
            )
            CindroButton("Test connection", enabled = valid && !busy && testTarget == null, fillWidth = true, onClick = {
                scope.launch {
                    testTarget = provider to model
                    feedback = "Testing connection…"
                    failed = false
                    requestResult { repo.rpc("profile.test", payload("provider" to provider, "model" to model)) }
                        .onFailure { failed = true; feedback = it.message.orEmpty(); testTarget = null }
                }
            })
            if (saved != null) CindroButton(
                if (technical) "Reset profile" else "Use inherited model",
                onClick = { apply(true) },
                variant = CindroButtonVariant.Ghost,
                enabled = !busy,
                fillWidth = true,
            )
        }
    }
}

@Composable
internal fun ModelPicker(
    label: String,
    value: String,
    options: List<Pair<String, String>>,
    placeholder: String,
    enabled: Boolean = true,
    onPick: (String) -> Unit,
) {
    ChoiceField(label, options, value, enabled = enabled, searchable = label == "Model" || options.size > 8, placeholder = placeholder, onSelect = onPick)
}

@Composable
internal fun ModelNumberField(label: String, input: String, onChange: (String) -> Unit) {
    OutlinedTextField(input, { if (it.isEmpty() || it.toIntOrNull()?.let { n -> n >= 0 } == true) onChange(it) },
        label = { Text(label) }, singleLine = true, modifier = Modifier.fillMaxWidth())
}
