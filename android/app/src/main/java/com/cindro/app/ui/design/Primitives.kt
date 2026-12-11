package com.cindro.app.ui.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

// Small motion primitives from the M4 prototype / desktop QML (ToastHost.qml, LiveDot.qml,
// Shimmer.qml, NeedGlow.qml). Every loop takes its timing from MotionSpec and does not run
// at all when MotionSpec.reduced is set.

/** easeInOutSine, the breathing curve of the desktop NeedGlow. */
private val SineInOut = CubicBezierEasing(0.37f, 0f, 0.63f, 1f)

// ---------------------------------------------------------------- toasts

/**
 * Draws the app's toasts (desktop ToastHost.qml): bottom-centre pills (s3 at 85%, padding
 * 8×14, 13sp, optional icon) that spring in (rise 16dp, scale .9 → 1, MotionSpec.toastIn),
 * hold 2.8 s, then fade out over 150 ms, stacked 8dp apart. Tap one to dismiss it early.
 * Mount once, over the whole app; show toasts with [Toasts.show]. The host lets touches
 * through everywhere except on the pills.
 */
@Composable
internal fun ToastHost(
    modifier: Modifier = Modifier,
    queue: ToastQueue = Toasts.queue,
    bottomMargin: Dp = 24.dp,
) {
    val items by queue.items.collectAsState()
    Column(
        modifier
            .fillMaxSize()
            .navigationBarsPadding()
            .imePadding()
            .padding(start = 24.dp, end = 24.dp, bottom = bottomMargin),
        verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.Bottom),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        for (item in items) {
            key(item.id) {
                ToastPill(item, onGone = { queue.dismiss(item.id) })
            }
        }
    }
}

