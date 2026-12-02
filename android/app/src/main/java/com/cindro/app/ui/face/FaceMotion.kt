package com.cindro.app.ui.face

import kotlin.math.abs
import kotlin.random.Random

/**
 * All bot-face motion math, pure Kotlin (JVM-testable): keyframe interpolation with the
 * spec's cubic-bezier curves, the expression pick, and the decor cycles. The Compose
 * [BotFace] and the bitmap renderer only feed it a [FaceClock] and draw the [FacePose].
 *
 * Semantics: spec `motionModel` (checked against design/face-fixtures.json); fine values
 * from spec `details`. Mirrors desktop/qml/FaceMotion.js so both apps move identically.
 */
class FaceMotion(val spec: FaceSpec, curves: Map<String, FloatArray>) {

    private val easings: Map<String, CubicBezier> = curves.mapValues { (_, c) -> CubicBezier(c[0], c[1], c[2], c[3]) }
    private val det = spec.details
    val decor = Decor(det)
    private val lookCurve = CubicBezier.of(det.lookCurve)
    private val blinkCurve = CubicBezier.of(det.blinkCurve)
    private val pressCurve = CubicBezier.of(det.pressCurve)
    private val hoverCurve = CubicBezier.of(det.hoverCurve)

    /** Easing for a named curve; unknown / null = CSS `ease-in-out` (the prototype's default). */
    fun easing(name: String?): CubicBezier = name?.let { easings[it] } ?: CubicBezier.EASE_IN_OUT

    /** Duration of one cycle of [anim] for a personality [tempo]. */
    fun cycleMs(anim: FaceSpec.Anim, tempo: Float): Long =
        if (anim.tempo) (anim.ms * tempo).toLong() else anim.ms

    private val curveCache = HashMap<FaceSpec.Anim, CubicBezier>()

    /** The exact per-segment curve of [anim] (spec `curve`; legacy name; else ease-in-out). */
    fun curveOf(anim: FaceSpec.Anim): CubicBezier = synchronized(curveCache) {
        curveCache.getOrPut(anim) {
            anim.curve?.let { CubicBezier(it[0], it[1], it[2], it[3]) } ?: easing(anim.easing)
        }
    }

    /** Interpolate [anim]'s keyframes at normalised progress [p] in [0,1] (spec `motionModel`). */
    fun sampleAt(anim: FaceSpec.Anim, p: Float): Xf = sampleFrames(anim.frames, p, curveOf(anim))

    /** State-loop transform [elapsedMs] after entering [state]. */
    fun stateXf(state: String, elapsedMs: Long, tempo: Float): Xf {
        val anim = spec.stateLoops[state] ?: return Xf.IDENTITY
        val cyc = cycleMs(anim, tempo)
        if (cyc <= 0L || anim.frames.isEmpty()) return Xf.IDENTITY
        if (anim.once && elapsedMs >= cyc) return Xf.IDENTITY
        val p = (floorMod(elapsedMs, cyc)).toFloat() / cyc
        return sampleAt(anim, p)
    }

    /** Trick transform [elapsedMs] after it started; identity once all repeats are done. */
    fun trickXf(trick: String, elapsedMs: Long): Xf {
        val anim = spec.tricks[trick] ?: return Xf.IDENTITY
        if (anim.ms <= 0L || elapsedMs < 0L || elapsedMs >= anim.ms * anim.repeat) return Xf.IDENTITY
        return sampleAt(anim, (elapsedMs % anim.ms).toFloat() / anim.ms)
    }

    /** Pivot for a trick's transform (spec `pivot` override, else the layer pivot). */
    fun trickPivot(trick: String?): FaceSpec.Vec = trick?.let { spec.tricks[it]?.pivot } ?: spec.pivot

    /** Which layer a trick moves: `react` (whole body) or `look` (eyes/mouth only, e.g. scan). */
    fun trickLayer(trick: String?): String = trick?.let { spec.tricks[it]?.layer } ?: "react"

    /** The expression for a state + active trick, by the spec's ordered `pick` rules. */
    fun expression(state: String, trick: String?): String {
        val vars = mapOf("state" to state, "trick" to trick)
        for (r in spec.expressions.pick) {
            if (r.condition == null || r.condition.matches(vars)) return r.expr
        }
        return "normal"
    }

    fun blush(expr: String, trick: String?): Boolean =
        spec.expressions.blushWhen.matches(mapOf("expr" to expr, "trick" to trick))

