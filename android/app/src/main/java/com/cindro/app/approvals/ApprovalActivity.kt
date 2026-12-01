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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.getValue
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
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.InterfaceAppearance
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.JarvisTheme
import com.google.gson.JsonParser
import kotlinx.coroutines.launch

/**
 * E10.05: the approval sheet that works on the LOCK SCREEN (showWhenLocked +
 * turnScreenOn). Approve = fingerprint-signed proof; a successful fingerprint
 * also dismisses the keyguard. Deny needs no fingerprint.
 */
class ApprovalActivity : FragmentActivity() {

    @OptIn(ExperimentalLayoutApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        val approvalId = intent.getStringExtra(EXTRA_APPROVAL_ID).orEmpty()
        val sessionId = intent.getStringExtra(EXTRA_SESSION_ID).orEmpty()
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "Cindro needs your approval"
        val body = intent.getStringExtra(EXTRA_BODY).orEmpty()
        val actionDetails = intent.getStringExtra(EXTRA_ACTION_DETAILS).orEmpty()
        val risk = intent.getStringExtra(EXTRA_RISK) ?: "high"
        val challenge = intent.getStringExtra(EXTRA_CHALLENGE)
            ?.let { runCatching { JsonParser.parseString(it).asJsonObject }.getOrNull() }
        val repo = (application as JarvisApp).repository
        setContent {
            val prefs by repo.uiPrefs.collectAsStateWithLifecycle()
            val appearance = InterfaceAppearance.from(prefs)
            JarvisTheme(appearance) {
                val scope = rememberCoroutineScope()
                var status by remember { mutableStateOf("") }
                var busy by remember { mutableStateOf(false) }
                var detailsOpen by remember { mutableStateOf(false) }
                Surface(Modifier.fillMaxSize()) {
                    Column(
                        Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Text("Needs your approval", style = MaterialTheme.typography.labelLarge,
                            color = if (risk == "high") JarvisPalette.Error else JarvisPalette.Warning)
                        Spacer(Modifier.height(8.dp))
                        Text(title, style = MaterialTheme.typography.titleLarge)
                        Spacer(Modifier.height(8.dp))
                        Text(body, style = MaterialTheme.typography.bodyMedium)
                        if (actionDetails.isNotBlank()) {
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
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            OutlinedButton(enabled = !busy, onClick = {
                                scope.launch {
                                    busy = true
                                    try {
                                        ApprovalFlow.deny(repo, sessionId, approvalId)
                                        JarvisNotifier.cancelApproval(this@ApprovalActivity, approvalId)
                                        finish()
                                    } finally { busy = false }
                                }
                            }) { Text("Deny") }
                            Button(enabled = !busy, onClick = {
                                scope.launch {
                                    busy = true
                                    try {
                                        when (val out = ApprovalFlow.approve(
                                            this@ApprovalActivity, repo, sessionId, approvalId, challenge, "once", title,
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
                        }
                    }
                }
            }
        }
    }

    companion object {
        const val EXTRA_APPROVAL_ID = "approval_id"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_TITLE = "title"
        const val EXTRA_BODY = "body"
        const val EXTRA_ACTION_DETAILS = "action_details"
        const val EXTRA_RISK = "risk"
        const val EXTRA_CHALLENGE = "challenge"

        fun intent(context: Context, c: com.cindro.app.protocol.ApprovalCardEvent): Intent =
            Intent(context, ApprovalActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_APPROVAL_ID, c.approvalId)
                putExtra(EXTRA_SESSION_ID, c.sessionId.orEmpty())
                putExtra(EXTRA_TITLE, c.title)
                putExtra(EXTRA_BODY, listOf(c.question, c.why)
                    .filter { it.isNotBlank() && it != c.title }.distinct().joinToString("\n\n"))
                putExtra(EXTRA_ACTION_DETAILS, listOf(
                    c.what.takeIf { it.isNotBlank() }?.let { "Action: $it" },
                    c.target.takeIf { it.isNotBlank() }?.let { "Target: $it" },
                    c.destinations.takeIf { it.isNotEmpty() }?.joinToString(", ", prefix = "Goes to: "),
                    c.detailText?.takeIf { it.isNotBlank() },
                ).filterNotNull().joinToString("\n\n"))
                putExtra(EXTRA_RISK, c.risk)
                c.challenge?.let { putExtra(EXTRA_CHALLENGE, it.toString()) }
            }
    }
}
