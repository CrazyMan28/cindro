package com.cindro.app.ui.face

import android.content.Context
import android.provider.Settings
import com.cindro.app.ui.design.DesignTokens

/**
 * Loads `assets/face-spec.json` (generated from `design/face-spec.json` — never a second,
 * hand-kept copy) once per process and builds the shared [FaceMotion].
 */
object FaceSpecLoader {
    private const val ASSET = "face-spec.json"

    @Volatile private var cached: FaceMotion? = null

    /** The motion curves from tokens.json (`motion.ease/spring/soft`). */
    val curves: Map<String, FloatArray>
        get() = mapOf(
            "ease" to DesignTokens.curveEase,
            "spring" to DesignTokens.curveSpring,
            "soft" to DesignTokens.curveSoft,
        )

    fun motion(context: Context): FaceMotion = cached ?: synchronized(this) {
        cached ?: FaceMotion(
            FaceSpec.parse(context.applicationContext.assets.open(ASSET).bufferedReader().use { it.readText() }),
            curves,
        ).also { cached = it }
    }

    fun spec(context: Context): FaceSpec = motion(context).spec

    /** OS reduced motion: Developer options → Animator duration scale = off. */
    fun reducedMotion(context: Context): Boolean = try {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    } catch (_: Exception) {
        false
    }
}
