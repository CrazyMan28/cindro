#pragma once

// PolicyStore — the user's security policy, persisted (E08.01/E08.05/E08.06).
//
// <config>/policy_v2.json:
//   {"rev": N,                       // bumped on EVERY change (decisions + approvals bind to it)
//    "mode": "Auto|Ask|Read-only|Plan",
//    "rules": [rule v2...],          // see PolicyEngine.h
//    "standing": [{id, tool, target, task, until}],   // task / standing grants
//    "grants": {"<agent>": {"<group>": "y|a|n"}}, "granted_groups": [...],
//    "revoked": ["agent:group"],
//    "judge": {"shadow": true}}
//
// Trust-policy v1 rules (trust_policies.json) keep working: they are converted
// to v2 at decide time (PolicyRule::fromV1), so the old UI and the new engine
// agree. Only the user (admin token / fingerprint on the phone) writes here —
// agents are refused by the daemon (H-4, engine allowlist).

#include "jarvis/PolicyEngine.h"

#include <QJsonObject>
#include <QString>

namespace jarvis {

class PolicyStore {
public:
    explicit PolicyStore(QString path = QString());
    bool load();
    bool corrupt() const { return m_corrupt; }
    bool save();
    QString lastError() const { return m_lastError; }

    int rev() const { return m_rev; }
    QString mode() const { return m_mode; }
    bool setMode(const QString &mode, QString *err = nullptr);
    QJsonObject botOverrides() const { return m_botOverrides; }
    QString botMode(const QString &botId) const { return m_botOverrides.value(botId).toString(); }
    bool setBotMode(const QString &botId, const QString &mode, QString *err = nullptr);
    bool advanceRevision(QString *err = nullptr);
    // E08.05: custom scoped profiles {name: {base, groups[]}}; mode "custom:<name>".
    QJsonObject profiles() const { return m_profiles; }
    bool setProfile(const QString &name, const QString &base, const QStringList &groups,
                    QString *err = nullptr);
    bool removeProfile(const QString &name, QString *err = nullptr);
    bool judgeShadow() const { return m_judgeShadow; }
    bool setJudgeShadow(bool shadow);

    QVector<PolicyRule> rules() const { return m_rules; }
    bool addRule(const PolicyRule &r, QString *err = nullptr); // replaces same id
    bool removeRule(const QString &id);

    QVector<StandingGrant> standing() const { return m_standing; }
    bool addGrant(const StandingGrant &g);
    bool revokeGrant(const QString &id);
    // Drop expired grants/rules (returns how many).
    int pruneExpired(qint64 nowMs);

    QHash<QString, QHash<QString, QString>> grants() const { return m_grants; }
    QSet<QString> grantedGroups() const { return m_grantedGroups; }
    QSet<QString> revoked() const { return m_revoked; }
    // Missing provenance is legacy/unknown, never evidence of a deliberate Ask.
    QString agentGrantOrigin(const QString &agent, const QString &group) const;
    bool setAgentGrant(const QString &agent, const QString &group, const QString &mode,
                       const QString &origin = QStringLiteral("user"));
    bool revokeAgentGroup(const QString &agent, const QString &group);

    QJsonObject toJson() const;
    // Fill the user-owned part of a decide() context.
    void applyTo(PolicyContext &ctx) const;

private:
    bool m_corrupt = false;
    void bump() { ++m_rev; save(); }
    QString m_path;
    int m_rev = 1;
    QString m_mode = QStringLiteral("Auto");
    bool m_judgeShadow = true;
    QJsonObject m_profiles;
    QJsonObject m_botOverrides;
    QVector<PolicyRule> m_rules;
    QVector<StandingGrant> m_standing;
    QHash<QString, QHash<QString, QString>> m_grants;
    QJsonObject m_grantOrigins;
    QSet<QString> m_grantedGroups;
    QSet<QString> m_revoked;
    QString m_lastError;
};

} // namespace jarvis
