#include "jarvis/Intelligence.h"
#include "jarvis/SchemaMigrator.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>

namespace jarvis {

// ---- profiles ----------------------------------------------------------------------
const QStringList &ProfileStore::roleKeys()
{
    static const QStringList k = {QStringLiteral("executive"), QStringLiteral("talker"), QStringLiteral("phone"),
                                  QStringLiteral("worker.default"), QStringLiteral("coding"),
                                  QStringLiteral("review"), QStringLiteral("classifier"), QStringLiteral("escalation"),
                                  QStringLiteral("memory"), QStringLiteral("stt"), QStringLiteral("tts"),
                                  QStringLiteral("fallback.default")};
    return k;
}

const QStringList &ProfileStore::providers()
{
    static const QStringList p = {QStringLiteral("codex"), QStringLiteral("chatgpt"), QStringLiteral("claude"),
                                  QStringLiteral("server_claude"), QStringLiteral("api:anthropic"),
                                  QStringLiteral("api:openai"), QStringLiteral("api:gemini"), QStringLiteral("api:mistral"),
                                  QStringLiteral("api:ollama"), QStringLiteral("api:xai"), QStringLiteral("api:deepseek")};
    return p;
}

QStringList ProfileStore::efforts(const QString &provider)
{
    if (provider == QStringLiteral("claude") || provider == QStringLiteral("server_claude"))
        return {QStringLiteral("low"), QStringLiteral("medium"), QStringLiteral("high"), QStringLiteral("xhigh")};
    if (provider == QStringLiteral("codex") || provider == QStringLiteral("chatgpt"))
        return {QStringLiteral("none"), QStringLiteral("minimal"), QStringLiteral("low"), QStringLiteral("medium"),
                QStringLiteral("high"), QStringLiteral("xhigh"), QStringLiteral("max"), QStringLiteral("ultra")};
    if (provider == QStringLiteral("api:openai"))
        return {QStringLiteral("minimal"), QStringLiteral("low"), QStringLiteral("medium"), QStringLiteral("high")};
    return {}; // the provider has no effort knob
}

QJsonObject ModelProfile::toJson() const
{
    return QJsonObject{{QStringLiteral("role_key"), roleKey},       {QStringLiteral("provider"), provider},
                       {QStringLiteral("model"), model},            {QStringLiteral("effort"), effort},
                       {QStringLiteral("ctx_budget"), ctxBudget},   {QStringLiteral("concurrency"), concurrency},
                       {QStringLiteral("timeout_s"), timeoutS},     {QStringLiteral("device_affinity"), deviceAffinity},
                       {QStringLiteral("auth_ref"), authRef},       {QStringLiteral("fallback"), QJsonArray::fromStringList(fallback)},
                       {QStringLiteral("chat_only"), chatOnly},     {QStringLiteral("updated"), updated},
                       {QStringLiteral("brain"), brainName()}};
}

std::optional<ModelProfile> ModelProfile::fromJson(const QJsonObject &o, QString *err)
{
    auto no = [&](const QString &w) {
        if (err)
            *err = w;
        return std::nullopt;
    };
    ModelProfile p;
    p.roleKey = o.value(QStringLiteral("role_key")).toString().trimmed();
    p.provider = o.value(QStringLiteral("provider")).toString().trimmed();
    p.model = o.value(QStringLiteral("model")).toString().trimmed();
    p.effort = o.value(QStringLiteral("effort")).toString().trimmed();
    p.ctxBudget = o.value(QStringLiteral("ctx_budget")).toInt();
    p.concurrency = o.value(QStringLiteral("concurrency")).toInt();
    p.timeoutS = o.value(QStringLiteral("timeout_s")).toInt();
    p.deviceAffinity = o.value(QStringLiteral("device_affinity")).toString();
    p.authRef = o.value(QStringLiteral("auth_ref")).toString();
    for (const QJsonValue &v : o.value(QStringLiteral("fallback")).toArray())
        if (!v.toString().isEmpty())
            p.fallback << v.toString();
    p.chatOnly = o.value(QStringLiteral("chat_only")).toBool();
    p.updated = qint64(o.value(QStringLiteral("updated")).toDouble());
    if (p.roleKey.isEmpty() || (!ProfileStore::roleKeys().contains(p.roleKey) && !p.roleKey.startsWith(QStringLiteral("agent:"))))
        return no(QStringLiteral("role_key must be one of %1 or agent:<id>").arg(ProfileStore::roleKeys().join(QStringLiteral(", "))));
    if (!ProfileStore::providers().contains(p.provider))
        return no(QStringLiteral("provider must be one of %1").arg(ProfileStore::providers().join(QStringLiteral(", "))));
    const QStringList eff = ProfileStore::efforts(p.provider);
    if (!p.effort.isEmpty() && !eff.contains(p.effort))
        return no(eff.isEmpty() ? QStringLiteral("%1 has no effort setting").arg(p.provider)
                                : QStringLiteral("effort for %1 must be one of %2").arg(p.provider, eff.join(QStringLiteral(", "))));
    if (p.fallback.contains(p.roleKey))
        return no(QStringLiteral("a profile can't fall back to itself"));
    if (p.concurrency < 0 || p.timeoutS < 0 || p.ctxBudget < 0)
        return no(QStringLiteral("limits can't be negative"));
    return p;
}

QString ModelProfile::brainName() const
{
    if (provider == QStringLiteral("codex") || provider == QStringLiteral("chatgpt"))
        return QStringLiteral("codex");
    if (provider == QStringLiteral("claude") || provider == QStringLiteral("server_claude"))
        return QStringLiteral("claude");
    return QStringLiteral("api");
}

bool ProfileStore::load()
{
    m_profiles.clear();
    QFile f(m_path);
    if (m_path.isEmpty() || !f.open(QIODevice::ReadOnly))
        return false;
    for (const QJsonValue &v : QJsonDocument::fromJson(f.readAll()).object().value(QStringLiteral("profiles")).toArray())
        if (auto p = ModelProfile::fromJson(v.toObject()))
            m_profiles.insert(p->roleKey, *p);
    return true;
}

bool ProfileStore::save() const
{
    if (m_path.isEmpty())
        return false;
    QJsonArray arr;
    for (const ModelProfile &p : m_profiles)
        arr.append(p.toJson());
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly))
        return false;
    f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    f.write(QJsonDocument(QJsonObject{{QStringLiteral("profiles"), arr}}).toJson(QJsonDocument::Indented));
    return f.commit();
}

