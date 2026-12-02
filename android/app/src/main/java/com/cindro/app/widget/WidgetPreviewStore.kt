package com.cindro.app.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.cindro.app.JarvisApp
import com.cindro.app.net.DeviceClient
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.util.UUID
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

internal data class WidgetPreview(
    val id: String,
    val sessionId: String,
    val authorityScope: String,
    val title: String,
    val spec: String,
    val savedAt: Long,
)

/** Local snapshots of explicitly chosen public-on-launcher content. No Core pin lease. */
internal object WidgetPreviewStore {
    private const val PREFS = "cindro_widget_previews"
    private const val SAVED = "saved_"
    private const val PLACED = "placed_"
    private const val MAX_SAVED = 20
    private val updates = MutableStateFlow(0)
    val changes = updates.asStateFlow()

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun scope(context: Context): String? {
        val app = context.applicationContext as JarvisApp
        return app.pairingStore.previewScope(app.identity.fingerprint)
    }

    fun scopeForSaving(context: Context): String? {
        val app = context.applicationContext as JarvisApp
        if (app.repository.connectionState.value != DeviceClient.State.CONNECTED) return null
        return scope(context)
    }

    @Synchronized
    fun save(
        context: Context, sessionId: String, authority: String, title: String, spec: String,
    ): WidgetPreview? {
        if (scopeForSaving(context) != authority || sessionId.isBlank() || sessionId.length > 128) return null
        val snapshot = WidgetPreview(
            UUID.randomUUID().toString(), sessionId, authority, title, spec, System.currentTimeMillis(),
        )
        val editor = prefs(context).edit().putString(SAVED + snapshot.id, snapshot.encode())
        saved(context).drop(MAX_SAVED - 1).forEach { editor.remove(SAVED + it.id) }
        editor.apply()
        updates.value++
        return snapshot
    }

    fun saved(context: Context): List<WidgetPreview> {
        val authority = scope(context) ?: return emptyList()
        return prefs(context).all.entries.mapNotNull { (key, value) ->
            if (!key.startsWith(SAVED)) null else (value as? String)?.let(::decode)
        }.filter { it.authorityScope == authority }.sortedByDescending { it.savedAt }
    }

    @Synchronized
    fun place(context: Context, appWidgetId: Int, id: String): Boolean {
        val authority = scope(context) ?: return false
        val manager = AppWidgetManager.getInstance(context)
        if (manager.getAppWidgetInfo(appWidgetId)?.provider != WidgetPreviewProvider.component(context)) return false
        val p = prefs(context)
        if (p.contains(PLACED + appWidgetId)) return false
        val saved = p.getString(SAVED + id, null) ?: return false
        if (decode(saved)?.authorityScope != authority) return false
        p.edit().putString(PLACED + appWidgetId, saved).apply()
        return true
    }

    fun placed(context: Context, appWidgetId: Int): WidgetPreview? {
        val authority = scope(context) ?: return null
        return prefs(context).getString(PLACED + appWidgetId, null)?.let(::decode)
            ?.takeIf { it.authorityScope == authority }
    }

    @Synchronized
    fun remove(context: Context, appWidgetId: Int) {
        prefs(context).edit().remove(PLACED + appWidgetId).apply()
    }

    @Synchronized
    fun clear(context: Context, authorityScope: String? = null) {
        val p = prefs(context)
        val editor = p.edit()
        if (authorityScope == null) editor.clear()
        else p.all.forEach { (key, value) ->
            if ((value as? String)?.let(::decode)?.authorityScope == authorityScope) editor.remove(key)
        }
        editor.apply()
        updates.value++
        val manager = AppWidgetManager.getInstance(context)
        for (id in manager.getAppWidgetIds(WidgetPreviewProvider.component(context))) {
            runCatching { JarvisWidgetProvider.renderInto(context, manager, id, previewTile = true) }
        }
    }

    private fun WidgetPreview.encode(): String = JsonObject().apply {
        addProperty("id", id)
        addProperty("session", sessionId)
        addProperty("authority", authorityScope)
        addProperty("title", title)
        addProperty("spec", spec)
        addProperty("savedAt", savedAt)
    }.toString()

    private fun decode(value: String): WidgetPreview? = runCatching {
        val obj = JsonParser.parseString(value).asJsonObject
        WidgetPreview(
            obj.get("id").asString, obj.get("session").asString, obj.get("authority").asString,
            obj.get("title").asString, obj.get("spec").asString, obj.get("savedAt").asLong,
        )
    }.getOrNull()
}

internal class WidgetPreviewProvider : JarvisWidgetProvider() {
    override val previewTile = true

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_PIN_PREVIEW) {
            super.onReceive(context, intent)
            return
        }
        val appWidgetId = intent.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID,
        )
        val id = intent.data?.takeIf { it.scheme == "cindro-widget" && it.authority == "pin" }?.lastPathSegment
            ?: return
        if (WidgetPreviewStore.place(context, appWidgetId, id)) {
            renderInto(context, AppWidgetManager.getInstance(context), appWidgetId, previewTile = true)
        }
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            WidgetPreviewStore.remove(context, id)
        }
    }

    companion object {
        const val ACTION_PIN_PREVIEW = "com.cindro.app.PIN_WIDGET_PREVIEW"
        const val ACTION_OPEN_PREVIEW = "com.cindro.app.OPEN_WIDGET_PREVIEW"

        fun component(context: Context) = ComponentName(context, WidgetPreviewProvider::class.java)
    }
}