    /**
     * Compose the full pose for one frame. [reduced] = OS reduced motion: no loops, no
     * tricks, no blinks; decor is drawn in a static, visible frame so the state still reads.
     */
    fun pose(state: String, personality: String?, clock: FaceClock, reduced: Boolean): FacePose {
        val tempo = spec.personality(personality).tempo
        val trick = if (reduced) null else clock.trick
        val expr = expression(state, trick)
        val ex = spec.expressions
        if (reduced) {
            val look = if (state == "thinking") ex.thinkingLook else FaceSpec.Vec(0f, 0f)
            return FacePose(
                expr = expr, trick = null, blush = blush(expr, null),
                lookX = look.x, lookY = look.y,
                // Static decor frame (as desktop BotFace.qml): dots full, wave/z at peak, no drift.
                thinkDotAlpha = FloatArray(spec.decor.thinkDots.size) { 1f },
                waveAlpha = FloatArray(spec.decor.waves.size) { det.wave.peak },
                waveDx = FloatArray(spec.decor.waves.size) { 0f },
                zzAlpha = FloatArray(spec.decor.zz.size) { det.zz.peak },
                zzDx = FloatArray(spec.decor.zz.size) { 0f },
                zzDy = FloatArray(spec.decor.zz.size) { 0f },
            )
        }
        val now = clock.nowMs
        val trickT = now - clock.trickSinceMs
        val trickXf = trick?.let { trickXf(it, trickT) } ?: Xf.IDENTITY
        val trickOnLook = trickLayer(trick) == "look"

        // Look: thinking pins the gaze up-right; otherwise ease toward the latest glance.
        val base = if (state == "thinking") ex.thinkingLook else lookAt(clock, now)
        val lookX = base.x + if (trickOnLook) trickXf.tx else 0f
        val lookY = base.y + if (trickOnLook) trickXf.ty else 0f

        val d = spec.decor
        val orbit = d.orbits[state]
        val orbitCycle = when {
            orbit == null -> 1L
            orbit.tempoScaled -> (orbit.spinMs * tempo).toLong()
            else -> orbit.spinMs
        }

        return FacePose(
            react = if (trickOnLook) Xf.IDENTITY else trickXf,
            reactPivot = trickPivot(trick),
            state = stateXf(state, now - clock.stateSinceMs, tempo),
            squash = pressSquash(clock, now),
            expr = expr,
            trick = trick,
            blush = blush(expr, trick),
            lookX = lookX,
            lookY = lookY,
            eyeScaleY = if (expr == "normal") blinkScale(now - clock.blinkAtMs, spec.timers.blinkCloseMs, det.blinkMs, det.blinkScaleY, blinkCurve) else 1f,
            mouthScaleY = decor.mouth(now, ex.mouthFlapMs),
            heartScale = decor.heart(now, ex.loveBeatMs),
            dizzyDeg = decor.spin(now, ex.dizzySpinMs),
            orbitDeg = if (orbit != null) decor.spin(now, orbitCycle) else 0f,
            thinkDotAlpha = FloatArray(d.thinkDots.size) { i ->
                decor.thinkDot(decor.phase(now - i * d.thinkStaggerMs, d.thinkCycleMs))
            },
            waveAlpha = FloatArray(d.waves.size) { i -> decor.waveAlpha(decor.phase(now - i * d.wavesStaggerMs, d.wavesCycleMs)) },
            waveDx = FloatArray(d.waves.size) { i -> decor.waveDx(decor.phase(now - i * d.wavesStaggerMs, d.wavesCycleMs)) },
            zzAlpha = FloatArray(d.zz.size) { i -> decor.zzAlpha(decor.phase(now - i * det.zzStaggerMs, d.zzCycleMs)) },
            zzDx = FloatArray(d.zz.size) { i -> decor.zzOffset(decor.phase(now - i * det.zzStaggerMs, d.zzCycleMs)).x },
            zzDy = FloatArray(d.zz.size) { i -> decor.zzOffset(decor.phase(now - i * det.zzStaggerMs, d.zzCycleMs)).y },
        )
    }

