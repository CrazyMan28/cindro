#pragma once

// E14 — model profiles and the usage controller.
//
//   ProfileStore        per-role model profiles (profiles.json): which provider +
//                       model + effort + limits each role runs on. makeBrain
//                       resolves session -> agent profile -> role default, so
//                       switching a bot's provider keeps its agent_id, memory,
//                       apps and history (they hang off the bot, not the brain).
//   ModelCapabilities   structured catalog entries {id, provider, efforts,
//                       vision, tools, source, fetched_at, status} and the
//                       "is this combination supported" check.
//   UsageLedger         one row per Usage event (reported / estimated /
//                       unavailable) + rate-limit resets; summaries.
//   AdmissionController pure admit() with a reserved interactive slot, caps
//                       per provider / agent, budgets and approved fallbacks.
//
// See docs/USAGE_PROVIDERS.md for what each provider reports vs what Cindro estimates.

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QSet>
#include <QSqlDatabase>
#include <QString>
#include <QStringList>
#include <QVector>
#include <optional>

namespace jarvis {

// ---- profiles ----------------------------------------------------------------------
struct ModelProfile {
    QString roleKey;        // executive | agent:<id> | worker.default | coding | review |
                            // classifier | escalation | memory | stt | tts
    QString provider;       // codex | claude | server_claude | chatgpt | api:anthropic |
                            // api:openai | api:gemini | api:mistral
    QString model;          // "" = provider default
    QString effort;         // low | medium | high | xhigh ("" = provider default)
    int ctxBudget = 0;      // tokens the context compiler may spend (0 = model window)
    int concurrency = 0;    // max parallel turns for this role (0 = provider cap)
    int timeoutS = 0;       // per-turn timeout (0 = default)
    QString deviceAffinity; // "" | server | laptop
    QString authRef;        // which credential / account ("" = default)
    QStringList fallback;   // EXPLICIT, user-approved fallback role keys, in order
    bool chatOnly = false;  // explicitly accepts a provider without tools (E14.06)
    qint64 updated = 0;

    QJsonObject toJson() const;
    static std::optional<ModelProfile> fromJson(const QJsonObject &o, QString *err = nullptr);
    // The brain name makeBrain() builds for this provider.
    QString brainName() const;
};

class ProfileStore {
public:
    static const QStringList &roleKeys();       // the built-in role keys
    static const QStringList &providers();
    static QStringList efforts(const QString &provider); // the efforts a provider accepts

    void setPath(const QString &p) { m_path = p; load(); }
    bool load();
    bool save() const;

    QVector<ModelProfile> all() const { return m_profiles.values().toVector(); }
    std::optional<ModelProfile> get(const QString &roleKey) const;
    bool set(const ModelProfile &p, QString *err = nullptr);
    bool remove(const QString &roleKey);
    // Resolution order: agent:<botId> -> roleDefault -> "executive".
    std::optional<ModelProfile> resolve(const QString &botId, const QString &roleDefault) const;

private:
    QString m_path;
    QHash<QString, ModelProfile> m_profiles;
};

// ---- capabilities -------------------------------------------------------------------
struct ModelCapability {
    QString id;
    QString provider;
    QStringList efforts;
    bool vision = false;
    bool tools = true;
    QString source;   // bundled | live | laptop | pinned-2.1.112 | static
    qint64 fetchedAt = 0;
    QString status = QStringLiteral("unverified"); // verified | unverified | failed
    QString note;
    QJsonObject toJson() const;
};

class ModelCapabilities {
public:
    void upsert(const ModelCapability &c);
    QVector<ModelCapability> forProvider(const QString &provider) const;
    std::optional<ModelCapability> find(const QString &provider, const QString &id) const;
    void markTested(const QString &provider, const QString &id, bool ok, const QString &note);
    // "" when the profile is fine; otherwise why it is unsupported. Unknown
    // models on a provider with a known catalog are flagged, never silently run.
    QString unsupportedReason(const ModelProfile &p) const;
    QJsonArray toJson() const;

private:
    QHash<QString, ModelCapability> m_caps; // provider|id
};

// ---- usage ------------------------------------------------------------------------
struct UsageRow {
    qint64 ts = 0;
    QString provider, account, model, host, session, agent, task;
    qint64 inTokens = 0, outTokens = 0;
    double costEst = 0;
    QString source = QStringLiteral("reported"); // reported | estimated | unavailable
    qint64 rateLimitReset = 0;
    QString rateLimitType;
};

class UsageLedger {
public:
    ~UsageLedger();
    bool open(const QString &dbPath, const QString &conn = QStringLiteral("jarvis-usage"));
    bool isOpen() const { return m_db.isValid() && m_db.isOpen(); }
    bool add(const UsageRow &r);
    // Grouped totals since `sinceMs`: by provider (default), "agent" or "task".
    QJsonArray summary(const QString &by, qint64 sinceMs);
    qint64 tokensSince(const QString &column, const QString &value, qint64 sinceMs);
    // The newest reported rate-limit reset per provider (0 = none).
    QJsonObject rateLimits(qint64 nowMs);
    static double estimateCost(const QString &provider, const QString &model, qint64 in, qint64 out);

private:
    QSqlDatabase m_db;
    QString m_conn;
};

// ---- admission ----------------------------------------------------------------------
struct AdmissionRequest {
    QString cls = QStringLiteral("background"); // interactive | urgent | security | background
    int priority = 0;
    QString provider;
    QString agent;
    qint64 estTokens = 0;
};

struct AdmissionState {
    QHash<QString, int> runningByProvider;
    QHash<QString, int> runningByAgent;
    QHash<QString, int> providerCap;      // max concurrent turns per provider (Claude cap here)
    QHash<QString, int> agentCap;
    QHash<QString, qint64> agentBudgetLeft; // tokens left today (absent = unlimited)
    QSet<QString> providersLimited;       // reported rate limit in force
    QSet<QString> providersAuthBad;       // expired / missing auth
    int reservedInteractive = 1;          // slots per provider kept for interactive work
    QString holdingMode;                  // E17: a personal mode that holds background work
};

struct AdmissionDecision {
    bool admit = false;
    QString reason;
    QString deferUntilHint; // "rate_limit" | "slot" | "budget" | "auth"
};

class AdmissionController {
public:
    static AdmissionDecision admit(const AdmissionRequest &r, const AdmissionState &s);
};

} // namespace jarvis
