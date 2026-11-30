#pragma once

// RecoveryPin — E10.08 / E10.14. The ONLY way to approve without the phone:
// usable only when no approval key is enrolled (lost phone revoked / not set up
// yet). Argon2id (libsodium crypto_pwhash_str, MODERATE limits); 3 wrong tries
// lock it for 30 minutes and the lockout is PERSISTED (survives a restart).
// Every attempt is an incident for the caller to audit.
//
// File (0600): {"hash": "$argon2id$...", "failures": n, "locked_until": ms}

#include <QString>

namespace jarvis {

class RecoveryPin {
public:
    enum class Check { Ok, Wrong, LockedOut, NotSet };

    explicit RecoveryPin(QString path);
    bool isSet() const;
    // Set (or change) the PIN. Changing requires the current PIN. 6-12 digits.
    bool set(const QString &pin, const QString &currentPin, QString *err);
    Check check(const QString &pin, qint64 nowMs);
    qint64 lockedUntil() const { return m_lockedUntil; }
    int failures() const { return m_failures; }
    static constexpr int kMaxTries = 3;
    static constexpr qint64 kLockMs = 30LL * 60 * 1000;

private:
    void load();
    bool save() const;
    QString m_path, m_hash;
    int m_failures = 0;
    qint64 m_lockedUntil = 0;
};

} // namespace jarvis
