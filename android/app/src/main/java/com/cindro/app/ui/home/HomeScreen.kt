package com.cindro.app.ui.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.net.DeviceClient
import com.cindro.app.protocol.Session
import com.cindro.app.ui.canvas.CanvasItem
import com.cindro.app.ui.chat.WidgetRenderer
import com.cindro.app.ui.theme.Avatar
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.QuickTile
import com.cindro.app.ui.theme.SectionHeader
import com.cindro.app.ui.theme.StatusDot
import com.cindro.app.ui.theme.StatusPill

private fun brainColor(brain: String?): Color = when (brain?.lowercase()) {
    "codex" -> JarvisPalette.Accent
    "claude" -> JarvisPalette.Warning
    "api" -> JarvisPalette.Violet
    else -> JarvisPalette.TextSecondary
}

private fun stateColor(state: String?): Color = when (state?.lowercase()) {
    "working", "running", "busy" -> JarvisPalette.Success
    "paused" -> JarvisPalette.Warning
    else -> JarvisPalette.TextSecondary
}

@Composable
fun HomeScreen(
    viewModel: HomeViewModel,
    onOpenSession: (String) -> Unit,
    onOpenVoice: (String) -> Unit,
    onAllSessions: () -> Unit,
    onTakeOver: () -> Unit,
    onCanvas: () -> Unit,
    onStop: () -> Unit = {},
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val conn by viewModel.connection.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val onCreateError: () -> Unit = {
        android.widget.Toast.makeText(
            context,
            "Couldn't start a new chat — check your connection and try again.",
            android.widget.Toast.LENGTH_SHORT,
        ).show()
    }
    HomeContent(
        state = state,
        online = conn == DeviceClient.State.CONNECTED,
        onNewChat = { viewModel.createSession(onCreated = onOpenSession, onError = onCreateError) },
        onVoice = { viewModel.createSession(onCreated = onOpenVoice, onError = onCreateError) },
        onOpenSession = onOpenSession,
        onAllSessions = onAllSessions,
        onTakeOver = onTakeOver,
        onCanvas = onCanvas,
        onStop = viewModel::stopAll,
        onClearMode = viewModel::clearMode,
    )
    LaunchedEffect(conn) { if (conn == DeviceClient.State.CONNECTED) viewModel.loadIncidents() }
}

@Composable
fun HomeContent(
    state: HomeUiState,
    online: Boolean,
    onNewChat: () -> Unit,
    onVoice: () -> Unit,
    onOpenSession: (String) -> Unit,
    onAllSessions: () -> Unit,
    onTakeOver: () -> Unit,
    onCanvas: () -> Unit,
    onStop: () -> Unit = {},
    onClearMode: () -> Unit = {},
) {
    val greeting = remember {
        when (java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)) {
            in 0..11 -> "Good morning"
            in 12..17 -> "Good afternoon"
            else -> "Good evening"
        }
    }

    Scaffold(
        containerColor = JarvisPalette.Background,
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = onNewChat,
                containerColor = JarvisPalette.Accent,
                contentColor = JarvisPalette.OnAccent,
                icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                text = { Text("New", fontWeight = FontWeight.Bold) },
            )
        },
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 8.dp, bottom = 96.dp),
        ) {
            item {
                // Header: spinning reactor + greeting (fades/slides in on entry).
                val appear = remember { androidx.compose.animation.core.Animatable(0f) }
                LaunchedEffect(Unit) {
                    appear.animateTo(1f, androidx.compose.animation.core.tween(420))
                }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .graphicsLayer {
                            alpha = appear.value
                            translationY = (1f - appear.value) * 18f
                        },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    com.cindro.app.ui.face.BotFace(
                        state = com.cindro.app.ui.face.FaceStates.forConnection(online),
                        size = 40.dp,
                        name = "Cindro",
                    )
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(greeting, style = MaterialTheme.typography.headlineMedium,
                            fontWeight = FontWeight.ExtraBold, color = JarvisPalette.TextPrimary)
                        Text(
                            if (online) "Cindro is on your laptop & ready." else "Connecting to Cindro…",
                            style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextSecondary,
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                StatusPill(
                    text = if (online) "ONLINE" else "OFFLINE",
                    color = if (online) JarvisPalette.Success else JarvisPalette.Warning,
                )
                Spacer(Modifier.height(20.dp))

                // Quick actions (2×2)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.weight(1f)) {
                        QuickTile(Icons.Filled.Add, "New chat", JarvisPalette.Accent, onNewChat)
                    }
                    Box(Modifier.weight(1f)) {
                        QuickTile(Icons.Filled.Computer, "Take over", JarvisPalette.Violet, onTakeOver)
                    }
                }
                Spacer(Modifier.height(10.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.weight(1f)) {
                        QuickTile(Icons.Filled.Mic, "Voice", JarvisPalette.Success, onVoice)
                    }
                    Box(Modifier.weight(1f)) {
                        QuickTile(Icons.Filled.Dashboard, "Canvas", JarvisPalette.Pink, onCanvas)
                    }
                }
                Spacer(Modifier.height(18.dp))
                // E11.07: STOP everything — one tap, no fingerprint, works with every model down.
                androidx.compose.material3.OutlinedButton(
                    onClick = onStop,
                    modifier = Modifier.fillMaxWidth(),
                    colors = androidx.compose.material3.ButtonDefaults.outlinedButtonColors(
                        contentColor = JarvisPalette.Error),
                ) { Text("■  Stop everything") }
                state.stopReport?.let {
                    Spacer(Modifier.height(6.dp))
                    Text(it, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                }
                if (state.modeLabel.isNotBlank()) {
                    Spacer(Modifier.height(12.dp))
                    GlowCard(modifier = Modifier.fillMaxWidth()) {
                        androidx.compose.foundation.layout.Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(state.modeLabel.uppercase(), style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Accent)
                                Text(state.modeDetail, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                            }
                            androidx.compose.material3.TextButton(onClick = onClearMode) { Text("Back to normal") }
                        }
                    }
                }
                if (state.authProblems.isNotEmpty()) {
                    Spacer(Modifier.height(12.dp))
                    GlowCard(modifier = Modifier.fillMaxWidth()) {
                        Column {
                            Text("SIGN-IN NEEDED", style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Error)
                            Text("Only work that uses these waits:", style = MaterialTheme.typography.bodySmall,
                                color = JarvisPalette.TextSecondary)
                            state.authProblems.forEach {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextPrimary)
                            }
                        }
                    }
                }
                if (state.incidents.isNotEmpty()) {
                    Spacer(Modifier.height(12.dp))
                    GlowCard(modifier = Modifier.fillMaxWidth()) {
                        Column {
                            Text("INCIDENTS", style = MaterialTheme.typography.labelSmall, color = JarvisPalette.Error)
                            state.incidents.forEach { i ->
                                Spacer(Modifier.height(6.dp))
                                Text("${i.kind.replace('_', ' ')} — ${i.summary}",
                                    style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextPrimary, maxLines = 2)
                                if (i.evidence.isNotBlank()) {
                                    Text(i.evidence, style = MaterialTheme.typography.labelSmall, color = JarvisPalette.TextSecondary)
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(18.dp))
                // E04.07: Devices card — server / laptop / phone, live.
                if (state.devices.isNotEmpty()) {
                    DevicesCard(state.devices, state.workWaiting)
                    Spacer(Modifier.height(18.dp))
                }
                SectionHeader("Jump back in", action = "All sessions", onAction = onAllSessions)
            }

            items(state.sessions.take(3), key = { it.id }) { session ->
                HomeSessionCard(session, onClick = { onOpenSession(session.id) })
                Spacer(Modifier.height(10.dp))
            }

            item {
                Spacer(Modifier.height(8.dp))
                SectionHeader("Live widget", action = "Canvas", onAction = onCanvas)
                LiveWidgetCard(state.latestCanvas)
            }
        }
    }
}

