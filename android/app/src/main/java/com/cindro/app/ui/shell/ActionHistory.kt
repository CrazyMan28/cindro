package com.cindro.app.ui.shell

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.cindro.app.approvals.ApprovalActivity
import com.cindro.app.protocol.ActionRecord
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.protocol.ApprovalWords
import com.cindro.app.ui.design.CommandBlock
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
            var codeOpen by rememberSaveable(action.id) { mutableStateOf(false) }
            ActionContext(action, expanded, codeOpen) { codeOpen = true }
            if (expanded) {
                // The raw target is listed here only when the card did not already show it.
                val canonicalTarget = action.target.takeIf {
                    action.targetLabel.isNotBlank() || ApprovalWords.isDeviceAction(action.changeDetail) || ApprovalWords.isRawTarget(it)
                }.orEmpty()
                val technical = (listOf(action.tool, action.operation, canonicalTarget, action.id, action.taskId, action.approvalId) +
                    ApprovalWords.details(action.changeDetail) +
                    listOf(action.result?.toString()?.let { ApprovalWords.clip(it, 2400) }.orEmpty()))
                    .filter(String::isNotBlank).joinToString("\n")
                Text(technical, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextFaint)
            }
            error?.let { Text(it, color = JarvisPalette.Error, style = MaterialTheme.typography.bodySmall) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (connected && approval != null && action.status == "awaiting_approval") {
                    Button(onClick = { context.startActivity(ApprovalActivity.intent(context, approval)) }) {
                        Text("Review approval")
                    }
                }
                // While it waits for approval, Deny on the review screen is the way to stop it.
                if (action.canCancel && action.status != "awaiting_approval") {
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

/**
 * Plain-text context shared by history, approval review and the conversation.
 * [codeOpen] says whether a long command was opened in full ([onOpenCode]);
 * the caller keeps Allow off until then (ApprovalWords.readyToApprove). With
 * [allLines] (Details open, or a full review screen) every argument is listed,
 * not only the first 8.
 */
@Composable
internal fun ActionContext(
    action: ActionRecord,
    expanded: Boolean = false,
    codeOpen: Boolean = false,
    allLines: Boolean = expanded,
    onOpenCode: () -> Unit = {},
) {
    val context = LocalContext.current
    fun dateTime(ms: Long): String {
        val date = Date(ms)
        return "${DateFormat.getMediumDateFormat(context).format(date)} ${DateFormat.getTimeFormat(context).format(date)}"
    }
    val changes = action.changeDetail
    val device = ApprovalWords.isDeviceAction(changes)
    // The bot is named once: not again here when the title already starts with it.
    // A job's worker is named by the bot that started the job (shownBotName).
    val bot = action.shownBotName.takeUnless { device && action.plainTitle.startsWith("$it ") }.orEmpty()
    val risk = ApprovalWords.risk(changes, action.risk)
    val identity = listOf(bot, action.createdAt?.let(::dateTime).orEmpty(), risk.takeIf { it.isNotBlank() }
        ?.let { "$it risk" }.orEmpty()).filter(String::isNotBlank).joinToString(" · ")
    if (identity.isNotBlank()) Text(identity, style = MaterialTheme.typography.bodySmall,
        color = if (risk == "high") JarvisPalette.Error else JarvisPalette.TextSecondary)
    // A device call already names the device and place in its title; a raw
    // "device:<id>/<environment>" target is an id, shown only under Details.
    val target = if (device) "" else action.targetLabel.ifBlank { action.target.takeUnless(ApprovalWords::isRawTarget).orEmpty() }
    if (target.isNotBlank()) Text(target, style = MaterialTheme.typography.bodyMedium)
    if (action.reason.isNotBlank())
        Text(action.reason, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    val waiting = action.status == "awaiting_approval"
    // Security notices the reason does not already give: the reviewer could not be
    // asked, or (for other approvals) the task is on hold.
    if (waiting && (!device || action.decisionSource == "fail_closed") && action.decisionLabel.isNotBlank())
        Text(action.decisionLabel, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (waiting && !device && action.continuationLabel.isNotBlank())
        Text(action.continuationLabel, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    val warning = ApprovalWords.warning(changes)
    if (warning.isNotEmpty())
        Text(warning, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = JarvisPalette.Error)
    CommandBlock(ApprovalWords.command(changes), "Command", ApprovalWords.commandStats(changes), codeOpen, onOpenCode)
    CommandBlock(ApprovalWords.stdin(changes), "Input", ApprovalWords.stdinStats(changes), codeOpen, onOpenCode)
    ApprovalWords.lines(changes, all = allLines).forEach {
        Text(it, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    }
    if (expanded && !(waiting && (!device || action.decisionSource == "fail_closed")) && action.decisionLabel.isNotBlank())
        Text(action.decisionLabel, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (action.changes.isNotBlank() && !device) Text(action.changes, style = MaterialTheme.typography.bodySmall,
        color = JarvisPalette.TextSecondary)
    if (expanded && !waiting && action.continuationLabel.isNotBlank())
        Text(action.continuationLabel, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    if (waiting) action.expiresAt?.let {
        val minutes = Math.ceil((it - System.currentTimeMillis()) / 60000.0).toLong()
        if (minutes > 0) Text(if (minutes < 90) "Expires in $minutes min" else "Expires in ${Math.round(minutes / 60.0)} h",
            style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
    }
    val outcome = action.error.ifBlank { action.resultSummary }
    if (outcome.isNotBlank()) Text(outcome, style = MaterialTheme.typography.bodyMedium,
        color = if (action.problem) JarvisPalette.Error else JarvisPalette.TextPrimary)
}
