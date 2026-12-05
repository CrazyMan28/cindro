package com.cindro.app.ui.shell

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Bot
import com.cindro.app.ui.brains.BotModelSheet
import com.cindro.app.ui.brains.modelName
import com.cindro.app.ui.brains.providerName
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.face.FaceSpecLoader
import com.cindro.app.ui.theme.LocalAppearance
import androidx.compose.animation.core.tween
import androidx.compose.ui.platform.LocalContext
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
private fun JsonObject.o(k: String) = get(k)?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
private fun JsonObject.a(k: String) = get(k)?.takeIf { it.isJsonArray }?.asJsonArray ?: JsonArray()

@Composable
fun BotSwitcher(repo: JarvisRepository, selected: String, onSelect: (String) -> Unit) {
    var bots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    val prefs by repo.uiPrefs.collectAsState()
    val pins = prefs?.a("pins")?.mapNotNull { it.takeIf { p -> p.isJsonPrimitive }?.asString }.orEmpty()
    LaunchedEffect(Unit) {
        runCatching { withContext(Dispatchers.IO) { repo.listBots(false) } }
            .onSuccess { bots = it.filter { bot -> !bot.archived && bot.kind != "worker" } }
    }
    if (bots.size < 2) return
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        bots.sortedWith(compareBy<Bot> { it.id !in pins }.thenBy { it.kind != "executive" }).forEach { bot ->
            val selectedBot = selected == bot.id
            Box(
                Modifier.border(1.dp, if (selectedBot) JarvisPalette.TextSecondary else JarvisPalette.Outline, RoundedCornerShape(24.dp))
                    .clickable(onClickLabel = "Talk to ${bot.name}") { onSelect(bot.id) }
                    .padding(5.dp),
            ) {
                BotFace(body = bot.body, color = bot.colour, personality = bot.personality,
                    state = bot.faceState, size = 30.dp, name = bot.name)
            }
        }
    }
}

