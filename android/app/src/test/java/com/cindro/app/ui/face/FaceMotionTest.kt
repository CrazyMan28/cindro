package com.cindro.app.ui.face

import com.cindro.app.ui.design.DesignTokens
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import kotlin.random.Random

/**
 * Pure-JVM checks of the face spec loader and motion math. The fixture test asserts the
 * Kotlin sampler reproduces design/face-fixtures.json (the reference both the desktop QML
 * and Android renderers must match within 1e-3), so the two apps move identically.
 */
class FaceMotionTest {

    // Unit tests run with the module dir (android/app) as the working directory.
    private val assetFile = File("src/main/assets/face-spec.json")
    private val designSpec = File("../../design/face-spec.json")
    private val fixtures = File("../../design/face-fixtures.json")

    private val spec: FaceSpec by lazy { FaceSpec.parse(assetFile.readText()) }
    private val motion: FaceMotion by lazy {
        FaceMotion(spec, mapOf("ease" to DesignTokens.curveEase, "spring" to DesignTokens.curveSpring, "soft" to DesignTokens.curveSoft))
    }

    private val tol = 1e-3f

    @Test
    fun assetIsTheGeneratedCopyOfTheDesignSpec() {
        if (!designSpec.exists()) fail("design/face-spec.json missing at ${designSpec.absolutePath}")
        assertEquals(
            "android assets/face-spec.json drifted from design/face-spec.json — run python3 design/gen_tokens.py",
            JsonParser.parseString(designSpec.readText()),
            JsonParser.parseString(assetFile.readText()),
        )
    }

    @Test
    fun everyLoopAndTrickMatchesTheFixtures() {
        if (!fixtures.exists()) fail("design/face-fixtures.json missing at ${fixtures.absolutePath}")
        val fx = JsonParser.parseString(fixtures.readText()).asJsonObject
        val samples = fx.getAsJsonArray("samples").map { it.asFloat }
        var checked = 0

        fun check(kind: String, name: String, anim: FaceSpec.Anim?, rows: List<JsonObject>) {
            assertNotNull("$kind $name missing from the parsed spec", anim)
            samples.forEachIndexed { i, p ->
                val got = motion.sampleAt(anim!!, p)
                val want = rows[i]
                val pairs = listOf(
                    "tx" to got.tx, "ty" to got.ty, "sx" to got.sx, "sy" to got.sy, "rot" to got.rot,
                )
                for ((k, v) in pairs) {
                    assertEquals("$kind $name p=$p $k", want.get(k).asFloat, v, tol)
                    checked++
                }
            }
        }

        val loops = fx.getAsJsonObject("loops")
        for ((name, rows) in loops.entrySet()) check("loop", name, spec.stateLoops[name], rows.asJsonArray.map { it.asJsonObject })
        val tricks = fx.getAsJsonObject("tricks")
        for ((name, rows) in tricks.entrySet()) check("trick", name, spec.tricks[name], rows.asJsonArray.map { it.asJsonObject })

        // Every loop with frames and every trick must have a fixture (none silently skipped).
        assertEquals(spec.stateLoops.filterValues { it.frames.isNotEmpty() }.keys, loops.keySet())
        assertEquals(spec.tricks.keys, tricks.keySet())

        for ((name, c) in fx.getAsJsonObject("curves").entrySet()) {
            val o = c.asJsonObject
            val k = o.getAsJsonArray("curve").map { it.asFloat }
            val bez = CubicBezier(k[0], k[1], k[2], k[3])
            val us = o.getAsJsonArray("u").map { it.asFloat }
            val ys = o.getAsJsonArray("y").map { it.asFloat }
            us.forEachIndexed { i, u -> assertEquals("curve $name u=$u", ys[i], bez.transform(u), tol); checked++ }
        }
        assertTrue("fixture comparisons ran: $checked", checked > 500)
    }

    @Test
    fun everyAnimationCarriesAnExactCurve() {
        for ((n, a) in spec.stateLoops) assertEquals("loop $n curve", 4, a.curve?.size)
        for ((n, a) in spec.tricks) assertEquals("trick $n curve", 4, a.curve?.size)
    }

