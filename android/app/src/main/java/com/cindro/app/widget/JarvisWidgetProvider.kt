package com.cindro.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import com.google.gson.JsonParser
import com.cindro.app.MainActivity
import com.cindro.app.R

/**
 * The REAL Android home-screen widget. Each placed instance (appWidgetId) is bound
 * to a Cindro widget/canvas id and shows its DSL spec drawn to a bitmap by
 * [WidgetBitmapRenderer]. Live updates arrive over the device WS: the background
 * service calls [refreshForWidgetId] when the daemon forwards a render for a pinned
 * id. Tapping the widget opens the app.
 */
open class JarvisWidgetProvider : AppWidgetProvider() {
    protected open val previewTile = false

    override fun onUpdate(context: Context, mgr: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            // A freshly-placed instance (e.g. from the 1-click pin) adopts the
            // stashed pending bind so it shows the right widget immediately.
            if (!previewTile && WidgetBindings.widgetIdFor(context, id) == null)
                WidgetBindings.consumePending(context, id)
            renderInto(context, mgr, id, previewTile)
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context, mgr: AppWidgetManager, appWidgetId: Int, newOptions: android.os.Bundle,
    ) {
        renderInto(context, mgr, appWidgetId, previewTile) // re-render at the new size
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (!previewTile && intent.action == ACTION_PINNED) {
            val appWidgetId = intent.getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            if (appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                if (WidgetBindings.widgetIdFor(context, appWidgetId) == null)
                    WidgetBindings.consumePending(context, appWidgetId)
                renderInto(context, AppWidgetManager.getInstance(context), appWidgetId)
            }
            return
        }
        super.onReceive(context, intent)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            val widgetId = WidgetBindings.widgetIdFor(context, id)
            WidgetBindings.unbind(context, id)
            // If no other home-screen instance shows this widget, tell the daemon to
            // unpin it (so its live job can stop). Routed through the service which
            // owns the WS.
            if (widgetId != null && WidgetBindings.appWidgetIdsFor(context, widgetId).isEmpty())
                com.cindro.app.net.JarvisConnectionService.requestUnpin(context, widgetId)
        }
    }

    companion object {
        const val ACTION_PINNED = "com.cindro.app.WIDGET_PINNED"

        /** Re-render every placed instance bound to [widgetId] with a fresh spec. */
        fun refreshForWidgetId(context: Context, widgetId: String, specJson: String, title: String) {
            val mgr = AppWidgetManager.getInstance(context)
            for (id in WidgetBindings.appWidgetIdsFor(context, widgetId)) {
                WidgetBindings.setSpec(context, id, specJson, title)
                renderInto(context, mgr, id)
            }
        }

        /** The canvas behind [widgetId] was deleted: clear its home-screen tiles so
         *  they show the placeholder instead of stale "LIVE" data. (We can't remove a
         *  placed widget programmatically — the user long-presses to do that.) */
        fun clearForWidgetId(context: Context, widgetId: String) {
            val mgr = AppWidgetManager.getInstance(context)
            for (id in WidgetBindings.appWidgetIdsFor(context, widgetId)) {
                WidgetBindings.clearSpec(context, id)
                renderInto(context, mgr, id)
            }
        }

        /** canvas_clear: clear every pinned tile. */
        fun clearAll(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            for (id in mgr.getAppWidgetIds(android.content.ComponentName(context, JarvisWidgetProvider::class.java))) {
                WidgetBindings.clearSpec(context, id)
                renderInto(context, mgr, id)
            }
        }

        fun renderInto(context: Context, mgr: AppWidgetManager, appWidgetId: Int, previewTile: Boolean = false) {
            val views = RemoteViews(context.packageName, R.layout.widget_jarvis)
            val preview = if (previewTile) WidgetPreviewStore.placed(context, appWidgetId) else null
            val specJson = if (previewTile) preview?.spec else WidgetBindings.specFor(context, appWidgetId)
            val title = if (previewTile) preview?.title ?: "Cindro preview" else WidgetBindings.titleFor(context, appWidgetId)
            val density = context.resources.displayMetrics.density

            val opts = mgr.getAppWidgetOptions(appWidgetId)
            val portrait = context.resources.configuration.orientation ==
                android.content.res.Configuration.ORIENTATION_PORTRAIT
            // Render to the cell's ACTUAL size so content scales to fit (no cut-off).
            val minWidthDp = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 180)
                .takeIf { it > 0 } ?: 180
            // In portrait the visible height is MAX_HEIGHT; in landscape it's MIN_HEIGHT.
            val heightDp = (if (portrait) opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
                            else opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0))
                .takeIf { it > 0 } ?: 120
            val wpx = (minWidthDp * density).toInt().coerceIn(120, 1400)
            val hpx = (heightDp * density).toInt().coerceIn(90, 1400)

            val specObj = specJson?.let {
                runCatching { JsonParser.parseString(it).asJsonObject }.getOrNull()
            }

            // SIZE-TO-CONTENT: measure the widget's natural height for the current
            // width and ask the launcher to give the cell that height, so a tall
            // widget gets a tall tile (instead of squishing every widget into the
            // same 3×2 default). Best-effort — launchers that honor the size hints
            // re-lay-out; others keep the user's drag size, which still works.
            if (specObj != null && !previewTile) {
                val naturalDp = (WidgetBitmapRenderer.naturalHeightPx(specObj, wpx, density)
                                 / density).toInt().coerceIn(110, 600)
                // Only nudge when our target meaningfully differs from what's shown,
                // and only once per target (loop guard) so we never thrash.
                val already = WidgetBindings.requestedHeight(context, appWidgetId)
                if (kotlin.math.abs(naturalDp - heightDp) > 24 && naturalDp != already) {
                    WidgetBindings.setRequestedHeight(context, appWidgetId, naturalDp)
                    val sizing = android.os.Bundle().apply {
                        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, naturalDp)
                        putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, naturalDp)
                        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, minWidthDp)
                        putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, minWidthDp)
                    }
                    runCatching { mgr.updateAppWidgetOptions(appWidgetId, sizing) }
                }
            }

            val bitmap = specObj?.let {
                runCatching { WidgetBitmapRenderer.render(it, wpx, hpx, density) }.getOrNull()
            }
            if (bitmap != null) {
                views.setImageViewBitmap(R.id.widget_image, bitmap)
                if (preview != null) {
                    val summary = WidgetLauncherSnapshot.spokenSummary(specObj)
                    views.setContentDescription(R.id.widget_root, "$summary. Open conversation in Cindro.")
                }
                views.setViewVisibility(R.id.widget_image, View.VISIBLE)
                views.setViewVisibility(R.id.widget_placeholder, View.GONE)
            } else {
                views.setViewVisibility(R.id.widget_image, View.GONE)
                views.setViewVisibility(R.id.widget_placeholder, View.VISIBLE)
                val hint = if (previewTile) "Open Cindro to save a preview" else "open Cindro"
                views.setTextViewText(R.id.widget_placeholder, "$title\n$hint")
            }

            val open = Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
            if (preview != null) {
                open.action = WidgetPreviewProvider.ACTION_OPEN_PREVIEW
                open.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
                open.data = android.net.Uri.Builder().scheme("cindro-widget").authority("open")
                    .appendPath(preview.id).build()
            }
            val tap = PendingIntent.getActivity(
                context, appWidgetId, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            views.setOnClickPendingIntent(R.id.widget_root, tap)
            mgr.updateAppWidget(appWidgetId, views)
        }
    }
}
