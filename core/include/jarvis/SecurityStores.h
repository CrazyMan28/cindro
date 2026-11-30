#pragma once

// E11 security stores (one small JSON file each, 0600, in the config dir):
//
//   TrustDomainStore (E11.01) — every agent, device, MCP server, repo, VM and
//     vault entry carries a trust domain: personal | school | business | lab |
//     production. Untagged = "personal". The PolicyEngine denies data crossing
//     domains (H-3); only the executive (Cindro itself, for the user) may read
//     across them. Keys are "<kind>:<id>" (agent:cindro, device:<id>,
//     mcp:<name>, repo:<name>, vm:<name>, vault:<id>).
//
//   KillSwitchStore (E11.02) — persisted stop switches per agent / device /
//     tool / domain (+ the global stop lives in EmergencyStop). The engine
//     reads them FIRST (platform layer) on every decide.
//
//   SnapshotStore (E11.05) — a copy of a file taken right before an agent
//     changes it, so a risky edit can be undone: snapshots/<id>/{file, meta.json}.

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QSet>
#include <QString>
#include <QStringList>

namespace jarvis {

class TrustDomainStore {
public:
    static const QStringList &domains(); // personal school business lab production
    explicit TrustDomainStore(QString path = QString());
    void setPath(const QString &p) { m_path = p; load(); }
    bool load();
    bool corrupt() const { return m_corrupt; }
    QString domainOf(const QString &kind, const QString &id) const; // "" when untagged
    // Domain of a policy target like "repo:cindro" / "vm:prod" / "mcp:github".
    QString domainOfTarget(const QString &target) const;
    bool set(const QString &kind, const QString &id, const QString &domain, QString *err = nullptr);
    bool clear(const QString &kind, const QString &id);
    QJsonObject toJson() const { return m_tags; }

private:
    bool m_corrupt = false;
    bool save() const;
    QString m_path;
    QJsonObject m_tags; // "kind:id" -> domain
};

class KillSwitchStore {
public:
    static const QStringList &scopes(); // agent device tool domain
    explicit KillSwitchStore(QString path = QString());
    void setPath(const QString &p) { m_path = p; load(); }
    bool load();
    bool corrupt() const { return m_corrupt; }
    bool set(const QString &scope, const QString &id, bool on, const QString &reason, QString *err = nullptr);
    QSet<QString> killed(const QString &scope) const;
    bool isKilled(const QString &scope, const QString &id) const { return killed(scope).contains(id); }
    QJsonArray toJson() const;

private:
    bool m_corrupt = false;
    bool save() const;
    QString m_path;
    QJsonObject m_doc; // scope -> {id: {reason, at}}
};

class SnapshotStore {
public:
    explicit SnapshotStore(QString dir = QString());
    void setDir(const QString &d) { m_dir = d; }
    // Copy `absPath` (a regular file, <= maxBytes) before it changes. Returns the
    // snapshot id, or "" (nothing to snapshot: missing file / too big / not a file).
    QString take(const QString &absPath, const QString &reason, const QString &sessionId,
                 qint64 maxBytes = 5 * 1024 * 1024);
    QJsonArray list(int limit = 100) const;
    bool restore(const QString &id, QString *err = nullptr);
    int prune(int keep = 500);

private:
    QString m_dir;
};

} // namespace jarvis
