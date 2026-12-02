#include "jarvis/PolicyStore.h"

#include <QRegularExpression>
#include "jarvis/Config.h"

#include <QDateTime>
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
    QJsonParseError pe{};
    const QJsonDocument doc = QJsonDocument::fromJson(f.readAll(), &pe);
    if (pe.error != QJsonParseError::NoError || !doc.isObject()) {
        // A corrupt policy never loads as permissive: policy-down = Read-only
        // for every bot until the user repairs it (the file is kept as evidence).
        m_corrupt = true;
        m_mode = QStringLiteral("Read-only");
        m_lastError = QStringLiteral("policy file is corrupt: ") + pe.errorString();
        return false;
    }
    m_corrupt = false;
    const QJsonObject o = doc.object();
    m_rev = qMax(1, o.value(QStringLiteral("rev")).toInt(1));
    m_mode = o.value(QStringLiteral("mode")).toString(QStringLiteral("Auto"));
    m_judgeShadow = o.value(QStringLiteral("judge")).toObject().value(QStringLiteral("shadow")).toBool(true);
    m_profiles = o.value(QStringLiteral("profiles")).toObject();
    m_rules.clear();
    for (const QJsonValue &v : o.value(QStringLiteral("rules")).toArray()) {
        QString err;
        if (auto r = PolicyRule::fromJson(v.toObject(), &err))
            m_rules << *r; // an invalid (e.g. broad shell) rule never loads
    }
    m_standing.clear();
    for (const QJsonValue &v : o.value(QStringLiteral("standing")).toArray()) {
        m_standing << StandingGrant::fromJson(v.toObject());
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
    o.insert(QStringLiteral("profiles"), m_profiles);
    QJsonArray rules;
    for (const PolicyRule &r : m_rules)
        rules.append(r.toJson());
    o.insert(QStringLiteral("rules"), rules);
    QJsonArray st;
    for (const StandingGrant &s : m_standing)
        st.append(s.toJson());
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
    if (m_corrupt) {
        // The user's first explicit change repairs it: keep the bad file aside.
        QFile::rename(m_path, m_path + QStringLiteral(".corrupt-")
                                  + QString::number(QDateTime::currentSecsSinceEpoch()));
        m_corrupt = false;
    }
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly)) {
        m_lastError = f.errorString();
        return false;
    }
    const auto bytes = QJsonDocument(toJson()).toJson(QJsonDocument::Indented);
    if (f.write(bytes) != bytes.size()) {
        m_lastError = f.errorString();
        f.cancelWriting();
        return false;
    }
    if (!f.commit()) {
        m_lastError = f.errorString();
        return false;
    }
    QFile::setPermissions(m_path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    return true;
}

bool PolicyStore::setMode(const QString &mode, QString *err)
{
    // No global bypass: the mode list is closed. A custom profile must exist.
    static const QStringList modes = {QStringLiteral("Auto"), QStringLiteral("Ask"),
                                      QStringLiteral("Read-only"), QStringLiteral("Plan")};
    const bool custom = mode.startsWith(QStringLiteral("custom:")) && m_profiles.contains(mode.mid(7));
    if (!modes.contains(mode) && !custom) {
        if (err)
            *err = QStringLiteral("mode must be Auto, Ask, Read-only, Plan or custom:<existing profile>");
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
    const auto previous = m_standing;
    const auto commit = [&] {
        ++m_rev;
        if (save())
            return true;
        --m_rev;
        m_standing = previous;
        return false;
    };
    for (StandingGrant &x : m_standing) {
        if (x.id == g.id) {
            x = g;
            return commit();
        }
    }
    m_standing << g;
    return commit();
}

bool PolicyStore::revokeGrant(const QString &id)
{
    for (int i = 0; i < m_standing.size(); ++i) {
        if (m_standing[i].id == id) {
            const auto removed = m_standing.takeAt(i);
            ++m_rev;
            if (save())
                return true;
            --m_rev;
            m_standing.insert(i, removed);
            return false;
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
    m_lastError.clear();
    if (agent.isEmpty() || group.isEmpty()
        || (mode != QStringLiteral("y") && mode != QStringLiteral("a") && mode != QStringLiteral("n")))
        return false;
    const auto previousGrants = m_grants;
    const auto previousGroups = m_grantedGroups;
    const auto previousRevoked = m_revoked;
    const bool wasCorrupt = m_corrupt;
    m_grants[agent][group] = mode;
    m_grantedGroups.insert(group);
    if (mode == QStringLiteral("n"))
        m_revoked.insert(agent + QLatin1Char(':') + group);
    else
        m_revoked.remove(agent + QLatin1Char(':') + group);
    ++m_rev;
    if (save())
        return true;
    m_corrupt = wasCorrupt;
    if (mode != QStringLiteral("n")) {
        m_grants = previousGrants;
        m_grantedGroups = previousGroups;
        m_revoked = previousRevoked;
        --m_rev;
    }
    return false;
}

bool PolicyStore::revokeAgentGroup(const QString &agent, const QString &group)
{
    m_lastError.clear();
    if (agent.isEmpty() || group.isEmpty())
        return false;
    m_revoked.insert(agent + QLatin1Char(':') + group);
    ++m_rev;
    const bool wasCorrupt = m_corrupt;
    if (save())
        return true;
    m_corrupt = wasCorrupt;
    return false;
}

bool PolicyStore::setProfile(const QString &name, const QString &base, const QStringList &groups,
                             QString *err)
{
    static const QRegularExpression okName(QStringLiteral("^[a-z0-9][a-z0-9_-]{0,31}$"));
    static const QStringList bases = {QStringLiteral("Auto"), QStringLiteral("Ask"),
                                      QStringLiteral("Read-only"), QStringLiteral("Plan")};
    if (!okName.match(name).hasMatch() || !bases.contains(base)) {
        if (err)
            *err = QStringLiteral("profile needs a short lowercase name and base Auto|Ask|Read-only|Plan");
        return false;
    }
    QStringList gs;
    for (const QString &g : groups)
        if (!g.trimmed().isEmpty() && g != QStringLiteral("*")) // "*" would be a bypass
            gs << g.trimmed();
    gs.removeDuplicates();
    m_profiles.insert(name, QJsonObject{{QStringLiteral("base"), base},
                                        {QStringLiteral("groups"), QJsonArray::fromStringList(gs)}});
    bump();
    return true;
}

bool PolicyStore::removeProfile(const QString &name, QString *err)
{
    if (m_mode == QStringLiteral("custom:") + name) {
        if (err)
            *err = QStringLiteral("that profile is the active mode; switch modes first");
        return false;
    }
    if (!m_profiles.contains(name))
        return false;
    m_profiles.remove(name);
    bump();
    return true;
}

void PolicyStore::applyTo(PolicyContext &ctx) const
{
    ctx.policyRev = m_rev;
    ctx.mode = m_mode;
    if (m_mode.startsWith(QStringLiteral("custom:"))) {
        const QJsonObject pr = m_profiles.value(m_mode.mid(7)).toObject();
        ctx.profileBase = pr.value(QStringLiteral("base")).toString(); // missing -> Ask (engine)
        for (const QJsonValue &v : pr.value(QStringLiteral("groups")).toArray())
            ctx.profileGroups << v.toString();
    }
    ctx.rules += m_rules;
    ctx.standing = m_standing;
    ctx.grants = m_grants;
    ctx.grantedGroups = m_grantedGroups;
    ctx.revoked = m_revoked;
    ctx.judgeShadow = m_judgeShadow;
}

} // namespace jarvis
