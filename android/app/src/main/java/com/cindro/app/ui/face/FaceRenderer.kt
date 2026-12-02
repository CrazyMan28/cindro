package com.cindro.app.ui.face

import android.graphics.Typeface
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.PathParser
import com.cindro.app.ui.design.DesignTokens
import kotlin.math.min

/**
 * Draws one bot face frame into any [DrawScope] — the live Compose [BotFace], the
 * notification large icon and widget bitmaps all share this. Geometry comes from the
 * [FaceSpec]; time-dependent values from a [FacePose] built by [FaceMotion.pose].
 *
 * Layering mirrors the prototype SVG: shadow, then react (tricks) > state (loops) >
 * squash (press) > body + shine + look group (eyes, brows, mouth, blush), then the state
 * decor (orbit, thinking dots, listening waves, zz, badges). Offline greys the lot.
 */
object FaceRenderer {
    private val GLINT = Color.White

    private val pathCache = HashMap<String, Path>()

    fun path(d: String): Path = synchronized(pathCache) {
        pathCache.getOrPut(d) { PathParser().parsePathString(d).toPath() }
    }

    fun semantic(name: String): Color = when (name) {
        "amber" -> DesignTokens.amber
        "red" -> DesignTokens.red
        "green" -> DesignTokens.green
        "blue" -> DesignTokens.blue
        else -> DesignTokens.amber
    }

    /** CSS `grayscale(g) brightness(b)` as one colour matrix. */
    fun offlineMatrix(g: Float, b: Float): ColorMatrix {
        val k = 1f - g
        return ColorMatrix(
            floatArrayOf(
                (0.2126f + 0.7874f * k) * b, (0.7152f - 0.7152f * k) * b, (0.0722f - 0.0722f * k) * b, 0f, 0f,
                (0.2126f - 0.2126f * k) * b, (0.7152f + 0.2848f * k) * b, (0.0722f - 0.0722f * k) * b, 0f, 0f,
                (0.2126f - 0.2126f * k) * b, (0.7152f - 0.7152f * k) * b, (0.0722f + 0.9278f * k) * b, 0f, 0f,
                0f, 0f, 0f, 1f, 0f,
            ),
        )
    }

    fun draw(scope: DrawScope, spec: FaceSpec, body: String, color: Color, state: String, pose: FacePose) = with(scope) {
        val vb = spec.viewBox
        val s = min(size.width / vb[2], size.height / vb[3])
        val dx = (size.width - vb[2] * s) / 2f
        val dy = (size.height - vb[3] * s) / 2f
        withTransform({
            translate(dx, dy)
            scale(s, s, pivot = Offset.Zero)
            translate(-vb[0], -vb[1])
        }) {
            if (state == "offline") {
                val d = spec.decor
                val paint = Paint().apply {
                    colorFilter = ColorFilter.colorMatrix(offlineMatrix(d.offlineGrayscale, d.offlineBrightness))
                    alpha = d.offlineOpacity
                }
                // Generous bounds: the face may overflow its viewBox slightly.
                val bounds = Rect(vb[0] - 20f, vb[1] - 20f, vb[0] + vb[2] + 20f, vb[1] + vb[3] + 20f)
                drawIntoCanvas { c ->
                    c.saveLayer(bounds, paint)
                    drawContent(spec, body, color, state, pose)
                    c.restore()
                }
            } else {
                drawContent(spec, body, color, state, pose)
            }
        }
    }

    private fun DrawScope.layer(xf: Xf, pivot: FaceSpec.Vec, block: DrawScope.() -> Unit) {
        if (xf.isIdentity) { block(); return }
        val p = Offset(pivot.x, pivot.y)
        withTransform({
            translate(xf.tx, xf.ty)
            if (xf.rot != 0f) rotate(xf.rot, p)
            if (xf.sx != 1f || xf.sy != 1f) scale(xf.sx, xf.sy, p)
        }, block)
    }

    private fun DrawScope.oval(e: FaceSpec.Ellipse, c: Color, alpha: Float = 1f) =
        drawOval(c, topLeft = Offset(e.cx - e.rx, e.cy - e.ry), size = Size(e.rx * 2, e.ry * 2), alpha = alpha)

    private fun DrawScope.arc(d: String, w: Float) =
        drawPath(path(d), DesignTokens.faceInk, style = Stroke(width = w, cap = StrokeCap.Round, join = StrokeJoin.Round))

    private fun DrawScope.drawContent(spec: FaceSpec, bodyName: String, color: Color, state: String, pose: FacePose) {
        // Ground shadow (does not move with the body).
        oval(spec.shadow, Color.Black, spec.shadowOpacity)

        layer(pose.react, pose.reactPivot) {
            layer(pose.state, spec.pivot) {
                layer(pose.squash, spec.pivot) {
                    drawBody(spec.bodies.getValue(spec.resolveBody(bodyName)), color)
                    withTransform({ rotate(spec.shineRotate, Offset(spec.shine.cx, spec.shine.cy)) }) {
                        oval(spec.shine, Color.White, spec.shineOpacity)
                    }
                    withTransform({ translate(pose.lookX, pose.lookY) }) {
                        drawLook(spec, state, pose)
                    }
                }
            }
        }
        drawDecor(spec, color, state, pose)
    }

