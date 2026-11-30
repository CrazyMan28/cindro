package com.cindro.app.ui.shell

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.Bot
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.face.BotFace
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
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
    SettingsRow("executive_setup", "Executive setup", "Continue your setup conversation"),
    SettingsRow("brains", "Models", "Who thinks with what, where"),
    SettingsRow("phone", "Phone tools", "What the phone lets bots do"),
    SettingsRow("files", "Files", "Bot folders on cindro-core"),
    SettingsRow("memory", "Memory", "What your bots remember"),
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
    Column(Modifier.fillMaxSize().background(DesignTokens.bg)) {
        PhoneHead("Settings")
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp)) {
            SETTINGS_ROWS.forEach { r ->
                Row(
                    Modifier.fillMaxWidth().clickable { onOpen(r.route) }.padding(horizontal = 12.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.size(30.dp).background(DesignTokens.s2, RoundedCornerShape(9.dp))
                        .border(1.dp, DesignTokens.line, RoundedCornerShape(9.dp)), contentAlignment = Alignment.Center) {
                        Text(r.title.take(1), color = DesignTokens.mut, fontSize = 13.sp)
                    }
                    Column(Modifier.weight(1f)) {
                        Text(r.title, color = DesignTokens.fg, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Text(r.desc, color = DesignTokens.faint, fontSize = 12.sp)
                    }
                    Text("›", color = DesignTokens.faint)
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun PanelHead(title: String, desc: String, onBack: () -> Unit) {
    Row(Modifier.statusBarsPadding().fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("‹", color = DesignTokens.fg, fontSize = 26.sp, modifier = Modifier.clickable { onBack() }.padding(horizontal = 8.dp))
        Column {
            Text(title, color = DesignTokens.fg, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
            Text(desc, color = DesignTokens.mut, fontSize = 12.sp)
        }
    }
}

/** The prototype .opt row: title + description on the left, the control on the right. */
@Composable
private fun Opt(title: String, desc: String, control: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, color = DesignTokens.fg, fontSize = 14.sp, fontWeight = FontWeight.Medium)
            Text(desc, color = DesignTokens.faint, fontSize = 12.sp, lineHeight = 16.sp)
        }
        control()
    }
    Box(Modifier.fillMaxWidth().height(1.dp).background(DesignTokens.line))
}

@Composable
private fun Seg(options: List<Pair<String, String>>, value: String, onPick: (String) -> Unit) {
    Row(Modifier.background(DesignTokens.s2, RoundedCornerShape(99.dp)).padding(3.dp)) {
        options.forEach { (k, l) ->
            val bg by animateColorAsState(if (value == k) DesignTokens.fg else Color.Transparent, label = "seg")
            Text(l, color = if (value == k) Color.Black else DesignTokens.mut, fontSize = 12.sp,
                modifier = Modifier.background(bg, RoundedCornerShape(99.dp)).clickable { onPick(k) }.padding(horizontal = 12.dp, vertical = 6.dp))
        }
    }
}

@Composable
private fun Toggle(on: Boolean, onToggle: (Boolean) -> Unit) {
    val x by animateDpAsState(if (on) 19.dp else 3.dp, spring(dampingRatio = 0.5f, stiffness = Spring.StiffnessMedium), label = "tg")
    Box(Modifier.size(40.dp, 24.dp).background(if (on) DesignTokens.fg else DesignTokens.s4, RoundedCornerShape(12.dp)).clickable { onToggle(!on) }) {
        Box(Modifier.offset(x = x, y = 3.dp).size(18.dp).background(if (on) Color.Black else DesignTokens.mut, CircleShape))
    }
}

/** Appearance: Detail level (the cross-device Simple/Detailed), start-up animation, motion. */
@Composable
fun AppearancePanel(repo: JarvisRepository, onBack: () -> Unit) {
    val prefs by repo.uiPrefs.collectAsState()
    val scope = rememberCoroutineScope()
    fun set(k: String, v: Any) = scope.launch {
        runCatching {
            withContext(Dispatchers.IO) {
                repo.setUiPrefs(JsonObject().apply { when (v) { is Boolean -> addProperty(k, v); else -> addProperty(k, v.toString()) } })
            }
        }
    }
    val p = prefs ?: JsonObject()
    Column(Modifier.fillMaxSize().background(DesignTokens.bg)) {
        PanelHead("Appearance", "Simple or detailed, motion, start-up", onBack)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
            Opt("Detail level", "Simple shows faces and plain updates. Detailed adds tool calls, workers, policy decisions and logs. Approvals and failures always show. Saved for you on every device.") {
                Seg(listOf("simple" to "Simple", "detailed" to "Detailed"), p.get("detail")?.asString ?: "simple") { set("detail", it) }
            }
            Opt("Start-up animation", "Black screen, the bot wakes up, the team checks in.") {
                Toggle(p.get("boot")?.asBoolean != false) { set("boot", it) }
            }
            Opt("Motion", "Reduced keeps state changes but drops idle animation.") {
                Seg(listOf("full" to "Full", "reduced" to "Reduced"), p.get("motion")?.asString ?: "full") { set("motion", it) }
            }
        }
    }
}

/** Bot Studio: pick a bot; rename it; shape, colour, personality; every state previewed. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BotStudioPanel(repo: JarvisRepository, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var bots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    var sel by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        runCatching { withContext(Dispatchers.IO) { repo.listBots(false) } }
            .onSuccess { bots = it.filter { b -> b.kind != "worker" }; if (sel.isBlank()) sel = bots.firstOrNull()?.id.orEmpty() }
            .onFailure { error = "Bot Studio needs cindro-core. It isn’t reachable right now." }
    }
    val b = bots.firstOrNull { it.id == sel }
    fun setId(patch: JsonObject) {
        val cur = b ?: return
        // optimistic locally, then the server (which broadcasts bots.changed)
        bots = bots.map {
            if (it.id != cur.id) it else it.copy(
                name = patch.get("name")?.asString ?: it.name, body = patch.get("body")?.asString ?: it.body,
                colour = patch.get("colour")?.asString ?: it.colour, personality = patch.get("personality")?.asString ?: it.personality)
        }
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { repo.rpc("bots.identity.set", JsonObject().apply { addProperty("id", cur.id); add("identity", patch) }) } }
                .onFailure { error = it.message }
        }
    }
    val shapes = listOf("blob", "cloud", "star", "clover", "flower", "drop", "circle")
    val colours = listOf("#f4f4f5", "#ff9f1c", "#3b82f6", "#a855f7", "#22c55e", "#2dd4bf", "#c0763a", "#ef4444", "#facc15", "#f472b6")
    val vibes = listOf("Calm & direct", "Warm & encouraging", "Dry & funny", "Strict coach", "Shy & careful", "Big & dramatic", "Curious")
    val states = listOf("idle" to "Idle", "listening" to "Listening", "thinking" to "Thinking", "talking" to "Talking", "working" to "Working",
        "happy" to "Done", "blocked" to "Needs you", "sleeping" to "Paused")
    Column(Modifier.fillMaxSize().background(DesignTokens.bg)) {
        PanelHead("Bot Studio", "Looks and personalities", onBack)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            error?.let { Text(it, color = DesignTokens.faint, fontSize = 13.sp) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                bots.forEach { x ->
                    Box(Modifier.size(56.dp).background(if (x.id == sel) DesignTokens.s3 else Color.Transparent, RoundedCornerShape(14.dp))
                        .clickable { sel = x.id }, contentAlignment = Alignment.Center) {
                        BotFace(body = x.body, color = x.colour, state = "idle", size = 40.dp, still = true)
                    }
                }
            }
            if (b != null) {
                Column(Modifier.fillMaxWidth().background(DesignTokens.s1, RoundedCornerShape(18.dp)).border(1.dp, DesignTokens.line, RoundedCornerShape(18.dp)).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        BotFace(body = b.body, color = b.colour, state = "idle", size = 84.dp)
                        var name by remember(b.id) { mutableStateOf(b.name) }
                        BasicTextField(name, { name = it }, singleLine = true,
                            textStyle = TextStyle(color = DesignTokens.fg, fontSize = 16.sp), cursorBrush = SolidColor(DesignTokens.fg),
                            modifier = Modifier.weight(1f).background(DesignTokens.s2, RoundedCornerShape(10.dp)).padding(12.dp)
                                .then(Modifier),
                        )
                        if (name.isNotBlank() && name != b.name) Text("Save", color = Color.Black, fontSize = 12.sp,
                            modifier = Modifier.background(DesignTokens.fg, RoundedCornerShape(99.dp)).clickable { setId(JsonObject().apply { addProperty("name", name.trim()) }) }
                                .padding(horizontal = 12.dp, vertical = 6.dp))
                    }
                    Text("SHAPE", color = DesignTokens.faint, fontSize = 11.sp, letterSpacing = 0.8.sp)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        shapes.forEach { sh ->
                            Column(Modifier.background(if (b.body == sh) DesignTokens.s3 else Color.Transparent, RoundedCornerShape(12.dp))
                                .clickable { setId(JsonObject().apply { addProperty("body", sh) }) }.padding(6.dp),
                                horizontalAlignment = Alignment.CenterHorizontally) {
                                BotFace(body = sh, color = b.colour, state = "idle", size = 36.dp, still = true)
                                Text(sh, color = DesignTokens.faint, fontSize = 10.sp)
                            }
                        }
                    }
                    Text("COLOUR", color = DesignTokens.faint, fontSize = 11.sp, letterSpacing = 0.8.sp)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        colours.forEach { c ->
                            Box(Modifier.size(28.dp).background(Color(android.graphics.Color.parseColor(c)), CircleShape)
                                .then(if (b.colour.equals(c, ignoreCase = true)) Modifier.border(2.dp, DesignTokens.fg, CircleShape) else Modifier)
                                .clickable { setId(JsonObject().apply { addProperty("colour", c) }) })
                        }
                    }
                    Text("PERSONALITY", color = DesignTokens.faint, fontSize = 11.sp, letterSpacing = 0.8.sp)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        vibes.forEach { v ->
                            val on = b.personality == v
                            Text(v, color = if (on) Color.Black else DesignTokens.fg, fontSize = 12.sp,
                                modifier = Modifier.background(if (on) DesignTokens.fg else DesignTokens.s3, RoundedCornerShape(99.dp))
                                    .clickable { setId(JsonObject().apply { addProperty("personality", v) }) }.padding(horizontal = 12.dp, vertical = 6.dp))
                        }
                    }
                    Text("WHAT IT DOES IN EACH MOMENT", color = DesignTokens.faint, fontSize = 11.sp, letterSpacing = 0.8.sp)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        states.forEach { (k, l) ->
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                BotFace(body = b.body, color = b.colour, state = k, size = 46.dp)
                                Text(l, color = DesignTokens.faint, fontSize = 11.sp)
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}
