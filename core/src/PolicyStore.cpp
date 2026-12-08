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
    const auto invalid = [this](const QString &detail) {
        m_corrupt = true;
        m_mode = QStringLiteral("Read-only");
        m_judgeShadow = true;
        m_lastError = QStringLiteral("Invalid security policy: ") + detail;
        return false;
    };
    QFile f(m_path);
    if (!f.exists())
        return true;
    if (!f.open(QIODevice::ReadOnly))
        return invalid(f.errorString());
    if (f.size() > 4 * 1024 * 1024)
        return invalid(QStringLiteral("policy exceeds the supported size"));
    QJsonParseError pe{};
    const QJsonDocument doc = QJsonDocument::fromJson(f.readAll(), &pe);
    if (pe.error != QJsonParseError::NoError || !doc.isObject())
        return invalid(pe.errorString());
    const auto o = doc.object();
    for (const char *key : {"rules", "standing", "granted_groups", "revoked"})
        if (o.contains(QLatin1String(key)) && !o.value(QLatin1String(key)).isArray())
            return invalid(QString::fromLatin1(key) + QStringLiteral(" must be an array"));
    for (const char *key : {"judge", "grants", "profiles", "bot_overrides"})
        if (o.contains(QLatin1String(key)) && !o.value(QLatin1String(key)).isObject())
            return invalid(QString::fromLatin1(key) + QStringLiteral(" must be an object"));
    const auto integer = [](const QJsonValue &v) {
        return v.isDouble() && v.toDouble() >= 0 && double(v.toInteger(-1)) == v.toDouble();
    };
    if ((o.contains(QStringLiteral("rev")) && (!integer(o.value(QStringLiteral("rev"))) || o.value(QStringLiteral("rev")).toInteger() < 1)) ||
        (o.contains(QStringLiteral("mode")) && !o.value(QStringLiteral("mode")).isString()))
        return invalid(QStringLiteral("invalid revision or mode"));
    const auto profiles = o.value(QStringLiteral("profiles")).toObject();
    const auto validMode = [&profiles](const QString &mode, bool custom) {
        return QStringList{QStringLiteral("Auto"), QStringLiteral("Run Everything"), QStringLiteral("Ask"),
            QStringLiteral("Read-only"), QStringLiteral("Plan")}.contains(PolicyEngine::normalizeMode(mode)) ||
            (custom && mode.startsWith(QStringLiteral("custom:")) && profiles.contains(mode.mid(7)));
    };
    if (!validMode(o.value(QStringLiteral("mode")).toString(QStringLiteral("Auto")), true))
        return invalid(QStringLiteral("unknown operating mode"));
    const auto overrides = o.value(QStringLiteral("bot_overrides")).toObject();
    for (auto it = overrides.begin(); it != overrides.end(); ++it)
        if (it.key().isEmpty() || !it.value().isString() || !validMode(it.value().toString(), false))
            return invalid(QStringLiteral("invalid bot override"));
    const auto judge = o.value(QStringLiteral("judge")).toObject();
    if (judge.contains(QStringLiteral("shadow")) && !judge.value(QStringLiteral("shadow")).isBool())
        return invalid(QStringLiteral("invalid reviewer activation flag"));
    for (auto it = profiles.begin(); it != profiles.end(); ++it) {
        const auto profile = it.value().toObject();
        if (!it.value().isObject() || !profile.value(QStringLiteral("base")).isString() ||
            !validMode(profile.value(QStringLiteral("base")).toString(), false) || !profile.value(QStringLiteral("groups")).isArray())
            return invalid(QStringLiteral("invalid approval profile"));
        for (const auto &group : profile.value(QStringLiteral("groups")).toArray())
            if (!group.isString() || group.toString().isEmpty() || group.toString() == QStringLiteral("*"))
                return invalid(QStringLiteral("invalid profile group"));
    }
    QVector<PolicyRule> rules;
    QSet<QString> ruleIds;
    for (const auto &value : o.value(QStringLiteral("rules")).toArray()) {
        QString error;
        const auto rule = value.isObject() ? PolicyRule::fromJson(value.toObject(), &error) : std::optional<PolicyRule>{};
        if (!rule || ruleIds.contains(rule->id))
            return invalid(QStringLiteral("invalid or duplicate rule: ") + error);
        ruleIds.insert(rule->id);
        rules.append(*rule);
    }
    QVector<StandingGrant> standing;
    QSet<QString> grantIds;
    for (const auto &value : o.value(QStringLiteral("standing")).toArray()) {
        const auto row = value.toObject();
        const auto grant = StandingGrant::fromJson(row);
        if (!value.isObject() || grant.id.isEmpty() || grant.tool.isEmpty() || grant.target.isEmpty() ||
            grantIds.contains(grant.id) || (row.contains(QStringLiteral("arguments")) && !row.value(QStringLiteral("arguments")).isObject()))
            return invalid(QStringLiteral("invalid standing authorization"));
        for (const char *key : {"id", "tool", "target", "task", "actor"})
            if (row.contains(QLatin1String(key)) && !row.value(QLatin1String(key)).isString())
                return invalid(QStringLiteral("invalid standing authorization identity"));
        for (const char *key : {"until", "not_before"})
            if (row.contains(QLatin1String(key)) && !integer(row.value(QLatin1String(key))))
                return invalid(QStringLiteral("invalid standing authorization expiry"));
        grantIds.insert(grant.id);
        standing.append(grant);
    }
    QHash<QString, QHash<QString, QString>> grants;
    const auto sourceGrants = o.value(QStringLiteral("grants")).toObject();
    for (auto it = sourceGrants.begin(); it != sourceGrants.end(); ++it) {
        if (it.key().isEmpty() || !it.value().isObject())
            return invalid(QStringLiteral("invalid resource permission map"));
        const auto entries = it.value().toObject();
        for (auto entry = entries.begin(); entry != entries.end(); ++entry) {
            if (entry.key().isEmpty() || !entry.value().isString() ||
                !QStringList{QStringLiteral("y"), QStringLiteral("a"), QStringLiteral("n")}.contains(entry.value().toString()))
                return invalid(QStringLiteral("invalid resource permission value"));
            grants[it.key()][entry.key()] = entry.value().toString();
        }
    }
    QSet<QString> groups, revoked;
    const auto grantOrigins = o.value(QStringLiteral("grant_origins")).toObject();
    if (o.contains(QStringLiteral("grant_origins")) && !o.value(QStringLiteral("grant_origins")).isObject())
        return invalid(QStringLiteral("invalid resource permission provenance"));
    for (auto it = grantOrigins.begin(); it != grantOrigins.end(); ++it) {
        if (!it.value().isObject())
            return invalid(QStringLiteral("invalid resource permission provenance"));
        const auto origins = it.value().toObject();
        for (auto origin = origins.begin(); origin != origins.end(); ++origin)
            if (!grants.value(it.key()).contains(origin.key()) || !origin.value().isString() ||
                !QStringList{QStringLiteral("user"), QStringLiteral("sharing_default")}.contains(origin.value().toString()))
                return invalid(QStringLiteral("invalid resource permission provenance"));
    }
    for (const auto &value : o.value(QStringLiteral("granted_groups")).toArray()) {
        if (!value.isString() || value.toString().isEmpty())
            return invalid(QStringLiteral("invalid governed resource group"));
        groups.insert(value.toString());
    }
    // A truncated governed-group list must not make existing grants optional.
    for (const auto &entries : grants)
        for (auto it = entries.begin(); it != entries.end(); ++it)
            groups.insert(it.key());
    for (const auto &value : o.value(QStringLiteral("revoked")).toArray()) {
        if (!value.isString() || value.toString().isEmpty())
            return invalid(QStringLiteral("invalid revocation entry"));
        revoked.insert(value.toString());
    }
    m_rev = o.value(QStringLiteral("rev")).toInt(1);
    m_mode = PolicyEngine::normalizeMode(o.value(QStringLiteral("mode")).toString(QStringLiteral("Auto")));
    m_botOverrides = overrides;
    m_judgeShadow = judge.value(QStringLiteral("shadow")).toBool(true);
    m_profiles = profiles;
    m_rules = rules;
    m_standing = standing;
    m_grants = grants;
    m_grantOrigins = grantOrigins;
    m_grantedGroups = groups;
    m_revoked = revoked;
    m_corrupt = false;
    m_lastError.clear();
    // Before provenance existed (#772-#776), sharing a Windows PC saved every
    // selected bot as "a" automatically, and nothing let the user choose Ask
    // for a device. A device Ask without provenance is therefore that old
    // default, not a deliberate restriction: it made Run Everything keep asking.
    // It becomes the access-only default ("y", sharing_default), which follows
    // the global mode. Asks the user chose since carry origin "user" and stay.
    bool migrated = false;
    for (auto agent = m_grants.begin(); agent != m_grants.end(); ++agent)
        for (auto group = agent.value().begin(); group != agent.value().end(); ++group)
            if (group.key().startsWith(QStringLiteral("device.")) && group.value() == QStringLiteral("a") &&
                !m_grantOrigins.value(agent.key()).toObject().contains(group.key())) {
                group.value() = QStringLiteral("y");
                auto origins = m_grantOrigins.value(agent.key()).toObject();
                origins.insert(group.key(), QStringLiteral("sharing_default"));
                m_grantOrigins.insert(agent.key(), origins);
                migrated = true;
            }
    if (migrated) {
        ++m_rev;
        if (!save())
            qWarning("PolicyStore: could not persist the legacy device approval migration; it reapplies on next load");
    }
    return true;
}

