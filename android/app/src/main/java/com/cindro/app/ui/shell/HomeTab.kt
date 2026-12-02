package com.cindro.app.ui.shell

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.face.BotFace
import com.google.gson.JsonObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val Ease = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()

/**
 * M4 / E19.03: the phone Home tab, the prototype PhHomeTab, from home.summary
 * (needs you, executive + team faces, latest briefing, mode, devices) and the
 * live approval count. Sections rise in staggered (.55s, 40ms steps).
 */
@Composable
fun HomeTab(repo: JarvisRepository, onTalk: () -> Unit, onInbox: () -> Unit, onOpenBot: (String) -> Unit) {
    var h by remember { mutableStateOf<JsonObject?>(null) }
    var offline by remember { mutableStateOf(false) }
    var tick by remember { mutableStateOf(0) }
    val scope = rememberCoroutineScope()
    val approvals by repo.pendingApprovalCount.collectAsState()
    LaunchedEffect(tick) {
        while (true) {
            runCatching { withContext(Dispatchers.IO) { repo.rpc("home.summary") } }
                .onSuccess { h = it; offline = false }.onFailure { offline = true }
            delay(15_000)
        }
    }
    val ex = h?.getAsJsonObject("executive")
    val exFace = ex?.getAsJsonObject("face")
    val needs = maxOf(h?.get("needs_you")?.asInt ?: 0, approvals)
    val mode = h?.getAsJsonObject("mode")
    val brief = h?.getAsJsonObject("briefing")
    val proposals = h?.getAsJsonArray("proposals")?.mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }.orEmpty()
    val team = h?.getAsJsonArray("team")?.mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }.orEmpty()
    val devs = h?.getAsJsonObject("devices")?.getAsJsonArray("devices")?.mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }.orEmpty()

    Column(Modifier.fillMaxSize().background(JarvisPalette.Background).statusBarsPadding()) {
        // .ph-head: mode chip on the right
        Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
            mode?.let { Chip(it.s("label").ifBlank { it.s("mode") }) }
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Rise(0) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    BotFace(body = exFace?.s("body")?.ifBlank { null } ?: "blob", color = exFace?.s("colour")?.ifBlank { null } ?: "#f4f4f5",
                        state = exFace?.s("state")?.ifBlank { null } ?: "idle", size = 78.dp)
                    Column {
                        Text(if (needs > 0) "$needs thing${if (needs > 1) "s" else ""} need${if (needs > 1) "" else "s"} you" else "All handled",
                            color = JarvisPalette.TextPrimary, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("${ex?.s("name")?.ifBlank { null } ?: "Cindro"} · ${SimpleDateFormat("h:mm", Locale.getDefault()).format(Date())} · ",
                                color = JarvisPalette.TextSecondary, fontSize = 13.sp)
                            Box(Modifier.size(7.dp).background(if (offline) JarvisPalette.Error else JarvisPalette.Success, CircleShape))
                            Text(if (offline) " cindro-core unreachable" else " cindro-core", color = JarvisPalette.TextSecondary, fontSize = 13.sp)
                        }
                    }
                }
            }
            if (needs > 0) Rise(1) {
                Card(onClick = onInbox) {
                    Text("Waiting on you", color = JarvisPalette.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                    Text("Approvals and decisions are in your Inbox. Approve with your fingerprint.", color = JarvisPalette.TextFaint, fontSize = 13.sp)
                }
            }
            proposals.take(3).forEachIndexed { i, p ->
                Rise(2 + i) {
                    Card {
                        val pl = p.getAsJsonObject("payload") ?: JsonObject()
                        Text(pl.s("summary").ifBlank { pl.s("title").ifBlank { pl.s("text").ifBlank { p.s("kind") + " proposal" } } },
                            color = JarvisPalette.TextPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        Text("Saved for your review; nothing is written yet.", color = JarvisPalette.TextFaint, fontSize = 12.sp)
                        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Pill("Approve", primary = true) {
                                scope.launch { runCatching { withContext(Dispatchers.IO) { repo.rpc("review.approve", JsonObject().apply { add("id", p.get("id")) }) } }; tick++ }
                            }
                            Pill("Reject") {
                                scope.launch { runCatching { withContext(Dispatchers.IO) { repo.rpc("review.reject", JsonObject().apply { add("id", p.get("id")) }) } }; tick++ }
                            }
                        }
                    }
                }
            }
            Rise(5) {
                Card {
                    Row(Modifier.fillMaxWidth()) {
                        Text("BRIEFING", color = JarvisPalette.TextFaint, fontSize = 11.sp, letterSpacing = 0.8.sp, modifier = Modifier.weight(1f))
                    }
                    Text(brief?.s("text")?.ifBlank { null } ?: brief?.s("summary")?.ifBlank { null }
                        ?: if (offline) "cindro-core isn’t reachable, so today’s briefing can’t load." else "No briefing yet today.",
                        color = JarvisPalette.TextPrimary, fontSize = 14.sp, lineHeight = 21.sp, modifier = Modifier.padding(top = 6.dp))
                    Row(Modifier.padding(top = 10.dp)) { Pill("Reply") { onTalk() } }
                }
            }
            if (team.isNotEmpty()) Rise(6) {
                Card {
                    Text("BOTS", color = JarvisPalette.TextFaint, fontSize = 11.sp, letterSpacing = 0.8.sp)
                    team.forEach { b ->
                        val f = b.getAsJsonObject("face")
                        Row(Modifier.fillMaxWidth().clickable { onOpenBot(b.s("id")) }.padding(vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            BotFace(body = f?.s("body")?.ifBlank { null } ?: "blob", color = f?.s("colour")?.ifBlank { null } ?: "#f4f4f5",
                                state = f?.s("state")?.ifBlank { null } ?: "idle", size = 26.dp, still = true)
                            Text(b.s("name"), color = JarvisPalette.TextPrimary, fontSize = 14.sp)
                        }
                    }
                }
            }
            if (devs.isNotEmpty()) Rise(7) {
                Card {
                    Text("DEVICES", color = JarvisPalette.TextFaint, fontSize = 11.sp, letterSpacing = 0.8.sp)
                    devs.forEach { d ->
                        val on = d.get("online")?.asBoolean == true
                        Row(Modifier.fillMaxWidth().padding(vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(d.s("name").ifBlank { d.s("kind") }, color = JarvisPalette.TextPrimary, fontSize = 14.sp, modifier = Modifier.weight(1f))
                            Chip(if (on) "online" else "offline", if (on) JarvisPalette.Success else JarvisPalette.TextFaint)
                        }
                    }
                }
            }
            Rise(8) { Pill("Talk to ${ex?.s("name")?.ifBlank { null } ?: "Cindro"}", primary = true) { onTalk() } }
            Spacer(Modifier.height(24.dp))
        }
    }
}

