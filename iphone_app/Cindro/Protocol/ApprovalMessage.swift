import Foundation
import CoreFoundation

/// Same signed message as core/ApprovalProof and Android ApprovalMessage.
enum ApprovalMessage {
    enum Invalid: LocalizedError {
        case challenge
        var errorDescription: String? { "Core returned an invalid, expired or mismatched approval challenge. Refresh the pending approvals." }
    }

    static func message(_ challenge: JSONObject, approvalID: String, scope: String, method: String,
                        deviceID: String, daemonFingerprint: String, now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) throws -> Data {
        func integer(_ key: String) -> Int64? {
            guard let n = challenge[key] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                  n.doubleValue.isFinite, n.doubleValue.rounded() == n.doubleValue,
                  abs(n.doubleValue) <= 9_007_199_254_740_991 else { return nil }
            return n.int64Value
        }
        guard !daemonFingerprint.isEmpty, challenge.str("daemon_fp") == daemonFingerprint,
              challenge.str("approval_id") == approvalID, !approvalID.isEmpty,
              let nonce = challenge.str("nonce"), !nonce.isEmpty,
              let hash = challenge.str("action_hash"), !hash.isEmpty,
              let rev = integer("policy_rev"), rev >= 0, let expires = integer("expires_at"), expires > now,
              let scopes = challenge.arr("scopes") as? [String], scopes.contains(scope),
              ["once", "task", "standing"].contains(scope), ["biometric", "device_pin"].contains(method), !deviceID.isEmpty else { throw Invalid.challenge }
        let body: JSONObject = ["approval_id": approvalID, "nonce": nonce, "action_hash": hash, "policy_rev": rev,
                                "expires_at": expires, "scope": scope, "method": method, "device_id": deviceID,
                                "daemon_fp": daemonFingerprint]
        var data = Data("cindro-approval-v1\n".utf8)
        data.append(try JSONSerialization.data(withJSONObject: body, options: [.sortedKeys, .withoutEscapingSlashes]))
        return data
    }

    static func enrollment(nonce: String, deviceID: String, slot: String) -> Data {
        Data("cindro-approval-key-v1\n\(nonce)\n\(deviceID)\n\(slot)".utf8)
    }
}