    /**
     * Press squash (prototype `.bf.gb:active .gb-squash`): in over `press.ms` on
     * `details.pressCurve`, back out over `hoverSquash.ms` on `details.hoverCurve`.
     */
    fun pressAmount(c: FaceClock, now: Long): Float {
        val inMs = spec.interaction.press.ms.toFloat().coerceAtLeast(1f)
        val outMs = spec.interaction.hover.ms.toFloat().coerceAtLeast(1f)
        if (c.pressDownAtMs == NEVER) return 0f
        val down = c.pressUpAtMs == NEVER || c.pressUpAtMs < c.pressDownAtMs
        if (down) return pressCurve.transform(((now - c.pressDownAtMs) / inMs).coerceIn(0f, 1f))
        val atRelease = pressCurve.transform(((c.pressUpAtMs - c.pressDownAtMs) / inMs).coerceIn(0f, 1f))
        return atRelease * (1f - hoverCurve.transform(((now - c.pressUpAtMs) / outMs).coerceIn(0f, 1f)))
    }

    private fun pressSquash(c: FaceClock, now: Long): Xf {
        val k = pressAmount(c, now)
        if (k == 0f) return Xf.IDENTITY
        return Xf(sx = lerp(1f, spec.interaction.press.sx, k), sy = lerp(1f, spec.interaction.press.sy, k))
    }

    private fun lookAt(c: FaceClock, now: Long): FaceSpec.Vec {
        val dur = spec.interaction.lookTransitionMs
        val p = if (dur <= 0) 1f else ((now - c.lookSinceMs).toFloat() / dur).coerceIn(0f, 1f)
        val e = lookCurve.transform(p)
        return FaceSpec.Vec(lerp(c.lookFromX, c.lookToX, e), lerp(c.lookFromY, c.lookToY, e))
    }

    companion object {
        /** "Never happened" timestamp for [FaceClock] fields. */
        const val NEVER = Long.MIN_VALUE / 2

        /**
         * Eye scaleY [sinceBlinkMs] after a blink started: a [transMs] ease-out close to
         * [closedY] (the `.blink` CSS transition), held until [closeMs], then a reopen.
         * Defaults are spec `details` (blinkMs 85, blinkScaleY 0.1).
         */
        fun blinkScale(sinceBlinkMs: Long, closeMs: Long, transMs: Long = 85, closedY: Float = 0.1f, curve: CubicBezier = CubicBezier.EASE_OUT): Float {
            val tr = transMs.toFloat().coerceAtLeast(1f)
            val t = sinceBlinkMs.toFloat()
            return when {
                sinceBlinkMs < 0 -> 1f
                t < tr -> lerp(1f, closedY, curve.transform(t / tr))
                t < closeMs -> closedY
                t < closeMs + tr -> lerp(closedY, 1f, curve.transform((t - closeMs) / tr))
                else -> 1f
            }
        }

        /** Per-segment keyframe interpolation (CSS animation-timing-function semantics). */
        fun sampleFrames(frames: List<FaceSpec.Keyframe>, p: Float, ease: CubicBezier): Xf {
            if (frames.isEmpty()) return Xf.IDENTITY
            val frames = if (frames.zipWithNext().all { (a, b) -> a.t <= b.t }) frames else frames.sortedBy { it.t }
            val t = p.coerceIn(0f, 1f)
            if (t <= frames.first().t) return frames.first().xf()
            if (t >= frames.last().t) return frames.last().xf()
            for (i in 0 until frames.size - 1) {
                val a = frames[i]
                val b = frames[i + 1]
                if (t >= a.t && t <= b.t) {
                    val span = b.t - a.t
                    val u = if (span <= 0f) 1f else (t - a.t) / span
                    val e = ease.transform(u)
                    return Xf(
                        tx = lerp(a.tx, b.tx, e),
                        ty = lerp(a.ty, b.ty, e),
                        rot = lerp(a.rot, b.rot, e),
                        sx = lerp(a.sx, b.sx, e),
                        sy = lerp(a.sy, b.sy, e),
                    )
                }
            }
            return frames.last().xf()
        }

        private fun FaceSpec.Keyframe.xf() = Xf(tx, ty, rot, sx, sy)

        fun lerp(a: Float, b: Float, t: Float) = a + (b - a) * t

        fun floorMod(a: Long, b: Long): Long = ((a % b) + b) % b
    }

    /**
     * Decor cycles (prototype `tdot`, `gbWave`, `zz`, `gbMouth`, `gbBeat`, `spin`), every
     * amplitude and curve from spec `details` — same formulas as desktop/qml/FaceMotion.js.
     */
    class Decor(private val d: FaceSpec.Details) {
        private val dot = CubicBezier.of(d.dotCurve)
        private val mouthC = CubicBezier.of(d.mouthCurve)
        private val heartC = CubicBezier.of(d.heartCurve)
        private val wave = CubicBezier.of(d.wave.curve)
        private val zz = CubicBezier.of(d.zz.curve)

