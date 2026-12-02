package com.cindro.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.cindro.app.ui.design.DesignTokens

/** Theme-adaptive aliases for the shared design roles used across Compose surfaces. */
internal object JarvisPalette {
    val Background @Composable get() = MaterialTheme.colorScheme.background
    val BackgroundElevated @Composable get() = MaterialTheme.colorScheme.surfaceContainerLow
    val Surface @Composable get() = MaterialTheme.colorScheme.surfaceContainer
    val SurfaceVariant @Composable get() = MaterialTheme.colorScheme.surfaceContainerHigh
    val SurfaceHigh @Composable get() = MaterialTheme.colorScheme.surfaceContainerHighest
    val Outline @Composable get() = MaterialTheme.colorScheme.outlineVariant
    val Outline2 @Composable get() = MaterialTheme.colorScheme.outline
    val Accent @Composable get() = MaterialTheme.colorScheme.primary
    val Accent2 @Composable get() = MaterialTheme.colorScheme.onSurfaceVariant
    val AccentDim @Composable get() = MaterialTheme.colorScheme.secondaryContainer
    val OnAccent @Composable get() = MaterialTheme.colorScheme.onPrimary
    val TextPrimary @Composable get() = MaterialTheme.colorScheme.onSurface
    val TextSecondary @Composable get() = MaterialTheme.colorScheme.onSurfaceVariant
    val TextFaint @Composable get() = if (isLight()) DesignTokens.light.faint else MaterialTheme.colorScheme.onSurfaceVariant
    val Error @Composable get() = MaterialTheme.colorScheme.error
    val Success @Composable get() = if (isLight()) DesignTokens.light.green else DesignTokens.green
    val Warning @Composable get() = if (isLight()) DesignTokens.light.amber else DesignTokens.amber
    val Info @Composable get() = MaterialTheme.colorScheme.tertiary
    val ErrorDim @Composable get() = MaterialTheme.colorScheme.errorContainer
    val SuccessDim @Composable get() = if (isLight()) DesignTokens.light.greenDim else DesignTokens.greenDim
    val WarningDim @Composable get() = if (isLight()) DesignTokens.light.amberDim else DesignTokens.amberDim
    val InfoDim @Composable get() = MaterialTheme.colorScheme.tertiaryContainer
    val Violet @Composable get() = Info
    val Pink @Composable get() = if (isLight()) Color(0xff963c78) else DesignTokens.blush
    val White = Color.White

    @Composable
    private fun isLight() = Background.luminance() > 0.5f
}
