package com.cindro.app.approvals

import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.fragment.app.FragmentActivity
import com.cindro.app.net.JarvisRepository
import com.cindro.app.protocol.ApprovalMessage
import com.cindro.app.security.ApprovalKeys
import com.cindro.app.ui.util.Biometric
import com.google.gson.JsonArray
import com.google.gson.JsonObject

/**
 * E10.02/E10.15: approve = sign the server's challenge with a Keystore key.
 *
 *  1. the class-3 fingerprint key (bio), BiometricPrompt STRONG only
 *  2. ONLY if the fingerprint can't be used (lockout / none enrolled / hardware),
 *     the device-PIN key (cred) behind a DEVICE_CREDENTIAL prompt
 *  3. nothing else — no fail-open, no "no lock screen means yes"
 *
 * Deny never needs either (E10.05).
 */
object ApprovalFlow {

    sealed interface Outcome {
        data object Approved : Outcome
        data object Cancelled : Outcome
        data class Failed(val message: String) : Outcome
    }

    suspend fun challengeFor(repo: JarvisRepository, approvalId: String, cached: JsonObject?): JsonObject? {
        if (cached != null && cached.has("nonce")) return cached
        val pend = runCatching { repo.approvalPending() }.getOrNull() ?: return null
        return pend.getAsJsonArray("approvals")
            ?.mapNotNull { it.takeIf { e -> e.isJsonObject }?.asJsonObject }
            ?.firstOrNull { it.get("approval_id")?.asString == approvalId }
            ?.getAsJsonObject("challenge")
    }

    suspend fun approve(
        activity: FragmentActivity,
        repo: JarvisRepository,
        sessionId: String,
        approvalId: String,
        cachedChallenge: JsonObject?,
        scope: String = "once",
        summary: String = "Approve this action",
    ): Outcome {
        val deviceId = repo.deviceId ?: return Outcome.Failed("not connected")
        if (!ApprovalKeys.exists(ApprovalKeys.BIO)) return Outcome.Failed("set up fingerprint approvals first")
        val ch = challengeFor(repo, approvalId, cachedChallenge)
            ?: return Outcome.Failed(repo.actions.value.firstOrNull { it.approvalId == approvalId &&
                it.status != "awaiting_approval" }?.stateLabel ?: "Cindro Core could not verify this approval.")
        var slot = ApprovalKeys.BIO
        var method = "biometric"
        // A new fingerprint / removed screen lock permanently invalidates the
        // keys: say so (re-enrol in Settings) instead of crashing.
        val invalidated = Outcome.Failed("your fingerprints or screen lock changed — set up approvals again in Settings")
        val bioSigner = try { ApprovalKeys.signer(slot) }
            catch (_: android.security.keystore.KeyPermanentlyInvalidatedException) { null }
            catch (_: java.security.GeneralSecurityException) { null }
        var result: Biometric.SignResult =
            if (bioSigner == null) {
                Biometric.SignResult.Unavailable(-4, "fingerprint key invalidated")
            } else if (Biometric.strongAvailable(activity) == BiometricManager.BIOMETRIC_SUCCESS) {
                Biometric.sign(activity, bioSigner, ApprovalMessage.message(ch, scope, method, deviceId),
                               "Approve with your fingerprint", summary)
            } else {
                Biometric.SignResult.Unavailable(-3, "no usable fingerprint")
            }
        if (result is Biometric.SignResult.Unavailable && ApprovalKeys.exists(ApprovalKeys.CRED)) {
            // E10.15: the device-PIN key only after the fingerprint path failed.
            slot = ApprovalKeys.CRED
            method = "device_pin"
            val credSigner = try { ApprovalKeys.signer(slot) }
                catch (_: java.security.GeneralSecurityException) { null } ?: return invalidated
            result = Biometric.sign(activity, credSigner,
                                    ApprovalMessage.message(ch, scope, method, deviceId),
                                    "Fingerprint unavailable — use your phone PIN", summary,
                                    deviceCredential = true)
        }
        if (bioSigner == null && result is Biometric.SignResult.Unavailable) return invalidated
        return when (result) {
            is Biometric.SignResult.Signed -> {
                val proof = JsonObject().apply {
                    addProperty("key", slot)
                    addProperty("scope", scope)
                    addProperty("sig", Base64.encodeToString(result.signature, Base64.NO_WRAP))
                }
                runCatching { repo.respondApprovalProof(sessionId, approvalId, "allow", proof) }
                    .fold({ Outcome.Approved }, { Outcome.Failed(it.message ?: "the server refused the proof") })
            }
            is Biometric.SignResult.Cancelled -> Outcome.Cancelled
            is Biometric.SignResult.Unavailable -> Outcome.Failed(result.message)
        }
    }

    suspend fun deny(repo: JarvisRepository, sessionId: String, approvalId: String): Outcome =
        runCatching { repo.respondApprovalProof(sessionId, approvalId, "deny", null) }
            .fold({ Outcome.Approved }, { Outcome.Failed(it.message ?: "deny failed") })

    /**
     * E10.01: create both keys (attested with the server nonce), prove possession of
     * each (one fingerprint prompt + one PIN prompt) and register them.
     */
    suspend fun enrol(activity: FragmentActivity, repo: JarvisRepository): Outcome {
        val deviceId = repo.deviceId ?: return Outcome.Failed("not connected")
        val ch = runCatching { repo.approvalKeyChallenge() }.getOrElse { return Outcome.Failed(it.message ?: "no challenge") }
        val nonce = ch.get("nonce")?.asString ?: return Outcome.Failed("no challenge")
        runCatching { ApprovalKeys.create(activity, Base64.decode(nonce, Base64.DEFAULT)) }
            .onFailure { return Outcome.Failed("could not create keys: ${it.message}") }
        val params = JsonObject()
        val att = JsonObject()
        for (slot in listOf(ApprovalKeys.BIO, ApprovalKeys.CRED)) {
            val r = Biometric.sign(
                activity, ApprovalKeys.signer(slot), ApprovalMessage.enrolMessage(nonce, deviceId, slot),
                if (slot == ApprovalKeys.BIO) "Set up fingerprint approvals" else "Set up the backup PIN approval",
                if (slot == ApprovalKeys.BIO) "Touch the sensor to create your approval key"
                else "Used only if your fingerprint can't be read",
                deviceCredential = slot == ApprovalKeys.CRED,
            )
            val sig = (r as? Biometric.SignResult.Signed)?.signature
                ?: return if (r is Biometric.SignResult.Cancelled) Outcome.Cancelled else Outcome.Failed("key setup failed")
            params.add(slot, JsonObject().apply {
                addProperty("spki", ApprovalKeys.spki(slot))
                addProperty("sig", Base64.encodeToString(sig, Base64.NO_WRAP))
            })
            att.add(slot, JsonArray().apply { ApprovalKeys.attestation(slot).forEach { add(it) } })
        }
        params.add("attestation", att)
        return runCatching { repo.approvalKeyRegister(params) }
            .fold({ Outcome.Approved }, { Outcome.Failed(it.message ?: "the server refused the keys") })
    }
}