std::optional<ModelProfile> ProfileStore::get(const QString &roleKey) const
{
    if (auto it = m_profiles.constFind(roleKey); it != m_profiles.constEnd())
        return *it;
    return std::nullopt;
}

bool ProfileStore::set(const ModelProfile &in, QString *err)
{
    auto p = ModelProfile::fromJson(in.toJson(), err);
    if (!p)
        return false;
    for (const QString &fb : p->fallback)
        if (!m_profiles.contains(fb) && fb != p->roleKey) {
            if (err)
                *err = QStringLiteral("fallback %1 has no profile yet").arg(fb);
            return false;
        }
    p->updated = QDateTime::currentMSecsSinceEpoch();
    const auto previous = get(p->roleKey);
    m_profiles.insert(p->roleKey, *p);
    if (save())
        return true;
    if (previous)
        m_profiles.insert(p->roleKey, *previous);
    else
        m_profiles.remove(p->roleKey);
    if (err)
        *err = QStringLiteral("Could not save model profiles");
    return false;
}

bool ProfileStore::remove(const QString &roleKey)
{
    const auto previous = get(roleKey);
    if (!previous)
        return false;
    m_profiles.remove(roleKey);
    if (save())
        return true;
    m_profiles.insert(roleKey, *previous);
    return false;
}

std::optional<ModelProfile> ProfileStore::resolve(const QString &botId, const QString &roleDefault) const
{
    if (!botId.isEmpty())
        if (auto p = get(QStringLiteral("agent:") + botId))
            return p;
    if (!roleDefault.isEmpty())
        if (auto p = get(roleDefault))
            return p;
    return get(QStringLiteral("executive"));
}

