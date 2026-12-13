package com.cindro.app.ui.design

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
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
 * size, a long one (many lines, or one very long line) shows its start and
 * "continues, N more …", and the caller keeps Allow off until [onExpand] opened
 * it (ApprovalWords.readyToApprove). Lines wrap, so nothing is hidden off to the
 * side, and the box grows instead of scrolling inside itself. The text can be
 * selected and copied. [stats] is counted by the caller on the text that runs
 * (ApprovalWords.commandStats), not on the marks shown for hidden characters.
 */
@Composable
fun CommandBlock(
    code: String,
    caption: String,
    stats: String,
    expanded: Boolean,
    onExpand: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (code.isEmpty()) return
    val c = cindroColors()
    val cut = ApprovalWords.isCut(code, expanded)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(DesignTokens.spaceS1.dp)) {
        Text(
            listOf(caption, stats).filter(String::isNotBlank).joinToString(" · "),
            color = c.faint, fontSize = 11.sp,
        )
        Box(
            Modifier
                .fillMaxWidth()
                .background(c.bg, RoundedCornerShape(DesignTokens.radiusR1.dp))
                .border(1.dp, c.line2, RoundedCornerShape(DesignTokens.radiusR1.dp))
                .padding(10.dp),
        ) {
            SelectionContainer {
                Text(if (cut) ApprovalWords.collapsed(code) else code, color = c.fg, softWrap = true,
                    style = TextStyle(fontFamily = GeistMono, fontSize = DesignTokens.typeMono.size.sp,
                        lineHeight = (DesignTokens.typeMono.size * DesignTokens.typeMono.line).sp))
            }
        }
        if (cut) Text(
            ApprovalWords.more(code) + " · Show all",
            color = c.amber, fontSize = 12.sp, fontWeight = FontWeight.Medium,
            modifier = Modifier.clickable(onClick = onExpand).padding(vertical = 4.dp),
        )
    }
}