    @Test
    fun parsesBodiesStatesAndPersonalities() {
        assertEquals(setOf("blob", "star", "flower", "drop", "circle", "cloud", "clover"), spec.bodies.keys)
        assertEquals(13, spec.states.size)
        assertEquals(7, spec.personalities.size)
        for ((name, b) in spec.bodies) assertTrue(name, b.path != null || b.circles.isNotEmpty())
        assertArrayEquals(floatArrayOf(-6f, -6f, 112f, 112f), spec.viewBox, 0f)
        assertEquals(1.35f, spec.personality("calm").tempo, 0f)
    }

    @Test
    fun aliasesAndUnknownsResolve() {
        assertEquals("blob", spec.resolveBody("squircle"))
        assertEquals("star", spec.resolveBody("hex"))
        assertEquals("drop", spec.resolveBody("shield"))
        assertEquals("blob", spec.resolveBody("nope"))
        assertEquals("calm", spec.resolvePersonality(null))
        assertEquals("idle", spec.resolveState("bogus"))
        assertEquals("Needs you", spec.label("blocked"))
    }

    @Test
    fun everyTrickReferencedResolvesWithFrames() {
        val all = spec.personalities.values.flatMap { it.tricks } + spec.tapTricks
        for (t in all) {
            val a = spec.tricks[t]
            assertNotNull("trick $t", a)
            assertTrue("trick $t frames", a!!.frames.isNotEmpty())
            assertTrue("trick $t ms", a.ms > 0)
        }
        val hop2 = spec.tricks.getValue("hop2")
        assertEquals(2, hop2.repeat)
        assertEquals(550L, hop2.ms)
        assertEquals(spec.tricks.getValue("hop").frames, hop2.frames)
        assertEquals("look", spec.tricks.getValue("scan").layer)
        assertEquals(FaceSpec.Vec(50f, 52f), spec.tricks.getValue("spin").pivot)
    }

    @Test
    fun cubicBezierBasics() {
        val lin = CubicBezier.LINEAR
        for (u in listOf(0f, 0.2f, 0.5f, 0.9f, 1f)) assertEquals(u, lin.transform(u), 1e-4f)
        val ease = CubicBezier.EASE_IN_OUT
        assertEquals(0.5f, ease.transform(0.5f), 1e-4f)
        assertEquals(0f, ease.transform(-1f), 0f)
        assertEquals(1f, ease.transform(2f), 0f)
        val spring = CubicBezier(0.3f, 1.5f, 0.5f, 1f)
        assertTrue("spring overshoots", (1..99).any { spring.transform(it / 100f) > 1f })
    }

    @Test
    fun stateLoopTimingAndTempo() {
        val idle = spec.stateLoops.getValue("idle")
        val tempo = 1.35f
        val cyc = motion.cycleMs(idle, tempo)
        assertEquals((4200 * tempo).toLong(), cyc)
        assertTrue(motion.stateXf("idle", 0, tempo).isIdentity)
        val mid = motion.stateXf("idle", cyc / 2, tempo)
        assertEquals(1.035f, mid.sx, 2e-3f)
        assertEquals(0.97f, mid.sy, 2e-3f)
        // Loops repeat.
        assertEquals(mid, motion.stateXf("idle", cyc + cyc / 2, tempo))
        // talking has no tempo flag.
        assertEquals(440L, motion.cycleMs(spec.stateLoops.getValue("talking"), 0.5f))
        // offline has no motion; surprised plays once.
        assertTrue(motion.stateXf("offline", 1234, 1f).isIdentity)
        assertFalse(motion.stateXf("surprised", 150, 1f).isIdentity)
        assertTrue(motion.stateXf("surprised", 10_000, 1f).isIdentity)
    }

    @Test
    fun trickRepeatAndEnd() {
        val hop = spec.tricks.getValue("hop")
        val atHalfHop2 = motion.trickXf("hop2", 550 + 275)
        assertEquals(motion.sampleAt(spec.tricks.getValue("hop2"), 0.5f), atHalfHop2)
        assertTrue(motion.trickXf("hop2", 1100).isIdentity)
        assertTrue(motion.trickXf("hop", hop.ms).isIdentity)
        assertFalse(motion.trickXf("hop", hop.ms / 2).isIdentity)
        assertTrue(motion.trickXf("nope", 10).isIdentity)
    }