    private fun DrawScope.drawBody(body: FaceSpec.Body, color: Color) {
        body.path?.let { d ->
            val p = path(d)
            drawPath(p, color)
            if (body.strokeRound > 0f) {
                drawPath(p, color, style = Stroke(width = body.strokeRound, join = StrokeJoin.Round))
            }
        }
        for (c in body.circles) drawCircle(color, c.r, Offset(c.cx, c.cy))
    }

    /** Normal eye (spec `details.eyeNormal`): rotated ink ellipse + an unrotated glint. */
    private fun DrawScope.normalEye(d: FaceSpec.Details, eye: FaceSpec.Vec) {
        val x = eye.x
        withTransform({ rotate(eye.y, Offset(x, d.eyeCy)) }) {
            drawOval(DesignTokens.faceInk, topLeft = Offset(x - d.eyeRx, d.eyeCy - d.eyeRy), size = Size(d.eyeRx * 2, d.eyeRy * 2))
        }
        drawCircle(GLINT, d.glintR, Offset(x + d.glintDx, d.glintCy), alpha = d.glintOpacity)
    }

    private fun DrawScope.drawLook(spec: FaceSpec, state: String, pose: FacePose) {
        val ex = spec.expressions
        val det = spec.details
        val ink = DesignTokens.faceInk
        val arcW = det.arcStroke
        val arcThin = det.arcStrokeThin
        // Eyes (blink squashes them toward eyeCy; only the normal expression blinks).
        withTransform({ if (pose.eyeScaleY != 1f) scale(1f, pose.eyeScaleY, Offset(50f, det.eyeCy)) }) {
            when (pose.expr) {
                "happy" -> ex.happyArcs.forEach { arc(it, arcW) }
                "sleep" -> ex.sleepArcs.forEach { arc(it, arcW) }
                "wide" -> {
                    ex.wideEyes.forEach { drawCircle(ink, it.r, Offset(it.cx, it.cy)) }
                    ex.wideGlints.forEach { drawCircle(GLINT, it.r, Offset(it.cx, it.cy)) }
                }
                "wink" -> {
                    normalEye(det, det.eyes[0])
                    arc(ex.winkRightArc, arcW)
                }
                "love" -> ex.loveHearts.forEach { d ->
                    val p = path(d)
                    val c = p.getBounds().center
                    withTransform({ scale(pose.heartScale, pose.heartScale, c) }) { drawPath(p, DesignTokens.heart) }
                }
                "dizzy" -> ex.dizzyRings.forEach { r ->
                    val c = Offset(r.cx, r.cy)
                    // One dash of dizzyDash per ring (as desktop BotFace.qml).
                    val gap = (2f * Math.PI.toFloat() * r.r - det.dizzyDash).coerceAtLeast(0.01f)
                    withTransform({ rotate(pose.dizzyDeg, c) }) {
                        drawCircle(
                            ink, r.r, c,
                            style = Stroke(width = det.dizzyStroke, pathEffect = PathEffect.dashPathEffect(floatArrayOf(det.dizzyDash, gap), 0f)),
                        )
                    }
                }
                else -> det.eyes.forEach { normalEye(det, it) }
            }
        }
        if (state == "blocked") ex.browsBlocked.forEach { arc(it, arcThin) }
        when {
            state == "talking" -> {
                val m = ex.mouthTalking
                withTransform({ scale(1f, pose.mouthScaleY, Offset(m.cx, m.cy)) }) { oval(m, ink) }
            }
            pose.expr == "happy" || pose.expr == "love" -> arc(ex.mouthSmile, arcThin)
            pose.expr == "wide" -> oval(ex.mouthWide, ink)
        }
        if (pose.blush) ex.blush.forEach { oval(it, DesignTokens.blush, ex.blushOpacity) }
    }

    private fun DrawScope.drawDecor(spec: FaceSpec, color: Color, state: String, pose: FacePose) {
        val d = spec.decor
        val det = spec.details
        when (state) {
            "working", "using_tool" -> withTransform({ rotate(pose.orbitDeg, Offset(50f, 50f)) }) {
                d.orbits[state]?.circles?.forEach { drawCircle(color, it.r, Offset(it.cx, it.cy), alpha = det.orbitOpacity) }
            }
            "thinking" -> d.thinkDots.forEachIndexed { i, c ->
                drawCircle(color, c.r, Offset(c.cx, c.cy), alpha = pose.thinkDotAlpha.getOrElse(i) { 1f })
            }
            "listening" -> d.waves.forEachIndexed { i, w ->
                withTransform({ translate(pose.waveDx.getOrElse(i) { 0f }, 0f) }) {
                    drawPath(
                        path(w), color, alpha = pose.waveAlpha.getOrElse(i) { det.wave.peak },
                        style = Stroke(width = det.wave.stroke, cap = StrokeCap.Round),
                    )
                }
            }
            "sleeping" -> drawIntoCanvas { c ->
                val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
                    textSize = det.zz.size
                    typeface = Typeface.DEFAULT_BOLD
                }
                d.zz.forEachIndexed { i, z ->
                    paint.color = color.copy(alpha = pose.zzAlpha.getOrElse(i) { det.zz.peak }).toArgb()
                    c.nativeCanvas.drawText("z", z.x + pose.zzDx.getOrElse(i) { 0f }, z.y + pose.zzDy.getOrElse(i) { 0f }, paint)
                }
            }
        }
        d.badges[state]?.let { b ->
            val c = Offset(b.circle.cx, b.circle.cy)
            drawCircle(semantic(b.color), b.circle.r, c)
            drawCircle(Color.Black, b.circle.r, c, style = Stroke(width = det.badgeStroke))
        }
    }
}
