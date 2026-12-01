package com.cindro.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.cindro.app.ui.face.parseSwatch
import com.google.gson.JsonObject

internal data class InterfaceAppearance(
    val theme: String = "dark",
    val accent: String = "",
    val density: String = "comfortable",
    val chatScale: Int = 100,
    val animationIntensity: Int = 100,
    val reducedMotion: Boolean = false,
    val ambient: Boolean = false,
) {
    val messageGap get() = when (density) {
        "compact" -> 6
        "spacious" -> 18
        else -> 12
    }

    val cardPadding get() = when (density) {
        "compact" -> 12
        "spacious" -> 20
        else -> 16
    }

    fun duration(default: Int) = if (reducedMotion) 0 else default * animationIntensity / 100

    fun changedFrom(previous: InterfaceAppearance) = JsonObject().apply {
        if (theme != previous.theme) addProperty("theme", theme)
        if (accent != previous.accent) addProperty("accent", accent)
        if (density != previous.density) addProperty("density", density)
        if (chatScale != previous.chatScale) addProperty("chat_scale", chatScale)
        if (animationIntensity != previous.animationIntensity) addProperty("animation_intensity", animationIntensity)
        if (reducedMotion != previous.reducedMotion) addProperty("motion", if (reducedMotion) "reduced" else "full")
        if (ambient != previous.ambient) addProperty("ambient", ambient)
    }

    companion object {
        fun from(prefs: JsonObject?): InterfaceAppearance {
            fun value(key: String) = prefs?.get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
            return InterfaceAppearance(
                theme = value("theme").takeIf { it in listOf("dark", "light", "system") } ?: "dark",
                accent = value("accent"),
                density = value("density").ifEmpty { "comfortable" },
                chatScale = value("chat_scale").toIntOrNull()?.coerceIn(85, 140) ?: 100,
                animationIntensity = value("animation_intensity").toIntOrNull()?.coerceIn(50, 100) ?: 100,
                reducedMotion = value("motion") == "reduced",
                ambient = value("ambient") == "true",
            )
        }
    }
}

internal val LocalAppearance = staticCompositionLocalOf { InterfaceAppearance() }

@Composable
internal fun InterfaceAppearance.isDark(): Boolean = when (theme) {
    "system" -> isSystemInDarkTheme()
    "light" -> false
    else -> true
}

internal fun contrastedAccent(value: String, fallback: Color, background: Color): Color {
    val color = parseSwatch(value, fallback)
    val isDark = background.luminance() < 0.5f
    val target = if (isDark) Color.White else Color.Black
    var candidate = color
    repeat(12) {
        val balance = (maxOf(candidate.luminance(), background.luminance()) + 0.05f) /
            (minOf(candidate.luminance(), background.luminance()) + 0.05f)
        if (balance >= 4.5f) return candidate
        candidate = androidx.compose.ui.graphics.lerp(candidate, target, 0.14f)
    }
    return fallback
}
