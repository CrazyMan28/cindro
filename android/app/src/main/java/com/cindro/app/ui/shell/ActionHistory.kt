package com.cindro.app.ui.shell

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.AlertDialog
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.cindro.app.approvals.ApprovalActivity
import com.cindro.app.protocol.ActionRecord
import com.cindro.app.protocol.ApprovalCardEvent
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
    reviewAction: suspend (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var expanded by rememberSaveable(action.id) { mutableStateOf(false) }
    var canceling by remember(action.id) { mutableStateOf(false) }
    var error by remember(action.id) { mutableStateOf<String?>(null) }
    var reviewing by remember(action.id) { mutableStateOf(false) }
    if (reviewing) {
        AlertDialog(
            onDismissRequest = { reviewing = false },
            title = { Text("Review action outcome") },
            text = { Text("Confirm that you reviewed this action's effects and checked any related work has stopped. Its outcome will remain unknown.") },
            confirmButton = { TextButton(onClick = {
                reviewing = false
                scope.launch {
                    canceling = true
                    error = null
                    try { reviewAction(action.id) }
                    catch (e: CancellationException) { throw e }
                    catch (e: Exception) { error = e.message ?: "The action review could not be saved." }
                    finally { canceling = false }
                }
            }) { Text("I checked") } },
            dismissButton = { TextButton(onClick = { reviewing = false }) { Text("Cancel") } },
        )
    }
    val stateColor = when {
        action.problem -> JarvisPalette.Error
        action.status == "awaiting_approval" -> JarvisPalette.Warning
        action.status == "completed" -> JarvisPalette.Success
        else -> JarvisPalette.TextSecondary
    }
    GlowCard(modifier = Modifier.fillMaxWidth(), accent = action.status == "awaiting_approval") {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(action.label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(action.stateLabel, color = stateColor, style = MaterialTheme.typography.labelLarge)
            ActionContext(action, expanded)
            if (expanded) {
                val canonicalTarget = action.target.takeIf { action.targetLabel.isNotBlank() }.orEmpty()
                val technical = listOf(action.tool, action.operation, canonicalTarget, action.id, action.taskId, action.approvalId,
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
                if (action.status == "uncertain") {
                    OutlinedButton(enabled = connected && !canceling, onClick = { reviewing = true }) { Text("Review outcome") }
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
    val target = action.targetLabel.ifBlank { action.target }
    if (target.isNotBlank()) Text(target, style = MaterialTheme.typography.bodyMedium)
    if (action.reason.isNotBlank())
        Text(action.reason, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (action.decisionLabel.isNotBlank())
        Text(action.decisionLabel, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (action.changes.isNotBlank()) Text(action.changes, style = MaterialTheme.typography.bodySmall,
        color = JarvisPalette.TextSecondary, maxLines = if (expanded) 20 else 4, overflow = TextOverflow.Ellipsis)
    if (action.continuationLabel.isNotBlank())
        Text(action.continuationLabel, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (action.status == "awaiting_approval") action.expiresAt?.let {
        Text("Approval expires ${dateTime(it)}", style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    }
    val outcome = action.error.ifBlank { action.resultSummary }
    if (outcome.isNotBlank()) Text(outcome, style = MaterialTheme.typography.bodyMedium,
        color = if (action.problem) JarvisPalette.Error else JarvisPalette.TextPrimary)
}