@Composable
private fun DevicesCard(devices: List<DeviceSummary>, workWaiting: Int) {
    GlowCard(modifier = Modifier.fillMaxWidth()) {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("DEVICES", style = MaterialTheme.typography.labelSmall,
                    color = JarvisPalette.TextSecondary, modifier = Modifier.weight(1f))
                if (workWaiting > 0) {
                    Text("$workWaiting waiting for a device", style = MaterialTheme.typography.labelSmall,
                        color = JarvisPalette.Warning)
                }
            }
            devices.forEach { d ->
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(8.dp).background(
                        if (d.online) JarvisPalette.Success else JarvisPalette.TextSecondary,
                        androidx.compose.foundation.shape.CircleShape))
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text("${d.name} · ${d.kind}", style = MaterialTheme.typography.bodyMedium,
                            color = JarvisPalette.TextPrimary, fontWeight = FontWeight.Medium)
                        Text(d.tools + if (d.waiting > 0 && d.kind != "server") " · ${d.waiting} waiting" else "",
                            style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                    }
                }
            }
        }
    }
}

@Composable
private fun HomeSessionCard(session: Session, onClick: () -> Unit) {
    GlowCard(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        contentPadding = PaddingValues(13.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Avatar(session.brain?.take(1) ?: "J", brainColor(session.brain))
            Spacer(Modifier.width(13.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    session.displayTitle, style = MaterialTheme.typography.titleMedium,
                    color = JarvisPalette.TextPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(5.dp))
                Row(verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    session.state?.let { StatusDot(it, stateColor(it)) }
                    val meta = listOfNotNull(session.brain, session.profile)
                        .joinToString(" · ") { it.replaceFirstChar(Char::uppercase) }
                    if (meta.isNotEmpty()) {
                        Text(meta, style = MaterialTheme.typography.bodySmall,
                            color = JarvisPalette.TextSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null,
                tint = JarvisPalette.TextFaint)
        }
    }
}

@Composable
private fun LiveWidgetCard(canvas: CanvasItem?) {
    Surface(
        shape = RoundedCornerShape(20.dp),
        color = JarvisPalette.Surface,
        border = BorderStroke(1.dp, JarvisPalette.Outline),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Box(Modifier.padding(15.dp)) {
            if (canvas != null) {
                Column {
                    Text(canvas.title.ifBlank { "Live canvas" },
                        style = MaterialTheme.typography.titleSmall, color = JarvisPalette.TextPrimary)
                    Spacer(Modifier.height(10.dp))
                    WidgetRenderer(canvas.specJson)
                }
            } else {
                Text(
                    "No live widgets yet — ask Cindro to show you a chart or a status card, and it'll appear here.",
                    style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextSecondary,
                )
            }
        }
    }
}
