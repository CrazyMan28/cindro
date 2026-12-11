package com.cindro.app.fcm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import com.cindro.app.JarvisApp
import com.cindro.app.protocol.Params
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * E46: "Later" and "Not important" on a proactive alert, straight from the
 * notification shade. Both only change what Cindro shows you (later = hold it
 * for the next brief; not important = dismiss it), so no fingerprint is needed.
 */
class ProactiveActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val ids = intent.getLongArrayExtra(EXTRA_ITEM_IDS) ?: return
        val action = intent.getStringExtra(EXTRA_ACTION)?.takeIf { it == "later" || it == "not_important" } ?: return
        val notification = intent.getIntExtra(EXTRA_NOTIFICATION, 0)
        val pending = goAsync()
        val repo = (context.applicationContext as JarvisApp).repository
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                for (id in ids)
                    runCatching { repo.rpc("proactive.items.act", Params.of("id" to id, "action" to action)) }
                if (notification != 0) NotificationManagerCompat.from(context).cancel(notification)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val ACTION = "com.cindro.app.PROACTIVE_ITEM_ACTION"
        const val EXTRA_ITEM_IDS = "cindro.item_ids"
        const val EXTRA_ACTION = "cindro.item_action"
        const val EXTRA_NOTIFICATION = "cindro.notification"
    }
}
