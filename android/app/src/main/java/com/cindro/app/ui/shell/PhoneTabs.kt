package com.cindro.app.ui.shell

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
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
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.DeviceClient
import com.cindro.app.approvals.ApprovalActivity
import com.cindro.app.ui.design.CindroIcon
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.design.Motion
import com.cindro.app.ui.design.cindroColors
import com.cindro.app.ui.design.cindroMotion
import com.cindro.app.ui.theme.JarvisPalette
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The prototype .ph-nav: 68dp, a line on top, four tabs (see [PhoneTab]). The selected
 * tab's s3 pill grows in (`pillIn`: scaleX .4→1, alpha .3→1, spring, MotionSpec.message)
 * and its icon lifts 1dp and scales to 1.08. The Home badge is a 15dp amber circle that
 * grows into a pill for two or more digits.
 */
@Composable
fun PhoneTabBar(current: PhoneTab?, badge: Int, onPick: (PhoneTab) -> Unit) {
    val c = cindroColors()
    Column(Modifier.fillMaxWidth().background(c.bg)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
        Row(
            Modifier.fillMaxWidth().navigationBarsPadding().height(68.dp).padding(bottom = 8.dp).selectableGroup(),
            horizontalArrangement = Arrangement.SpaceAround,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PhoneTab.entries.forEach { t ->
                PhoneTabItem(t, on = t == current, badge = if (t == PhoneTab.HOME) phoneBadgeText(badge) else null) { onPick(t) }
            }
        }
    }
}

@Composable
private fun PhoneTabItem(tab: PhoneTab, on: Boolean, badge: String?, onClick: () -> Unit) {
    val c = cindroColors()
    val m = cindroMotion()
    val ink by animateColorAsState(if (on) c.fg else c.faint, m.tween(m.base), label = "tabInk")
    // pillIn: 0 → 1 each time the tab becomes selected (not when it is already selected
    // on first show); the spring curve overshoots a little, like the CSS keyframes.
    val grow = remember { Animatable(if (on) 1f else 0f) }
    LaunchedEffect(on) {
        if (!on) grow.snapTo(0f)
        else if (grow.value < 1f) {
            grow.snapTo(0f)
            grow.animateTo(1f, m.tween(m.message, Motion.Spring))
        }
    }
    val lift by animateFloatAsState(if (on) 1f else 0f, m.tween(m.base, Motion.Spring), label = "tabLift")
    Box(
        Modifier.width(64.dp).selectable(
            selected = on,
            interactionSource = remember { MutableInteractionSource() },
            indication = null,
            role = Role.Tab,
            onClick = onClick,
        ),
    ) {
        Column(
            Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Box(Modifier.size(56.dp, 30.dp), contentAlignment = Alignment.Center) {
                if (on) {
                    Box(
                        Modifier.matchParentSize().graphicsLayer {
                            val t = grow.value
                            scaleX = 0.4f + 0.6f * t
                            alpha = (0.3f + 0.7f * t).coerceIn(0f, 1f)
                        }.background(c.s3, CircleShape),
                    )
                }
                CindroIcon(
                    tab.icon, size = 20.dp, tint = ink, contentDescription = null,
                    modifier = Modifier.graphicsLayer {
                        val s = 1f + 0.08f * lift
                        scaleX = s
                        scaleY = s
                        translationY = -1.dp.toPx() * lift
                    },
                )
            }
            Text(tab.label, color = ink, fontSize = 11.sp, maxLines = 1)
        }
        if (badge != null) TabBadge(badge, Modifier.align(Alignment.TopEnd).offset(x = (-12).dp))
    }
}

/** 15dp amber dot with the count; two or more characters grow it into a pill. */
@Composable
private fun TabBadge(text: String, modifier: Modifier = Modifier) {
    val c = cindroColors()
    Box(
        modifier.height(15.dp).defaultMinSize(minWidth = 15.dp)
            .background(c.amber, CircleShape)
            .padding(horizontal = if (isPillBadge(text)) 4.dp else 0.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = Color.Black, fontSize = 10.sp, lineHeight = 10.sp, fontWeight = FontWeight.Bold,
            maxLines = 1, softWrap = false)
    }
}

/** The prototype .ph-head: a big plain title, with a back chevron on pushed pages. */
@Composable
fun PhoneHead(title: String, onBack: (() -> Unit)? = null) {
    Row(
        Modifier.statusBarsPadding().fillMaxWidth()
            .padding(start = if (onBack != null) 8.dp else 18.dp, end = 18.dp, top = 6.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            Box(
                Modifier.size(36.dp).clip(CircleShape).clickable(onClickLabel = "Back") { onBack() },
                contentAlignment = Alignment.Center,
            ) { CindroIcon("left", 16.dp, JarvisPalette.TextPrimary, contentDescription = "Back") }
        }
        Text(title, color = JarvisPalette.TextPrimary, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
    }
}

/**
 * The prototype .set-row, shared by the More hub and Settings: a 30dp icon tile (r9, s2,
 * line hairline), title and description, and a right chevron; the row itself is r12.
 */
@Composable
internal fun ShellListRow(icon: String, title: String, desc: String, onClick: () -> Unit) {
    val c = cindroColors()
    val tile = RoundedCornerShape(9.dp)
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(DesignTokens.radiusR2.dp)).clickable { onClick() }
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(30.dp).background(c.s2, tile).border(1.dp, c.line, tile), contentAlignment = Alignment.Center) {
            CindroIcon(icon, 15.dp, c.mut)
        }
        Column(Modifier.weight(1f)) {
            Text(title, color = JarvisPalette.TextPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.Medium,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (desc.isNotBlank()) Text(desc, color = c.faint, fontSize = 12.sp)
        }
        CindroIcon("right", 14.dp, c.faint)
    }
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
                    ActionHistoryCard(action, approvals[action.approvalId], connected, repo::cancelAction)
                }
                return@LazyColumn
            }
            error?.let { e -> item { Text(e, color = JarvisPalette.TextFaint, fontSize = 13.sp) } }
            if (approvals.isNotEmpty()) {
                item { Label("Needs you") }
                items(approvals.values.toList(), key = { it.approvalId }) { approval ->
                    val action = actionsByApproval[approval.approvalId]
                    if (action != null) {
                        ActionHistoryCard(action, approval, connected, repo::cancelAction)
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
    onBack: (() -> Unit)? = null,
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
        PhoneHead("Search", onBack)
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
