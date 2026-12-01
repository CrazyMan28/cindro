package com.cindro.app.crypto

import com.google.crypto.tink.subtle.Ed25519Verify
import java.util.Base64

/** A positive, connection-specific grant from the paired Core for launcher previews. */
internal object WidgetPreviewProof {
    private const val DOMAIN = "cindro-launcher-preview-v1"

    fun verify(
        pinnedFingerprint: String,
        deviceFingerprint: String,
        clientNonce: ByteArray,
        challenge: ByteArray,
        serverKey: String?,
        grant: String?,
    ): Boolean {
        if (serverKey == null || grant == null || clientNonce.size != 32 || challenge.size != 32) return false
        return runCatching {
            val decoder = Base64.getDecoder()
            val key = decoder.decode(serverKey)
            val signature = decoder.decode(grant)
            require(key.size == 32 && signature.size == 64)
            require(DeviceIdentity.fingerprintOf(key) == pinnedFingerprint)
            val message = DOMAIN.toByteArray(Charsets.US_ASCII) + clientNonce + challenge +
                deviceFingerprint.toByteArray(Charsets.US_ASCII)
            Ed25519Verify(key).verify(signature, message)
        }.isSuccess
    }
}
