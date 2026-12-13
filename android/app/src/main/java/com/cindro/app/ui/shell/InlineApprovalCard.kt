package com.cindro.app.ui.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import com.cindro.app.approvals.ApprovalActivity
import com.cindro.app.approvals.ApprovalFlow
import com.cindro.app.fcm.JarvisNotifier
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.ApprovalCardEvent
import com.cindro.app.protocol.ApprovalWords
import com.cindro.app.ui.design.CindroButton
import com.cindro.app.ui.design.CindroButtonVariant
import com.cindro.app.ui.design.CindroChip
import com.cindro.app.ui.design.CindroKind
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.design.Toasts
import com.cindro.app.ui.design.cindroColors
import com.cindro.app.ui.design.needGlow
import com.cindro.app.ui.design.CommandBlock
import com.cindro.app.ui.design.toTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The prototype's compact ApprovalCard for Home's "Needs you": title, risk chip, the
 * question, then Allow / Deny, under the amber needs-you glow. Allow signs with the same
 * fingerprint flow as the review screen ([ApprovalFlow.approve], scope from
 * [inlineAllowScope]); Deny needs no fingerprint ([ApprovalFlow.deny]). Tapping the card
 * opens the full review ([ApprovalActivity]).
 */
@Composable
internal fun InlineApprovalCard(repo: JarvisRepository, approval: ApprovalCardEvent, connected: Boolean) {
    val c = cindroColors()
    val context = LocalContext.current
    val activity = context as? FragmentActivity
    val scope = rememberCoroutineScope()
    var busy by remember(approval.approvalId) { mutableStateOf(false) }
    val shape = RoundedCornerShape(DesignTokens.radiusModal.dp)
    // A device call's question repeats its title, so show only why it asks.
    val device = ApprovalWords.isDeviceAction(approval.detail)
    // Allowed from Home only when this small card shows everything: a short
    // command and nothing else, nothing hidden (fitsInline). Anything more opens
    // the full review instead.
    val allowScope = inlineAllowScope(approval.choices)?.takeIf { !device || ApprovalWords.fitsInline(approval.detail) }
    val risk = ApprovalWords.risk(approval.detail, approval.risk).ifBlank { "high" }
    val body = (if (device) listOf(approval.why) else listOf(approval.question, approval.why))
        .firstOrNull { it.isNotBlank() && it != approval.title }.orEmpty()
    val command = ApprovalWords.command(approval.detail)

    fun review() {
        if (connected) context.startActivity(ApprovalActivity.intent(context, approval))
    }

    fun respond(allow: Boolean) {
        if (busy || !connected) return
        if (allow && (activity == null || allowScope == null)) { review(); return }
        scope.launch {
            busy = true
            try {
                val out = if (allow) {
                    ApprovalFlow.approve(
                        activity!!, repo, approval.sessionId.orEmpty(), approval.approvalId,
                        approval.challenge, allowScope!!, approval.plainTitle,
                    )
                } else {
                    ApprovalFlow.deny(repo, approval.sessionId.orEmpty(), approval.approvalId)
                }
                when (out) {
                    is ApprovalFlow.Outcome.Approved -> {
                        JarvisNotifier.cancelApproval(context, approval.approvalId)
                        Toasts.show(if (allow) "Allowed" else "Denied", if (allow) "check" else "x",
                            if (allow) CindroKind.Ok else CindroKind.Neutral)
                    }
                    is ApprovalFlow.Outcome.Failed -> Toasts.show(out.message, "alert", CindroKind.Bad)
                    else -> Unit
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Toasts.show(e.message ?: "The approval could not be sent.", "alert", CindroKind.Bad)
            } finally {
                busy = false
            }
        }
    }

    Column(
        Modifier.fillMaxWidth()
            .needGlow(radius = DesignTokens.radiusModal.dp)
            .background(c.s1, shape)
            .border(1.dp, c.amber.copy(alpha = DesignTokens.tintBorder), shape)
            .clickable(enabled = connected, onClickLabel = "Review approval") { review() }
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                approval.plainTitle.ifBlank { "Approval needed" }, color = c.fg,
                style = DesignTokens.typeH2.toTextStyle(), maxLines = if (device) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            CindroChip("$risk risk", kind = approvalRiskKind(risk), icon = "shield")
        }
        if (body.isNotBlank()) {
            Text(body, color = c.mut, style = DesignTokens.typeSmall.toTextStyle(), maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        // Shown in full only when it fits; a longer one is read on the review screen.
        if (command.isNotBlank() && allowScope != null) CommandBlock(command, "Command", ApprovalWords.commandStats(approval.detail), expanded = true, onExpand = {})
        else if (device) Text("Tap Review to see all of it before you allow it.", color = c.mut, style = DesignTokens.typeSmall.toTextStyle())
        Row(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CindroButton(
                if (allowScope != null) ApprovalCardEvent.label(allowScope) else "Review",
                onClick = { respond(allow = true) }, variant = CindroButtonVariant.Pri, small = true,
                icon = "fingerprint", enabled = connected && !busy,
            )
            CindroButton("Deny", onClick = { respond(allow = false) }, small = true, enabled = connected && !busy)
        }
    }
}
