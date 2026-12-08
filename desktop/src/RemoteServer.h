#pragma once

// RemoteServer — the desktop app as a paired CLIENT of a remote cindro-core
// (E43.03). Linux laptop and Windows PC alike.
//
// Instead of 127.0.0.1 + a shared token file, the app holds its OWN ed25519
// device key (never leaves this machine) and talks to cindro-core's device
// channel over the tailnet:
//
//   pair:     {"hello":true,"device_pubkey","name","kind","platform","machine_id","pair_code"}
//             -> {"paired":true,"device_id","fp"}   (code minted with role "client")
//   connect:  {"hello":true,...} -> {"challenge"} -> {"sig"} -> {"authed":true,"fp"}
//
// After that the socket speaks ordinary Contract A frames: the server routes a
// client-role device into the same dispatcher as the local admin app (E43.01/02).
//
// Files (in the jarvis config dir, 0600):
//   remote_server.json   {"url","device_id","fp","server_name"}
//   client_identity.key  base64(ed25519 seed[32])

#include <QByteArray>
#include <QJsonObject>
#include <QString>

class RemoteServer {
public:
    explicit RemoteServer(QString configDir);

    bool load();                 // true when a paired server is configured
    bool configured() const { return !m_url.isEmpty() && !m_deviceId.isEmpty(); }
    QString url() const { return m_url; }
    QString deviceId() const { return m_deviceId; }
    QString serverName() const { return m_serverName; }
    QString pinnedFingerprint() const { return m_fp; }
    QString pinnedServerKey() const { return m_serverPk; }
    // Verify the server's identity proof against the pinned server key. False
    // when nothing is pinned (an unpinned server is never trusted).
    bool verifyServer(const QString &serverSigB64, const QString &challengeB64) const;

    // The hello frame (with pair_code when pairing).
    QJsonObject hello(const QString &pairCode = QString());
    // Sign a base64 challenge with this machine's key; base64 signature.
    QString signChallengeB64(const QString &challengeB64);
    // Record a successful pairing and persist it.
    bool savePaired(const QString &url, const QString &deviceId, const QString &fp,
                    const QString &serverName, const QString &serverPkB64);
    // Forget the server (back to the local daemon). The key is kept.
    void forget();
    // Switching to standalone keeps the Core pairing aside (not deleted) so a
    // later switch back reconnects without pairing again.
    bool park();
    bool unpark();
    bool hasParked() const;
    // Validate a server URL (ws:// or wss:// with a host); normalizes the path.
    static QString normalizeUrl(const QString &raw);

    QString publicKeyB64();
    QString lastError() const { return m_lastError; }

private:
    bool ensureKey();
    QString m_dir;
    QString m_url, m_deviceId, m_fp, m_serverName, m_serverPk;
    QByteArray m_nonce; // fresh per hello
    QByteArray m_pk, m_sk; // libsodium ed25519 keypair
    QString m_lastError;
};