// ---- capabilities -------------------------------------------------------------------
QJsonObject ModelCapability::toJson() const
{
    return QJsonObject{{QStringLiteral("id"), id},           {QStringLiteral("provider"), provider},
                       {QStringLiteral("efforts"), QJsonArray::fromStringList(efforts)},
                       {QStringLiteral("vision"), vision},   {QStringLiteral("tools"), tools},
                       {QStringLiteral("source"), source},   {QStringLiteral("fetched_at"), fetchedAt},
                       {QStringLiteral("status"), status},   {QStringLiteral("note"), note}};
}

void ModelCapabilities::upsert(const ModelCapability &c)
{
    const QString k = c.provider + QLatin1Char('|') + c.id;
    ModelCapability merged = c;
    if (auto it = m_caps.constFind(k); it != m_caps.constEnd() && c.status == QStringLiteral("unverified")) {
        merged.status = it->status; // a re-fetch keeps the test result
        merged.note = it->note;
    }
    m_caps.insert(k, merged);
}

QVector<ModelCapability> ModelCapabilities::forProvider(const QString &provider) const
{
    QVector<ModelCapability> out;
    for (const ModelCapability &c : m_caps)
        if (c.provider == provider)
            out << c;
    std::sort(out.begin(), out.end(), [](const ModelCapability &a, const ModelCapability &b) { return a.id < b.id; });
    return out;
}

std::optional<ModelCapability> ModelCapabilities::find(const QString &provider, const QString &id) const
{
    if (auto it = m_caps.constFind(provider + QLatin1Char('|') + id); it != m_caps.constEnd())
        return *it;
    return std::nullopt;
}

void ModelCapabilities::markTested(const QString &provider, const QString &id, bool ok, const QString &note)
{
    ModelCapability c = find(provider, id).value_or(ModelCapability{id, provider, {}, false, true, QStringLiteral("tested")});
    c.status = ok ? QStringLiteral("verified") : QStringLiteral("failed");
    c.note = note.left(300);
    c.fetchedAt = QDateTime::currentMSecsSinceEpoch();
    m_caps.insert(provider + QLatin1Char('|') + id, c);
}

QString ModelCapabilities::unsupportedReason(const ModelProfile &p) const
{
    // Providers that can't run tools: a profile must say chat_only explicitly.
    const bool toolless = p.provider == QStringLiteral("api:gemini");
    if (toolless && !p.chatOnly)
        return QStringLiteral("%1 runs without Cindro's tools here; mark the profile chat-only to accept that").arg(p.provider);
    if (p.model.isEmpty())
        return QString();
    const QVector<ModelCapability> known = forProvider(p.provider);
    if (known.isEmpty())
        return QString(); // no catalog for this provider: nothing to check against
    const auto c = find(p.provider, p.model);
    if (!c)
        return p.provider.startsWith(QStringLiteral("api:"))
            ? QString() : QStringLiteral("%1 isn't in the %2 catalog").arg(p.model, p.provider);
    if (c->status == QStringLiteral("failed"))
        return QStringLiteral("%1 failed its last test on %2: %3").arg(p.model, p.provider, c->note);
    if (!p.effort.isEmpty() && !c->efforts.isEmpty() && !c->efforts.contains(p.effort))
        return QStringLiteral("%1 doesn't support effort %2").arg(p.model, p.effort);
    if (!c->tools && !p.chatOnly)
        return QStringLiteral("%1 has no tool use; mark the profile chat-only to accept that").arg(p.model);
    return QString();
}

QJsonArray ModelCapabilities::toJson() const
{
    QJsonArray a;
    QStringList keys = m_caps.keys();
    std::sort(keys.begin(), keys.end());
    for (const QString &k : keys)
        a.append(m_caps.value(k).toJson());
    return a;
}

// ---- usage ------------------------------------------------------------------------
UsageLedger::~UsageLedger()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_conn.isEmpty() && QSqlDatabase::contains(m_conn))
        QSqlDatabase::removeDatabase(m_conn);
}