/**
 * M4 / E19.04: the Bots tab — the prototype's phone chat list, same data as
 * the desktop Bots page: PINNED faces first (ui.prefs pins, synced across
 * devices), then every other bot as a chat row with a pin. Tap a face/row for
 * its one standing chat; long-press or the panel button opens its panel sheet
 * (bots.panel: suggestions, computer → big view, now, voice & brain, tasks,
 * library).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BotsTab(
    repo: JarvisRepository,
    onOpenChat: (String) -> Unit,
    onOpenComputer: (String) -> Unit,
    onOpenApp: (String) -> Unit,
    onSay: (botId: String, text: String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var bots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var sheetFor by remember { mutableStateOf<Bot?>(null) }
    val prefs by repo.uiPrefs.collectAsState()
    val pins = prefs?.a("pins")?.mapNotNull { it.takeIf { it.isJsonPrimitive }?.asString }.orEmpty()

    LaunchedEffect(Unit) {
        runCatching { withContext(Dispatchers.IO) { repo.listBots(false) } }
            .onSuccess { bots = it.filter { b -> b.kind != "worker" }; error = null }
            .onFailure { error = "cindro-core isn’t reachable, so your bots can’t load." }
    }
    fun togglePin(id: String) {
        val next = if (id in pins) pins - id else pins + id
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.setUiPrefs(JsonObject().apply { add("pins", JsonArray().also { a -> next.forEach { a.add(it) } }) }) } }
        }
    }
    val pinned = pins.distinct().mapNotNull { id -> bots.firstOrNull { it.id == id } }
    val rest = bots.filter { it.id !in pins }.sortedBy { it.kind != "executive" }

    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PhoneHead("Bots")
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            error?.let { Text(it, color = JarvisPalette.TextFaint, fontSize = 13.sp) }
            if (pinned.isNotEmpty()) {
                SectionLabel("Pinned")
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    pinned.forEach { b ->
                        Column(
                            Modifier.width(76.dp).background(JarvisPalette.BackgroundElevated, RoundedCornerShape(16.dp))
                                .clickable { onOpenChat(b.id) }.padding(vertical = 10.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            BotFace(body = b.body, color = b.colour, state = b.faceState, size = 44.dp)
                            Text(b.name, color = JarvisPalette.TextSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            SmallPill("Panel") { sheetFor = b }
                        }
                    }
                }
            }
            if (rest.isNotEmpty()) SectionLabel("Your bots")
            rest.forEach { b ->
                Row(
                    Modifier.fillMaxWidth().background(JarvisPalette.BackgroundElevated, RoundedCornerShape(16.dp))
                        .border(1.dp, JarvisPalette.Outline, RoundedCornerShape(16.dp))
                        .clickable { onOpenChat(b.id) }.padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    BotFace(body = b.body, color = b.colour, state = b.faceState, size = 30.dp)
                    Column(Modifier.weight(1f)) {
                        Text(b.name, color = JarvisPalette.TextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Text(b.personality.ifBlank { if (b.kind == "executive") "Executive" else "Specialist" },
                            color = JarvisPalette.TextFaint, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    SmallPill("Panel") { sheetFor = b }
                    SmallPill("Pin") { togglePin(b.id) }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }

    sheetFor?.let { b ->
        BotPanelDialog(
            repo, b, onDismiss = { sheetFor = null },
            onOpenComputer = onOpenComputer,
            onOpenApp = { onOpenApp(b.id) },
            onSay = { onSay(b.id, it) },
            onUnpin = if (b.id in pins) ({ togglePin(b.id) }) else null,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BotPanelDialog(
    repo: JarvisRepository,
    bot: Bot,
    onDismiss: () -> Unit,
    onOpenComputer: (String) -> Unit,
    onOpenApp: () -> Unit,
    onSay: (String) -> Unit,
    onUnpin: (() -> Unit)? = null,
) {
    var showModel by remember(bot.id) { mutableStateOf(false) }
    if (showModel) {
        BotModelSheet(repo, bot.id, bot.name, onDismiss = onDismiss)
    } else {
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = false)
        ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = JarvisPalette.BackgroundElevated) {
            BotPanelSheet(
                repo = repo,
                b = bot,
                onOpenComputer = { onDismiss(); onOpenComputer(it) },
                onOpenApp = { onDismiss(); onOpenApp() },
                onModel = { showModel = true },
                onSay = { onDismiss(); onSay(it) },
                onUnpin = onUnpin,
            )
        }
    }
}

/** The prototype .bp-sheet: face, role · state, Activity / Tasks / Library. */
@Composable
private fun BotPanelSheet(
    repo: JarvisRepository,
    b: Bot,
    onOpenComputer: (String) -> Unit,
    onOpenApp: () -> Unit,
    onModel: () -> Unit,
    onSay: (String) -> Unit,
    onUnpin: (() -> Unit)?,
) {
    var p by remember { mutableStateOf<JsonObject?>(null) }
    var error by remember { mutableStateOf(false) }
    var tab by remember { mutableStateOf("activity") }
    LaunchedEffect(b.id) {
        runCatching { withContext(Dispatchers.IO) { repo.rpc("bots.panel", JsonObject().apply { addProperty("id", b.id) }) } }
            .onSuccess { p = it }.onFailure { error = true }
    }
    val face = p?.o("face")
    val context = LocalContext.current
    val faceSpec = remember(context) { FaceSpecLoader.spec(context) }
    val state = faceSpec.resolveState(b.faceState)
    val motion = LocalAppearance.current.duration(160)
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 18.dp, end = 18.dp, bottom = 28.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            BotFace(body = face?.s("body")?.ifBlank { null } ?: b.body, color = face?.s("colour")?.ifBlank { null } ?: b.colour,
                personality = b.personality, state = state, size = 84.dp)
            Text(b.name, color = JarvisPalette.TextPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            Text((if (b.kind == "executive") "Executive" else "Specialist") + " · " + faceSpec.label(state),
                color = JarvisPalette.TextFaint, fontSize = 12.sp)
            onUnpin?.let { SmallPill("Unpin", it) }
            Row(Modifier.background(JarvisPalette.Surface, RoundedCornerShape(99.dp)).padding(3.dp)) {
                listOf("activity" to "Activity", "tasks" to "Tasks", "library" to "Library").forEach { (k, l) ->
                    val bg by animateColorAsState(if (tab == k) JarvisPalette.Accent else Color.Transparent,
                        animationSpec = tween(motion), label = "seg")
                    Text(l, color = if (tab == k) JarvisPalette.OnAccent else JarvisPalette.TextSecondary, fontSize = 12.sp,
                        modifier = Modifier.background(bg, RoundedCornerShape(99.dp)).clickable { tab = k }.padding(horizontal = 12.dp, vertical = 6.dp))
                }
            }
        }
        val pp = p
        if (pp == null) { Text(if (error) "Couldn’t load the bot panel." else "Loading…", color = JarvisPalette.TextFaint, fontSize = 13.sp); return@Column }
        when (tab) {
            "activity" -> {
                val sugg = pp.a("suggestions").mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }
                if (sugg.isNotEmpty()) {
                    SectionLabel("Suggested")
                    sugg.forEach { sg -> PanelRow(sg.s("text"), chevron = true) { onSay(sg.s("text")) } }
                }
                SectionLabel("Computer")
                val comp = pp.o("computer")
                val sid = comp.s("session_id")
                PanelRow(
                    "${b.name}’s computer",
                    if (sid.isNotBlank()) "Awake" else "No live desktop",
                    chevron = sid.isNotBlank(),
                    onClick = if (sid.isNotBlank()) ({ onOpenComputer(sid) }) else null,
                )
                PanelRow("Application", chevron = true, onClick = onOpenApp)
                SectionLabel("Now")
                PanelRow(pp.o("activity").s("label").ifBlank { "Idle" })
                SectionLabel("Voice & brain")
                val vb = pp.o("voice_brain")
                PanelRow("Voice", vb.s("voice").ifBlank { "Default" })
                val provider = vb.s("provider").ifBlank { vb.s("brain") }
                PanelRow("Configure model", providerName(provider) + " · " + modelName(vb.s("model")),
                    chevron = true, onClick = onModel)
            }
            "tasks" -> {
                val tasks = pp.a("tasks").mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }
                if (tasks.isEmpty()) PanelRow("No tasks right now.")
                tasks.forEach { t -> PanelRow(t.s("title"), t.s("status")) }
            }
            else -> {
                val lib = pp.o("library")
                SectionLabel("Files")
                val files = lib.a("files").mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }
                if (files.isEmpty()) PanelRow("No folder of its own yet.")
                files.take(12).forEach { f -> PanelRow(f.s("name")) }
                SectionLabel("Remembers")
                val n = lib.get("memories")?.asInt ?: 0
                PanelRow(if (n > 0) "$n private memories" else "Nothing private yet; it uses shared memory.")
            }
        }
        if (tab == "activity") {
            if (b.kind != "worker") CompanionCommunication(repo, b.id)
            BotVoicePicker(repo, b.id) {
                p = repo.rpc("bots.panel", JsonObject().apply { addProperty("id", b.id) })
            }
        }
    }
}

