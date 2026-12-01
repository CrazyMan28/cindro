package com.cindro.app.data

import android.content.Context
import android.os.Build
import java.util.UUID

/**
 * Non-secret pairing preferences: the daemon host:port, whether pairing has completed,
 * the pinned daemon public-key fingerprint, this device's human name, and the user's
 * notification preference. Signing-key material lives in [SecretStore], never here.
 */
class PairingStore(context: Context) {

    private val prefs = context.getSharedPreferences("jarvis_pairing", Context.MODE_PRIVATE)

    var hostPort: String?
        get() = prefs.getString(KEY_HOST_PORT, null)
        set(value) = prefs.edit().putString(KEY_HOST_PORT, value).apply()

    var isPaired: Boolean
        get() = prefs.getBoolean(KEY_PAIRED, false)
        set(value) = prefs.edit().putBoolean(KEY_PAIRED, value).apply()

    /** Pinned daemon ed25519 public-key fingerprint from the pairing payload (advisory). */
    var daemonFingerprint: String?
        get() = prefs.getString(KEY_FP, null)
        set(value) = prefs.edit().putString(KEY_FP, value).apply()

    /** Human label this device advertises in the `hello` frame. */
    var deviceName: String
        get() = prefs.getString(KEY_NAME, null) ?: defaultDeviceName()
        set(value) = prefs.edit().putString(KEY_NAME, value).apply()

    var notificationsEnabled: Boolean
        get() = prefs.getBoolean(KEY_NOTIFS, true)
        set(value) = prefs.edit().putBoolean(KEY_NOTIFS, value).apply()

    /**
     * E21.05: the post-pairing phone setup (PhoneSetupFlow) finished. Defaults to
     * true so phones paired before the flow existed never see it; a fresh pairing
     * sets it false.
     */
    var setupDone: Boolean
        get() = prefs.getBoolean(KEY_SETUP_DONE, true)
        set(value) = prefs.edit().putBoolean(KEY_SETUP_DONE, value).apply()

    /** The setup step reached, so a restart resumes there. */
    var setupStep: Int
        get() = prefs.getInt(KEY_SETUP_STEP, 0)
        set(value) = prefs.edit().putInt(KEY_SETUP_STEP, value).apply()

    @Synchronized
    internal fun previewScope(deviceFingerprint: String): String? {
        val anchor = previewAnchor(deviceFingerprint) ?: return null
        return prefs.getString(KEY_PREVIEW_SCOPE, null)
            ?.takeIf { prefs.getString(KEY_PREVIEW_ANCHOR, null) == anchor }
    }

    @Synchronized
    internal fun allowWidgetPreviews(deviceFingerprint: String, expectedAnchor: String) {
        if (previewAnchor(deviceFingerprint) != expectedAnchor || previewScope(deviceFingerprint) != null) return
        prefs.edit().putString(KEY_PREVIEW_ANCHOR, expectedAnchor)
            .putString(KEY_PREVIEW_SCOPE, UUID.randomUUID().toString()).apply()
    }

    @Synchronized
    internal fun withdrawWidgetPreviews(deviceFingerprint: String, expectedAnchor: String): String? {
        if (previewAnchor(deviceFingerprint) != expectedAnchor) return null
        val withdrawn = previewScope(deviceFingerprint)
        prefs.edit().remove(KEY_PREVIEW_ANCHOR).remove(KEY_PREVIEW_SCOPE).apply()
        return withdrawn
    }

    @Synchronized
    internal fun previewAnchor(deviceFingerprint: String): String? {
        if (!isPaired) return null
        val fingerprint = daemonFingerprint?.takeIf(String::isNotBlank) ?: return null
        val endpoint = hostPort ?: DEFAULT_HOST_PORT
        val link = prefs.getString(KEY_PAIRING_LINK, null) ?: UUID.randomUUID().toString().also {
            prefs.edit().putString(KEY_PAIRING_LINK, it).apply()
        }
        return "$endpoint\n$fingerprint\n$deviceFingerprint\n$link"
    }

    @Synchronized
    fun clearPairing() {
        prefs.edit()
            .putBoolean(KEY_PAIRED, false)
            .remove(KEY_FP)
            .remove(KEY_PAIRING_LINK)
            .remove(KEY_PREVIEW_ANCHOR)
            .remove(KEY_PREVIEW_SCOPE)
            .apply()
    }

    private fun defaultDeviceName(): String {
        val model = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        return model.ifBlank { "Android phone" }
    }

    companion object {
        private const val KEY_HOST_PORT = "host_port"
        private const val KEY_PAIRED = "paired"
        private const val KEY_FP = "daemon_fp"
        private const val KEY_PAIRING_LINK = "pairing_link"
        private const val KEY_PREVIEW_ANCHOR = "preview_anchor"
        private const val KEY_PREVIEW_SCOPE = "preview_scope"
        private const val KEY_NAME = "device_name"
        private const val KEY_NOTIFS = "notifications_enabled"
        private const val KEY_SETUP_DONE = "phone_setup_done"
        private const val KEY_SETUP_STEP = "phone_setup_step"

        /**
         * Default device-WebSocket endpoint (Contract C, port 8796) on the laptop's
         * Tailscale address. The user can override it in the pairing screen.
         */
        const val DEFAULT_HOST_PORT = "127.0.0.1:8796"
    }
}
