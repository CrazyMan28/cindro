package com.cindro.app.ui.shell

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.DeviceClient
import com.cindro.app.protocol.Bot
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.face.BotAppearancePicker
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.face.ColorChoices
import com.cindro.app.ui.theme.InterfaceAppearance
import com.cindro.app.ui.theme.appearanceScheme
import com.cindro.app.ui.theme.isDark
import com.cindro.app.ui.util.Biometric
import androidx.compose.ui.platform.LocalContext
import androidx.fragment.app.FragmentActivity
import com.google.gson.JsonObject
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * M4 / E19.06: Grok-style Settings on the phone — the same list as the
 * desktop SettingsShell: one black list of plain rows; each row opens a
 * focused panel. Appearance (Detail level, start-up, motion — ui.prefs, synced)
 * and Bot Studio (bots.identity.set) are native panels; the rest open the
 * existing screens; "Server & connection" is the old Settings screen.
 */
data class SettingsRow(val route: String, val title: String, val desc: String)

val SETTINGS_ROWS = listOf(
    SettingsRow("set_appearance", "Appearance", "Simple or detailed, motion, start-up"),
    SettingsRow("set_botstudio", "Bot Studio", "Looks and personalities"),
    SettingsRow("set_desktop_budget", "Bot desktops", "CPU, memory and active desktop cap"),
    SettingsRow("set_auto_mode", "Security & Permissions", "Approval modes, rules, access and security reviewer"),
    SettingsRow("executive_setup", "Executive setup", "Continue your setup conversation"),
    SettingsRow("brains", "Models", "Choose how your bots think"),
    SettingsRow("connectors", "Connect accounts", "Manage Google, GitHub and connected services"),
    SettingsRow("phone", "Phone tools", "What the phone lets bots do"),
    SettingsRow("files", "Files", "Bot folders on cindro-core"),
    SettingsRow("memory", "Memory", "What your bots remember"),
    SettingsRow("set_notes", "Shared notes", "Facts every agent reads first"),
    SettingsRow("skills", "Skill Studio", "Shared with Claude Code"),
    SettingsRow("mcp", "Tools & MCP", "One gateway for every bot"),
    SettingsRow("plugins", "Plugins", "Add-ons for your bots"),
    SettingsRow("proactive", "Modes & briefings", "School, Competition, Family… and check-ins"),
    SettingsRow("queue", "Queue", "Work waiting to run"),
    SettingsRow("sessions", "Conversation archive", "Past transcripts and history deletion"),
    SettingsRow("agents", "Worker templates", "Manage and dispatch task workers"),
    SettingsRow("canvas", "Canvas & widgets", "View and manage interactive cards"),
    SettingsRow("phone_permissions", "Phone permissions", "Manage phone access"),
    SettingsRow("computer", "Computer", "Watch or take over a bot's desktop"),
    SettingsRow("settings", "Server & connection", "Pairing, voice, security, the cindro-core link"),
)

