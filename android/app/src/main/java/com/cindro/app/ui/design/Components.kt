package com.cindro.app.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.ui.theme.Geist
import com.cindro.app.ui.util.LocalHaptics
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

// Shared building blocks for the black-first redesign (M4 prototype / desktop QML:
// Btn.qml, Chip.qml, Seg.qml, CindroSwitch.qml). Colours, type and motion come from the
// generated DesignTokens and MotionSpec; no ripples, presses spring to .95 instead.

/** The dark palette as a [DesignTokens.Palette], to match [DesignTokens.light]. */
private val DarkPalette = DesignTokens.Palette(
    bg = DesignTokens.bg, s1 = DesignTokens.s1, s2 = DesignTokens.s2, s3 = DesignTokens.s3,
    s4 = DesignTokens.s4, line = DesignTokens.line, line2 = DesignTokens.line2,
    fg = DesignTokens.fg, mut = DesignTokens.mut, faint = DesignTokens.faint,
    amber = DesignTokens.amber, red = DesignTokens.red, green = DesignTokens.green,
    blue = DesignTokens.blue, amberDim = DesignTokens.amberDim, redDim = DesignTokens.redDim,
    greenDim = DesignTokens.greenDim, blueDim = DesignTokens.blueDim,
)

/** True when the light theme is showing (same test as JarvisPalette). */
@Composable
internal fun isCindroLight(): Boolean = MaterialTheme.colorScheme.background.luminance() > 0.5f

/** The token palette for the current theme. The accent is `MaterialTheme.colorScheme.primary`. */
@Composable
internal fun cindroColors(): DesignTokens.Palette = if (isCindroLight()) DesignTokens.light else DarkPalette

/** The ink colour of a status kind. */
internal fun DesignTokens.Palette.ink(kind: CindroKind): Color = when (kind) {
    CindroKind.Ok -> green
    CindroKind.Warn -> amber
    CindroKind.Bad -> red
    CindroKind.Info -> blue
    CindroKind.Neutral -> mut
}

/** A token type style (tokens.json → type) as Geist text. */
internal fun DesignTokens.TypeStyle.toTextStyle(): TextStyle = TextStyle(
    fontFamily = Geist,
    fontSize = size.sp,
    fontWeight = FontWeight(weight),
    letterSpacing = tracking.sp,
    lineHeight = (size * line).sp,
)

private val MinTouch = 48.dp

// ---------------------------------------------------------------- button

internal enum class CindroButtonVariant { Default, Pri, Amber, Danger, Ghost }

/**
 * The pill button (desktop Btn.qml). Default is s3 with a line2 hairline; [CindroButtonVariant.Pri]
 * is the accent (fg) with black text and a 4dp halo while pressed. Presses spring to .95, there
 * is no ripple, disabled is .4 alpha, and the touch target is at least 48dp (the pill itself
 * stays 32dp, or 24dp when [small]). [icon] is a [CindroIcons] name. [fillWidth] stretches the
 * pill to the width the caller gives it.
 */