        /** A 0..1 phase of a staggered element (CSS animation-delay). */
        fun phase(t: Long, cycle: Long): Float =
            if (cycle <= 0) 0f else floorMod(t, cycle).toFloat() / cycle

        /** `spin`: linear 0→360°. */
        fun spin(t: Long, cycle: Long): Float = phase(t, cycle) * 360f

        /** `tdot`: opacity lo → hi @50% → lo, dotCurve per half. */
        fun thinkDot(p: Float): Float {
            val lo = d.dotOpacity.x
            val hi = d.dotOpacity.y
            return if (p < 0.5f) lerp(lo, hi, dot.transform(p / 0.5f))
            else lerp(hi, lo, dot.transform((p - 0.5f) / 0.5f))
        }

        private fun pulse(p: Float, w: FaceSpec.Pulse, c: CubicBezier): Float =
            if (p < w.peakAt) w.peak * c.transform(p / w.peakAt)
            else w.peak * (1f - c.transform((p - w.peakAt) / (1f - w.peakAt)))

        /** `gbWave`: opacity 0 → peak @peakAt → 0. */
        fun waveAlpha(p: Float): Float = pulse(p, d.wave, wave)

        /** `gbWave`: translateX dx[0] → dx[1] over the whole cycle. */
        fun waveDx(p: Float): Float = lerp(d.wave.from.x, d.wave.to.x, wave.transform(p))

        /** `zz`: opacity 0 → peak @peakAt → 0. */
        fun zzAlpha(p: Float): Float = pulse(p, d.zz, zz)

        /** `zz`: drift (0,0) → drift. */
        fun zzOffset(p: Float): FaceSpec.Vec {
            val e = zz.transform(p)
            return FaceSpec.Vec(d.zz.to.x * e, d.zz.to.y * e)
        }

        /** `gbMouth`: scaleY flap[0] ↔ flap[1], details.mouthCurve, alternate (a full cycle is 2×flap). */
        fun mouth(t: Long, flapMs: Long): Float {
            if (flapMs <= 0) return 1f
            val p = phase(t, flapMs * 2) * 2f
            val u = if (p <= 1f) p else 2f - p
            return lerp(d.mouthFlap.x, d.mouthFlap.y, mouthC.transform(u))
        }

        /** `gbBeat`: scale 1 → heartBeatScale → 1, details.heartCurve. */
        fun heart(t: Long, beatMs: Long): Float {
            val p = phase(t, beatMs)
            val u = if (p < 0.5f) p / 0.5f else (1f - p) / 0.5f
            return lerp(1f, d.heartBeatScale, heartC.transform(u))
        }
    }
}

/** A 2D transform as CSS writes it: translate(tx,ty) rotate(rot°) scale(sx,sy) about a pivot. */
data class Xf(
    val tx: Float = 0f,
    val ty: Float = 0f,
    val rot: Float = 0f,
    val sx: Float = 1f,
    val sy: Float = 1f,
) {
    val isIdentity: Boolean get() = tx == 0f && ty == 0f && rot == 0f && sx == 1f && sy == 1f

    companion object {
        val IDENTITY = Xf()
    }
}

/**
 * Everything time-dependent a renderer needs, as absolute millisecond timestamps on one
 * monotonic clock ([FaceMotion.NEVER] = has not happened).
 */
data class FaceClock(
    val nowMs: Long = 0L,
    val stateSinceMs: Long = 0L,
    val trick: String? = null,
    val trickSinceMs: Long = 0L,
    val blinkAtMs: Long = FaceMotion.NEVER,
    val lookFromX: Float = 0f,
    val lookFromY: Float = 0f,
    val lookToX: Float = 0f,
    val lookToY: Float = 0f,
    val lookSinceMs: Long = FaceMotion.NEVER,
    val pressDownAtMs: Long = FaceMotion.NEVER,
    val pressUpAtMs: Long = FaceMotion.NEVER,
)

