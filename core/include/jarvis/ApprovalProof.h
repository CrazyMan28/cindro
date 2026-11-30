#pragma once

// ApprovalProof — E10.03: an approval is a SIGNATURE from a hardware-backed key
// on the user's phone, never a bare "allow" message.
//
// The phone holds two Android Keystore EC P-256 keys (E10.01):
//   bio   setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG)  -> method "biometric"
//   cred  DEVICE_CREDENTIAL (only after a BiometricPrompt error/lockout) -> method "device_pin"
// The server learns the method from WHICH key signed.
//
// Signed message (SHA256withECDSA, DER signature):
//   "cindro-approval-v1\n" + JCS{approval_id, nonce, action_hash, policy_rev,
//                                expires_at, scope, method, device_id, daemon_fp}
// Every field except scope comes from the SERVER's pending approval and the
// authenticated connection, so a proof for another approval / action / policy
// revision / daemon / device does not verify (relabel), an old one is expired
// (stale) and a nonce verifies once (replay).

#include <QHash>
#include <QJsonObject>
#include <QSet>
#include <QString>
#include <QStringList>

namespace jarvis {

struct ApprovalChallenge {
    QString approvalId;
    QString nonce;        // random, single use
    QString actionHash;   // what is being approved
    int policyRev = 0;
    qint64 expiresAt = 0; // epoch ms
    QStringList scopes;   // offered: once | task | standing
    QString daemonFp;     // this server's identity fingerprint
    QJsonObject toJson() const; // what the phone receives (approval.requested)
};

struct ApprovalProofInput {
    QString keySlot;      // bio | cred
    QString scope = QStringLiteral("once");
    QString sigB64;       // DER ECDSA signature, base64
    static ApprovalProofInput fromJson(const QJsonObject &o);
};

class ApprovalProof {
public:
    enum class Result { Ok, Malformed, UnknownKey, ScopeNotOffered, Expired, Replayed, BadSignature };

    static QString methodForSlot(const QString &slot); // bio -> biometric, cred -> device_pin
    static QByteArray message(const ApprovalChallenge &c, const QString &scope,
                              const QString &method, const QString &deviceId);
    // keys: slot -> SubjectPublicKeyInfo DER (base64) of that device's P-256 key.
    // usedNonces: replay set (the caller keeps it for the daemon lifetime and
    // persists approvals as resolved anyway).
    static Result verify(const ApprovalChallenge &c, const ApprovalProofInput &p,
                         const QString &deviceId, const QHash<QString, QString> &keys,
                         qint64 nowMs, QSet<QString> *usedNonces);
    static QString resultName(Result r);
    // True when spkiB64 is a valid EC P-256 public key.
    static bool isP256PublicKey(const QString &spkiB64);
    // Verify a raw P-256 signature (proof of possession at enrolment).
    static bool verifySignature(const QString &spkiB64, const QByteArray &msg, const QByteArray &derSig);
};

} // namespace jarvis