bool UsageLedger::open(const QString &dbPath, const QString &conn)
{
    QDir().mkpath(QFileInfo(dbPath).absolutePath());
    m_conn = conn;
    if (QSqlDatabase::contains(conn))
        QSqlDatabase::removeDatabase(conn);
    m_db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), conn);
    m_db.setDatabaseName(dbPath);
    if (!m_db.open())
        return false;
    QSqlQuery(m_db).exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    SchemaMigrator mig(m_db, QStringLiteral("usage"));
    mig.setBaselineProbeTable(QStringLiteral("usage"));
    mig.addStep(1, QStringLiteral("baseline: usage"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS usage (ts INTEGER NOT NULL, provider TEXT, account TEXT, model TEXT,"
                       " host TEXT, session TEXT, agent TEXT, task TEXT, in_tokens INTEGER DEFAULT 0,"
                       " out_tokens INTEGER DEFAULT 0, cost_est REAL DEFAULT 0, source TEXT NOT NULL,"
                       " rate_limit_reset INTEGER DEFAULT 0, rate_limit_type TEXT DEFAULT '')"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage(ts)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_usage_agent ON usage(agent, ts)"),
    });
    return mig.run().ok;
}

bool UsageLedger::add(const UsageRow &r)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO usage (ts,provider,account,model,host,session,agent,task,in_tokens,out_tokens,"
                             "cost_est,source,rate_limit_reset,rate_limit_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)"));
    for (const QVariant &v : {QVariant(r.ts > 0 ? r.ts : QDateTime::currentMSecsSinceEpoch()), QVariant(r.provider),
                              QVariant(r.account), QVariant(r.model), QVariant(r.host), QVariant(r.session),
                              QVariant(r.agent), QVariant(r.task), QVariant(r.inTokens), QVariant(r.outTokens),
                              QVariant(r.costEst), QVariant(r.source), QVariant(r.rateLimitReset), QVariant(r.rateLimitType)})
        q.addBindValue(v);
    return q.exec();
}

QJsonArray UsageLedger::summary(const QString &by, qint64 sinceMs)
{
    static const QStringList cols = {QStringLiteral("provider"), QStringLiteral("agent"), QStringLiteral("task"),
                                     QStringLiteral("model")};
    const QString col = cols.contains(by) ? by : QStringLiteral("provider");
    QJsonArray out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1, SUM(in_tokens), SUM(out_tokens), SUM(cost_est), COUNT(*),"
                             " SUM(source='reported'), SUM(source='estimated'), SUM(source='unavailable')"
                             " FROM usage WHERE ts>=? GROUP BY %1 ORDER BY SUM(in_tokens)+SUM(out_tokens) DESC").arg(col));
    q.addBindValue(sinceMs);
    if (q.exec())
        while (q.next())
            out.append(QJsonObject{{col, q.value(0).toString()},
                                   {QStringLiteral("in_tokens"), q.value(1).toLongLong()},
                                   {QStringLiteral("out_tokens"), q.value(2).toLongLong()},
                                   {QStringLiteral("cost_est"), q.value(3).toDouble()},
                                   {QStringLiteral("turns"), q.value(4).toInt()},
                                   {QStringLiteral("reported"), q.value(5).toInt()},
                                   {QStringLiteral("estimated"), q.value(6).toInt()},
                                   {QStringLiteral("unavailable"), q.value(7).toInt()}});
    return out;
}

qint64 UsageLedger::tokensSince(const QString &column, const QString &value, qint64 sinceMs)
{
    static const QStringList cols = {QStringLiteral("provider"), QStringLiteral("agent"), QStringLiteral("task")};
    if (!cols.contains(column))
        return 0;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT SUM(in_tokens)+SUM(out_tokens) FROM usage WHERE %1=? AND ts>=?").arg(column));
    q.addBindValue(value);
    q.addBindValue(sinceMs);
    return q.exec() && q.next() ? q.value(0).toLongLong() : 0;
}

