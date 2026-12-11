package com.cindro.app.ui.design

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.cindro.app.ui.face.FaceSpecLoader
import com.cindro.app.ui.theme.LocalAppearance

/**
 * Shared motion for every screen. The values come from the generated [DesignTokens]
 * (design/tokens.json → motion). Durations are scaled by Settings › Animation intensity.
 * When reduced motion is on, either in the app or because the OS animator scale is 0,
 * durations are 0, offsets and scales are neutral, and loops should not run
 * (check [MotionSpec.reduced]).
 *
 *     val m = cindroMotion()
 *     animateFloatAsState(target, m.tween(m.message, Motion.Spring))
 */
object Motion {
    private fun curve(v: FloatArray) = CubicBezierEasing(v[0], v[1], v[2], v[3])
    val Ease: Easing = curve(DesignTokens.curveEase)
    val Spring: Easing = curve(DesignTokens.curveSpring)
    val Soft: Easing = curve(DesignTokens.curveSoft)
}

@Immutable
class MotionSpec(val reduced: Boolean, private val intensity: Int) {
    fun d(base: Int): Int = if (reduced) 0 else base * intensity / 100

    val fast get() = d(DesignTokens.motionFast)
    val base get() = d(DesignTokens.motionBase)
    val slow get() = d(DesignTokens.motionSlow)
    val page get() = d(DesignTokens.motionPage)
    val push get() = d(DesignTokens.motionPush)
    val message get() = d(DesignTokens.motionMessage)
    val seg get() = d(DesignTokens.motionSeg)
    val segSize get() = d(DesignTokens.motionSegSize)
    val collapse get() = d(DesignTokens.motionCollapse)
    val rise get() = d(DesignTokens.motionRise)
    val toastIn get() = d(DesignTokens.motionToastIn)
    val crossfade get() = d(DesignTokens.motionCrossfade)

    // Loops and holds: not scaled by intensity. Loops must not run at all when [reduced].
    val shimmer get() = DesignTokens.motionShimmer
    val spinner get() = DesignTokens.motionSpinner
    val glow get() = DesignTokens.motionGlow
    val caretBlink get() = DesignTokens.motionCaretBlink
    val toastHold get() = DesignTokens.motionToastHold

    val pressScale get() = if (reduced) 1f else DesignTokens.motionPressScale
    val rowPressScale get() = if (reduced) 1f else DesignTokens.motionRowPressScale
    val modalFrom get() = if (reduced) 1f else DesignTokens.motionModalFrom
    val toastFrom get() = if (reduced) 1f else DesignTokens.motionToastFrom
    val messageFrom get() = if (reduced) 1f else DesignTokens.motionMessageFrom
    val pageRise get() = if (reduced) 0 else DesignTokens.motionPageRise
    val pushShift get() = if (reduced) 0 else DesignTokens.motionPushShift
    val messageRise get() = if (reduced) 0 else DesignTokens.motionMessageRise
    val riseShift get() = if (reduced) 0 else DesignTokens.motionRiseShift
    val toastRise get() = if (reduced) 0 else DesignTokens.motionToastRise
    val pageBlur get() = if (reduced) 0 else DesignTokens.motionPageBlur

    /** First item after 20 ms, then 40 ms apart, capped at 340 ms. */
    fun stagger(index: Int): Int = if (reduced) 0 else
        minOf(DesignTokens.motionStaggerCap, DesignTokens.motionStaggerFirst + DesignTokens.motionStaggerStep * maxOf(0, index))

    fun <T> tween(duration: Int, easing: Easing = Motion.Ease, delay: Int = 0): AnimationSpec<T> =
        if (reduced || duration <= 0) snap() else tween(duration, delay, easing)
}

/** The current motion settings: the app's own preference plus the OS animator scale. */
@Composable
fun cindroMotion(): MotionSpec {
    val appearance = LocalAppearance.current
    val context = LocalContext.current
    val osReduced = remember(context) { FaceSpecLoader.reducedMotion(context) }
    val reduced = appearance.reducedMotion || osReduced
    return remember(reduced, appearance.animationIntensity) { MotionSpec(reduced, appearance.animationIntensity) }
}
