#pragma once

// ConnectorBroker (E45) — the ONE holder of third-party credentials. Google
// (Calendar / Gmail / Drive), GitHub (Cindro's own GitHub App, or a token) and
// Canvas are read and acted on only through the broker:
//
//   * tokens (refresh tokens, the GitHub App private key, installation tokens,
//     short-lived access tokens) live server-side only, in the secret store;
//     callers get DATA, never a token (tokens are also registered with the
//     redactor so they can't leak into a model, an app or a log)
//   * per-bot scopes ("calendar.read", "github.write", ...) — a bot without the
//     scope is refused; revoking a scope or a connection takes effect at once
//   * every action (merge, comment, calendar write) is a policy decision first
//   * everything is audited
//
// This header holds the state + the pure, unit-tested parts: scope checks,
// GitHub App JWTs, and the request builders / response normalizers for each
// API. The daemon (ControlServerConnectors.cpp) does the HTTP.

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QString>
#include <QStringList>
#include <QUrl>
#include <functional>
#include <optional>

namespace jarvis {

struct Connection {
    QString id;          // google | github | canvas (one per provider in the first wave)
    QString provider;
    QString account;     // e-mail / GitHub login / Canvas user
    QStringList scopes;  // what the user consented to (provider-level)
    QString status = QStringLiteral("connected"); // connected | revoked | error
    QJsonObject config;  // non-secret: canvas base url, github app id, installation ids...
    qint64 created = 0;
    QJsonObject toJson() const;
};

class ConnectorBroker {
public:
    // Secrets go through the daemon's secret store (secrets.json, 0600).
    using SecretGet = std::function<QString(const QString &key)>;
    using SecretSet = std::function<void(const QString &key, const QString &value)>;

    void setPath(const QString &p) { m_path = p; load(); }
    void setSecrets(SecretGet get, SecretSet set) { m_get = std::move(get); m_set = std::move(set); }
    bool load();
    bool save() const;

    // The scopes a bot may hold, by provider.
    static const QStringList &knownScopes();
    static QString providerOfScope(const QString &scope);

    QVector<Connection> connections() const { return m_conns.values().toVector(); }
    std::optional<Connection> connection(const QString &id) const;
    void upsert(const Connection &c);
    // Revoke a connection: its secrets are wiped and every grant on it dropped.
    bool revoke(const QString &id);

    // Per-bot grants ("*" = the user / executive acting for the user).
    bool grant(const QString &bot, const QString &scope);
    bool ungrant(const QString &bot, const QString &scope);
    QStringList grantsFor(const QString &bot) const;
    QJsonObject grants() const { return m_grants; }
    // "" when allowed, else why not.
    QString refusal(const QString &bot, const QString &scope) const;

    // Secret keys (never returned to callers).
    static QString secretKey(const QString &conn, const QString &field) { return QStringLiteral("broker:%1:%2").arg(conn, field); }
    QString secret(const QString &conn, const QString &field) const { return m_get ? m_get(secretKey(conn, field)) : QString(); }
    void setSecret(const QString &conn, const QString &field, const QString &v) { if (m_set) m_set(secretKey(conn, field), v); }

    // Short-lived access tokens (memory only).
    void cacheToken(const QString &conn, const QString &token, qint64 expiresAtMs);
    QString cachedToken(const QString &conn, qint64 nowMs) const;
    void dropToken(const QString &conn) { m_tokens.remove(conn); }

    // ---- GitHub App -------------------------------------------------------------
    // RS256 JWT for the app (iat-60s, exp+9min). Empty on a bad key.
    static QByteArray githubAppJwt(const QString &appId, const QByteArray &privateKeyPem, qint64 nowSecs);
    // The manifest for "Create Cindro's GitHub App" (minimum permissions).
    static QJsonObject githubAppManifest(const QString &webhookUrl, const QString &redirectUrl);

    // ---- normalizers (pure) -------------------------------------------------------
    static QJsonArray normalizeCalendarEvents(const QJsonObject &googleList);
    static QJsonArray normalizeGmailList(const QJsonObject &list, const QJsonArray &details);
    static QJsonArray normalizeDriveFiles(const QJsonObject &list);
    static QJsonArray normalizePulls(const QJsonArray &ghPulls);
    static QJsonArray normalizeCheckRuns(const QJsonObject &ghCheckRuns);
    static QJsonArray normalizeIssues(const QJsonArray &ghIssues);
    // A unified diff with old/new line numbers on every line.
    static QJsonArray numberDiff(const QString &unifiedDiff);
    static QJsonArray normalizeCanvasAssignments(const QJsonArray &canvas, const QString &course);

    // The Google OAuth consent URL for a headless server: the PAIRED CLIENT
    // opens it and catches the redirect on its own loopback.
    static QUrl googleConsentUrl(const QString &clientId, const QStringList &scopes, const QString &redirectUri,
                                 const QString &state, const QString &codeChallenge);
    static QStringList googleScopesFor(const QStringList &services); // calendar/gmail/drive -> OAuth scopes

private:
    QString m_path;
    QHash<QString, Connection> m_conns;
    QJsonObject m_grants; // bot -> [scope]
    QHash<QString, QPair<QString, qint64>> m_tokens;
    SecretGet m_get;
    SecretSet m_set;
};

} // namespace jarvis
