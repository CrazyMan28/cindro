package com.cindro.app.ui.design

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * The redesign's bottom sheet (prototype .bp-sheet): r28 top corners, s1 container, a 38×4
 * line2 grab handle and a black .55 scrim. A drop-in for Material's ModalBottomSheet.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CindroSheet(
    onDismissRequest: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = cindroColors()
    ModalBottomSheet(
        onDismissRequest = onDismissRequest,
        sheetState = rememberModalBottomSheetState(),
        shape = RoundedCornerShape(topStart = DesignTokens.radiusSheet.dp, topEnd = DesignTokens.radiusSheet.dp),
        containerColor = c.s1,
        contentColor = c.fg,
        scrimColor = Color.Black.copy(alpha = DesignTokens.tintSheetScrim),
        dragHandle = { CindroSheetHandle() },
        content = content,
    )
}

/** The 38×4dp rounded line2 grab handle the sheet draws at its top. */
@Composable
internal fun CindroSheetHandle() {
    Box(
        Modifier.padding(top = 10.dp, bottom = 12.dp).size(width = 38.dp, height = 4.dp)
            .background(cindroColors().line2, CircleShape),
    )
}

/** Shimmering placeholder rows for a sheet whose content is still loading. */
@Composable
internal fun SheetSkeleton(modifier: Modifier = Modifier, rows: List<Float> = listOf(0.45f, 1f, 1f, 0.3f, 1f), rowHeight: Dp = 42.dp) {
    val c = cindroColors()
    val shape = RoundedCornerShape(12.dp)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        rows.forEach { w ->
            val label = w < 0.5f
            Box(
                Modifier.fillMaxWidth(w).height(if (label) 10.dp else rowHeight)
                    .background(if (label) c.s3 else c.s2, shape)
                    .shimmer(shape = shape),
            )
        }
    }
}