@Composable
private fun ToastPill(item: ToastItem, onGone: () -> Unit) {
    val m = cindroMotion()
    val c = cindroColors()
    val fade = remember { Animatable(0f) }
    val grow = remember { Animatable(m.toastFrom) }
    val lift = remember { Animatable(m.toastRise.toFloat()) }
    var dismissed by remember { mutableStateOf(false) }

    LaunchedEffect(item.id) {
        coroutineScope {
            launch { fade.animateTo(1f, m.tween(m.fast)) }
            launch { grow.animateTo(1f, m.tween(m.toastIn, Motion.Spring)) }
            launch { lift.animateTo(0f, m.tween(m.toastIn, Motion.Spring)) }
        }
        withTimeoutOrNull(m.toastHold.toLong()) { snapshotFlow { dismissed }.first { it } }
        fade.animateTo(0f, m.tween(m.fast))
        onGone()
    }

    val ink = c.ink(item.kind).takeIf { item.kind != CindroKind.Neutral } ?: c.fg
    val edge = if (item.kind == CindroKind.Bad) c.red.copy(alpha = DesignTokens.tintDangerBorder) else c.line2
    Row(
        Modifier
            .graphicsLayer {
                alpha = fade.value
                scaleX = grow.value
                scaleY = grow.value
                translationY = lift.value.dp.toPx()
            }
            .semantics { liveRegion = LiveRegionMode.Polite }
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClickLabel = "Dismiss",
                onClick = { dismissed = true },
            )
            .background(c.s3.copy(alpha = 0.85f), CircleShape)
            .border(1.dp, edge, CircleShape)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!item.icon.isNullOrEmpty()) CindroIcon(item.icon, 15.dp, ink)
        Text(
            item.text,
            modifier = Modifier.weight(1f, fill = false),
            color = c.fg,
            style = DesignTokens.typeStatus.toTextStyle(),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

// ---------------------------------------------------------------- activity pill

internal enum class ActivityState { Running, Done, Failed, Ask }

/**
 * What a bot is doing, as one pill: 12.5sp, padding 6×11, s2 with a line hairline. Running
 * shows an 11dp arc spinner and a shimmer band; done a green check, failed a red x, and ask
 * an amber hand.
 */
@Composable
internal fun ActivityPill(
    text: String,
    state: ActivityState,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
) {
    val c = cindroColors()
    val interaction = remember { MutableInteractionSource() }
    val click = if (onClick != null) {
        Modifier.clickable(interactionSource = interaction, indication = null, onClick = onClick)
    } else Modifier
    Row(
        modifier
            .then(click)
            .background(c.s2, CircleShape)
            .border(1.dp, c.line, CircleShape)
            .shimmer(active = state == ActivityState.Running, shape = CircleShape)
            .padding(horizontal = 11.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when (state) {
            ActivityState.Running -> ArcSpinner(color = c.fg)
            ActivityState.Done -> CindroIcon("check", 12.dp, c.green)
            ActivityState.Failed -> CindroIcon("x", 12.dp, c.red)
            ActivityState.Ask -> CindroIcon("hand", 12.dp, c.amber)
        }
        Text(
            text,
            modifier = Modifier.weight(1f, fill = false),
            color = c.fg,
            style = DesignTokens.typeSmall.toTextStyle(),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** A 3/4 arc spinning once per MotionSpec.spinner (0.8 s); a still arc under reduced motion. */
@Composable
internal fun ArcSpinner(
    modifier: Modifier = Modifier,
    color: Color = cindroColors().fg,
    size: Dp = 11.dp,
    stroke: Dp = 1.6.dp,
) {
    val m = cindroMotion()
    val turn: State<Float>? = if (m.reduced) null else {
        rememberInfiniteTransition(label = "spinner").animateFloat(
            initialValue = 0f,
            targetValue = 360f,
            animationSpec = infiniteRepeatable(tween(m.spinner, easing = LinearEasing), RepeatMode.Restart),
            label = "spinnerTurn",
        )
    }
    Canvas(modifier.size(size)) {
        val s = stroke.toPx()
        rotate(turn?.value ?: 0f) {
            drawArc(
                color = color,
                startAngle = -90f,
                sweepAngle = 270f,
                useCenter = false,
                topLeft = Offset(s / 2, s / 2),
                size = Size(this.size.width - s, this.size.height - s),
                style = Stroke(width = s, cap = StrokeCap.Round),
            )
        }
    }
}

// ---------------------------------------------------------------- live dot

/**
 * A presence / live dot (desktop LiveDot.qml): [size] (7dp) with an 8dp glow in its colour
 * while [live]; [pulse] adds the slow breathing ring. Not live: a faint dot, no glow.
 */
@Composable
internal fun LiveDot(
    modifier: Modifier = Modifier,
    color: Color = cindroColors().green,
    live: Boolean = true,
    pulse: Boolean = false,
    size: Dp = 7.dp,
) {
    val m = cindroMotion()
    val faint = cindroColors().faint
    val ring: State<Float>? = if (live && pulse && !m.reduced) {
        // desktop: 0.7 → 1.25 over 1.3 s (OutCubic), then restart
        rememberInfiniteTransition(label = "liveDot").animateFloat(
            initialValue = 0.7f,
            targetValue = 1.25f,
            animationSpec = infiniteRepeatable(tween(1300, easing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f)), RepeatMode.Restart),
            label = "liveDotRing",
        )
    } else null
    Canvas(modifier.size(size)) {
        val r = this.size.minDimension / 2
        if (live) {
            val glow = r + 4.dp.toPx()
            drawCircle(color.copy(alpha = 0.18f * 0.9f), radius = glow * (ring?.value ?: 1f))
        }
        drawCircle(if (live) color else faint, radius = r)
    }
}

// ---------------------------------------------------------------- shimmer

/**
 * The running shimmer (desktop Shimmer.qml): a band of [highlight] (default s3) sweeping
 * across every MotionSpec.shimmer (1.6 s), drawn above the background and below the content,
 * clipped to [shape]'s bounds. Put it after the background in the chain. Static (no band)
 * under reduced motion or when not [active].
 */
internal fun Modifier.shimmer(
    active: Boolean = true,
    highlight: Color? = null,
    shape: androidx.compose.ui.graphics.Shape? = null,
): Modifier = composed {
    val m = cindroMotion()
    if (!active || m.reduced) return@composed Modifier
    val hi = highlight ?: cindroColors().s3
    val sweep by rememberInfiniteTransition(label = "shimmer").animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(m.shimmer, easing = LinearEasing), RepeatMode.Restart),
        label = "shimmerSweep",
    )
    val brushColors = listOf(hi.copy(alpha = 0f), hi.copy(alpha = 0.55f), hi.copy(alpha = 0f))
    val clipped = shape?.let { clipShape ->
        Modifier.graphicsLayer {
            this.shape = clipShape
            clip = true
        }
    } ?: Modifier
    clipped
        .drawWithContent {
            val band = maxOf(40.dp.toPx(), size.width * 0.6f)
            val x = -band + sweep * (size.width + band)
            clipRect {
                drawRect(
                    brush = Brush.horizontalGradient(brushColors, startX = x, endX = x + band),
                    topLeft = Offset(x, 0f),
                    size = Size(band, size.height),
                )
            }
            drawContent()
        }
}

// ---------------------------------------------------------------- need glow

/**
 * The "needs you" halo (desktop NeedGlow.qml): a soft amber glow around the element,
 * breathing between full and .45 opacity over MotionSpec.glow (3.2 s). It draws outside the
 * element's bounds, so put it before any clip in the chain. Steady under reduced motion.
 */
internal fun Modifier.needGlow(
    active: Boolean = true,
    radius: Dp = DesignTokens.radiusTile.dp,
    color: Color? = null,
): Modifier = composed {
    if (!active) return@composed Modifier
    val m = cindroMotion()
    val tint = color ?: cindroColors().amber
    val breath: State<Float>? = if (m.reduced) null else {
        rememberInfiniteTransition(label = "needGlow").animateFloat(
            initialValue = 1f,
            targetValue = 0.45f,
            animationSpec = infiniteRepeatable(tween(m.glow / 2, easing = SineInOut), RepeatMode.Reverse),
            label = "needGlowBreath",
        )
    }
    Modifier.drawBehind {
        val a = breath?.value ?: 1f
        val ring = 3.dp.toPx()
        val r = radius.toPx()
        // four 3dp rings stepping outward, fading (desktop: .07, .055, .04, .025)
        for (i in 0 until 4) {
            val e = i * ring + ring / 2
            drawRoundRect(
                color = tint.copy(alpha = (0.07f - i * 0.015f) * a),
                topLeft = Offset(-e, -e),
                size = Size(size.width + 2 * e, size.height + 2 * e),
                cornerRadius = CornerRadius(r + e),
                style = Stroke(width = ring),
            )
        }
    }
}
