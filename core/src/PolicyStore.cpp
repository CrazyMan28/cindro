#include "jarvis/PolicyStore.h"
#include "jarvis/Config.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSaveFile>

namespace jarvis {

PolicyStore::PolicyStore(QString path)
    : m_path(path.isEmpty() ? Config::configDir() + QStringLiteral("/policy_v2.json") : std::move(path))
{
}

bool PolicyStore::load()
{
    QFile f(m_path);
    if (!f.exists())
        return true;
    if (!f.open(QIODevice::ReadOnly)) {
        m_lastError = f.errorString();
        return false;
    }
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    m_rev = qMax(1, o.value(QStringLiteral("rev")).toInt(1));
    m_mode = o.value(QStringLiteral("mode")).toString(QStringLiteral("Auto"));
    m_judgeShadow = o.value(QStringLiteral("judge")).toObject().value(QStringLiteral("shadow")).toBool(true);
    m_rules.clear();
    for (const QJsonValue &v : o.value(QStringLiteral("rules")).toArray()) {
        QString err;
        if (auto r = PolicyRule::fromJson(v.toObject(), &err))
            m_rules << *r; // an invalid (e.g. broad shell) rule never loads
    }
    m_standing.clear();
    for (const QJsonValue &v : o.value(QStringLiteral("standing")).toArray()) {
        const QJsonObject s = v.toObject();
        m_standing << StandingGrant{s.value(QStringLiteral("id")).toString(), s.value(QStringLiteral("tool")).toString(),
                                    s.value(QStringLiteral("target")).toString(), s.value(QStringLiteral("task")).toString(),
                                    qint64(s.value(QStringLiteral("until")).toDouble(0))};
    }
    m_grants.clear();
    const QJsonObject g = o.value(QStringLiteral("grants")).toObject();
    for (auto it = g.begin(); it != g.end(); ++it) {
        const QJsonObject m = it.value().toObject();
        for (auto j = m.begin(); j != m.end(); ++j)
            m_grants[it.key()][j.key()] = j.value().toString();
    }
    m_grantedGroups.clear();
    for (const QJsonValue &v : o.value(QStringLiteral("granted_groups")).toArray())
        m_grantedGroups.insert(v.toString());
    m_revoked.clear();
    for (const QJsonValue &v : o.value(QStringLiteral("revoked")).toArray())
        m_revoked.insert(v.toString());
    return true;
}

QJsonObject PolicyStore::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("rev"), m_rev);
    o.insert(QStringLiteral("mode"), m_mode);
    QJsonArray rules;
    for (const PolicyRule &r : m_rules)
        rules.append(r.toJson());
    o.insert(QStringLiteral("rules"), rules);
    QJsonArray st;
    for (const StandingGrant &s : m_standing) {
        QJsonObject j{{QStringLiteral("id"), s.id}, {QStringLiteral("tool"), s.tool},
                      {QStringLiteral("target"), s.target}};
        if (!s.task.isEmpty())
            j.insert(QStringLiteral("task"), s.task);
        if (s.until > 0)
            j.insert(QStringLiteral("until"), double(s.until));
        st.append(j);
    }
    o.insert(QStringLiteral("standing"), st);
    QJsonObject g;
    for (auto it = m_grants.cbegin(); it != m_grants.cend(); ++it) {
        QJsonObject m;
        for (auto j = it.value().cbegin(); j != it.value().cend(); ++j)
            m.insert(j.key(), j.value());
        g.insert(it.key(), m);
    }
    o.insert(QStringLiteral("grants"), g);
    o.insert(QStringLiteral("granted_groups"), QJsonArray::fromStringList(QStringList(m_grantedGroups.cbegin(), m_grantedGroups.cend())));
    o.insert(QStringLiteral("revoked"), QJsonArray::fromStringList(QStringList(m_revoked.cbegin(), m_revoked.cend())));
    o.insert(QStringLiteral("judge"), QJsonObject{{QStringLiteral("shadow"), m_judgeShadow}});
    return o;
}

