package com.cindro.app.ui.theme

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** One shared checkbox for editable choices in native cards and generated forms. */
@Composable
internal fun ChoiceCheckbox(label: String, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val duration = LocalAppearance.current.duration(150)
    val opacity = if (enabled) 1f else 0.58f
    val fill by animateColorAsState(
        if (checked) colors.primary else Color.Transparent,
        tween(duration),
        label = "checkbox color",
    )
    val checkScale by animateFloatAsState(
        if (checked) 1f else 0f,
        tween(duration),
        label = "checkbox mark",
    )
    val shape = RoundedCornerShape(6.dp)
    Box(
        Modifier.size(48.dp).clip(RoundedCornerShape(12.dp))
            .toggleable(checked, enabled = enabled, role = Role.Checkbox, onValueChange = onChange)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(23.dp)
                .graphicsLayer { alpha = opacity }
                .background(fill, shape)
                .border(1.25.dp, if (checked) colors.primary else colors.outline, shape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Filled.Check, contentDescription = null, tint = colors.onPrimary,
                modifier = Modifier.size(16.dp).graphicsLayer {
                    alpha = checkScale
                    scaleX = 0.65f + checkScale * 0.35f
                    scaleY = scaleX
                },
            )
        }
    }
}
