package com.cindro.app.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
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

/**
 * Dark-only theme. The [darkTheme] flag is accepted for API symmetry but the app always
 * renders the black scheme.
 */
@Composable
fun JarvisTheme(
    @Suppress("UNUSED_PARAMETER") darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            @Suppress("DEPRECATION")
            window.statusBarColor = DesignTokens.bg.toArgb()
            @Suppress("DEPRECATION")
            window.navigationBarColor = DesignTokens.bg.toArgb()
            WindowCompat.getInsetsController(window, view).isAppearanceLightStatusBars = false
        }
    }

    MaterialTheme(
        colorScheme = CindroColors,
        typography = CindroTypography,
        content = content,
    )
}
