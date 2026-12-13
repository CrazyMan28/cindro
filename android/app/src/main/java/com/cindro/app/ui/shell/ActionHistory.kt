package com.cindro.app.ui.shell

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.cindro.app.approvals.ApprovalActivity
import com.cindro.app.protocol.ActionRecord
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.protocol.ApprovalWords
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ActionHistoryCard(
    action: ActionRecord,
    approval: ApprovalCardEvent?,
    connected: Boolean,
    cancelAction: suspend (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var expanded by rememberSaveable(action.id) { mutableStateOf(false) }
    var canceling by remember(action.id) { mutableStateOf(false) }
    var error by remember(action.id) { mutableStateOf<String?>(null) }
    val stateColor = when {
        action.problem -> JarvisPalette.Error
        action.status == "awaiting_approval" -> JarvisPalette.Warning
        action.status == "completed" -> JarvisPalette.Success
        else -> JarvisPalette.TextSecondary
    }
    GlowCard(modifier = Modifier.fillMaxWidth(), accent = action.status == "awaiting_approval") {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(action.plainTitle, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(action.stateLabel, color = stateColor, style = MaterialTheme.typography.labelLarge)
            ActionContext(action, expanded)
            if (expanded) {
                val technical = listOf(action.tool, action.operation, action.target, action.id, action.taskId, action.approvalId,
                    action.result?.toString()?.take(2400).orEmpty()).filter(String::isNotBlank).joinToString("\n")
                Text(technical, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextFaint)
            }
            error?.let { Text(it, color = JarvisPalette.Error, style = MaterialTheme.typography.bodySmall) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (connected && approval != null && action.status == "awaiting_approval") {
                    Button(onClick = { context.startActivity(ApprovalActivity.intent(context, approval)) }) {
                        Text("Review approval")
                    }
                }
                if (action.canCancel) {
                    OutlinedButton(enabled = connected && !canceling, onClick = {
                        scope.launch {
                            canceling = true
                            error = null
                            try {
                                cancelAction(action.id)
                            } catch (e: CancellationException) {
                                throw e
                            } catch (e: Exception) {
                                error = e.message ?: "The action could not be canceled."
                            } finally {
                                canceling = false
                            }
                        }
                    }) { Text("Cancel action") }
                }
                TextButton(onClick = { expanded = !expanded }) {
                    Text(if (expanded) "Hide details" else "Details")
                }
            }
        }
    }
}

/** Plain-text context shared by history, approval review and the conversation. */
@Composable
internal fun ActionContext(action: ActionRecord, expanded: Boolean = false) {
    val context = LocalContext.current
    fun dateTime(ms: Long): String {
        val date = Date(ms)
        return "${DateFormat.getMediumDateFormat(context).format(date)} ${DateFormat.getTimeFormat(context).format(date)}"
    }
    val identity = listOf(action.botName, action.createdAt?.let(::dateTime).orEmpty(), action.risk.takeIf { it.isNotBlank() }
        ?.let { "$it risk" }.orEmpty()).filter(String::isNotBlank).joinToString(" · ")
    if (identity.isNotBlank()) Text(identity, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    // A device call already names the device and place in its title; a raw
    // "device:<id>/<environment>" target is an id, shown only under Details.
    val device = ApprovalWords.isDeviceAction(action.changeDetail)
    val target = if (device) "" else action.targetLabel.ifBlank { action.target.takeUnless(ApprovalWords::isRawTarget).orEmpty() }
    if (target.isNotBlank()) Text(target, style = MaterialTheme.typography.bodyMedium)
    if (action.reason.isNotBlank())
        Text(action.reason, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    val command = ApprovalWords.command(action.changeDetail)
    if (command.isNotBlank()) Text(
        command, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
        color = JarvisPalette.TextPrimary, maxLines = if (expanded) 40 else 8, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.fillMaxWidth().background(JarvisPalette.Background, RoundedCornerShape(8.dp)).padding(10.dp),
    )
    val argumentLines = ApprovalWords.argumentLines(action.changeDetail)
    if (argumentLines.isNotEmpty())
        Text(argumentLines.joinToString("\n"), style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (expanded && action.decisionLabel.isNotBlank())
        Text(action.decisionLabel, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (action.changes.isNotBlank()) Text(action.changes, style = MaterialTheme.typography.bodySmall,
        color = JarvisPalette.TextSecondary, maxLines = if (expanded) 20 else 4, overflow = TextOverflow.Ellipsis)
    if (expanded && action.continuationLabel.isNotBlank())
        Text(action.continuationLabel, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (action.status == "awaiting_approval") action.expiresAt?.let {
        Text("Approval expires ${dateTime(it)}", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    }
    val outcome = action.error.ifBlank { action.resultSummary }
    if (outcome.isNotBlank()) Text(outcome, style = MaterialTheme.typography.bodyMedium,
        color = if (action.problem) JarvisPalette.Error else JarvisPalette.TextPrimary)
}
