package com.cindro.app.fcm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.cindro.app.MainActivity
import com.cindro.app.R
import com.cindro.app.ui.face.FaceBitmap
import com.cindro.app.ui.face.FaceStates

/**
 * Builds and posts FCM-triggered notifications. Two channels mirror the daemon's push
 * intents: an attention channel (approval needed) and an updates channel (task done,
 * file ready). Posting respects the runtime POST_NOTIFICATIONS permission on API 33+.
 */
object JarvisNotifier {

    const val CHANNEL_ATTENTION = "jarvis_attention"
    const val CHANNEL_UPDATES = "jarvis_updates"
    const val CHANNEL_WAKE = "jarvis_wake"
    // E19.09: routed notifications by urgency — urgent rings, normal is a
    // regular update, low lands quietly in one grouped digest.
    const val CHANNEL_URGENT = "cindro_urgent"
    const val CHANNEL_DIGEST = "cindro_digest"
    // E46: what Cindro noticed on its own. Urgent alerts use CHANNEL_URGENT;
    // a check-in or a held alert is "Important"; the morning brief is quiet.
    const val CHANNEL_IMPORTANT = "cindro_important"
    const val CHANNEL_BRIEFS = "cindro_briefs"
    private const val DIGEST_GROUP = "cindro.digest"
    private const val DIGEST_SUMMARY_ID = 0x0D16E57

