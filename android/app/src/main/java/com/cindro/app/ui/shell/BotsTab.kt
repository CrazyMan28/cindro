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
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Bot
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.face.BotFace
import com.cindro.app.voice.TtsPlayer
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
private fun JsonObject.o(k: String) = get(k)?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
private fun JsonObject.a(k: String) = get(k)?.takeIf { it.isJsonArray }?.asJsonArray ?: JsonArray()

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
    onOpenComputer: () -> Unit,
    onSay: (botSessionId: String, text: String) -> Unit,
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
    fun open(b: Bot) {
        if (b.standingSessionId.isNotBlank()) onOpenChat(b.standingSessionId)
        else scope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.rpc("bots.standing", JsonObject().apply { addProperty("id", b.id) }).s("session_id") } }
                .onSuccess { if (it.isNotBlank()) onOpenChat(it) }
        }
    }
    fun togglePin(id: String) {
        val next = if (id in pins) pins - id else pins + id
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.setUiPrefs(JsonObject().apply { add("pins", JsonArray().also { a -> next.forEach { a.add(it) } }) }) } }
        }
    }
    val pinned = pins.mapNotNull { id -> bots.firstOrNull { it.id == id } }
    val rest = bots.filter { it.id !in pins }

    Column(Modifier.fillMaxSize().background(DesignTokens.bg)) {
        PhoneHead("Bots")
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            error?.let { Text(it, color = DesignTokens.faint, fontSize = 13.sp) }
            if (pinned.isNotEmpty()) {
                SectionLabel("Pinned")
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    pinned.forEach { b ->
                        Column(
                            Modifier.width(76.dp).background(DesignTokens.s1, RoundedCornerShape(16.dp))
                                .clickable { open(b) }.padding(vertical = 10.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            BotFace(body = b.body, color = b.colour, state = b.faceState, size = 44.dp)
                            Text(b.name, color = DesignTokens.mut, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            if (rest.isNotEmpty()) SectionLabel("Chats")
            rest.forEach { b ->
                Row(
                    Modifier.fillMaxWidth().background(DesignTokens.s1, RoundedCornerShape(16.dp))
                        .border(1.dp, DesignTokens.line, RoundedCornerShape(16.dp))
                        .clickable { open(b) }.padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    BotFace(body = b.body, color = b.colour, state = b.faceState, size = 30.dp)
                    Column(Modifier.weight(1f)) {
                        Text(b.name, color = DesignTokens.fg, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Text(b.personality.ifBlank { if (b.kind == "executive") "Executive" else "Specialist" },
                            color = DesignTokens.faint, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    SmallPill("Panel") { sheetFor = b }
                    SmallPill("Pin") { togglePin(b.id) }
                }
            }
            pinned.forEach { b ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(b.name, color = DesignTokens.faint, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    SmallPill("Panel") { sheetFor = b }
                    SmallPill("Unpin") { togglePin(b.id) }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }

    sheetFor?.let { b ->
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = false)
        ModalBottomSheet(onDismissRequest = { sheetFor = null }, sheetState = sheet, containerColor = DesignTokens.s1) {
            BotPanelSheet(repo, b, onOpenComputer = { sheetFor = null; onOpenComputer() },
                onSay = { text -> sheetFor = null; onSay(b.standingSessionId, text) })
        }
    }
}

/** The prototype .bp-sheet: face, role · state, Activity / Tasks / Library. */
@Composable
private fun BotPanelSheet(repo: JarvisRepository, b: Bot, onOpenComputer: () -> Unit, onSay: (String) -> Unit) {
    var p by remember { mutableStateOf<JsonObject?>(null) }
    var tab by remember { mutableStateOf("activity") }
    LaunchedEffect(b.id) {
        runCatching { withContext(Dispatchers.IO) { repo.rpc("bots.panel", JsonObject().apply { addProperty("id", b.id) }) } }
            .onSuccess { p = it }
    }
    val face = p?.o("face")
    Column(Modifier.fillMaxWidth().padding(start = 18.dp, end = 18.dp, bottom = 28.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            BotFace(body = face?.s("body")?.ifBlank { null } ?: b.body, color = face?.s("colour")?.ifBlank { null } ?: b.colour,
                state = face?.s("state")?.ifBlank { null } ?: b.faceState, size = 84.dp)
            Text(b.name, color = DesignTokens.fg, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            Text((if (b.kind == "executive") "Executive" else "Specialist") + " · " + (face?.s("state")?.ifBlank { null } ?: b.faceState),
                color = DesignTokens.faint, fontSize = 12.sp)
            Row(Modifier.background(DesignTokens.s2, RoundedCornerShape(99.dp)).padding(3.dp)) {
                listOf("activity" to "Activity", "tasks" to "Tasks", "library" to "Library").forEach { (k, l) ->
                    val bg by animateColorAsState(if (tab == k) DesignTokens.fg else Color.Transparent, label = "seg")
                    Text(l, color = if (tab == k) Color.Black else DesignTokens.mut, fontSize = 12.sp,
                        modifier = Modifier.background(bg, RoundedCornerShape(99.dp)).clickable { tab = k }.padding(horizontal = 12.dp, vertical = 6.dp))
                }
            }
        }
        val pp = p
        if (pp == null) { Text("Loading…", color = DesignTokens.faint, fontSize = 13.sp); return@Column }
        when (tab) {
            "activity" -> {
                val sugg = pp.a("suggestions").mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }
                if (sugg.isNotEmpty()) {
                    SectionLabel("Suggested")
                    sugg.forEach { sg -> PanelRow(sg.s("text"), chevron = true) { onSay(sg.s("text")) } }
                }
                SectionLabel("Computer")
                val comp = pp.o("computer")
                PanelRow("${b.name}’s computer",
                    if (comp.s("state") == "awake") "Awake" + comp.s("app").takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty() else "Asleep · wakes when a task needs it",
                    chevron = true) { onOpenComputer() }
                SectionLabel("Now")
                PanelRow(pp.o("activity").s("label").ifBlank { "Idle" })
                SectionLabel("Voice & brain")
                val vb = pp.o("voice_brain")
                BotVoicePicker(repo, b.id, vb.s("voice")) {
                    p = repo.rpc("bots.panel", JsonObject().apply { addProperty("id", b.id) })
                }
                PanelRow("Thinks with", vb.s("brain").ifBlank { "—" } + " on cindro-core")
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
    }
}

@Composable
private fun BotVoicePicker(repo: JarvisRepository, botId: String, currentVoice: String, onSaved: suspend () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val player = remember(context) { TtsPlayer(context) }
    DisposableEffect(player) { onDispose { player.stop() } }

    var expanded by remember { mutableStateOf(false) }
    var choices by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    var picked by remember { mutableStateOf<Pair<String, String>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }

    Box {
        PanelRow("Voice", currentVoice.ifBlank { "Server default" }, chevron = true) {
            if (!busy) scope.launch {
                busy = true
                error = ""
                try {
                    val catalog = repo.voiceListVoices().a("voices").mapNotNull { item ->
                        val row = item.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
                        val id = row.s("id")
                        if (id.isBlank()) null else id to row.s("label").ifBlank { id }
                    }
                    choices = listOf("" to "Server default") + catalog
                    expanded = true
                } catch (e: Exception) {
                    error = e.message ?: "Could not load voices"
                } finally {
                    busy = false
                }
            }
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEach { choice ->
                DropdownMenuItem(text = { Text(choice.second) }, onClick = {
                    picked = choice
                    error = ""
                    expanded = false
                })
            }
        }
    }
    picked?.let { choice ->
        Text(choice.second, color = DesignTokens.mut, fontSize = 12.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (choice.first.isNotBlank()) {
                SmallPill("Preview") {
                    if (!busy) scope.launch {
                        busy = true
                        error = ""
                        try {
                            val (audio, mime) = checkNotNull(repo.voicePreviewClone(choice.first)) { "Voice preview returned no audio" }
                            player.stop()
                            player.play(audio, mime)
                        } catch (e: Exception) {
                            error = e.message ?: "Could not preview this voice"
                        } finally {
                            busy = false
                        }
                    }
                }
            }
            SmallPill("Save voice") {
                if (!busy) scope.launch {
                    busy = true
                    error = ""
                    try {
                        repo.rpc("bots.voice.set", JsonObject().apply {
                            addProperty("id", botId)
                            addProperty("voice_id", choice.first)
                        })
                        picked = null
                        onSaved()
                    } catch (e: Exception) {
                        error = e.message ?: "Could not save this voice"
                    } finally {
                        busy = false
                    }
                }
            }
        }
    }
    if (error.isNotBlank()) Text(error, color = DesignTokens.faint, fontSize = 12.sp)
}

@Composable
private fun SectionLabel(t: String) = Text(t.uppercase(), color = DesignTokens.faint, fontSize = 11.sp,
    fontWeight = FontWeight.Medium, letterSpacing = 0.8.sp, modifier = Modifier.padding(top = 4.dp))

@Composable
private fun PanelRow(text: String, sub: String = "", chevron: Boolean = false, onClick: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().background(DesignTokens.s2, RoundedCornerShape(12.dp))
            .then(if (onClick != null) Modifier.clickable { onClick() } else Modifier)
            .padding(horizontal = 12.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(text, color = DesignTokens.fg, fontSize = 13.sp)
            if (sub.isNotBlank()) Text(sub, color = DesignTokens.faint, fontSize = 12.sp)
        }
        if (chevron) Text("›", color = DesignTokens.faint)
    }
}

@Composable
private fun SmallPill(text: String, onClick: () -> Unit) {
    Box(Modifier.background(DesignTokens.s3, RoundedCornerShape(99.dp)).clickable { onClick() }.padding(horizontal = 10.dp, vertical = 5.dp)) {
        Text(text, color = DesignTokens.mut, fontSize = 11.sp)
    }
}
