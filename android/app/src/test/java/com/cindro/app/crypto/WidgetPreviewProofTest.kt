package com.cindro.app.crypto

import com.google.crypto.tink.subtle.Ed25519Sign
import java.util.Base64
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetPreviewProofTest {
    private val seed = ByteArray(32) { it.toByte() }
    private val key = Ed25519Sign.KeyPair.newKeyPairFromSeed(seed).publicKey
    private val fingerprint = DeviceIdentity.fingerprintOf(key)
    private val clientNonce = ByteArray(32) { (it + 30).toByte() }
    private val challenge = ByteArray(32) { (it + 70).toByte() }
    private val deviceId = "20ba471fbf96ebb2"
    private val base64 = Base64.getEncoder()
    private val serverKey = base64.encodeToString(key)

    @Test
    fun verifiesThePinnedCoreGrantForThisDeviceAndHandshakeOnly() {
        val grant = signed("cindro-launcher-preview-v1", deviceId)
        assertTrue(WidgetPreviewProof.verify(fingerprint, deviceId, clientNonce, challenge, serverKey, grant))
        assertFalse(WidgetPreviewProof.verify("69564de779d25a92", deviceId, clientNonce, challenge, serverKey, grant))
        assertFalse(WidgetPreviewProof.verify(fingerprint, "201973e7bf96ebb2", clientNonce, challenge, serverKey, grant))
        assertFalse(WidgetPreviewProof.verify(fingerprint, deviceId, ByteArray(32), challenge, serverKey, grant))
        assertFalse(WidgetPreviewProof.verify(fingerprint, deviceId, clientNonce, ByteArray(32), serverKey, grant))
    }

    @Test
    fun missingMalformedOrGeneralServerProofCannotEnablePreviews() {
        val generalServerProof = signed("cindro-server-auth-v1", "")
        assertFalse(WidgetPreviewProof.verify(fingerprint, deviceId, clientNonce, challenge, serverKey, generalServerProof))
        assertFalse(WidgetPreviewProof.verify(fingerprint, deviceId, clientNonce, challenge, serverKey, null))
        assertFalse(WidgetPreviewProof.verify(fingerprint, deviceId, clientNonce, challenge, serverKey, "not a signature"))
    }

    private fun signed(domain: String, subject: String): String {
        val message = domain.toByteArray(Charsets.US_ASCII) + clientNonce + challenge +
            subject.toByteArray(Charsets.US_ASCII)
        return base64.encodeToString(Ed25519Sign(seed).sign(message))
    }
}