    /** tokens.json `fg` — the small-icon tint (black-first; the cyan HUD accent is gone). */
    private const val ACCENT = 0xFFEDEDEF.toInt()

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = context.getSystemService(NotificationManager::class.java) ?: return
        mgr.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ATTENTION,
                "Needs attention",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply { description = "Approvals Cindro is waiting on" },
        )
        mgr.createNotificationChannel(
            NotificationChannel(
                CHANNEL_UPDATES,
                "Updates",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply { description = "Task completions and ready files" },
        )
        mgr.createNotificationChannel(
            NotificationChannel(CHANNEL_URGENT, "Urgent", NotificationManager.IMPORTANCE_HIGH)
                .apply { description = "Things that can't wait (critical / high urgency)" },
        )
        mgr.createNotificationChannel(
            NotificationChannel(CHANNEL_DIGEST, "Digest", NotificationManager.IMPORTANCE_LOW)
                .apply { description = "Low-urgency updates, grouped quietly" },
        )
        mgr.createNotificationChannel(
            NotificationChannel(CHANNEL_IMPORTANT, "Important", NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = "Check-ins and things Cindro thinks you should see today" },
        )
        mgr.createNotificationChannel(
            NotificationChannel(CHANNEL_BRIEFS, "Briefs", NotificationManager.IMPORTANCE_LOW)
                .apply { description = "The morning brief and other summaries" },
        )
        mgr.createNotificationChannel(
            NotificationChannel(
                CHANNEL_WAKE,
                "Wake listener",
                NotificationManager.IMPORTANCE_LOW,
            ).apply { description = "Shown while \"Hey Cindro\" wake is active" },
        )
    }

    /**
     * @param kind one of approval_needed | task_done | file_ready | session_opened |
     *   auth (daemon-defined). kind=="session_opened" rides the generic
     *   session-deep-link path: it carries [sessionId], so tapping deep-links into
     *   that session's chat (via EXTRA_SESSION_ID) — no special-casing needed.
     * @param challengeId present only for kind=="auth" (2FA cross-device unlock):
     *   tapping the notification deep-links into the Approve screen.
     */
    fun notify(
        context: Context,
        kind: String,
        title: String,
        body: String,
        sessionId: String?,
        challengeId: String? = null,
    ) {
        ensureChannels(context)
        // An "auth" unlock is attention-critical (the user is waiting at their
        // computer), so it rides the high-importance attention channel.
        // E10.05: the daemon also sends kind "approval" — it belongs on the
        // attention channel too (it used to land on "updates", silently).
        val channel = if (kind == "approval_needed" || kind == "approval" || kind == "auth")
            CHANNEL_ATTENTION else CHANNEL_UPDATES

        // For the unlock push, override the title/body so the notification reads
        // as a sign-in prompt regardless of what the daemon sent.
        val showTitle = if (kind == "auth") "Unlock Cindro" else title
        val showBody = if (kind == "auth") "Approve to sign in on your computer" else body

        val tapIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            sessionId?.let { putExtra(EXTRA_SESSION_ID, it) }
            challengeId?.let { putExtra(EXTRA_CHALLENGE_ID, it) }
            putExtra(EXTRA_KIND, kind)
        }
        // A distinct request code per challenge so a new unlock push doesn't reuse
        // a stale PendingIntent extra.
        val requestCode = (challengeId ?: sessionId ?: kind).hashCode()
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pending = PendingIntent.getActivity(context, requestCode, tapIntent, flags)

        // Large icon = the executive's face in the state this event truthfully implies
        // (approval waiting → blocked, task done → happy, new event → surprised). Per-bot
        // faces need the event to carry a bot identity (E19).
        val face = try {
            FaceBitmap.notificationIcon(context, FaceStates.forNotificationKind(kind))
        } catch (_: Exception) {
            null
        }

        val notif = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setColor(ACCENT)
            .setLargeIcon(face)
            .setContentTitle(showTitle)
            .setContentText(showBody)
            .setStyle(NotificationCompat.BigTextStyle().bigText(showBody))
            .setAutoCancel(true)
            .setPriority(
                if (channel == CHANNEL_ATTENTION) NotificationCompat.PRIORITY_HIGH
                else NotificationCompat.PRIORITY_DEFAULT,
            )
            .setContentIntent(pending)
            .build()

        val nm = NotificationManagerCompat.from(context)
        if (!nm.areNotificationsEnabled()) return
        try {
            nm.notify((challengeId ?: sessionId ?: kind).hashCode(), notif)
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS not granted — silently drop.
        }
    }

    /**
     * E19.09: a routed notification (notify.event over the device socket, or the
     * same one over FCM when the app was asleep). Shown ONCE per server id —
     * the live frame, the FCM push and the reconnect replay all carry the id, and
     * a small persisted "seen" set drops the repeats. Returns true once the
     * notification has been posted and can be acknowledged to Core.
     */
    const val EXTRA_BOT_ID = "cindro.bot_id"

    @Synchronized
    fun notifyRouted(
        context: Context, id: Long, urgency: String, title: String, body: String,
        sessionId: String?, faceBody: String?, faceColour: String?, botId: String? = null,
        created: Long = 0,
        kind: String = "", level: String = "", itemIds: List<Long> = emptyList(),
    ): Boolean {
        if (id <= 0 || title.isBlank()) return false
        if (routedKey(id, created) in seenNotifications(context)) return true
        val nm = NotificationManagerCompat.from(context)
        if (!nm.areNotificationsEnabled()) return false
        ensureChannels(context)
        val channel = when {
            kind == "briefing" -> CHANNEL_BRIEFS
            kind == "alert" && level == "urgent" -> CHANNEL_URGENT
            kind == "alert" || kind == "checkin" -> CHANNEL_IMPORTANT
            else -> null
        } ?: when (urgency) {
            "critical", "high", "urgent" -> CHANNEL_URGENT
            "low", "digest" -> CHANNEL_DIGEST
            else -> CHANNEL_UPDATES
        }
        if (nm.getNotificationChannel(channel)?.importance == NotificationManager.IMPORTANCE_NONE)
            return false
        val tapIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            sessionId?.takeIf { it.isNotBlank() }?.let { putExtra(EXTRA_SESSION_ID, it) }
            botId?.takeIf { it.isNotBlank() }?.let { putExtra(EXTRA_BOT_ID, it) }
            putExtra(EXTRA_KIND, "notify")
        }
        val pending = PendingIntent.getActivity(context, id.hashCode(), tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        // the sending bot's own face (E19.09), the executive's as the fallback
        val face = try {
            if (!faceBody.isNullOrBlank() && !faceColour.isNullOrBlank())
                FaceBitmap.render(context, "idle", 192, body = faceBody, color = faceColour,
                    background = com.cindro.app.ui.design.DesignTokens.bg, inset = 0.14f)
            else FaceBitmap.notificationIcon(context, FaceStates.forNotificationKind("update"))
        } catch (_: Exception) { null }
        val b = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setColor(ACCENT)
            .setLargeIcon(face)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pending)
            .setPriority(when (channel) {
                CHANNEL_URGENT -> NotificationCompat.PRIORITY_HIGH
                CHANNEL_DIGEST, CHANNEL_BRIEFS -> NotificationCompat.PRIORITY_LOW
                else -> NotificationCompat.PRIORITY_DEFAULT
            })
        if (channel == CHANNEL_DIGEST) b.setGroup(DIGEST_GROUP)
        // E46: answer an alert from the shade. Neither action sends, pays or
        // accepts anything, so neither needs a fingerprint.
        if (kind == "alert" && itemIds.isNotEmpty()) {
            b.addAction(0, "Open", pending)
            for ((label, act) in listOf("Later" to "later", "Not important" to "not_important")) {
                val intent = Intent(context, ProactiveActionReceiver::class.java).apply {
                    action = ProactiveActionReceiver.ACTION
                    putExtra(ProactiveActionReceiver.EXTRA_ITEM_IDS, itemIds.toLongArray())
                    putExtra(ProactiveActionReceiver.EXTRA_ACTION, act)
                    putExtra(ProactiveActionReceiver.EXTRA_NOTIFICATION, ("n" + id).hashCode())
                }
                b.addAction(0, label, PendingIntent.getBroadcast(context, (act + id).hashCode(), intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            }
        }
        try {
            nm.notify(("n" + id).hashCode(), b.build())
            if (channel == CHANNEL_DIGEST) {
                nm.notify(DIGEST_SUMMARY_ID, NotificationCompat.Builder(context, CHANNEL_DIGEST)
                    .setSmallIcon(R.drawable.ic_launcher_foreground)
                    .setColor(ACCENT)
                    .setContentTitle("Cindro digest")
                    .setStyle(NotificationCompat.InboxStyle().setSummaryText("Low-urgency updates"))
                    .setGroup(DIGEST_GROUP)
                    .setGroupSummary(true)
                    .setAutoCancel(true)
                    .build())
            }
        } catch (_: SecurityException) {
            return false
        }
        markSeen(context, id, created)
        return true
    }

    private fun routedKey(id: Long, created: Long) =
        if (created > 0) "$id:$created" else id.toString()

    private fun seenNotifications(context: Context): List<String> =
        context.getSharedPreferences("cindro_notify_seen", Context.MODE_PRIVATE)
            .getString("ids", "").orEmpty().split(',').filter(String::isNotBlank)

    /** Remember a posted or deliberately dismissed notification occurrence. */
    @Synchronized
    internal fun markSeen(context: Context, id: Long, created: Long = 0) {
        val prefs = context.getSharedPreferences("cindro_notify_seen", Context.MODE_PRIVATE)
        val seen = seenNotifications(context)
        val key = routedKey(id, created)
        if (key in seen) return
        prefs.edit().putString("ids", (seen + key).takeLast(300).joinToString(",")).apply()
    }

    /**
     * E10.05: an actionable heads-up for a pending approval. Approve opens the
     * lock-screen ApprovalActivity (fingerprint-signed); Deny is a broadcast (no
     * fingerprint). The lock-screen copy is redacted; one notification per approval.
     */
    fun notifyApproval(context: Context, c: com.cindro.app.protocol.ApprovalCardEvent) {
        ensureChannels(context)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val rc = c.approvalId.hashCode()
        val open = PendingIntent.getActivity(context, rc,
            com.cindro.app.approvals.ApprovalActivity.intent(context, c), flags)
        val deny = PendingIntent.getBroadcast(context, rc,
            Intent(context, com.cindro.app.approvals.ApprovalActionReceiver::class.java).apply {
                action = com.cindro.app.approvals.ApprovalActionReceiver.ACTION_DENY
                putExtra(com.cindro.app.approvals.ApprovalActivity.EXTRA_APPROVAL_ID, c.approvalId)
                putExtra(com.cindro.app.approvals.ApprovalActivity.EXTRA_SESSION_ID, c.sessionId.orEmpty())
            }, flags)
        // A device call: the plain title ("Cindro wants to run this on yourmom
        // (PowerShell)") and, expanded, the exact command it would run.
        val device = com.cindro.app.protocol.ApprovalWords.isDeviceAction(c.detail)
        val command = com.cindro.app.protocol.ApprovalWords.command(c.detail)
        val body = if (device) c.why.ifBlank { "Review it before it runs." } else c.question.ifBlank { c.why }
        val expanded = if (command.isNotEmpty()) com.cindro.app.protocol.ApprovalWords.clip(command, 2000) else body
        val public = NotificationCompat.Builder(context, CHANNEL_ATTENTION)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle("Cindro needs your approval")
            .setContentText("Unlock to see what it wants to do")
            .build()
        val notif = NotificationCompat.Builder(context, CHANNEL_ATTENTION)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setColor(ACCENT)
            .setContentTitle(c.plainTitle)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(expanded))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            // PRIVATE: the lock screen shows only the public version (no details).
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setGroup("approval-" + c.approvalId)
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .setAutoCancel(true)
            .addAction(0, "Deny", deny)
            .addAction(0, "Approve", open)
            .build()
        val nm = NotificationManagerCompat.from(context)
        if (!nm.areNotificationsEnabled()) return
        try {
            nm.notify(rc, notif)
        } catch (_: SecurityException) {
        }
    }

    /** E10.04: approval.resolved (here or on another device) makes the prompt stale. */
    fun cancelApproval(context: Context, approvalId: String) {
        NotificationManagerCompat.from(context).cancel(approvalId.hashCode())
    }

    const val EXTRA_SESSION_ID = "jarvis.session_id"
    const val EXTRA_KIND = "jarvis.kind"
    const val EXTRA_CHALLENGE_ID = "jarvis.challenge_id"
}