QJsonObject UsageLedger::rateLimits(qint64 nowMs)
{
    QJsonObject out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT provider, MAX(rate_limit_reset), rate_limit_type FROM usage"
                             " WHERE rate_limit_reset>? GROUP BY provider"));
    q.addBindValue(nowMs);
    if (q.exec())
        while (q.next())
            out.insert(q.value(0).toString(), QJsonObject{{QStringLiteral("resets_at"), q.value(1).toLongLong()},
                                                          {QStringLiteral("type"), q.value(2).toString()},
                                                          {QStringLiteral("source"), QStringLiteral("reported")}});
    return out;
}

double UsageLedger::estimateCost(const QString &provider, const QString &model, qint64 in, qint64 out)
{
    // Subscription brains have no per-token price (cost 0, budget = tokens);
    // API providers use a conservative list price per million tokens.
    if (!provider.startsWith(QStringLiteral("api:")))
        return 0;
    double inM = 3.0, outM = 15.0;
    const QString m = model.toLower();
    if (m.contains(QStringLiteral("haiku")) || m.contains(QStringLiteral("mini")) || m.contains(QStringLiteral("flash")))
        inM = 0.8, outM = 4.0;
    else if (m.contains(QStringLiteral("opus")))
        inM = 15.0, outM = 75.0;
    return (in * inM + out * outM) / 1e6;
}

// ---- admission ----------------------------------------------------------------------
AdmissionDecision AdmissionController::admit(const AdmissionRequest &r, const AdmissionState &s)
{
    AdmissionDecision d;
    const bool interactive = r.cls == QStringLiteral("interactive");
    const bool urgent = interactive || r.cls == QStringLiteral("urgent") || r.cls == QStringLiteral("security");
    if (!r.provider.isEmpty() && s.providersAuthBad.contains(r.provider)) {
        d.reason = QStringLiteral("%1 sign-in has expired; this waits until it is renewed").arg(r.provider);
        d.deferUntilHint = QStringLiteral("auth");
        return d;
    }
    if (!s.holdingMode.isEmpty() && r.cls == QStringLiteral("background")) {
        d.reason = QStringLiteral("you're in %1: background work waits").arg(s.holdingMode);
        d.deferUntilHint = QStringLiteral("mode");
        return d;
    }
    if (!r.provider.isEmpty() && s.providersLimited.contains(r.provider) && !interactive) {
        d.reason = QStringLiteral("%1 reported a rate limit; background work waits for the reset").arg(r.provider);
        d.deferUntilHint = QStringLiteral("rate_limit");
        return d;
    }
    if (!r.agent.isEmpty() && s.agentBudgetLeft.contains(r.agent) && s.agentBudgetLeft.value(r.agent) <= r.estTokens && !urgent) {
        d.reason = QStringLiteral("%1 used today's token budget").arg(r.agent);
        d.deferUntilHint = QStringLiteral("budget");
        return d;
    }
    if (!r.agent.isEmpty() && s.agentCap.contains(r.agent) && s.runningByAgent.value(r.agent) >= s.agentCap.value(r.agent)
        && !interactive) {
        d.reason = QStringLiteral("%1 is already running its maximum turns").arg(r.agent);
        d.deferUntilHint = QStringLiteral("slot");
        return d;
    }
    if (!r.provider.isEmpty() && s.providerCap.contains(r.provider)) {
        const int cap = s.providerCap.value(r.provider);
        const int running = s.runningByProvider.value(r.provider);
        // Interactive work may use the reserved slot(s); nothing else may.
        const int limit = interactive ? cap : qMax(0, cap - s.reservedInteractive);
        if (running >= limit) {
            d.reason = interactive ? QStringLiteral("%1 is at its concurrency cap").arg(r.provider)
                                   : QStringLiteral("%1's last slot is reserved for your interactive work").arg(r.provider);
            d.deferUntilHint = QStringLiteral("slot");
            return d;
        }
    }
    d.admit = true;
    d.reason = QStringLiteral("admitted");
    return d;
}

} // namespace jarvis
