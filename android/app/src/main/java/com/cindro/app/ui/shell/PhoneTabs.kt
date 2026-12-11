package com.cindro.app.ui.shell

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.DeviceClient
import com.cindro.app.approvals.ApprovalActivity
import com.cindro.app.ui.theme.JarvisPalette
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * M4 / E19.01 + E19.10: the phone's five destinations, the same as the desktop
 * rail (plan 040): Home · Bots · Inbox · Search · Settings. Phone tools, files
 * and modes live inside Settings. Each tab is the root of its own nested nav
 * graph (see AppNav), so a tab keeps its back stack when you switch away.
 */
enum class PhoneTab(val graph: String, val label: String, val icon: ImageVector) {
    HOME("g_home", "Home", Icons.Outlined.Home),
    BOTS("g_bots", "Bots", Icons.AutoMirrored.Outlined.Chat),
    INBOX("g_inbox", "Inbox", Icons.Outlined.Inbox),
    SEARCH("g_search", "Search", Icons.Outlined.Search),
    SETTINGS("g_settings", "Settings", Icons.Outlined.Settings),
}

/** The prototype .ph-nav: 68dp, line on top, a pill behind the active icon that springs in. */
@Composable
fun PhoneTabBar(current: PhoneTab?, badge: Int, onPick: (PhoneTab) -> Unit) {
    Column(Modifier.fillMaxWidth().background(JarvisPalette.Background)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(JarvisPalette.Outline))
        Row(
            Modifier.fillMaxWidth().navigationBarsPadding().height(64.dp).padding(bottom = 6.dp),
            horizontalArrangement = Arrangement.SpaceAround,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PhoneTab.entries.forEach { t ->
                val on = t == current
                val pill by animateColorAsState(if (on) JarvisPalette.SurfaceVariant else Color.Transparent, label = "pill")
                val ink by animateColorAsState(if (on) JarvisPalette.TextPrimary else JarvisPalette.TextFaint, label = "ink")
                val pop by animateFloatAsState(if (on) 1.08f else 1f,
                    spring(dampingRatio = 0.45f, stiffness = Spring.StiffnessMediumLow), label = "pop")
                Column(
                    Modifier.width(64.dp).clickable(
                        interactionSource = remember { MutableInteractionSource() }, indication = null,
                    ) { onPick(t) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    Box {
                        Box(Modifier.size(56.dp, 30.dp).background(pill, RoundedCornerShape(99.dp)),
                            contentAlignment = Alignment.Center) {
                            Icon(t.icon, contentDescription = t.label, tint = ink, modifier = Modifier.size(20.dp).scale(pop))
                        }
                        if (t == PhoneTab.HOME && badge > 0) {
                            Box(
                                Modifier.align(Alignment.TopEnd).offset(x = (-4).dp, y = (-2).dp)
                                    .size(15.dp).background(JarvisPalette.Warning, CircleShape),
                                contentAlignment = Alignment.Center,
                            ) { Text("$badge", color = Color.Black, fontSize = 10.sp, fontWeight = FontWeight.Bold) }
                        }
                    }
                    Text(t.label, color = ink, fontSize = 11.sp)
                }
            }
        }
    }
}

/** The prototype .ph-head: a big plain title. */
@Composable
fun PhoneHead(title: String) {
    Text(
        title, color = JarvisPalette.TextPrimary, fontSize = 22.sp, fontWeight = FontWeight.SemiBold,
        modifier = Modifier.statusBarsPadding().padding(start = 18.dp, end = 18.dp, top = 6.dp, bottom = 10.dp),
    )
}

@Composable
private fun Label(text: String) = Text(text.uppercase(), color = JarvisPalette.TextFaint, fontSize = 11.sp,
    fontWeight = FontWeight.Medium, letterSpacing = 0.8.sp, modifier = Modifier.padding(top = 8.dp, bottom = 6.dp))

