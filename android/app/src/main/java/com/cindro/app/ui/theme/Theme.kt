package com.cindro.app.ui.theme

import android.app.Activity
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.luminance
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import com.cindro.app.ui.design.DesignTokens

/**
 * Black-first Material 3 scheme from [DesignTokens]. Every M3 surface role is pinned to
 * the near-black surface ramp (the M3 defaults are purple-tinted greys), tonal elevation
 * tint is disabled, primary is the off-white button with a black label.
 */
private val CindroColors = darkColorScheme(
    primary = DesignTokens.fg,
    onPrimary = DesignTokens.bg,
    primaryContainer = DesignTokens.s4,
    onPrimaryContainer = DesignTokens.fg,
    inversePrimary = DesignTokens.bg,
    secondary = DesignTokens.mut,
    onSecondary = DesignTokens.bg,
    secondaryContainer = DesignTokens.s4,
    onSecondaryContainer = DesignTokens.fg,
    tertiary = DesignTokens.blue,
    onTertiary = DesignTokens.bg,
    tertiaryContainer = DesignTokens.blueDim,
    onTertiaryContainer = DesignTokens.blue,
    background = DesignTokens.bg,
    onBackground = DesignTokens.fg,
    surface = DesignTokens.bg,
    onSurface = DesignTokens.fg,
    surfaceVariant = DesignTokens.s3,
    onSurfaceVariant = DesignTokens.mut,
    surfaceTint = Color.Transparent,
    inverseSurface = DesignTokens.fg,
    inverseOnSurface = DesignTokens.bg,
    error = DesignTokens.red,
    onError = DesignTokens.bg,
    errorContainer = DesignTokens.redDim,
    onErrorContainer = DesignTokens.red,
    outline = DesignTokens.line2,
    outlineVariant = DesignTokens.line,
    scrim = Color.Black,
    surfaceBright = DesignTokens.s4,
    surfaceDim = DesignTokens.bg,
    surfaceContainerLowest = DesignTokens.bg,
    surfaceContainerLow = DesignTokens.s1,
    surfaceContainer = DesignTokens.s2,
    surfaceContainerHigh = DesignTokens.s3,
    surfaceContainerHighest = DesignTokens.s4,
)

private val LightCindroColors = with(DesignTokens.light) {
    lightColorScheme(
        primary = fg, onPrimary = s1,
        primaryContainer = s3, onPrimaryContainer = fg,
        secondary = mut, onSecondary = s1,
        secondaryContainer = s3, onSecondaryContainer = fg,
        tertiary = blue, onTertiary = s1,
        tertiaryContainer = blueDim, onTertiaryContainer = blue,
        background = bg, onBackground = fg,
        surface = bg, onSurface = fg,
        surfaceVariant = s3, onSurfaceVariant = mut,
        surfaceTint = Color.Transparent, surfaceBright = s1, surfaceDim = s4,
        surfaceContainerLowest = s1, surfaceContainerLow = s1,
        surfaceContainer = s2, surfaceContainerHigh = s3, surfaceContainerHighest = s4,
        outline = line2, outlineVariant = line,
        error = red, errorContainer = redDim, onError = s1, onErrorContainer = red,
    )
}

internal fun appearanceScheme(dark: Boolean, accent: String): androidx.compose.material3.ColorScheme {
    val base = if (dark) CindroColors else LightCindroColors
    if (accent.isBlank()) return base
    val primary = contrastedAccent(accent, base.primary, base.surface)
    return base.copy(primary = primary, onPrimary = if (primary.luminance() > 0.18f) Color.Black else Color.White)
}

@Composable
fun JarvisTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit,
) = JarvisTheme(InterfaceAppearance(theme = if (darkTheme) "dark" else "light"), content)

@Composable
internal fun JarvisTheme(appearance: InterfaceAppearance, content: @Composable () -> Unit) {
    val view = LocalView.current
    val dark = appearance.isDark()
    val colors = appearanceScheme(dark, appearance.accent)
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            @Suppress("DEPRECATION")
            window.statusBarColor = colors.background.toArgb()
            @Suppress("DEPRECATION")
            window.navigationBarColor = colors.background.toArgb()
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
    }
    CompositionLocalProvider(LocalAppearance provides appearance) {
        MaterialTheme(colorScheme = colors, typography = CindroTypography, content = content)
    }
}