    @Test
    fun expressionPickFollowsSpecOrder() {
        assertEquals("normal", motion.expression("idle", null))
        assertEquals("normal", motion.expression("blocked", null))
        assertEquals("happy", motion.expression("happy", null))
        assertEquals("sleep", motion.expression("sleeping", null))
        assertEquals("wide", motion.expression("alert", null))
        assertEquals("wide", motion.expression("surprised", null))
        assertEquals("wide", motion.expression("idle", "zoom"))
        assertEquals("love", motion.expression("happy", "love"))
        assertEquals("wink", motion.expression("happy", "wink"))
        assertEquals("dizzy", motion.expression("sleeping", "dizzy"))
        assertEquals("happy", motion.expression("idle", "blush"))
        assertTrue(motion.blush("happy", null))
        assertTrue(motion.blush("love", "love"))
        assertTrue(motion.blush("normal", "blush"))
        assertFalse(motion.blush("normal", null))
    }

    @Test
    fun poseLayersAndReducedMotion() {
        val clock = FaceClock(nowMs = 300, trick = "scan", trickSinceMs = 0)
        val p = motion.pose("idle", "curious", clock, reduced = false)
        assertTrue("scan moves the look layer, not the body", p.react.isIdentity)
        assertTrue(p.lookX != 0f)
        val spin = motion.pose("idle", "zippy", FaceClock(nowMs = 400, trick = "spin", trickSinceMs = 0), false)
        assertEquals(FaceSpec.Vec(50f, 52f), spin.reactPivot)
        assertFalse(spin.react.isIdentity)

        val reduced = motion.pose("working", "zippy", FaceClock(nowMs = 400, trick = "spin", trickSinceMs = 0), true)
        assertTrue(reduced.react.isIdentity && reduced.state.isIdentity && reduced.squash.isIdentity)
        assertNull(reduced.trick)
        assertEquals(1f, reduced.eyeScaleY, 0f)
        val think = motion.pose("thinking", null, FaceClock(), true)
        assertEquals(3.2f, think.lookX, 0f)
        assertEquals(-3f, think.lookY, 0f)
    }

    @Test
    fun blinkAndPress() {
        assertEquals(1f, FaceMotion.blinkScale(-5, 110), 0f)
        assertEquals(0.1f, FaceMotion.blinkScale(100, 110), 1e-4f)
        assertEquals(1f, FaceMotion.blinkScale(500, 110), 0f)
        val down = FaceClock(nowMs = 1000, pressDownAtMs = 900)
        assertEquals(1f, motion.pressAmount(down, 1000), 1e-4f)
        val released = down.copy(pressUpAtMs = 1000)
        assertEquals(0f, motion.pressAmount(released, 1000 + 250), 1e-4f)
        assertEquals(0f, motion.pressAmount(FaceClock(), 0), 0f)
        val sq = motion.pose("idle", null, down, false).squash
        assertEquals(spec.interaction.press.sx, sq.sx, 1e-4f)
        assertEquals(spec.interaction.press.sy, sq.sy, 1e-4f)
    }

    @Test
    fun schedulerScalesByTempoAndRespectsTrickStates() {
        val s = FaceScheduler(spec, Random(7))
        repeat(200) {
            val b = s.nextBlinkDelayMs(0.7f)
            assertTrue(b in (2300 * 0.7).toLong()..(5600 * 0.7).toLong())
            val t = s.nextTrickDelayMs(1.35f)
            assertTrue(t in (6500 * 1.35).toLong()..(13500 * 1.35).toLong())
            val g = s.glance()
            assertTrue(kotlin.math.abs(g.x) <= 4.2f && kotlin.math.abs(g.y) <= 2.6f)
            assertTrue(s.pickTrick("zippy", "idle") in spec.personality("zippy").tricks)
            assertTrue(s.pickTapTrick() in spec.tapTricks)
        }
        for (st in listOf("blocked", "alert", "sleeping", "offline", "listening", "surprised")) {
            assertNull(st, s.pickTrick("calm", st))
        }
    }