@Composable
private fun RowCard(title: String, sub: String = "", onClick: (() -> Unit)? = null) {
    Column(
        Modifier.fillMaxWidth().background(JarvisPalette.BackgroundElevated, RoundedCornerShape(16.dp))
            .border(1.dp, JarvisPalette.Outline, RoundedCornerShape(16.dp))
            .then(if (onClick != null) Modifier.clickable { onClick() } else Modifier)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Text(title, color = JarvisPalette.TextPrimary, fontSize = 14.sp)
        if (sub.isNotBlank()) Text(sub, color = JarvisPalette.TextFaint, fontSize = 12.sp)
    }
}

/**
 * Inbox and durable action history. Only the approval registry supplies
 * challenges for the native review activity.
 */
@Composable
fun InboxTab(repo: JarvisRepository, onOpenBot: (String) -> Unit) {
    val approvals by repo.pendingApprovals.collectAsState()
    val actions by repo.actions.collectAsState()
    val actionError by repo.actionError.collectAsState()
    val connection by repo.connectionState.collectAsState()
    val connected = connection == DeviceClient.State.CONNECTED
    val context = LocalContext.current
    var showActions by rememberSaveable { mutableStateOf(false) }
    var messages by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(repo, connected, showActions) {
        if (!connected || showActions) return@LaunchedEffect
        while (true) {
            try {
                messages = repo.rpc("inbox.list", JsonObject().apply { addProperty("agent", "user"); addProperty("limit", 50) })
                    .getAsJsonArray("messages")?.mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }.orEmpty()
                error = null
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                error = "The inbox could not load."
            }
            delay(8000)
        }
    }
    val actionsByApproval = remember(actions) { actions.filter { it.approvalId.isNotBlank() }.associateBy { it.approvalId } }
    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PhoneHead("Inbox")
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(selected = !showActions, onClick = { showActions = false }, label = { Text("Inbox") })
            FilterChip(selected = showActions, onClick = { showActions = true }, label = { Text("Action history") })
        }
        LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!connected) {
                item {
                    Text(if (showActions) "Cindro Core is offline. Showing the last received action states." else "Cindro Core is offline.",
                        color = JarvisPalette.Warning, fontSize = 13.sp)
                }
            }
            if (showActions) {
                if (connected) actionError?.let { message ->
                    item { Text(message, color = JarvisPalette.Error, fontSize = 13.sp) }
                }
                if (connected && actionError == null && actions.isEmpty())
                    item { Text("No actions yet.", color = JarvisPalette.TextFaint, fontSize = 13.sp) }
                items(actions, key = { it.id }) { action ->
                    ActionHistoryCard(action, approvals[action.approvalId], connected, repo::cancelAction, repo::reviewUncertainAction)
                }
                return@LazyColumn
            }
            error?.let { e -> item { Text(e, color = JarvisPalette.TextFaint, fontSize = 13.sp) } }
            if (approvals.isNotEmpty()) {
                item { Label("Needs you") }
                items(approvals.values.toList(), key = { it.approvalId }) { approval ->
                    val action = actionsByApproval[approval.approvalId]
                    if (action != null) {
                        ActionHistoryCard(action, approval, connected, repo::cancelAction, repo::reviewUncertainAction)
                    } else {
                        RowCard(approval.title, "Review approval") {
                            if (connected) context.startActivity(ApprovalActivity.intent(context, approval))
                        }
                    }
                }
            }
            item { Label("From your bots") }
            if (messages.isEmpty() && error == null) item { Text("Nothing from your bots right now.", color = JarvisPalette.TextFaint, fontSize = 13.sp) }
            items(messages) { m ->
                val from = m.get("sender_name")?.asString ?: m.get("from")?.asString.orEmpty()
                val bot = m.get("conversation_bot_id")?.asString ?: m.get("from")?.asString ?: "exec"
                RowCard(m.get("body")?.asString ?: "", from) {
                    scope.launch {
                        runCatching { withContext(Dispatchers.IO) { repo.rpc("inbox.ack", JsonObject().apply { add("id", m.get("id")) }) } }
                    }
                    onOpenBot(if (bot == "system" || bot == "user") "exec" else bot)
                }
            }
        }
    }
}

