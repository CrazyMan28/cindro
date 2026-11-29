package com.cindro.app.ui.face

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import com.cindro.app.ui.design.DesignTokens

/**
 * Headless bot-face rendering for places that can't host Compose: notification large
 * icons and RemoteViews widgets. Same [FaceRenderer] as the live face, drawn in its
 * static reduced-motion frame (expression + decor, no motion).
 */
object FaceBitmap {

    /**
     * @param background fill a disc behind the face (notification large icons are shown
     *   cropped to a circle); null = transparent.
     * @param inset fraction of the bitmap left as margin around the face.
     */
    fun render(
        context: Context,
        state: String,
        sizePx: Int,
        body: String = ExecutiveFace.BODY,
        color: String = ExecutiveFace.COLOR,
        personality: String = ExecutiveFace.PERSONALITY,
        background: Color? = null,
        inset: Float = 0f,
        /** A specific motion frame (e.g. for parity sheets); null = the static rest frame. */
        clock: FaceClock? = null,
    ): Bitmap {
        val motion = FaceSpecLoader.motion(context)
        val spec = motion.spec
        val st = spec.resolveState(state)
        val tint = Color(parseFaceColor(color) ?: parseFaceColor(ExecutiveFace.COLOR)!!)
        val pose = motion.pose(st, personality, clock ?: FaceClock(), reduced = clock == null)

        val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp.asImageBitmap())
        val full = Size(sizePx.toFloat(), sizePx.toFloat())
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, canvas, full) {
            background?.let { drawCircle(it, radius = sizePx / 2f, center = Offset(sizePx / 2f, sizePx / 2f)) }
            val m = sizePx * inset
            translate(m, m) {
                val inner = Size(sizePx - 2 * m, sizePx - 2 * m)
                // A sub-scope sized to the inner square so the face fits the margin.
                CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, drawContext.canvas, inner) {
                    FaceRenderer.draw(this, spec, body, tint, st, pose)
                }
            }
        }
        return bmp
    }

    /** The executive's face on a true-black disc, for a notification large icon. */
    fun notificationIcon(context: Context, state: String): Bitmap {
        val px = (64 * context.resources.displayMetrics.density).toInt().coerceAtLeast(64)
        return render(context, state, px, background = DesignTokens.bg, inset = 0.14f)
    }
}
