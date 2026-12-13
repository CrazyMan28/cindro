package com.cindro.app.approvals

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.JarvisApp
import com.cindro.app.fcm.JarvisNotifier
import com.cindro.app.net.DeviceClient
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.ActionRecord
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.protocol.ApprovalWords
import com.cindro.app.ui.design.CommandBlock
import com.cindro.app.ui.shell.ActionContext
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.InterfaceAppearance
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.JarvisTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * E10.05: the approval sheet that works on the LOCK SCREEN (showWhenLocked +
 * turnScreenOn). Approve = fingerprint-signed proof; a successful fingerprint
 * also dismisses the keyguard. Deny needs no fingerprint.
 */
class ApprovalActivity : FragmentActivity() {

    private var reviewIntent by mutableStateOf<Intent?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        reviewIntent = intent
        val repo = (application as JarvisApp).repository
        setContent {
            reviewIntent?.let { review ->
                key(review.getStringExtra(EXTRA_APPROVAL_ID)) { Review(repo, review) }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        reviewIntent = intent
    }

    @OptIn(ExperimentalLayoutApi::class)
    @Composable
    private fun Review(repo: JarvisRepository, review: Intent) {
        val approvalId = review.getStringExtra(EXTRA_APPROVAL_ID).orEmpty()
        val title = review.getStringExtra(EXTRA_TITLE) ?: "Cindro needs your approval"
        val body = review.getStringExtra(EXTRA_BODY).orEmpty()
        val actionDetails = review.getStringExtra(EXTRA_ACTION_DETAILS).orEmpty()
        val command = review.getStringExtra(EXTRA_COMMAND).orEmpty()
        val risk = review.getStringExtra(EXTRA_RISK) ?: "high"
        val prefs by repo.uiPrefs.collectAsStateWithLifecycle()
        val actions by repo.actions.collectAsStateWithLifecycle()
        val approvals by repo.pendingApprovals.collectAsStateWithLifecycle()
        val outcomes by repo.approvalOutcomes.collectAsStateWithLifecycle()
        val connection by repo.connectionState.collectAsStateWithLifecycle()
        val connected = connection == DeviceClient.State.CONNECTED
        val pending = approvals[approvalId]
        val listedAction = actions.firstOrNull { it.approvalId == approvalId }
        val actionId = pending?.actionId?.ifBlank { null } ?: review.getStringExtra(EXTRA_ACTION_ID).orEmpty()
        var inspectedAction by remember(actionId) { mutableStateOf<ActionRecord?>(null) }
        val action = listedAction ?: inspectedAction
        LaunchedEffect(connected, actionId, listedAction == null) {
            if (connected && actionId.isNotBlank() && listedAction == null) {
                try {
                    inspectedAction = repo.getAction(actionId)?.takeIf { it.approvalId == approvalId }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Legacy records can still use the signed approval registry.
                }
            }
        }
        var checked by remember(connection) { mutableStateOf(false) }
        LaunchedEffect(approvalId, connected) {
            if (connected && approvalId.isNotBlank()) {
                try {
                    repo.approvalPending()
                    checked = true
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    checked = false
                }
            }
        }
        val appearance = InterfaceAppearance.from(prefs)
        JarvisTheme(appearance) {
            val scope = rememberCoroutineScope()
            var status by remember { mutableStateOf("") }
            var busy by remember { mutableStateOf(false) }
            var detailsOpen by remember { mutableStateOf(false) }
            var codeOpen by remember { mutableStateOf(false) }
            var selectedScope by remember { mutableStateOf("once") }
            val choices = pending?.choices.orEmpty().filterNot { it == "deny" }
            val scopeChoice = selectedScope.takeIf { it in choices } ?: choices.firstOrNull()
            val canRespond = connected && pending != null &&
                (action == null || action.status == "awaiting_approval")
            // A device call is approved only once all of it can be read here (from the
            // action record, or from the approval itself). This screen lists every
            // setting, so only a long command has to be opened first.
            val changes = action?.changeDetail ?: pending?.detail
            val device = ApprovalWords.isDeviceAction(changes)
            val blockReason = ApprovalWords.blockReason(changes, codeOpen, detailsOpen = true)
            val ready = blockReason.isEmpty()
                val hideResolvedDetails = !canRespond &&
                    getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true
            Surface(Modifier.fillMaxSize()) {
                Column(
                    Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
                    verticalArrangement = Arrangement.Center,
                ) {
                    val label = action?.stateLabel ?: ApprovalCardEvent.outcomeLabel(outcomes[approvalId]) ?: when {
                        pending != null -> "Needs your approval"
                        !connected -> "Cindro Core is offline"
                        checked -> "Approval outcome unavailable"
                        else -> "Loading approval"
                    }
                    val labelColor = when {
                        action?.problem == true -> JarvisPalette.Error
                        action?.status == "completed" -> JarvisPalette.Success
                        canRespond && risk == "high" -> JarvisPalette.Error
                        canRespond -> JarvisPalette.Warning
                        else -> JarvisPalette.TextSecondary
                    }
                    Text(label, style = MaterialTheme.typography.labelLarge, color = labelColor)
                    Spacer(Modifier.height(8.dp))
                    Text(action?.plainTitle ?: pending?.plainTitle ?: title, style = MaterialTheme.typography.titleLarge)
                    Spacer(Modifier.height(8.dp))
                    if (!hideResolvedDetails && action != null) ActionContext(action, detailsOpen, codeOpen, allLines = true) { codeOpen = true }
                    else if (!hideResolvedDetails && device) {
                        // No action record yet: the approval's own detail has the same words.
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            pending?.why?.takeIf { it.isNotBlank() }?.let {
                                Text(it, style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextSecondary)
                            }
                            val warning = ApprovalWords.warning(changes)
                            if (warning.isNotEmpty()) Text(warning, style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.Error)
                            CommandBlock(ApprovalWords.command(changes), "Command", ApprovalWords.commandStats(changes),
                                codeOpen, { codeOpen = true })
                            CommandBlock(ApprovalWords.stdin(changes), "Input", ApprovalWords.stdinStats(changes),
                                codeOpen, { codeOpen = true })
                            ApprovalWords.lines(changes, all = true).forEach {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
                            }
                        }
                    } else if (!hideResolvedDetails && command.isNotBlank()) {
                        // Opened from a notification before the approval loaded: the command it carried.
                        CommandBlock(command, "Command", ApprovalWords.stats(command), codeOpen, { codeOpen = true })
                    } else if (!hideResolvedDetails && body.isNotBlank()) Text(body, style = MaterialTheme.typography.bodyMedium)
                    if (!hideResolvedDetails && actionDetails.isNotBlank()) {
                        TextButton(onClick = { detailsOpen = !detailsOpen }) {
                            Text(if (detailsOpen) "Hide action details" else "Review action details")
                        }
                        AnimatedVisibility(
                            visible = detailsOpen,
                            enter = fadeIn(tween(appearance.duration(150))),
                            exit = fadeOut(tween(appearance.duration(100))),
                        ) {
                            GlowCard {
                                Text(actionDetails, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                    Spacer(Modifier.height(20.dp))
                    if (status.isNotEmpty()) Text(status, style = MaterialTheme.typography.bodySmall)
                    if (canRespond && choices.size > 1) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            choices.forEach { choice ->
                                FilterChip(selected = choice == scopeChoice, onClick = { selectedScope = choice },
                                    label = { Text(ApprovalCardEvent.label(choice)) })
                            }
                        }
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (canRespond) {
                            OutlinedButton(enabled = !busy, onClick = {
                                scope.launch {
                                    busy = true
                                    try {
                                        when (val out = ApprovalFlow.deny(repo, pending.sessionId.orEmpty(), approvalId)) {
                                            ApprovalFlow.Outcome.Approved -> {
                                                JarvisNotifier.cancelApproval(this@ApprovalActivity, approvalId)
                                                finish()
                                            }
                                            is ApprovalFlow.Outcome.Failed -> status = out.message
                                            ApprovalFlow.Outcome.Cancelled -> Unit
                                        }
                                    } finally { busy = false }
                                }
                            }) { Text("Deny") }
                            Button(enabled = !busy && scopeChoice != null && ready, onClick = {
                                scope.launch {
                                    busy = true
                                    try {
                                        when (val out = ApprovalFlow.approve(
                                            this@ApprovalActivity, repo, pending.sessionId.orEmpty(), approvalId,
                                            pending.challenge, scopeChoice ?: return@launch, pending.plainTitle,
                                        )) {
                                            is ApprovalFlow.Outcome.Approved -> {
                                                JarvisNotifier.cancelApproval(this@ApprovalActivity, approvalId)
                                                getSystemService(KeyguardManager::class.java)
                                                    ?.requestDismissKeyguard(this@ApprovalActivity, null)
                                                finish()
                                            }
                                            is ApprovalFlow.Outcome.Failed -> status = out.message
                                            else -> Unit
                                        }
                                    } finally { busy = false }
                                }
                            }) { Text("Approve with fingerprint") }
                            // Says why Approve is off, in the same words as every other card.
                            if (!ready) Text(
                                blockReason,
                                style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary,
                            )
                        } else {
                            TextButton(onClick = ::finish) { Text("Close") }
                        }
                    }
                }
            }
        }
    }

    companion object {
        const val EXTRA_APPROVAL_ID = "approval_id"
        const val EXTRA_ACTION_ID = "action_id"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_TITLE = "title"
        const val EXTRA_BODY = "body"
        const val EXTRA_ACTION_DETAILS = "action_details"
        const val EXTRA_RISK = "risk"
        const val EXTRA_COMMAND = "command"

        fun intent(context: Context, c: com.cindro.app.protocol.ApprovalCardEvent): Intent =
            Intent(context, ApprovalActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_APPROVAL_ID, c.approvalId)
                putExtra(EXTRA_ACTION_ID, c.actionId)
                putExtra(EXTRA_SESSION_ID, c.sessionId.orEmpty())
                val device = ApprovalWords.isDeviceAction(c.detail)
                putExtra(EXTRA_TITLE, c.plainTitle)
                // A device call's question repeats its title: only why it asks.
                putExtra(EXTRA_BODY, (if (device) listOf(c.why) else listOf(c.question, c.why))
                    .filter { it.isNotBlank() && it != c.title }.distinct().joinToString("\n\n"))
                putExtra(EXTRA_COMMAND, ApprovalWords.command(c.detail))
                putExtra(EXTRA_ACTION_DETAILS, (listOf(
                    c.what.takeIf { it.isNotBlank() && !device }?.let { "Action: $it" },
                    c.target.takeIf { it.isNotBlank() && !ApprovalWords.isRawTarget(it) }?.let { "Target: $it" },
                    c.destinations.takeIf { it.isNotEmpty() }?.joinToString(", ", prefix = "Goes to: "),
                    c.detailText?.takeIf { it.isNotBlank() },
                ) + ApprovalWords.details(c.detail)).filterNotNull().joinToString("\n\n"))
                putExtra(EXTRA_RISK, ApprovalWords.risk(c.detail, c.risk))
            }
    }
}
