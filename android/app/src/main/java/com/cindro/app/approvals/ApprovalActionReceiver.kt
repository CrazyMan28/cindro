package com.cindro.app.approvals

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.cindro.app.JarvisApp
import com.cindro.app.fcm.JarvisNotifier
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** E10.05: "Deny" straight from the notification shade — no fingerprint needed to say no. */
class ApprovalActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_DENY) return
        val id = intent.getStringExtra(ApprovalActivity.EXTRA_APPROVAL_ID) ?: return
        val sid = intent.getStringExtra(ApprovalActivity.EXTRA_SESSION_ID).orEmpty()
        val pending = goAsync()
        val repo = (context.applicationContext as JarvisApp).repository
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                ApprovalFlow.deny(repo, sid, id)
                JarvisNotifier.cancelApproval(context, id)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val ACTION_DENY = "com.cindro.app.APPROVAL_DENY"
    }
}
