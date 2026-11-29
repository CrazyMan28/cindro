package com.cindro.app.ui.theme

import androidx.compose.ui.graphics.Color
import com.cindro.app.ui.design.DesignTokens

/**
 * Cindro black-first palette (CINDRO_PLAN 034/035), straight from the generated
 * [DesignTokens] (`design/tokens.json`). True black ground, near-black raised surfaces,
 * hairline borders, off-white text; colour comes from the bots and from four semantic
 * hues only: amber = needs you, red = failed, green = verified, blue = info/link.
 *
 * The old names (Accent, Surface, TextPrimary…) are kept so every screen still compiles;
 * "Accent" is now the off-white primary (white button, dark label) — the cyan HUD accent
 * is gone. Dark-only.
 */
internal object JarvisPalette {
    // Ground + surfaces.
    val Background = DesignTokens.bg
    val BackgroundElevated = DesignTokens.s1
    val Surface = DesignTokens.s2
    val SurfaceVariant = DesignTokens.s3
    val SurfaceHigh = DesignTokens.s4

    // Hairlines.
    val Outline = DesignTokens.line
    val Outline2 = DesignTokens.line2

    // Primary = off-white on black (prototype `.btn.pri`).
    val Accent = DesignTokens.fg
    val Accent2 = DesignTokens.mut
    val AccentDim = DesignTokens.s4
    val OnAccent = DesignTokens.bg

    // Text.
    val TextPrimary = DesignTokens.fg
    val TextSecondary = DesignTokens.mut
    val TextFaint = DesignTokens.faint

    // Semantic.
    val Error = DesignTokens.red
    val Success = DesignTokens.green
    val Warning = DesignTokens.amber
    val Info = DesignTokens.blue
    val ErrorDim = DesignTokens.redDim
    val SuccessDim = DesignTokens.greenDim
    val WarningDim = DesignTokens.amberDim
    val InfoDim = DesignTokens.blueDim

    // Legacy decorative tints, folded onto the token set (no new hues in the chrome).
    val Violet = DesignTokens.blue
    val Pink = DesignTokens.blush

    val White = Color(0xFFFFFFFF)
}