bool PolicyStore::save()
{
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly)) {
        m_lastError = f.errorString();
        return false;
    }
    f.write(QJsonDocument(toJson()).toJson(QJsonDocument::Indented));
    if (!f.commit()) {
        m_lastError = f.errorString();
        return false;
    }
    QFile::setPermissions(m_path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    return true;
}

bool PolicyStore::setMode(const QString &mode, QString *err)
{
    static const QStringList modes = {QStringLiteral("Auto"), QStringLiteral("Ask"),
                                      QStringLiteral("Read-only"), QStringLiteral("Plan")};
    if (!modes.contains(mode)) {
        if (err)
            *err = QStringLiteral("mode must be Auto, Ask, Read-only or Plan");
        return false;
    }
    m_mode = mode;
    bump();
    return true;
}

bool PolicyStore::addRule(const PolicyRule &r, QString *err)
{
    QString e;
    if (!PolicyRule::fromJson(r.toJson(), &e)) {
        if (err)
            *err = e;
        return false;
    }
    for (PolicyRule &x : m_rules) {
        if (x.id == r.id) {
            x = r;
            x.rev = r.rev + 1;
            bump();
            return true;
        }
    }
    m_rules << r;
    bump();
    return true;
}

bool PolicyStore::removeRule(const QString &id)
{
    for (int i = 0; i < m_rules.size(); ++i) {
        if (m_rules[i].id == id) {
            m_rules.removeAt(i);
            bump();
            return true;
        }
    }
    return false;
}

bool PolicyStore::addGrant(const StandingGrant &g)
{
    if (g.id.isEmpty() || g.tool.isEmpty())
        return false;
    for (StandingGrant &x : m_standing) {
        if (x.id == g.id) {
            x = g;
            bump();
            return true;
        }
    }
    m_standing << g;
    bump();
    return true;
}

bool PolicyStore::revokeGrant(const QString &id)
{
    for (int i = 0; i < m_standing.size(); ++i) {
        if (m_standing[i].id == id) {
            m_standing.removeAt(i);
            bump();
            return true;
        }
    }
    return false;
}

int PolicyStore::pruneExpired(qint64 nowMs)
{
    int n = 0;
    for (int i = m_standing.size() - 1; i >= 0; --i)
        if (m_standing[i].until > 0 && m_standing[i].until < nowMs) {
            m_standing.removeAt(i);
            ++n;
        }
    for (int i = m_rules.size() - 1; i >= 0; --i)
        if (m_rules[i].expiresAt > 0 && m_rules[i].expiresAt < nowMs) {
            m_rules.removeAt(i);
            ++n;
        }
    if (n)
        bump();
    return n;
}

bool PolicyStore::setAgentGrant(const QString &agent, const QString &group, const QString &mode)
{
    if (agent.isEmpty() || group.isEmpty()
        || (mode != QStringLiteral("y") && mode != QStringLiteral("a") && mode != QStringLiteral("n")))
        return false;
    m_grants[agent][group] = mode;
    m_grantedGroups.insert(group);
    m_revoked.remove(agent + QLatin1Char(':') + group);
    bump();
    return true;
}

bool PolicyStore::revokeAgentGroup(const QString &agent, const QString &group)
{
    if (agent.isEmpty() || group.isEmpty())
        return false;
    m_revoked.insert(agent + QLatin1Char(':') + group);
    bump();
    return true;
}

void PolicyStore::applyTo(PolicyContext &ctx) const
{
    ctx.policyRev = m_rev;
    ctx.mode = m_mode;
    ctx.rules += m_rules;
    ctx.standing = m_standing;
    ctx.grants = m_grants;
    ctx.grantedGroups = m_grantedGroups;
    ctx.revoked = m_revoked;
    ctx.judgeShadow = m_judgeShadow;
}

} // namespace jarvis