@Composable
private fun CompanionCommunication(repo: JarvisRepository, botId: String) {
    var prefs by remember(botId) { mutableStateOf<JsonObject?>(null) }
    var error by remember(botId) { mutableStateOf<String?>(null) }
    var saving by remember(botId) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(botId) {
        suspend fun refresh() {
            runCatching { withContext(Dispatchers.IO) {
                repo.rpc("bots.preferences.get", JsonObject().apply { addProperty("id", botId) })
            } }.onSuccess { prefs = it.o("preferences"); error = null }
                .onFailure { error = it.message ?: "Couldn’t load preferences." }
        }
        refresh()
        repo.modelEvents.collect { (event, data) ->
            if (event == "bots.changed" && !saving && (data.s("id").isEmpty() || data.s("id") == botId)) refresh()
        }
    }
    fun setPreference(key: String, value: String) {
        if (saving) return
        saving = true
        error = null
        scope.launch {
            val params = JsonObject().apply {
                addProperty("id", botId)
                add("preferences", JsonObject().apply { addProperty(key, value) })
            }
            runCatching { withContext(Dispatchers.IO) { repo.rpc("bots.preferences.set", params) } }
                .onSuccess { prefs = it.o("preferences") }
                .onFailure { error = it.message ?: "Couldn’t save preferences." }
            saving = false
        }
    }
    SectionLabel("Communication")
    val current = prefs
    if (current != null) {
        CommunicationChoices("Proactivity", current.s("proactivity"),
            listOf("reactive" to "Reactive", "proactive" to "Proactive", "highly_proactive" to "Highly proactive"), saving) { setPreference("proactivity", it) }
        CommunicationChoices("GitHub signals", current.s("github_events"),
            listOf("off" to "Off", "on" to "Watched repositories"), saving) { setPreference("github_events", it) }
        Text("Uses existing GitHub access and respects quiet hours and wake limits.", color = JarvisPalette.TextSecondary, fontSize = 12.sp)
        CommunicationChoices("Investigation budget", current.s("investigation_budget"),
            listOf("low" to "One wake per day", "standard" to "Standard"), saving) { setPreference("investigation_budget", it) }
        CommunicationChoices("Conversation while working", current.s("conversation_while_working"),
            listOf("on" to "On", "off" to "Queue messages"), saving) { setPreference("conversation_while_working", it) }
        CommunicationChoices("Progress updates", current.s("progress"),
            listOf("minimal" to "Minimal", "milestones" to "Milestones", "frequent" to "Frequent"), saving) { setPreference("progress", it) }
        CommunicationChoices("Style", current.s("style"),
            listOf("natural" to "Natural", "concise" to "Concise", "technical" to "Technical", "casual" to "Casual"), saving) { setPreference("style", it) }
    } else if (error == null) {
        Text("Loading…", color = JarvisPalette.TextFaint, fontSize = 12.sp)
    }
    error?.let { Text(it, color = JarvisPalette.Error, fontSize = 12.sp) }
}