QJsonObject PolicyStore::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("rev"), m_rev);
    o.insert(QStringLiteral("mode"), m_mode);
    o.insert(QStringLiteral("profiles"), m_profiles);
    o.insert(QStringLiteral("bot_overrides"), m_botOverrides);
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
    o.insert(QStringLiteral("grant_origins"), m_grantOrigins);
    o.insert(QStringLiteral("granted_groups"), QJsonArray::fromStringList(QStringList(m_grantedGroups.cbegin(), m_grantedGroups.cend())));
    o.insert(QStringLiteral("revoked"), QJsonArray::fromStringList(QStringList(m_revoked.cbegin(), m_revoked.cend())));
    o.insert(QStringLiteral("judge"), QJsonObject{{QStringLiteral("shadow"), m_judgeShadow}});
    return o;
}

bool PolicyStore::save()
{
    if (m_corrupt) {
        // An unreadable/invalid store may contain restrictions that could not
        // be loaded. Normal settings edits cannot reconstruct those safely.
        // Only an explicit known-good restoration followed by validated load()
        // can clear policy-down; never replace unknown restrictions with defaults.
        m_lastError = QStringLiteral("The security policy is corrupt or unreadable. Restore a known-good policy before changing settings; ordinary edits cannot discard unknown restrictions.");
        return false;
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
    m_corrupt = false; // a failed write must never lift the policy-down state
    return true;
}

bool PolicyStore::setMode(const QString &mode, QString *err)
{
    // The list is closed. Run Everything only skips discretionary review;
    // resource authority and platform boundaries remain executor-enforced.
    const QString normalized = PolicyEngine::normalizeMode(mode);
    static const QStringList modes = {QStringLiteral("Auto"), QStringLiteral("Run Everything"), QStringLiteral("Ask"),
                                      QStringLiteral("Read-only"), QStringLiteral("Plan")};
    const bool custom = normalized.startsWith(QStringLiteral("custom:")) && m_profiles.contains(normalized.mid(7));
    if (!modes.contains(normalized) && !custom) {
        if (err)
            *err = QStringLiteral("mode must be Auto-review, Run Everything, Ask, Read-only, Plan or custom:<existing profile>");
        return false;
    }
    if (m_mode == normalized)
        return true;
    const QString previous = m_mode;
    m_mode = normalized;
    ++m_rev;
    if (save())
        return true;
    --m_rev;
    m_mode = previous;
    if (err) *err = m_lastError;
    return false;
}

bool PolicyStore::setBotMode(const QString &botId, const QString &mode, QString *err)
{
    const QString normalized = PolicyEngine::normalizeMode(mode);
    static const QStringList modes = {QStringLiteral("Auto"), QStringLiteral("Run Everything"),
                                      QStringLiteral("Ask"), QStringLiteral("Read-only"), QStringLiteral("Plan")};
    const bool inherit = normalized.isEmpty() || normalized == QStringLiteral("inherit");
    if (botId.isEmpty() || (!inherit && !modes.contains(normalized))) {
        if (err) *err = QStringLiteral("choose a bot and a supported approval mode, or inherit");
        return false;
    }
    if ((inherit && !m_botOverrides.contains(botId)) || (!inherit && botMode(botId) == normalized))
        return true;
    const QJsonObject previous = m_botOverrides;
    if (inherit) m_botOverrides.remove(botId);
    else m_botOverrides.insert(botId, normalized);
    ++m_rev;
    if (save()) return true;
    --m_rev;
    m_botOverrides = previous;
    if (err) *err = m_lastError;
    return false;
}

bool PolicyStore::advanceRevision(QString *err)
{
    ++m_rev;
    if (save()) return true;
    --m_rev;
    if (err) *err = m_lastError;
    return false;
}

bool PolicyStore::addRule(const PolicyRule &r, QString *err)
{
    QString e;
    if (!PolicyRule::fromJson(r.toJson(), &e)) {
        if (err)
            *err = e;
        return false;
    }
    const auto previous = m_rules;
    const auto commit = [&] {
        if (advanceRevision(err)) return true;
        m_rules = previous;
        return false;
    };
    for (PolicyRule &x : m_rules) {
        if (x.id == r.id) {
            x = r;
            x.rev = r.rev + 1;
            return commit();
        }
    }
    m_rules << r;
    return commit();
}

bool PolicyStore::removeRule(const QString &id)
{
    for (int i = 0; i < m_rules.size(); ++i) {
        if (m_rules[i].id == id) {
            const auto previous = m_rules;
            m_rules.removeAt(i);
            if (advanceRevision()) return true;
            m_rules = previous;
            return false;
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

QString PolicyStore::agentGrantOrigin(const QString &agent, const QString &group) const
{
    return m_grantOrigins.value(agent).toObject().value(group).toString(QStringLiteral("legacy"));
}

bool PolicyStore::setAgentGrant(const QString &agent, const QString &group, const QString &mode, const QString &origin)
{
    m_lastError.clear();
    if (agent.isEmpty() || group.isEmpty()
        || (mode != QStringLiteral("y") && mode != QStringLiteral("a") && mode != QStringLiteral("n"))
        || (origin != QStringLiteral("user") && origin != QStringLiteral("sharing_default")))
        return false;
    const auto previousGrants = m_grants;
    const auto previousOrigins = m_grantOrigins;
    const auto previousGroups = m_grantedGroups;
    const auto previousRevoked = m_revoked;
    const bool wasCorrupt = m_corrupt;
    m_grants[agent][group] = mode;
    auto origins = m_grantOrigins.value(agent).toObject();
    origins.insert(group, origin);
    m_grantOrigins.insert(agent, origins);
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
        m_grantOrigins = previousOrigins;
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
    const auto previous = m_profiles;
    m_profiles.insert(name, QJsonObject{{QStringLiteral("base"), base},
                                        {QStringLiteral("groups"), QJsonArray::fromStringList(gs)}});
    if (advanceRevision(err)) return true;
    m_profiles = previous;
    return false;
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
    const auto previous = m_profiles;
    m_profiles.remove(name);
    if (advanceRevision(err)) return true;
    m_profiles = previous;
    return false;
}

bool PolicyStore::setJudgeShadow(bool shadow)
{
    if (m_judgeShadow == shadow) return true;
    const bool previous = m_judgeShadow;
    m_judgeShadow = shadow;
    if (advanceRevision()) return true;
    if (!shadow)
        m_judgeShadow = previous; // failed promotion never enables authority
    else {
        // Withdrawal remains effective even when storage has failed; policy-down
        // prevents a later mode/override from restoring reviewer authorization.
        m_corrupt = true;
        ++m_rev;
    }
    return false;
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