/** One frame's pose, in viewBox units/degrees. Defaults = a still face at rest. */
class FacePose(
    val react: Xf = Xf.IDENTITY,
    val reactPivot: FaceSpec.Vec = FaceSpec.Vec(50f, 88f),
    val state: Xf = Xf.IDENTITY,
    val squash: Xf = Xf.IDENTITY,
    val expr: String = "normal",
    val trick: String? = null,
    val blush: Boolean = false,
    val lookX: Float = 0f,
    val lookY: Float = 0f,
    val eyeScaleY: Float = 1f,
    val mouthScaleY: Float = 1f,
    val heartScale: Float = 1f,
    val dizzyDeg: Float = 0f,
    val orbitDeg: Float = 0f,
    val thinkDotAlpha: FloatArray = floatArrayOf(1f, 1f, 1f),
    val waveAlpha: FloatArray = floatArrayOf(0.9f, 0.9f),
    val waveDx: FloatArray = floatArrayOf(0f, 0f),
    val zzAlpha: FloatArray = floatArrayOf(0.9f, 0.9f),
    val zzDx: FloatArray = floatArrayOf(0f, 0f),
    val zzDy: FloatArray = floatArrayOf(0f, 0f),
)

/**
 * Random timing for blinks, glances and personality tricks — every interval scaled by the
 * personality tempo (spec `timers.tempoScales`). Inject a seeded [random] in tests.
 */
class FaceScheduler(private val spec: FaceSpec, private val random: Random = Random.Default) {
    private val t get() = spec.timers

    private fun between(r: LongRange, tempo: Float): Long =
        ((r.first + random.nextDouble() * (r.last - r.first)) * tempo).toLong()

    fun nextBlinkDelayMs(tempo: Float): Long = between(t.blinkMs, tempo)
    fun doubleBlink(): Boolean = random.nextFloat() < t.doubleBlinkChance
    fun nextGlanceDelayMs(tempo: Float): Long = between(t.glanceMs, tempo)
    fun nextTrickDelayMs(tempo: Float): Long = between(t.trickMs, tempo)

    /** A glance target in ±glanceRange (viewBox units). */
    fun glance(): FaceSpec.Vec = FaceSpec.Vec(
        (random.nextFloat() * 2f - 1f) * t.glanceRange.x,
        (random.nextFloat() * 2f - 1f) * t.glanceRange.y,
    )

    /** A signature trick for [personality], or null when [state] doesn't allow tricks. */
    fun pickTrick(personality: String?, state: String): String? {
        if (state !in t.trickStates) return null
        val tricks = spec.personality(personality).tricks
        return if (tricks.isEmpty()) null else tricks[random.nextInt(tricks.size)]
    }

    /** A random reaction for a tap. */
    fun pickTapTrick(): String = spec.tapTricks[random.nextInt(spec.tapTricks.size)]
}

/** CSS cubic-bezier(x1,y1,x2,y2) easing: solve x(s)=t for s, return y(s). Solved in Double. */
class CubicBezier(x1: Float, y1: Float, x2: Float, y2: Float) {
    private val x1 = x1.toDouble()
    private val y1 = y1.toDouble()
    private val x2 = x2.toDouble()
    private val y2 = y2.toDouble()

    private fun bx(s: Double): Double { val i = 1 - s; return 3 * i * i * s * x1 + 3 * i * s * s * x2 + s * s * s }
    private fun by(s: Double): Double { val i = 1 - s; return 3 * i * i * s * y1 + 3 * i * s * s * y2 + s * s * s }
    private fun dbx(s: Double): Double { val i = 1 - s; return 3 * i * i * x1 + 6 * i * s * (x2 - x1) + 3 * s * s * (1 - x2) }

    fun transform(t: Float): Float {
        if (t <= 0f) return 0f
        if (t >= 1f) return 1f
        val u = t.toDouble()
        // Newton–Raphson, then bisection fallback (x(s) is monotonic for x1,x2 in [0,1]).
        var s = u
        repeat(8) {
            val x = bx(s) - u
            if (abs(x) < 1e-10) return by(s).toFloat()
            val d = dbx(s)
            if (abs(d) < 1e-9) return@repeat
            s = (s - x / d).coerceIn(0.0, 1.0)
        }
        var lo = 0.0
        var hi = 1.0
        repeat(60) {
            val mid = (lo + hi) / 2
            if (bx(mid) < u) lo = mid else hi = mid
        }
        return by((lo + hi) / 2).toFloat()
    }

    companion object {
        val EASE = CubicBezier(0.25f, 0.1f, 0.25f, 1f)
        val EASE_IN = CubicBezier(0.42f, 0f, 1f, 1f)
        val EASE_OUT = CubicBezier(0f, 0f, 0.58f, 1f)
        val EASE_IN_OUT = CubicBezier(0.42f, 0f, 0.58f, 1f)
        val LINEAR = CubicBezier(0f, 0f, 1f, 1f)

        fun of(c: FaceSpec.Curve) = CubicBezier(c.x1, c.y1, c.x2, c.y2)
    }
}
