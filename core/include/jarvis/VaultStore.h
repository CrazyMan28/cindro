#pragma once

// E12 — the model-blind vault and browser profiles (ADR 0004).
//
//   VaultStore (E12.01): site credentials encrypted at rest with libsodium
//     secretbox (XSalsa20-Poly1305). The 32-byte vault key is wrapped by
//     SecretCipher (Secret Service / DPAPI) in vault.key; a RECOVERY blob wraps
//     the same key with Argon2id(recovery PIN) so a lost keyring is not a lost
//     vault. Only metadata is ever listed; the password leaves the store only
//     inside the daemon, for the daemon's own browser fill (never to a model).
//
//   BrowserProfileStore (E12.05): browser profiles owned by a bot + trust
//     domain, optionally shared with other bots, with a single-holder lock; a
//     vault-bound profile is where logins happen (agent eval/cdp/snapshot is
//     denied there).

#include <QJsonArray>
#include <QJsonObject>
#include <QString>
#include <QStringList>
#include <QVector>
#include <optional>

namespace jarvis {

struct VaultEntry {
    QString id;
    QString origin;      // https://example.com (scheme+host[+port])
    QString username;
    QString profileId;   // browser profile it fills into
    QString domain = QStringLiteral("personal"); // trust domain
    QString mode = QStringLiteral("ask");        // auto ("log in by itself") | ask ("ask me each time")
    QString source = QStringLiteral("local");    // local | vaultwarden
    QString externalId;  // vaultwarden item id
    qint64 created = 0;
    qint64 lastUsed = 0;
    QJsonObject toMeta() const; // NO secret
};

class VaultStore {
public:
    explicit VaultStore(QString dir = QString());
    void setDir(const QString &dir);
    bool open(QString *err = nullptr);          // load / create the key
    bool isOpen() const { return m_key.size() == 32; }
    static QString normalizeOrigin(const QString &url); // "" when not http(s)

    QString add(const VaultEntry &meta, const QString &password, QString *err = nullptr);
    bool update(const QString &id, const VaultEntry &meta, const QString &password = QString());
    bool remove(const QString &id);
    QVector<VaultEntry> list() const;
    std::optional<VaultEntry> get(const QString &id) const;
    std::optional<VaultEntry> forOrigin(const QString &origin, const QString &profileId = QString()) const;
    // Daemon-internal: the decrypted secret (never serialized, never logged).
    QString secret(const QString &id) const;
    void touch(const QString &id);
    QStringList usedOrigins() const;
    void markUsed(const QString &origin);

    // Recovery (documented in ADR 0004): wrap / unwrap the vault key with a PIN.
    QByteArray recoveryBlob(const QString &pin, QString *err = nullptr) const;
    bool restoreFromRecovery(const QByteArray &blob, const QString &pin, QString *err = nullptr);

private:
    bool save() const;
    QString m_dir;
    QByteArray m_key;
    QJsonObject m_doc; // {entries:{id:{meta..., nonce, box}}, used_origins:[...]}
};

struct BrowserProfile {
    QString id;
    QString botId;
    QString trustDomain = QStringLiteral("personal");
    QStringList sharedWith;  // other bots allowed to use it
    bool vaultBound = false;
    QString lockHolder;      // session id holding it
    qint64 lockedAt = 0;
    QJsonObject toJson() const;
};

class BrowserProfileStore {
public:
    explicit BrowserProfileStore(QString dir = QString());
    void setDir(const QString &dir);
    QString profileDir(const QString &id) const;
    QString create(const QString &botId, const QString &domain, bool vaultBound, QString *err = nullptr);
    bool share(const QString &id, const QString &botId, bool on);
    bool remove(const QString &id);
    QVector<BrowserProfile> list() const;
    std::optional<BrowserProfile> get(const QString &id) const;
    // Lock for a session acting as `botId` in `domain`. Refused when the profile
    // belongs to another bot and is not shared with it, is in another trust
    // domain, or is held by another session.
    bool acquire(const QString &id, const QString &sessionId, const QString &botId, const QString &domain,
                 QString *err = nullptr);
    void release(const QString &sessionId);
    QString heldBy(const QString &sessionId) const;

private:
    bool save() const;
    QString m_dir;
    QJsonObject m_doc;
};

} // namespace jarvis
