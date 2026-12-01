package com.cindro.app.ui.face

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import com.cindro.app.ui.theme.LocalAppearance
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** The executive's identity defaults (CINDRO_PLAN 034): white blob, calm. */
object ExecutiveFace {
    const val BODY = "blob"
    const val COLOR = "#f4f4f5"
    const val PERSONALITY = "calm"
}

/**
 * A living bot face. Identity is [body] + [color] + [personality] — the personality
 * decides all motion (tempo, signature tricks); nothing here lets a user pick an
 * animation. [state] is an INPUT computed from real signals (see [FaceStates]); the face
 * never invents one.
 *
 * Live behaviour (blinks, glances, random personality tricks, tap reactions, press
 * squash) runs only when the face is big enough (spec `minLiveSizePx`), not [still], and
 * the OS animator scale is not 0. With reduced motion there are no loops or tricks:
 * the expression and a static decor frame still show the state.
 */
@Composable
fun BotFace(
    modifier: Modifier = Modifier,
    body: String = ExecutiveFace.BODY,
    color: String = ExecutiveFace.COLOR,
    personality: String = ExecutiveFace.PERSONALITY,
    state: String = FaceStates.IDLE,
    size: Dp = 40.dp,
    still: Boolean = false,
    name: String? = null,
    /** Test/gallery override; null = follow Settings.Global.ANIMATOR_DURATION_SCALE. */
    reducedMotion: Boolean? = null,
) {
    val context = LocalContext.current
    val motion = remember { FaceSpecLoader.motion(context) }
    val spec = motion.spec
    val st = spec.resolveState(state)
    val pers = spec.resolvePersonality(personality)
    val bodyName = spec.resolveBody(body)
    val tint = remember(color) { Color(parseFaceColor(color) ?: parseFaceColor(ExecutiveFace.COLOR)!!) }
    val reduced = reducedMotion ?: (LocalAppearance.current.reducedMotion || remember { FaceSpecLoader.reducedMotion(context) })
    val live = !still && size.value >= spec.timers.minLiveSizePx && !reduced
    val tempo = spec.personality(pers).tempo

    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val running = !still && !reduced && lifecycle.isAtLeast(Lifecycle.State.STARTED)

    // One monotonic frame clock; every timestamp below is on it.
    val now = remember { mutableLongStateOf(0L) }
    val stateSince = remember { mutableLongStateOf(0L) }
    val trick = remember { mutableStateOf<String?>(null) }
    val trickSince = remember { mutableLongStateOf(0L) }
    val trickUntil = remember { mutableLongStateOf(0L) }
    val blinkAt = remember { mutableLongStateOf(FaceMotion.NEVER) }
    val lookFromX = remember { mutableFloatStateOf(0f) }
    val lookFromY = remember { mutableFloatStateOf(0f) }
    val lookToX = remember { mutableFloatStateOf(0f) }
    val lookToY = remember { mutableFloatStateOf(0f) }
    val lookSince = remember { mutableLongStateOf(FaceMotion.NEVER) }
    val pressDownAt = remember { mutableLongStateOf(FaceMotion.NEVER) }
    val pressUpAt = remember { mutableLongStateOf(FaceMotion.NEVER) }
    val currentState by rememberUpdatedState(st)
    val scheduler = remember { FaceScheduler(spec) }

    fun startTrick(name: String, durationMs: Long) {
        trick.value = name
        trickSince.longValue = now.longValue
        trickUntil.longValue = now.longValue + durationMs
    }

    LaunchedEffect(st) { stateSince.longValue = now.longValue }

    LaunchedEffect(running) {
        if (!running) return@LaunchedEffect
        while (isActive) withFrameMillis { now.longValue = it }
    }

    LaunchedEffect(running, live, pers) {
        if (!running) return@LaunchedEffect
        val t = spec.timers
        launch {
            while (isActive) {
                delay(scheduler.nextBlinkDelayMs(tempo))
                blinkAt.longValue = now.longValue
                if (scheduler.doubleBlink()) {
                    delay(t.doubleBlinkGapMs)
                    blinkAt.longValue = now.longValue
                }
            }
        }
        if (!live) return@LaunchedEffect
        launch {
            while (isActive) {
                delay(scheduler.nextGlanceDelayMs(tempo))
                if (currentState != FaceStates.THINKING) {
                    val g = scheduler.glance()
                    lookFromX.floatValue = lookToX.floatValue
                    lookFromY.floatValue = lookToY.floatValue
                    lookToX.floatValue = g.x
                    lookToY.floatValue = g.y
                    lookSince.longValue = now.longValue
                }
            }
        }
        launch {
            while (isActive) {
                delay(scheduler.nextTrickDelayMs(tempo))
                scheduler.pickTrick(pers, currentState)?.let { startTrick(it, t.trickDurationMs) }
            }
        }
    }

    // Press squash timing/curves live in FaceMotion.pressAmount (prototype CSS), not Compose.
    val tapModifier = if (still || reduced) Modifier else Modifier.pointerInput(live) {
        detectTapGestures(
            onPress = {
                pressDownAt.longValue = now.longValue
                tryAwaitRelease()
                pressUpAt.longValue = now.longValue
            },
            onTap = { if (live) startTrick(scheduler.pickTapTrick(), spec.timers.tapTrickDurationMs) },
        )
    }

    val label = (name?.let { "$it, " } ?: "") + spec.label(st)
    Canvas(
        modifier
            .size(size)
            .semantics {
                contentDescription = label
                role = Role.Image
            }
            .then(tapModifier),
    ) {
        val t = now.longValue
        val activeTrick = trick.value?.takeIf { t < trickUntil.longValue }
        val pose = motion.pose(
            st, pers,
            FaceClock(
                nowMs = t,
                stateSinceMs = stateSince.longValue,
                trick = activeTrick,
                trickSinceMs = trickSince.longValue,
                blinkAtMs = blinkAt.longValue,
                lookFromX = lookFromX.floatValue,
                lookFromY = lookFromY.floatValue,
                lookToX = lookToX.floatValue,
                lookToY = lookToY.floatValue,
                lookSinceMs = lookSince.longValue,
                pressDownAtMs = pressDownAt.longValue,
                pressUpAtMs = pressUpAt.longValue,
            ),
            reduced,
        )
        FaceRenderer.draw(this, spec, bodyName, tint, st, pose)
    }
}