    @Test
    fun truthfulStateOrder() {
        assertEquals("offline", FaceStates.from(FaceSignals(available = false, urgent = true)))
        assertEquals("alert", FaceStates.from(FaceSignals(urgent = true, awaitingUser = true)))
        assertEquals("blocked", FaceStates.from(FaceSignals(awaitingUser = true, toolRunning = true)))
        assertEquals("sleeping", FaceStates.from(FaceSignals(paused = true, listening = true)))
        assertEquals("listening", FaceStates.from(FaceSignals(listening = true, speaking = true)))
        assertEquals("talking", FaceStates.from(FaceSignals(speaking = true, toolRunning = true)))
        assertEquals("using_tool", FaceStates.from(FaceSignals(toolRunning = true, modelTurn = true)))
        assertEquals("working", FaceStates.from(FaceSignals(workerRunning = true)))
        assertEquals("approval", FaceStates.from(FaceSignals(awaitingApproval = true, awaitingUser = true)))
        assertEquals("thinking", FaceStates.from(FaceSignals(modelTurn = true, verifiedRecently = true)))
        assertEquals("happy", FaceStates.from(FaceSignals(verifiedRecently = true, newEventRecently = true)))
        assertEquals("surprised", FaceStates.from(FaceSignals(newEventRecently = true)))
        assertEquals("idle", FaceStates.from(FaceSignals()))
        assertEquals("offline", FaceStates.forConnection(false))
        assertEquals("approval", FaceStates.forNotificationKind("approval_needed"))
        assertEquals("approval", FaceStates.forNotificationKind("auth"))
        assertEquals("happy", FaceStates.forNotificationKind("task_done"))
        assertEquals("surprised", FaceStates.forNotificationKind("session_opened"))
        // Every state the mapping can produce is a spec state.
        for (st in listOf("offline", "alert", "blocked", "sleeping", "listening", "talking", "working", "thinking", "happy", "surprised", "idle")) {
            assertTrue(st, st in spec.states)
        }
    }

    @Test
    fun decorFollowsSpecDetails() {
        val d = spec.details
        val dec = motion.decor
        assertEquals(0.1f, d.blinkScaleY, 0f)
        assertEquals(2, d.eyes.size)
        // thinking dot: lo at 0, hi at 0.5 (desktop FaceMotion.dotOpacity).
        assertEquals(d.dotOpacity.x, dec.thinkDot(0f), 1e-4f)
        assertEquals(d.dotOpacity.y, dec.thinkDot(0.5f), 1e-4f)
        // wave / zz pulse peak at peakAt, zero at the ends; drift reaches its end.
        assertEquals(d.wave.peak, dec.waveAlpha(d.wave.peakAt), 1e-4f)
        assertEquals(0f, dec.waveAlpha(0f), 1e-4f)
        assertEquals(d.wave.from.x, dec.waveDx(0f), 1e-4f)
        assertEquals(d.zz.peak, dec.zzAlpha(d.zz.peakAt), 1e-4f)
        assertEquals(d.zz.to.y, dec.zzOffset(0.9999f).y, 1e-2f)
        assertEquals(d.mouthFlap.x, dec.mouth(0, spec.expressions.mouthFlapMs), 1e-4f)
        assertEquals(d.heartBeatScale, dec.heart(spec.expressions.loveBeatMs / 2, spec.expressions.loveBeatMs), 1e-4f)
        // Reduced motion shows decor at its peak, as the desktop does.
        val r = motion.pose("listening", null, FaceClock(), true)
        assertEquals(d.wave.peak, r.waveAlpha[0], 0f)
        assertEquals(d.blinkScaleY, FaceMotion.blinkScale(d.blinkMs + 1, spec.timers.blinkCloseMs, d.blinkMs, d.blinkScaleY), 1e-4f)
    }

    @Test
    fun faceColorParsing() {
        assertEquals(0xFFF4F4F5L, parseFaceColor("#f4f4f5"))
        assertEquals(0xFFFFFFFFL, parseFaceColor("#fff"))
        assertEquals(0x80FF0000L, parseFaceColor("#80ff0000"))
        assertNull(parseFaceColor("nope"))
        assertNull(parseFaceColor(null))
    }
}
