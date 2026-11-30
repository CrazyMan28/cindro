package com.cindro.app.protocol

import com.google.gson.JsonObject

/**
 * E10.03: the exact bytes the phone signs for an approval — identical to
 * core/src/ApprovalProof.cpp:
 *
 *   "cindro-approval-v1\n" + JCS{approval_id, nonce, action_hash, policy_rev,
 *                               expires_at, scope, method, device_id, daemon_fp}
 *
 * JCS (RFC 8785) for this flat object of strings and integers: keys sorted by
 * UTF-16 code units, strings JSON-escaped (control chars as \u00xx), integers in
 * plain decimal. Pure — unit-tested against the server's canonical form.
 */
object ApprovalMessage {
    fun canonical(fields: Map<String, Any>): String {
        val sb = StringBuilder("{")
        fields.keys.sorted().forEachIndexed { i, k ->
            if (i > 0) sb.append(',')
            string(sb, k)
            sb.append(':')
            when (val v = fields.getValue(k)) {
                is String -> string(sb, v)
                is Int, is Long -> sb.append(v.toString())
                is Double -> sb.append(if (v == Math.floor(v) && !v.isInfinite() && Math.abs(v) < 1e21) v.toLong().toString() else v.toString())
                else -> string(sb, v.toString())
            }
        }
        return sb.append('}').toString()
    }

    private fun string(sb: StringBuilder, s: String) {
        sb.append('"')
        for (c in s) {
            when (c) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> if (c < ' ') sb.append(String.format("\\u%04x", c.code)) else sb.append(c)
            }
        }
        sb.append('"')
    }

    /** method: "biometric" (bio key) | "device_pin" (cred key). */
    fun message(challenge: JsonObject, scope: String, method: String, deviceId: String): ByteArray {
        fun s(k: String) = challenge.get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        fun n(k: String) = challenge.get(k)?.takeIf { it.isJsonPrimitive }?.asLong ?: 0L
        val body = canonical(
            mapOf(
                "approval_id" to s("approval_id"), "nonce" to s("nonce"),
                "action_hash" to s("action_hash"), "policy_rev" to n("policy_rev"),
                "expires_at" to n("expires_at"), "scope" to scope, "method" to method,
                "device_id" to deviceId, "daemon_fp" to s("daemon_fp"),
            ),
        )
        return ("cindro-approval-v1\n$body").toByteArray(Charsets.UTF_8)
    }

    /** Proof-of-possession message for enrolment (matches ControlServer::approvalKeyRegister). */
    fun enrolMessage(nonce: String, deviceId: String, slot: String): ByteArray =
        "cindro-approval-key-v1\n$nonce\n$deviceId\n$slot".toByteArray(Charsets.UTF_8)
}