/** Search tab: the palette on the phone — searches memories and chats, and asks. */
@Composable
fun SearchTab(
    repo: JarvisRepository,
    onAsk: (String) -> Unit,
    onOpenBot: (String) -> Unit,
    onOpenSession: (String) -> Unit,
) {
    var q by remember { mutableStateOf("") }
    var mems by remember { mutableStateOf<List<com.cindro.app.protocol.MemoryEntry>>(emptyList()) }
    var hits by remember { mutableStateOf<List<JsonObject>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var searching by remember { mutableStateOf(false) }
    var bots by remember { mutableStateOf<List<com.cindro.app.protocol.Bot>>(emptyList()) }
    LaunchedEffect(Unit) {
        runCatching { withContext(Dispatchers.IO) { repo.listBots(false) } }.onSuccess { bots = it }
    }
    LaunchedEffect(q) {
        val query = q.trim()
        mems = emptyList()
        hits = emptyList()
        error = null
        searching = query.length >= 2
        if (!searching) return@LaunchedEffect
        delay(250)
        try {
            val (memories, transcripts) = withContext(Dispatchers.IO) {
                val matches = repo.rpc("session.search", com.cindro.app.protocol.Params.of(
                    "q" to query, "limit" to 12, "context_window" to 0,
                )).getAsJsonArray("hits")?.mapNotNull { it.takeIf { item -> item.isJsonObject }?.asJsonObject }
                repo.searchMemory(query) to matches.orEmpty()
            }
            hits = transcripts
            mems = memories.take(6)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = "Search is unavailable. Check the connection to cindro-core."
        } finally {
            searching = false
        }
    }
    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PhoneHead("Search")
        Box(
            Modifier.padding(horizontal = 16.dp).fillMaxWidth()
                .background(JarvisPalette.BackgroundElevated, RoundedCornerShape(18.dp)).border(1.dp, JarvisPalette.Outline2, RoundedCornerShape(18.dp))
                .padding(horizontal = 16.dp, vertical = 14.dp),
        ) {
            if (q.isEmpty()) Text("Search memories and chats, or ask", color = JarvisPalette.TextFaint, fontSize = 15.sp)
            BasicTextField(
                q, { q = it }, singleLine = true,
                textStyle = TextStyle(color = JarvisPalette.TextPrimary, fontSize = 15.sp),
                cursorBrush = SolidColor(JarvisPalette.TextPrimary),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { if (q.isNotBlank()) onAsk(q.trim()) }),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (q.isNotBlank()) {
                item { Label("Ask") }
                item { RowCard("Ask Cindro: “${q.trim()}”", "Ask in Cindro’s conversation") { onAsk(q.trim()) } }
            }
            if (mems.isNotEmpty()) {
                item { Label("Memories") }
                items(mems) { m -> RowCard(m.content, m.kind) }
            }
            val matchingBots = bots.filter { q.isBlank() || it.name.contains(q.trim(), ignoreCase = true) }
            if (matchingBots.isNotEmpty()) {
                item { Label("Bots") }
                items(matchingBots, key = { it.id }) { b ->
                    RowCard(b.name, if (b.kind == "executive") "Executive" else "Specialist") { onOpenBot(b.id) }
                }
            }
            if (hits.isNotEmpty()) {
                item { Label("Conversations") }
                items(hits) { hit ->
                    val sid = hit.get("session_id").asString
                    val bot = bots.firstOrNull { it.standingSessionId == sid }
                    val title = hit.get("session_title")?.asString?.ifBlank { "Past transcript" } ?: "Past transcript"
                    val event = hit.getAsJsonObject("ev")
                    val excerpt = (event?.get("text") ?: event?.get("output"))
                        ?.takeIf { it.isJsonPrimitive }?.asString.orEmpty().take(140)
                    RowCard(bot?.name ?: title, excerpt) {
                        if (bot != null) onOpenBot(bot.id) else onOpenSession(sid)
                    }
                }
            }
            if (searching) item { RowCard("Searching…") }
            error?.let { message -> item { RowCard(message) } }
            if (q.trim().length >= 2 && !searching && error == null &&
                matchingBots.isEmpty() && mems.isEmpty() && hits.isEmpty()) {
                item { RowCard("No matching bots, memories, or messages.") }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}
