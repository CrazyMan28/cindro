package com.cindro.app.ui.boot

import android.os.Build
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.face.BotFace
import com.cindro.app.ui.face.FaceSpecLoader
import com.cindro.app.ui.theme.JarvisPalette
import com.google.gson.JsonObject
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val Ease = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private fun JsonObject.s(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
private fun JsonObject.i(k: String) = get(k)?.takeIf { it.isJsonPrimitive }?.asInt ?: 0

/**
 * M4 / E19.11: the phone boot sequence — the prototype's Boot, same as the
 * desktop (E18.12): dot -> eyes split -> face pops in (scale + blur) "Cindro
 * is waking up" -> status lines from REAL status.get {boot:true} -> "I'm up.
 * N things need you." with the team popping in -> fade. Tap skips; ui.prefs
 * boot=false turns it off; reduced motion shows the final state and fades.
 */
@Composable
fun BootSequence(repo: JarvisRepository?, onDone: () -> Unit) {
    val context = LocalContext.current
    val reduced = remember { FaceSpecLoader.reducedMotion(context) }
    var phase by remember { mutableIntStateOf(0) }
    var shown by remember { mutableIntStateOf(0) }
    var st by remember { mutableStateOf(JsonObject()) }
    val out = remember { Animatable(1f) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    var leaving by remember { mutableStateOf(false) }
    fun finish() {
        if (leaving) return
        leaving = true
        scope.launch { out.animateTo(0f, tween(600, easing = Ease)); onDone() }
    }

    LaunchedEffect(Unit) {
        // the device link may still be connecting: retry briefly
        repeat(8) {
            val got = runCatching {
                repo?.rpc("status.get", JsonObject().apply { addProperty("boot", true) })?.getAsJsonObject("boot")
            }.getOrNull()
            if (got != null) { st = got; return@LaunchedEffect }
            delay(450)
        }
    }
    LaunchedEffect(Unit) {
        if (reduced) { phase = 3; shown = 5; delay(900); finish(); return@LaunchedEffect }
        delay(700); phase = 1
        delay(800); phase = 2
        delay(400)
        repeat(5) { shown = it + 1; delay(330) }
        delay(150); phase = 3
        delay(1200); finish()
    }

    val ex = st.getAsJsonObject("executive")
    val exFace = ex?.getAsJsonObject("face")
    val lines = buildList {
        val server = st.getAsJsonObject("server")
        add("server" to "${server?.s("name")?.ifBlank { null } ?: "cindro-core"} · ${if (server != null) "online" else "connecting…"}")
        val devs = st.getAsJsonArray("devices")?.map { it.asJsonObject }.orEmpty()
        add("tailscale" to (devs.joinToString("  ") { "${it.s("kind")} ${if (it.get("online")?.asBoolean == true) "●" else "○"}" }
            .ifBlank { "no devices paired yet" }))
        add("bots" to "${st.i("bots_awake")} awake · ${st.i("sessions_live")} sessions live")
        add("memory" to "${st.i("memory_facts")} facts · ${st.i("memory_lessons")} lessons")
        val n = st.i("needs_you")
        add("you" to "$n thing${if (n == 1) "" else "s"} need you")
    }

    Box(
        Modifier.fillMaxSize().alpha(out.value).background(Color.Black)
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { finish() },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 560.dp).fillMaxWidth(0.9f),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(26.dp),
        ) {
            Box(Modifier.size(150.dp), contentAlignment = Alignment.Center) {
                when (phase) {
                    0 -> {
                        val t = rememberInfiniteTransition(label = "dot")
                        val sc by t.animateFloat(1f, 1.4f, infiniteRepeatable(tween(500), RepeatMode.Reverse), label = "dotS")
                        Box(Modifier.size(10.dp).scale(sc).background(Color.White.copy(alpha = 0.35f), CircleShape).padding(0.dp)) {
                            Box(Modifier.size(10.dp).background(Color.White, CircleShape))
                        }
                    }
                    1 -> {
                        val t = remember { Animatable(0f) }
                        LaunchedEffect(Unit) { t.animateTo(1f, spring(dampingRatio = 0.5f, stiffness = Spring.StiffnessLow)) }
                        Canvas(Modifier.size(140.dp)) {
                            val k = size.width / 100f
                            drawRoundRect(Color.White.copy(alpha = 0.5f * t.value.coerceIn(0f, 1f)), Offset(9 * k, 9 * k), Size(82 * k, 82 * k),
                                CornerRadius(28 * k), style = Stroke(2.4f * k))
                            val sx = 0.4f + 0.6f * t.value; val sy = 0.3f + 0.7f * t.value
                            for ((x0, dx) in listOf(31f to 14f, 59f to -14f)) {
                                val w = 10 * k * sx; val h = 20 * k * sy
                                val cx = (x0 + 5 + dx * (1 - t.value)) * k; val cy = 47 * k
                                drawRoundRect(Color.White, Offset(cx - w / 2, cy - h / 2), Size(w, h), CornerRadius(5 * k * sx))
                            }
                        }
                    }
                    else -> {
                        val t = remember { Animatable(if (reduced) 1f else 0f) }
                        LaunchedEffect(Unit) { t.animateTo(1f, spring(dampingRatio = 0.55f, stiffness = Spring.StiffnessMediumLow)) }
                        val blurDp = ((1f - t.value.coerceIn(0f, 1f)) * 8f).dp
                        BotFace(
                            modifier = Modifier.scale(0.2f + 0.8f * t.value).alpha((t.value * 1.5f).coerceIn(0f, 1f))
                                .then(if (Build.VERSION.SDK_INT >= 31 && blurDp.value > 0.2f) Modifier.blur(blurDp) else Modifier),
                            body = exFace?.s("body")?.ifBlank { null } ?: "blob",
                            color = exFace?.s("colour")?.ifBlank { null } ?: "#f4f4f5",
                            state = if (phase == 2) "thinking" else exFace?.s("state")?.ifBlank { null } ?: "happy",
                            size = 140.dp,
                        )
                    }
                }
            }
            Text(
                if (phase >= 2) (if (phase == 3) "I’m up. ${st.i("needs_you")} thing${if (st.i("needs_you") == 1) "" else "s"} need you."
                else "${ex?.s("name")?.ifBlank { null } ?: "Cindro"} is waking up") else "",
                color = JarvisPalette.TextPrimary, fontSize = 15.sp, modifier = Modifier.heightIn(min = 22.dp),
            )
            Column(Modifier.widthIn(max = 380.dp).fillMaxWidth().heightIn(min = 150.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                lines.take(shown).forEach { (k, v) ->
                    AnimatedVisibility(visible = true, enter = fadeIn(tween(300))) {
                        Row {
                            Text(k, color = JarvisPalette.TextFaint, fontFamily = FontFamily.Monospace, fontSize = 13.sp, modifier = Modifier.width(84.dp))
                            Spacer(Modifier.width(10.dp))
                            Text(v, color = JarvisPalette.TextSecondary, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                        }
                    }
                }
            }
            Row(Modifier.height(44.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                if (phase == 3) st.getAsJsonArray("team")?.map { it.asJsonObject }.orEmpty().forEachIndexed { i, b ->
                    val f = b.getAsJsonObject("face")
                    val t = remember { Animatable(if (reduced) 1f else 0f) }
                    LaunchedEffect(Unit) { delay(i * 80L); t.animateTo(1f, spring(dampingRatio = 0.45f, stiffness = Spring.StiffnessMedium)) }
                    BotFace(modifier = Modifier.scale(t.value).alpha(t.value.coerceIn(0f, 1f)),
                        body = f?.s("body")?.ifBlank { null } ?: "blob", color = f?.s("colour")?.ifBlank { null } ?: "#f4f4f5",
                        state = f?.s("state")?.ifBlank { null } ?: "idle", size = 40.dp)
                }
            }
        }
        Text("Tap to skip", color = JarvisPalette.TextFaint, fontSize = 12.sp,
            modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 24.dp))
    }
}