@Composable
private fun CommunicationChoices(label: String, value: String, choices: List<Pair<String, String>>,
                                 saving: Boolean, onSelect: (String) -> Unit) {
    Text(label, color = JarvisPalette.TextSecondary, fontSize = 12.sp)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        choices.forEach { (key, title) ->
            Text(title, color = if (value == key) JarvisPalette.OnAccent else JarvisPalette.TextSecondary,
                fontSize = 12.sp,
                modifier = Modifier.background(if (value == key) JarvisPalette.Accent else JarvisPalette.Surface, RoundedCornerShape(99.dp))
                    .clickable(enabled = !saving) { onSelect(key) }.padding(horizontal = 12.dp, vertical = 7.dp))
        }
    }
}

@Composable
private fun SectionLabel(t: String) = Text(t.uppercase(), color = JarvisPalette.TextFaint, fontSize = 11.sp,
    fontWeight = FontWeight.Medium, letterSpacing = 0.8.sp, modifier = Modifier.padding(top = 4.dp))

@Composable
private fun PanelRow(text: String, sub: String = "", chevron: Boolean = false, onClick: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().background(JarvisPalette.Surface, RoundedCornerShape(12.dp))
            .then(if (onClick != null) Modifier.clickable { onClick() } else Modifier)
            .padding(horizontal = 12.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(text, color = JarvisPalette.TextPrimary, fontSize = 13.sp)
            if (sub.isNotBlank()) Text(sub, color = JarvisPalette.TextFaint, fontSize = 12.sp)
        }
        if (chevron) Text("›", color = JarvisPalette.TextFaint)
    }
}

@Composable
private fun SmallPill(text: String, onClick: () -> Unit) {
    Box(Modifier.background(JarvisPalette.SurfaceVariant, RoundedCornerShape(99.dp)).clickable { onClick() }.padding(horizontal = 10.dp, vertical = 5.dp)) {
        Text(text, color = JarvisPalette.TextSecondary, fontSize = 11.sp)
    }
}
