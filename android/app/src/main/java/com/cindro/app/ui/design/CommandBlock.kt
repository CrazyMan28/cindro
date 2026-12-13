package com.cindro.app.ui.design

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.protocol.ApprovalWords
import com.cindro.app.ui.theme.GeistMono

/**
 * The exact text a user approves (a command, or what it reads on its input),
 * the same in chat, history and Home. Never cut silently: the header gives its
 * size, a long one shows its first lines and "continues, N more lines", and the
 * caller keeps Allow off until [onExpand] opened it (ApprovalWords.readyToApprove).
 * The text can be selected and copied, and scrolls when it is long or wide.
 */
@Composable
fun CommandBlock(
    code: String,
    caption: String,
    expanded: Boolean,
    onExpand: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (code.isEmpty()) return
    val c = cindroColors()
    val hidden = ApprovalWords.hiddenLines(code, expanded)
    val shown = if (hidden > 0) code.split("\n").take(ApprovalWords.COLLAPSED_LINES).joinToString("\n") else code
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(DesignTokens.spaceS1.dp)) {
        Text(
            listOf(caption, ApprovalWords.stats(code)).filter(String::isNotBlank).joinToString(" · "),
            color = c.faint, fontSize = 11.sp,
        )
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(max = 320.dp)
                .background(c.bg, RoundedCornerShape(DesignTokens.radiusR1.dp))
                .border(1.dp, c.line2, RoundedCornerShape(DesignTokens.radiusR1.dp))
                .verticalScroll(rememberScrollState())
                .horizontalScroll(rememberScrollState())
                .padding(10.dp),
        ) {
            SelectionContainer {
                Text(shown, color = c.fg, style = TextStyle(fontFamily = GeistMono, fontSize = DesignTokens.typeMono.size.sp,
                    lineHeight = (DesignTokens.typeMono.size * DesignTokens.typeMono.line).sp))
            }
        }
        if (hidden > 0) Text(
            ApprovalWords.moreLines(hidden) + " · Show all",
            color = c.amber, fontSize = 12.sp, fontWeight = FontWeight.Medium,
            modifier = Modifier.clickable(onClick = onExpand).padding(vertical = 4.dp),
        )
    }
}
