package com.cindro.app.ui.face

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Renders the real [FaceRenderer] to PNG contact sheets for desktop ↔ Android parity
 * checks (every body × every state at 64 and 128 px on #000, rest frame and the
 * loop mid-point p = 0.5 that design/face-fixtures.json also pins).
 *
 * Opt-in (Robolectric native graphics downloads an android-all jar), excluded from the
 * default unit-test run:
 *   ./gradlew testDebugUnitTest -PfaceRender --tests '*FaceRenderPngTest*'
 * Output: app/build/outputs/faces/ (override with -DfaceRenderOut=/path).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class FaceRenderPngTest {

    private val out = File(System.getProperty("faceRenderOut") ?: "build/outputs/faces").apply { mkdirs() }

    @Test
    fun renderParitySheets() {
        // Same layout as the desktop gallery capture: 64 px bodies × states grid, 128 px
        // personalities, on #000, reduced motion (rest frame).
        gallery(midLoop = false).save("android-gallery-reduced.png")
        // Loop mid-point (p = 0.5 of each state loop, calm tempo) — the frame the fixtures pin.
        gallery(midLoop = true).save("android-gallery-midloop.png")
        notificationIcons().save("android-notification-icons.png")
    }

    private fun Bitmap.save(name: String) {
        File(out, name).outputStream().use { compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("wrote ${File(out, name).absolutePath}")
    }

    private fun gallery(midLoop: Boolean): Bitmap {
        val ctx = RuntimeEnvironment.getApplication()
        val motion = FaceSpecLoader.motion(ctx)
        val spec = motion.spec
        val palette = listOf("#f4f4f5", "#ff9f1c", "#3b82f6", "#a855f7", "#22c55e", "#2dd4bf", "#c0763a")
        val bodies = spec.bodies.keys.toList()
        val pers = spec.personalities.keys.toList()
        val small = 64
        val big = 128
        val col = 80
        val rowH = 88
        val left = 100
        val top = 60
        val w = maxOf(left + spec.states.size * col + 24, 24 + pers.size * 156)
        val gridH = top + 24 + bodies.size * rowH
        val h = gridH + 60 + big + 60
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(0xFF000000.toInt())
        val title = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFEDEDEF.toInt(); textSize = 20f; isFakeBoldText = true }
        val mut = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF8D8D95.toInt(); textSize = 12f }
        val fg = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFEDEDEF.toInt(); textSize = 12f }
        val center = Paint(mut).apply { textAlign = Paint.Align.CENTER }
        c.drawText("Bot faces — Android" + if (midLoop) " (mid-loop)" else " (reduced motion)", 24f, 34f, title)

        fun face(state: String, px: Int, body: String, color: String, personality: String): Bitmap {
            val clock = if (!midLoop) null else {
                val loop = spec.stateLoops.getValue(state)
                FaceClock(nowMs = motion.cycleMs(loop, spec.personality(personality).tempo) / 2)
            }
            return FaceBitmap.render(ctx, state, px, body = body, color = color, personality = personality, clock = clock)
        }

        spec.states.forEachIndexed { i, s ->
            c.drawText(spec.label(s), (left + i * col + small / 2).toFloat(), (top + 10).toFloat(), center)
        }
        bodies.forEachIndexed { r, b ->
            val y = top + 24 + r * rowH
            c.drawText(b, 24f, (y + small / 2 + 4).toFloat(), fg)
            spec.states.forEachIndexed { i, s ->
                c.drawBitmap(face(s, small, b, palette[r % palette.size], ExecutiveFace.PERSONALITY), (left + i * col).toFloat(), y.toFloat(), null)
            }
        }
        val py = gridH + 40
        c.drawText("Personalities (128 px)", 24f, (py - 12).toFloat(), title.apply { textSize = 15f })
        val botPalette = listOf("#f4f4f5", "#ff9f1c", "#3b82f6", "#a855f7", "#22c55e", "#2dd4bf", "#c0763a")
        pers.forEachIndexed { i, p ->
            val x = 24 + i * 156
            c.drawBitmap(face("idle", big, "blob", botPalette[i % botPalette.size], p), x.toFloat(), py.toFloat(), null)
            c.drawText(spec.personalities.getValue(p).label, (x + big / 2).toFloat(), (py + big + 18).toFloat(), Paint(fg).apply { textAlign = Paint.Align.CENTER })
            c.drawText("$p · tempo ${spec.personalities.getValue(p).tempo}", (x + big / 2).toFloat(), (py + big + 34).toFloat(), center)
        }
        return bmp
    }

    private fun notificationIcons(): Bitmap {
        val ctx = RuntimeEnvironment.getApplication()
        val states = listOf("blocked", "happy", "surprised", "offline")
        val px = 128
        val bmp = Bitmap.createBitmap(states.size * (px + 16) + 16, px + 32, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(0xFF09090A.toInt())
        states.forEachIndexed { i, s ->
            val icon = FaceBitmap.render(ctx, s, px, background = com.cindro.app.ui.design.DesignTokens.bg, inset = 0.14f)
            c.drawBitmap(icon, (16 + i * (px + 16)).toFloat(), 16f, null)
        }
        return bmp
    }
}
