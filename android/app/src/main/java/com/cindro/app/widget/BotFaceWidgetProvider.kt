package com.cindro.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.cindro.app.MainActivity
import com.cindro.app.R
import com.cindro.app.ui.face.FaceBitmap

/**
 * E01.05: the executive's living face as a home-screen widget. It shows the ONE
 * aggregate state the server reports for the executive (devices.overview
 * server.face_state — the most urgent state across every chat), or "offline"
 * when the phone cannot reach cindro-core. The app pushes each new state here
 * (no polling); the last one is kept so a launcher redraw shows the same face.
 */
class BotFaceWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        ids.forEach { render(context, mgr, it, lastState(context)) }
    }

    companion object {
        private const val PREFS = "bot_face_widget"
        private const val KEY = "state"

        fun lastState(context: Context): String =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "offline") ?: "offline"

        /** Called by the app whenever the executive's state changes. */
        fun push(context: Context, state: String) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (prefs.getString(KEY, null) == state) return
            prefs.edit().putString(KEY, state).apply()
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, BotFaceWidgetProvider::class.java))
            ids.forEach { render(context, mgr, it, state) }
        }

        private fun render(context: Context, mgr: AppWidgetManager, id: Int, state: String) {
            val views = RemoteViews(context.packageName, R.layout.widget_bot_face)
            val px = (96 * context.resources.displayMetrics.density).toInt().coerceAtLeast(96)
            views.setImageViewBitmap(R.id.bot_face_image, FaceBitmap.render(context, state, px, inset = 0.08f))
            views.setContentDescription(R.id.bot_face_image, "Cindro is $state")
            val tap = PendingIntent.getActivity(
                context, 0,
                Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            views.setOnClickPendingIntent(R.id.bot_face_root, tap)
            mgr.updateAppWidget(id, views)
        }
    }
}
