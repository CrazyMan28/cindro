package com.cindro.app.ui.brains

import com.google.gson.JsonObject

/**
 * F1: which ChatGPT device code the phone shows. Same rule as the desktop
 * (desktop/qml/ModelSettings.js chatgptLogin): only a code Codex still polls for.
 *
 * `auth.chatgpt.login` arrives as the RPC reply and as a broadcast event. A
 * payload with a userCode is the live code (a reply, or a new code another
 * client asked for). Anything else ends the sign-in it names (signed in,
 * cancelled, timed out, the daemon's Codex stopped) or never started one, so
 * that code is dropped. An event about an older sign-in leaves the shown code
 * alone (the same object is returned, so callers can tell "unchanged" by
 * identity).
 */
object ChatgptLogin {
    private fun JsonObject.str(key: String): String =
        get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()

    fun next(current: JsonObject, result: JsonObject, error: String = ""): JsonObject {
        if (error.isEmpty() && result.str("userCode").isNotEmpty()) return result
        val id = result.str("loginId")
        return if (id.isEmpty() || id == current.str("loginId")) JsonObject() else current
    }

    /** What to say once the shown code ended: (text, failed). */
    fun status(result: JsonObject, error: String = ""): Pair<String, Boolean> = when {
        error.isNotEmpty() -> error to true
        result.str("error").isNotEmpty() -> result.str("error") to true
        result.get("success")?.takeIf { it.isJsonPrimitive }?.asBoolean == true -> "Signed in to ChatGPT." to false
        else -> "" to false
    }

    /** Past the daemon's expiresAt (ms) the code is dead even if its end event was missed. */
    fun expired(login: JsonObject, nowMs: Long): Boolean {
        val at = login.get("expiresAt")?.takeIf { it.isJsonPrimitive }?.asDouble?.toLong() ?: 0L
        return at > 0 && nowMs >= at
    }

    /** Only an https verification page may be opened. */
    fun signInUrl(login: JsonObject): String = login.str("verificationUrl").takeIf { it.startsWith("https://") }.orEmpty()
}