@Composable
internal fun CindroButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: CindroButtonVariant = CindroButtonVariant.Default,
    small: Boolean = false,
    icon: String? = null,
    enabled: Boolean = true,
    fillWidth: Boolean = false,
) {
    val m = cindroMotion()
    val c = cindroColors()
    val light = isCindroLight()
    val scheme = MaterialTheme.colorScheme
    val haptics = LocalHaptics.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()

    val fill = when (variant) {
        CindroButtonVariant.Pri -> scheme.primary
        CindroButtonVariant.Amber -> c.amber
        CindroButtonVariant.Danger -> c.redDim
        CindroButtonVariant.Ghost -> if (pressed) c.s3 else Color.Transparent
        CindroButtonVariant.Default -> if (pressed) c.s4 else c.s3
    }
    val ink = when (variant) {
        CindroButtonVariant.Pri -> scheme.onPrimary
        CindroButtonVariant.Amber -> if (c.amber.luminance() > 0.4f) Color.Black else Color.White
        CindroButtonVariant.Danger -> if (light) c.red else Color(0xFFFFB3B5)
        CindroButtonVariant.Ghost -> if (pressed) c.fg else c.mut
        CindroButtonVariant.Default -> c.fg
    }
    val border = when (variant) {
        CindroButtonVariant.Pri -> scheme.primary
        CindroButtonVariant.Amber -> c.amber
        CindroButtonVariant.Danger -> c.red.copy(alpha = DesignTokens.tintDangerBorder)
        CindroButtonVariant.Ghost -> Color.Transparent
        CindroButtonVariant.Default -> c.line2
    }
    val haloColor = when {
        variant == CindroButtonVariant.Amber -> c.amber.copy(alpha = 0.16f)
        light -> Color.Black.copy(alpha = 0.08f)
        else -> Color.White.copy(alpha = 0.08f)
    }
    val hasHalo = variant == CindroButtonVariant.Pri || variant == CindroButtonVariant.Amber

    val fillAnim by animateColorAsState(fill, m.tween(m.d(200)), label = "btnFill")
    val inkAnim by animateColorAsState(ink, m.tween(m.d(200)), label = "btnInk")
    val halo by animateFloatAsState(if (hasHalo && pressed) 1f else 0f, m.tween(m.d(200)), label = "btnHalo")
    val scale by animateFloatAsState(if (pressed) m.pressScale else 1f, m.tween(m.fast, Motion.Spring), label = "btnPress")

    val style = (if (small) DesignTokens.typeButtonSm else DesignTokens.typeButton).toTextStyle()
        .copy(fontWeight = if (hasHalo) FontWeight.Medium else FontWeight.Normal)

    Box(
        modifier
            .sizeIn(minWidth = MinTouch, minHeight = MinTouch)
            .clickable(
                interactionSource = interaction,
                indication = null,
                enabled = enabled,
                role = Role.Button,
                onClick = { haptics?.tap(); onClick() },
            ),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            (if (fillWidth) Modifier.fillMaxWidth() else Modifier)
                .graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                    alpha = if (enabled) 1f else 0.4f
                }
                .drawBehind {
                    if (halo > 0f) {
                        // a 4dp ring just outside the pill (desktop: margins -4, border 4)
                        val w = 4.dp.toPx()
                        val e = w / 2
                        drawRoundRect(
                            color = haloColor.copy(alpha = haloColor.alpha * halo),
                            topLeft = Offset(-e, -e),
                            size = Size(size.width + 2 * e, size.height + 2 * e),
                            cornerRadius = CornerRadius(size.height / 2 + e),
                            style = Stroke(width = w),
                        )
                    }
                }
                .background(fillAnim, CircleShape)
                .border(1.dp, border, CircleShape)
                .padding(horizontal = if (small) 9.dp else 12.dp, vertical = if (small) 4.dp else 7.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (!icon.isNullOrEmpty()) CindroIcon(icon, if (small) 13.dp else 15.dp, inkAnim)
            if (text.isNotEmpty()) {
                Text(text, color = inkAnim, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// ---------------------------------------------------------------- chip

/**
 * A status chip (desktop Chip.qml): 11.5sp in a pill, padding 2×8. Tinted kinds use a 12%
 * fill and a 30% border (35% for [CindroKind.Bad]); neutral is s1 with a line2 hairline.
 */
@Composable
internal fun CindroChip(
    text: String,
    modifier: Modifier = Modifier,
    kind: CindroKind = CindroKind.Neutral,
    icon: String? = null,
    onClick: (() -> Unit)? = null,
) {
    val c = cindroColors()
    val haptics = LocalHaptics.current
    val interaction = remember { MutableInteractionSource() }
    val ink = c.ink(kind)
    val fill = if (kind == CindroKind.Neutral) c.s1 else ink.copy(alpha = DesignTokens.tintFill)
    val border = when (kind) {
        CindroKind.Neutral -> c.line2
        CindroKind.Bad -> ink.copy(alpha = DesignTokens.tintDangerBorder)
        else -> ink.copy(alpha = DesignTokens.tintBorder)
    }
    val click = if (onClick != null) {
        Modifier.clickable(
            interactionSource = interaction,
            indication = null,
            role = Role.Button,
            onClick = { haptics?.tap(); onClick() },
        )
    } else Modifier
    Row(
        modifier
            .then(click)
            .background(fill, CircleShape)
            .border(1.dp, border, CircleShape)
            .padding(horizontal = 8.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!icon.isNullOrEmpty()) CindroIcon(icon, 12.dp, ink)
        Text(text, color = ink, style = DesignTokens.typeChip.toTextStyle(), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// ---------------------------------------------------------------- segmented control

private data class SegBounds(val left: Float, val width: Float, val height: Float)

/**
 * A segmented control (desktop Seg.qml): one accent pill slides under the selected option
 * (position: MotionSpec.seg with the Spring curve; width: segSize with Ease) with a soft
 * white glow in the dark theme. Track is s2 with a line hairline; labels recolour over 300 ms.
 * [options] are (value, label) pairs.
 */
@Composable
internal fun <T> Seg(
    options: List<Pair<T, String>>,
    value: T,
    onPick: (T) -> Unit,
    modifier: Modifier = Modifier,
    small: Boolean = false,
) {
    val m = cindroMotion()
    val c = cindroColors()
    val light = isCindroLight()
    val scheme = MaterialTheme.colorScheme
    val haptics = LocalHaptics.current
    val bounds = remember { mutableStateMapOf<Int, SegBounds>() }
    val selected = options.indexOfFirst { it.first == value }
    val target = bounds[selected]
    val x = remember { Animatable(0f) }
    val w = remember { Animatable(0f) }
    var placed by remember { mutableStateOf(false) }

    LaunchedEffect(target) {
        val t = target ?: return@LaunchedEffect
        if (!placed) {
            x.snapTo(t.left)
            w.snapTo(t.width)
            placed = true
        } else {
            coroutineScope {
                launch { x.animateTo(t.left, m.tween(m.seg, Motion.Spring)) }
                launch { w.animateTo(t.width, m.tween(m.segSize, Motion.Ease)) }
            }
        }
    }

    val style = (if (small) DesignTokens.typeButtonSm else DesignTokens.typeButton).toTextStyle()
    Box(
        modifier
            .background(c.s2, CircleShape)
            .border(1.dp, c.line, CircleShape)
            .padding(4.dp),
    ) {
        if (placed && target != null) {
            val height = target.height.roundToInt()
            Box(
                Modifier
                    .offset { IntOffset(x.value.roundToInt(), 0) }
                    .layout { measurable, _ ->
                        val width = w.value.roundToInt().coerceAtLeast(0)
                        val p = measurable.measure(Constraints.fixed(width, height))
                        layout(width, height) { p.place(0, 0) }
                    }
                    .drawBehind {
                        if (!light) {
                            // `0 2px 10px rgba(255,255,255,.12)`: three soft rings, offset down 2dp
                            val dy = 2.dp.toPx()
                            for (i in 1..3) {
                                val e = (2 * i).dp.toPx()
                                drawRoundRect(
                                    color = Color.White.copy(alpha = 0.05f - (i - 1) * 0.015f),
                                    topLeft = Offset(-e, -e + dy),
                                    size = Size(size.width + 2 * e, size.height + 2 * e),
                                    cornerRadius = CornerRadius(size.height / 2 + e),
                                )
                            }
                        }
                    }
                    .background(scheme.primary, CircleShape),
            )
        }
        Row(
            Modifier.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            options.forEachIndexed { i, (optionValue, label) ->
                val on = i == selected
                val ink by animateColorAsState(if (on) scheme.onPrimary else c.mut, m.tween(m.base), label = "segInk")
                Box(
                    Modifier
                        .onGloballyPositioned { co ->
                            val p = co.positionInParent()
                            val b = SegBounds(p.x, co.size.width.toFloat(), co.size.height.toFloat())
                            if (bounds[i] != b) bounds[i] = b
                        }
                        .selectable(
                            selected = on,
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            role = Role.Tab,
                            onClick = { haptics?.tap(); onPick(optionValue) },
                        )
                        .padding(horizontal = if (small) 9.dp else 12.dp, vertical = if (small) 3.dp else 5.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        label,
                        color = ink,
                        style = style.copy(fontWeight = if (on) FontWeight.Medium else FontWeight.Normal),
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------- switch

/**
 * The one toggle (desktop CindroSwitch.qml): a 36×20 track with a 14dp knob, 200 ms Ease.
 * Checked: accent track, knob in the accent's ink. Unchecked: s3 track, line2 hairline, mut
 * knob. With [onCheckedChange] null it only displays (the row around it handles taps).
 */
@Composable
internal fun CindroSwitch(
    checked: Boolean,
    onCheckedChange: ((Boolean) -> Unit)?,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val m = cindroMotion()
    val c = cindroColors()
    val scheme = MaterialTheme.colorScheme
    val haptics = LocalHaptics.current
    val interaction = remember { MutableInteractionSource() }
    val dur = m.d(200)
    val track by animateColorAsState(if (checked) scheme.primary else c.s3, m.tween(dur), label = "swTrack")
    val edge by animateColorAsState(if (checked) scheme.primary else c.line2, m.tween(dur), label = "swEdge")
    val knob by animateColorAsState(if (checked) scheme.onPrimary else c.mut, m.tween(dur), label = "swKnob")
    val knobX by animateDpAsState(if (checked) 19.dp else 3.dp, m.tween(dur, Motion.Ease), label = "swKnobX")

    val toggle = if (onCheckedChange != null) {
        Modifier
            .sizeIn(minWidth = MinTouch, minHeight = MinTouch)
            .toggleable(
                value = checked,
                interactionSource = interaction,
                indication = null,
                enabled = enabled,
                role = Role.Switch,
                onValueChange = { haptics?.tap(); onCheckedChange(it) },
            )
    } else Modifier
    Box(modifier.then(toggle), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .alpha(if (enabled) 1f else 0.48f)
                .size(width = 36.dp, height = 20.dp)
                .background(track, CircleShape)
                .border(1.dp, edge, CircleShape),
        ) {
            Box(
                Modifier
                    .offset { IntOffset(knobX.roundToPx(), 3.dp.roundToPx()) }
                    .size(14.dp)
                    .background(knob, CircleShape),
            )
        }
    }
}
