package com.cindro.app.ui.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.ui.design.CindroButton
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.design.cindroColors
import com.cindro.app.ui.design.toTextStyle
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette

/**
 * The prototype PhMore: the fourth tab. Secondary destinations as .set-rows ([MORE_ROWS]:
 * Search and Settings, which used to be tabs, plus phone tools, files, modes and the
 * computer), then "Other ways to call Cindro" ([CALL_WAYS]).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MoreTab(onOpen: (String) -> Unit, onCall: (CallWay) -> Unit) {
    val c = cindroColors()
    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PhoneHead("More")
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp)) {
            MORE_ROWS.forEach { r -> ShellListRow(r.icon, r.title, r.desc) { onOpen(r.route) } }
            GlowCard(Modifier.fillMaxWidth().padding(start = 6.dp, end = 6.dp, top = 14.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Other ways to call Cindro", color = c.fg, style = DesignTokens.typeH2.toTextStyle())
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        CALL_WAYS.forEach { way -> CindroButton(way.label, onClick = { onCall(way) }, small = true, icon = way.icon) }
                    }
                    Text(
                        "The wake word listens only while it is on in Server & connection. Widgets are pinned from Canvas.",
                        color = c.faint, fontSize = 12.sp,
                    )
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}
