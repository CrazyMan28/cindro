package com.cindro.app.ui.util

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

/**
 * Gates `biometric`-tier actions (approval responses, take-over) behind the device
 * BiometricPrompt. Falls through to device-credential (PIN/pattern/password) when no
 * biometric is enrolled, and — if the device has no secure lock at all — allows the
 * action rather than hard-blocking the user out of their own assistant.
 */
object Biometric {

    private const val ALLOWED =
        BiometricManager.Authenticators.BIOMETRIC_STRONG or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL

    fun isAvailable(activity: FragmentActivity): Boolean {
        val status = BiometricManager.from(activity).canAuthenticate(ALLOWED)
        return status == BiometricManager.BIOMETRIC_SUCCESS
    }

    /** Returns true if the user authenticated (or no secure lock exists to gate on). */
    suspend fun authenticate(
        activity: FragmentActivity,
        title: String,
        subtitle: String,
    ): Boolean {
        val manager = BiometricManager.from(activity)
        val strong = BiometricManager.Authenticators.BIOMETRIC_STRONG
        val weak = BiometricManager.Authenticators.BIOMETRIC_WEAK
        val cred = BiometricManager.Authenticators.DEVICE_CREDENTIAL

        // Prefer the actual FINGERPRINT (STRONG). Many devices — Samsung especially —
        // fail to DISPLAY the prompt when STRONG and DEVICE_CREDENTIAL are requested
        // together, which left the screen stuck on "Confirm your fingerprint…". Pick
        // the strongest authenticator that's actually enrolled, used on its own.
        val usable: Int = when {
            manager.canAuthenticate(strong) == BiometricManager.BIOMETRIC_SUCCESS -> strong
            manager.canAuthenticate(weak) == BiometricManager.BIOMETRIC_SUCCESS -> weak
            manager.canAuthenticate(cred) == BiometricManager.BIOMETRIC_SUCCESS -> cred
            // No secure lock configured at all — don't lock the user out of their daemon.
            else -> return true
        }

        return suspendCancellableCoroutine { cont ->
            val executor = ContextCompat.getMainExecutor(activity)
            val prompt = BiometricPrompt(
                activity,
                executor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        if (cont.isActive) cont.resume(true)
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        if (cont.isActive) cont.resume(false)
                    }

                    override fun onAuthenticationFailed() {
                        // keep prompt open; user can retry
                    }
                },
            )
            // If the awaiting coroutine is cancelled (e.g. the caller navigates away or
            // the ViewModel is cleared), dismiss the system prompt instead of leaving it
            // dangling on screen with no one listening for its result.
            cont.invokeOnCancellation { runCatching { prompt.cancelAuthentication() } }
            val builder = BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
                .setAllowedAuthenticators(usable)
            // A negative ("Cancel") button is REQUIRED unless device-credential is the
            // chosen authenticator (which provides its own cancel affordance).
            if (usable != cred) builder.setNegativeButtonText("Cancel")
            try {
                prompt.authenticate(builder.build())
            } catch (t: Throwable) {
                // Never leave the UI stuck on the spinner if the prompt can't show.
                if (cont.isActive) cont.resume(false)
            }
        }
    }

    // ---- E10.02: approvals sign with a Keystore key (CryptoObject), STRONG only ----

    sealed interface SignResult {
        data class Signed(val signature: ByteArray) : SignResult
        /** The biometric can't be used right now (lockout, no fingerprint, hardware) — the
         *  device-PIN key may be offered (E10.15). */
        data class Unavailable(val code: Int, val message: String) : SignResult
        data object Cancelled : SignResult
    }

    /** Is a class-3 (STRONG) biometric enrolled and usable? Approvals never fall back silently. */
    fun strongAvailable(activity: FragmentActivity): Int =
        BiometricManager.from(activity).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)

    /**
     * Sign [message] with [signature] (a Keystore key that requires user auth per use).
     * [deviceCredential] = the device-PIN key path (DEVICE_CREDENTIAL authenticator).
     * Never fails open: no auth -> no signature.
     */
    suspend fun sign(
        activity: FragmentActivity,
        signature: java.security.Signature,
        message: ByteArray,
        title: String,
        subtitle: String,
        deviceCredential: Boolean = false,
    ): SignResult = suspendCancellableCoroutine { cont ->
        val executor = ContextCompat.getMainExecutor(activity)
        val prompt = BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val sig = result.cryptoObject?.signature
                    val out = runCatching { sig!!.update(message); sig.sign() }.getOrNull()
                    if (cont.isActive) {
                        cont.resume(if (out != null) SignResult.Signed(out) else SignResult.Unavailable(-1, "signing failed"))
                    }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    if (!cont.isActive) return
                    val unavailable = errorCode == BiometricPrompt.ERROR_LOCKOUT ||
                        errorCode == BiometricPrompt.ERROR_LOCKOUT_PERMANENT ||
                        errorCode == BiometricPrompt.ERROR_NO_BIOMETRICS ||
                        errorCode == BiometricPrompt.ERROR_HW_UNAVAILABLE ||
                        errorCode == BiometricPrompt.ERROR_HW_NOT_PRESENT
                    cont.resume(if (unavailable) SignResult.Unavailable(errorCode, errString.toString()) else SignResult.Cancelled)
                }

                override fun onAuthenticationFailed() { /* keep the prompt open */ }
            },
        )
        cont.invokeOnCancellation { runCatching { prompt.cancelAuthentication() } }
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setConfirmationRequired(true)
            .apply {
                if (deviceCredential) {
                    setAllowedAuthenticators(BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                } else {
                    setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    setNegativeButtonText("Cancel")
                }
            }
            .build()
        try {
            prompt.authenticate(info, BiometricPrompt.CryptoObject(signature))
        } catch (e: Exception) {
            if (cont.isActive) cont.resume(SignResult.Unavailable(-2, e.message ?: "prompt failed"))
        }
    }
}