@Composable
fun SettingsList(onOpen: (String) -> Unit) {
    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PhoneHead("Settings")
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp)) {
            SETTINGS_ROWS.forEach { r ->
                Row(
                    Modifier.fillMaxWidth().clickable { onOpen(r.route) }.padding(horizontal = 12.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.size(30.dp).background(JarvisPalette.Surface, RoundedCornerShape(9.dp))
                        .border(1.dp, JarvisPalette.Outline, RoundedCornerShape(9.dp)), contentAlignment = Alignment.Center) {
                        Text(r.title.take(1), color = JarvisPalette.TextSecondary, fontSize = 13.sp)
                    }
                    Column(Modifier.weight(1f)) {
                        Text(r.title, color = JarvisPalette.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Text(r.desc, color = JarvisPalette.TextFaint, fontSize = 12.sp)
                    }
                    Text("›", color = JarvisPalette.TextFaint)
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun PanelHead(title: String, desc: String, onBack: () -> Unit) {
    Row(Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("‹", color = JarvisPalette.TextPrimary, fontSize = 26.sp, modifier = Modifier.clickable { onBack() }.padding(horizontal = 8.dp))
        Column {
            Text(title, color = JarvisPalette.TextPrimary, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
            Text(desc, color = JarvisPalette.TextSecondary, fontSize = 12.sp)
        }
    }
}

/** The prototype .opt row: title + description on the left, the control on the right. */
@Composable
private fun Opt(title: String, desc: String, control: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, color = JarvisPalette.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
            Text(desc, color = JarvisPalette.TextFaint, fontSize = 12.sp, lineHeight = 16.sp)
        }
        control()
    }
    Box(Modifier.fillMaxWidth().height(1.dp).background(JarvisPalette.Outline))
}

@Composable
private fun Seg(options: List<Pair<String, String>>, value: String, onPick: (String) -> Unit) {
    Row(Modifier.background(JarvisPalette.Surface, RoundedCornerShape(99.dp)).padding(3.dp)) {
        options.forEach { (k, l) ->
            val bg by animateColorAsState(if (value == k) JarvisPalette.Accent else Color.Transparent, label = "seg")
            Text(l, color = if (value == k) JarvisPalette.OnAccent else JarvisPalette.TextSecondary, fontSize = 12.sp,
                modifier = Modifier.background(bg, RoundedCornerShape(99.dp)).clickable { onPick(k) }.padding(horizontal = 12.dp, vertical = 6.dp))
        }
    }
}

/** Appearance preferences stay in draft until Apply so the preview can be explored safely. */
@Composable
fun AppearancePanel(repo: JarvisRepository, onBack: () -> Unit) {
    val prefs by repo.uiPrefs.collectAsState()
    val saved = remember(prefs) { InterfaceAppearance.from(prefs) }
    var draft by remember(saved) { mutableStateOf(saved) }
    var saving by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    fun set(k: String, v: Any) = scope.launch {
        repo.setUiPrefs(JsonObject().apply {
            if (v is Boolean) addProperty(k, v) else addProperty(k, v.toString())
        })
    }
    val p = prefs ?: JsonObject()
    val preview = appearanceScheme(draft.isDark(), draft.accent)
    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PanelHead("Appearance", "Preview and personalize Cindro", onBack)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            MaterialTheme(colorScheme = preview) {
                Surface(Modifier.fillMaxWidth(), color = preview.surface, shape = RoundedCornerShape(16.dp)) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(draft.messageGap.dp)) {
                        Text("Chat preview", style = MaterialTheme.typography.labelLarge, color = preview.onSurfaceVariant)
                        Surface(color = preview.surfaceContainerHigh, shape = RoundedCornerShape(12.dp)) {
                            Text(
                                "Your day is ready to explore",
                                modifier = Modifier.padding(12.dp),
                                color = preview.onSurface,
                                fontSize = (16f * draft.chatScale / 100).sp,
                            )
                        }
                        Text("Your accent color highlights actions", color = preview.primary, style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
            Opt("Theme", "Use the device theme or choose a look.") {
                Seg(listOf("dark" to "Dark", "light" to "Light", "system" to "System"), draft.theme) { draft = draft.copy(theme = it) }
            }
            Opt("Presets", "Start with a coordinated look.") {
                Seg(listOf("night" to "Night", "studio" to "Studio", "day" to "Daybreak"), "") {
                    draft = when (it) {
                        "studio" -> draft.copy(theme = "dark", accent = "#8ab4f8")
                        "day" -> draft.copy(theme = "light", accent = "#4f618e")
                        else -> draft.copy(theme = "dark", accent = "")
                    }
                }
            }
            ColorChoices("Accent color", draft.accent, { draft = draft.copy(accent = it) }, allowDefault = true)
            Opt("Spacing", "Set the space inside cards and between messages.") {
                Seg(listOf("compact" to "Compact", "comfortable" to "Comfortable", "spacious" to "Spacious"), draft.density) {
                    draft = draft.copy(density = it)
                }
            }
            Opt("Chat text size", "${draft.chatScale}%") {
                Slider(draft.chatScale.toFloat(), { draft = draft.copy(chatScale = it.roundToInt()) }, valueRange = 85f..140f)
            }
            Opt("Animation intensity", "${draft.animationIntensity}%") {
                Slider(draft.animationIntensity.toFloat(), { draft = draft.copy(animationIntensity = it.roundToInt()) },
                    enabled = !draft.reducedMotion, valueRange = 50f..100f)
            }
            Opt("Reduced motion", "Keep changes of status and remove decorative movement.") {
                Switch(draft.reducedMotion, { draft = draft.copy(reducedMotion = it) })
            }
            Opt("Ambient color", "Add a subtle accent behind the chat header.") {
                Switch(draft.ambient, { draft = draft.copy(ambient = it) })
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = {
                    scope.launch {
                        saving = true
                        message = ""
                        try {
                            val appearance = draft
                            repo.setUiPrefs(appearance.changedFrom(saved))
                            if (InterfaceAppearance.from(repo.uiPrefs.value) != appearance) message = "Could not save appearance."
                        } finally { saving = false }
                    }
                }, enabled = draft != saved && !saving) { Text(if (saving) "Saving…" else "Apply appearance") }
                TextButton(onClick = { draft = saved }, enabled = draft != saved && !saving) { Text("Reset preview") }
            }
            if (message.isNotEmpty()) Text(message, color = MaterialTheme.colorScheme.error)
            Opt("Conversation detail", "Detailed adds tool and policy details. Approvals and failures always show.") {
                Seg(listOf("simple" to "Simple", "detailed" to "Detailed"), p.get("detail")?.asString ?: "simple") { set("detail", it) }
            }
            Opt("Start-up animation", "See your bots check in when the app opens.") {
                Switch(p.get("boot")?.asBoolean != false, { set("boot", it) })
            }
            Spacer(Modifier.height(8.dp))
        }
    }
}

/** Customize a bot with the same preview, colors and shapes used in setup. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BotStudioPanel(repo: JarvisRepository, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    val activity = LocalContext.current as? FragmentActivity
    var bots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    var selected by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    suspend fun refresh() {
        bots = repo.listBots(false).filter { it.kind != "worker" }
        if (bots.none { it.id == selected }) selected = bots.firstOrNull()?.id.orEmpty()
    }
    LaunchedEffect(Unit) {
        try { refresh() }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { error = "Bot Studio is unavailable while disconnected." }
        repo.modelEvents.collect { (event, _) ->
            if (event == "bots.changed" && !saving) {
                try { refresh() }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { error = "Could not refresh your bots." }
            }
        }
    }
    val bot = bots.firstOrNull { it.id == selected }
    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PanelHead("Bot Studio", "Looks and personalities", onBack)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 13.sp) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                bots.forEach { b ->
                    Box(
                        Modifier.size(56.dp)
                            .background(if (b.id == selected) JarvisPalette.SurfaceVariant else Color.Transparent, RoundedCornerShape(14.dp))
                            .clickable(enabled = !saving, onClickLabel = "Edit ${b.name}") { selected = b.id },
                        contentAlignment = Alignment.Center,
                    ) { BotFace(body = b.body, color = b.colour, size = 40.dp, still = true, name = b.name) }
                }
            }
            if (bot != null) {
                var draft by remember(bot) { mutableStateOf(bot) }
                OutlinedTextField(
                    draft.name, { draft = draft.copy(name = it.take(40)) }, label = { Text("Bot name") },
                    modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !saving,
                )
                BotAppearancePicker(draft.body, draft.colour, draft.personality, name = draft.name, onChange = { key, value ->
                    draft = when (key) {
                        "body" -> draft.copy(body = value)
                        "colour" -> draft.copy(colour = value)
                        else -> draft.copy(personality = value)
                    }
                })
                Button(
                    onClick = {
                        scope.launch {
                            saving = true
                            error = null
                            try {
                                val changes = draft
                                if (activity == null || !Biometric.authenticate(activity, "Save bot appearance", "Confirm changes to ${bot.name}.")) return@launch
                                repo.rpc("bots.identity.set", JsonObject().apply {
                                    addProperty("id", bot.id)
                                    add("identity", JsonObject().apply {
                                        if (changes.name != bot.name) addProperty("name", changes.name.trim())
                                        if (changes.body != bot.body) addProperty("body", changes.body)
                                        if (changes.colour != bot.colour) addProperty("colour", changes.colour)
                                        if (changes.personality != bot.personality) addProperty("personality", changes.personality)
                                    })
                                })
                                refresh()
                            } catch (e: CancellationException) { throw e }
                            catch (e: Exception) { error = e.message ?: "Could not save this bot." }
                            finally { saving = false }
                        }
                    },
                    enabled = !saving && draft != bot && draft.name.isNotBlank(),
                ) { Text(if (saving) "Saving…" else "Save bot") }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
fun DesktopBudgetPanel(repo: JarvisRepository, activity: FragmentActivity, onBack: () -> Unit) {
    val connection by repo.connectionState.collectAsState()
    val connected = connection == DeviceClient.State.CONNECTED
    var budget by remember { mutableStateOf<JsonObject?>(null) }
    var usage by remember { mutableStateOf(emptyList<JsonObject>()) }
    var cpu by remember { mutableStateOf(100) }
    var memory by remember { mutableStateOf(2048) }
    var activeCap by remember { mutableStateOf(2) }
    var saving by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var reload by remember { mutableStateOf(0) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    var currentBots by remember { mutableStateOf(emptyList<Bot>()) }

    LaunchedEffect(repo, connected, reload) {
        budget = null
        usage = emptyList()
        currentBots = emptyList()
        error = ""
        if (!connected) return@LaunchedEffect
        loading = true
        try {
            val snapshot = repo.desktopBudget()
            budget = snapshot
            cpu = snapshot.get("cpu_percent")?.asInt ?: cpu
            memory = snapshot.get("memory_mib")?.asInt ?: memory
            activeCap = snapshot.get("active_cap")?.asInt ?: activeCap
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            error = "Couldn’t load desktop limits. Try again."
        } finally {
            loading = false
        }
        if (budget?.get("enforced")?.asBoolean != true) return@LaunchedEffect
        try {
            currentBots = repo.listBots(false)
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            currentBots = emptyList()
        }
        while (true) {
            try {
                usage = repo.desktopResourceUsage().getAsJsonArray("desktops")?.map { it.asJsonObject }.orEmpty()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                usage = emptyList()
            }
            delay(3000)
        }
    }
    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PanelHead("Bot desktops", "CPU and memory limits", onBack)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
            val snapshot = budget.takeIf { connected }
            val status = when {
                !connected -> "Cindro Core is offline."
                loading -> "Loading desktop limits…"
                snapshot?.get("enforced")?.asBoolean == false -> "This Core does not enforce desktop limits."
                else -> ""
            }
            if (status.isNotEmpty()) {
                Text(status, color = JarvisPalette.TextSecondary, modifier = Modifier.padding(vertical = 8.dp))
            }
            if (snapshot?.get("enforced")?.asBoolean == true) {
                BudgetSlider("Maximum active desktops", activeCap, "", 1..3, 1, !saving) { activeCap = it }
                BudgetSlider("CPU budget per desktop", cpu, "%", 25..100, 5, !saving) { cpu = it }
                BudgetSlider("Memory budget per desktop", memory, " MiB", 512..4096, 128, !saving) { memory = it }
                val canSave = !saving && (cpu != snapshot.get("cpu_percent").asInt || memory != snapshot.get("memory_mib").asInt || activeCap != snapshot.get("active_cap").asInt)
                Button(enabled = canSave, onClick = {
                        val approvedCpu = cpu
                        val approvedMemory = memory
                        val approvedActive = activeCap
                        scope.launch {
                            saving = true
                            error = ""
                            try {
                                if (Biometric.authenticate(activity, "Set desktop budgets", "$approvedCpu% CPU · $approvedMemory MiB")) {
                                    if (repo.connectionState.value == DeviceClient.State.CONNECTED) {
                                        budget = repo.setDesktopBudget(approvedCpu, approvedMemory, approvedActive)
                                    }
                                }
                            } catch (cancel: CancellationException) {
                                throw cancel
                            } catch (_: Exception) {
                                error = "Couldn’t save desktop limits. Try again."
                            } finally {
                                saving = false
                            }
                        }
                    }, modifier = Modifier.align(Alignment.End).padding(vertical = 12.dp)) {
                    Text(if (saving) "Saving…" else "Save limits")
                }
            }
            if (connected && error.isNotEmpty()) {
                Text(error, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(vertical = 8.dp))
                if (snapshot == null) TextButton(onClick = { reload++ }) { Text("Reload limits") }
            }
            usage.filter { connected && it.get("budget_enforced")?.asBoolean == true }.forEach { desktop ->
                val id = desktop.get("bot_id")?.asString.orEmpty()
                val name = currentBots.firstOrNull { it.id == id }?.name ?: "Companion desktop"
                val ram = desktop.get("memory_bytes")?.asLong?.div(1048576)?.let { "$it MiB" }
                val percent = desktop.get("cpu_percent")?.asDouble?.let { "${it.toInt()}% CPU" }
                val desktopStatus = when (desktop.get("state")?.asString) {
                    "asleep" -> "Asleep"
                    "awake" -> "Awake"
                    else -> "Status unavailable"
                }
                Opt(name, desktopStatus) {
                    Text(listOfNotNull(ram, percent).joinToString(" · "), color = JarvisPalette.TextSecondary, fontSize = 12.sp)
                }
            }
        }
    }
}

@Composable
private fun BudgetSlider(label: String, value: Int, units: String, range: IntRange, increment: Int,
                         enabled: Boolean, onChange: (Int) -> Unit) {
    val labelValue = "$value$units"
    Column(Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(label, color = JarvisPalette.TextPrimary, modifier = Modifier.weight(1f))
            Text(labelValue, color = JarvisPalette.TextSecondary)
        }
        Slider(value = value.toFloat(), onValueChange = { onChange(it.roundToInt()) }, enabled = enabled,
            valueRange = range.first.toFloat()..range.last.toFloat(), steps = (range.last - range.first) / increment - 1,
            modifier = Modifier.semantics { contentDescription = label; stateDescription = labelValue })
    }
}