/** The prototype .stagger child: rise 12dp + fade, .55s, 40ms steps. */
@Composable
private fun Rise(order: Int, content: @Composable () -> Unit) {
    val t = remember { Animatable(0f) }
    LaunchedEffect(Unit) { delay(20L + minOf(order, 8) * 40L); t.animateTo(1f, tween(550, easing = Ease)) }
    Box(Modifier.graphicsLayer { alpha = t.value; translationY = (1f - t.value) * 12.dp.toPx() }) { content() }
}

@Composable
private fun Card(onClick: (() -> Unit)? = null, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(JarvisPalette.BackgroundElevated, RoundedCornerShape(18.dp))
            .border(1.dp, JarvisPalette.Outline, RoundedCornerShape(18.dp))
            .then(if (onClick != null) Modifier.clickable { onClick() } else Modifier)
            .padding(16.dp),
    ) { content() }
}

@Composable
private fun Chip(text: String, ink: Color = JarvisPalette.TextSecondary) {
    Text(text, color = ink, fontSize = 11.sp, modifier = Modifier
        .border(1.dp, JarvisPalette.Outline2, RoundedCornerShape(99.dp)).padding(horizontal = 10.dp, vertical = 3.dp))
}

@Composable
private fun Pill(text: String, primary: Boolean = false, onClick: () -> Unit) {
    Text(text, color = if (primary) JarvisPalette.OnAccent else JarvisPalette.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium,
        modifier = Modifier.background(if (primary) JarvisPalette.Accent else JarvisPalette.SurfaceVariant, RoundedCornerShape(99.dp))
            .clickable { onClick() }.padding(horizontal = 14.dp, vertical = 8.dp))
}
