package com.cindro.app.security

import android.content.pm.PackageManager
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * E10.01: the two hardware-backed approval keys. Never exportable; the server
 * learns the METHOD from which key signed:
 *
 *   bio   AUTH_BIOMETRIC_STRONG, every use (timeout 0), invalidated when a new
 *         fingerprint is enrolled, StrongBox when the phone has it  -> "biometric"
 *   cred  AUTH_DEVICE_CREDENTIAL, every use; the app only offers it after a
 *         BiometricPrompt error/lockout (E10.15)                     -> "device_pin"
 *
 * The attestation challenge is the server's enrolment nonce, so the chain proves
 * these exact keys were made in this phone's secure hardware for this request.
 * Needs API 30 (setUserAuthenticationParameters) — minSdk is 30 (E10.09).
 */
object ApprovalKeys {
    const val BIO = "bio"
    const val CRED = "cred"
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private fun alias(slot: String) = "cindro_approval_$slot"

    private fun ks(): KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    fun exists(slot: String): Boolean = runCatching { ks().containsAlias(alias(slot)) }.getOrDefault(false)

    /** (Re)create both keys bound to [attestationChallenge]. Old keys are replaced. */
    fun create(context: Context, attestationChallenge: ByteArray) {
        val strongBox = Build.VERSION.SDK_INT >= 28 &&
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
        for (slot in listOf(BIO, CRED)) {
            val auth = if (slot == BIO) KeyProperties.AUTH_BIOMETRIC_STRONG else KeyProperties.AUTH_DEVICE_CREDENTIAL
            fun spec(sb: Boolean) = KeyGenParameterSpec.Builder(alias(slot), KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(0, auth)
                .setInvalidatedByBiometricEnrollment(slot == BIO)
                .setAttestationChallenge(attestationChallenge)
                .apply { if (sb) setIsStrongBoxBacked(true) }
                .build()
            val gen = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, ANDROID_KEYSTORE)
            try {
                gen.initialize(spec(strongBox))
                gen.generateKeyPair()
            } catch (e: Exception) {
                if (!strongBox) throw e
                gen.initialize(spec(false)) // StrongBox unavailable for EC on this phone
                gen.generateKeyPair()
            }
        }
    }

    /** SubjectPublicKeyInfo DER, base64 — what the server stores. */
    fun spki(slot: String): String =
        Base64.encodeToString(ks().getCertificate(alias(slot)).publicKey.encoded, Base64.NO_WRAP)

    /** The Keystore attestation chain (leaf first), base64 DER certificates. */
    fun attestation(slot: String): List<String> =
        ks().getCertificateChain(alias(slot))?.map { Base64.encodeToString(it.encoded, Base64.NO_WRAP) } ?: emptyList()

    /** A Signature ready for a BiometricPrompt CryptoObject (unusable until the user authenticates). */
    fun signer(slot: String): Signature =
        Signature.getInstance("SHA256withECDSA").apply { initSign(ks().getKey(alias(slot), null) as PrivateKey) }

    fun delete() {
        runCatching { ks().apply { deleteEntry(alias(BIO)); deleteEntry(alias(CRED)) } }
    }
}
