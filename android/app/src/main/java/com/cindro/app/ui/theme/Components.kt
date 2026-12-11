package com.cindro.app.ui.theme

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.dp
import com.cindro.app.ui.design.DesignTokens

/** A small status pill (CONNECTED / OFFLINE / …) with a colored dot. */
@Composable
fun StatusPill(text: String, color: Color) {
    Surface(
        shape = CircleShape,
        color = color.copy(alpha = 0.14f),
        border = BorderStroke(1.dp, color.copy(alpha = 0.5f)),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(color),
            )
            Text(
                text = text,
                modifier = Modifier.padding(start = 7.dp),
                style = MaterialTheme.typography.labelLarge,
                color = color,
            )
        }
    }
}

/**
 * The card used across list/chat surfaces (desktop Card.qml): a #0d0d10 → s1 vertical
 * gradient (flat s1 in the light theme), a 1dp line hairline, radius r3 (18) and a 1dp
 * inner top highlight at rgba(255,255,255,.035). [accent] swaps the hairline for the accent.
 */
@Composable
fun GlowCard(
    modifier: Modifier = Modifier,
    accent: Boolean = false,
    contentPadding: PaddingValues = PaddingValues(LocalAppearance.current.cardPadding.dp),
    content: @Composable () -> Unit,
) {
    val light = JarvisPalette.Background.luminance() > 0.5f
    val s1 = if (light) DesignTokens.light.s1 else DesignTokens.s1
    val line = if (light) DesignTokens.light.line else DesignTokens.line
    val border = if (accent) JarvisPalette.Accent.copy(alpha = 0.55f) else line
    val fill = if (light) SolidColor(s1) else Brush.verticalGradient(listOf(CardTop, s1))
    val shape = RoundedCornerShape(DesignTokens.radiusR3.dp)
    Surface(
        modifier = modifier,
        shape = shape,
        color = Color.Transparent,
        contentColor = MaterialTheme.colorScheme.onSurface,
        border = BorderStroke(1.dp, border),
    ) {
        Box(
            Modifier
                .background(fill)
                .drawBehind {
                    if (!light) {
                        // inset 0 1px 0 rgba(255,255,255,.035), inset from the rounded corners
                        val hair = 1.dp.toPx()
                        val inset = DesignTokens.radiusR3.dp.toPx() * 0.6f
                        drawRect(
                            color = CardHighlight,
                            topLeft = Offset(inset, hair),
                            size = Size((size.width - 2 * inset).coerceAtLeast(0f), hair),
                        )
                    }
                }
                .padding(contentPadding),
        ) { content() }
    }
}

private val CardTop = Color(0xFF0D0D10)
private val CardHighlight = Color(0x09FFFFFF) // white at .035
