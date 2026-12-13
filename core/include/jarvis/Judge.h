#pragma once

// E09 — intent, the independent security judge, the constitution.
//
//   IntentEnvelope (E09.01): what the user actually asked for, signed with the
//     daemon identity key. Children (subagents, queued work) can only NARROW a
//     parent's bounds; an unattended job (schedule / queue) without a standing
//     authorization never acts on its own (mutations ask).
//
//   SecurityJudge (E09.02/E09.04/E09.09): a one-shot, tool-less model call that
//     sees the envelope, the matched rule ids, the canonical action (REDACTED)
//     and the constitution, and answers {verdict, reason<=200, rule_ids, risk,
//     uncertainty}. Anything malformed / late / for a stale policy rev = ask.
//     Pure pieces live here (prompt, payload, parsing, egress check); the HTTP
//     / CLI call and caching live in the daemon. It runs in SHADOW until the
//     user promotes it with a fingerprint proof + an eval report (E09.08).
//
//   ConstitutionStore (E09.03): the user's standing rules for the judge —
//     hard rules (optionally with a structured match that compiles to a deny
//     rule) and preferences; versioned, rollback-able; agents cannot edit it.

#include "jarvis/PolicyEngine.h"

#include <QJsonArray>
#include <QJsonObject>
#include <QString>
#include <QStringList>
#include <QVector>
#include <functional>
#include <optional>

namespace jarvis {

struct IntentBounds {
    QStringList repos, devices, domains, paths;
    QStringList workspaces, connectorScopes;
    double budget = -1; // < 0 = unbounded
    QJsonObject toJson() const;
    static IntentBounds fromJson(const QJsonObject &o);
    // Every field of `child` within `parent` (an empty parent list = unbounded).
    static bool within(const IntentBounds &child, const IntentBounds &parent, QString *why = nullptr);
};

struct IntentEnvelope {
    QString intentId;
    QString userTextHash;   // sha256 of the user's words (never the words)
    QString objective;      // short, redacted
    QString trustedUserRequest; // bounded redacted authoritative user turn, never model summary
    bool trustedRequestTruncated = false;
    QJsonArray trustedUserHistory; // bounded prior signed user turns, not resource authority
    // Earlier user turns of this conversation that are NOT in trustedUserHistory
    // (aged out of the 8-turn window or too large for it). The reviewer is told
    // to escalate destructive/outbound actions the request does not name.
    int earlierTurnsOmitted = 0;
    bool requestCut = false; // trustedUserRequest itself was cut to the budget
    QString actor;
    QString parentIntent;
    QStringList allowedSideEffects; // tool groups, e.g. ["github", "files"]
    IntentBounds bounds;
    QJsonObject routineOperations; // exact operations and target IDs resolved by Core
    std::optional<QStringList> toolGroups; // signed delegation cut; absent=legacy/unbounded, empty=none
    QString standingAuthorizationId;
    QString trigger = QStringLiteral("user"); // user | schedule | queue | event
    qint64 expiresAt = 0;
    QString signature;      // base64 ed25519 over canonical(toJson(false))

    QJsonObject toJson(bool withSignature = true) const;
    static IntentEnvelope fromJson(const QJsonObject &o);
    QByteArray canonicalBytes() const;
    bool unattended() const { return trigger != QStringLiteral("user"); }
    bool permitsRoutine(const QString &operation, const QString &target) const;
    static QStringList requestedRoutineOperations(const QString &request);
    static QString requestedPullRequestRepository(const QString &request);
    // A child derived from this envelope: may only narrow. Returns nullopt (+why)
    // if the requested child widens anything.
    std::optional<IntentEnvelope> narrow(const IntentEnvelope &child, QString *why = nullptr) const;
};

struct JudgeProfile {
    QString provider;   // anthropic | openai | gemini | openai_compatible | codex_cli | claude_cli
    QString model;
    QString baseUrl;    // openai_compatible only
    QString connectionProvider; // existing model connection; never a credential
    QString effort = QStringLiteral("low");
    QString fallback;   // an EXPLICIT second profile name; never silent
    int timeoutMs = 30000;
    int concurrency = 4;
    int dailyCallLimit = 0; // zero = no administrator-defined cap
    qint64 dailyTokenLimit = 0;
    double dailyCostLimitUsd = 0;
    double inputUsdPerMillion = 0;
    double outputUsdPerMillion = 0;
    QJsonObject toJson() const;
    static std::optional<JudgeProfile> fromJson(const QJsonObject &o, QString *err = nullptr);
    bool runsOnLaptop() const { return provider == QStringLiteral("claude_cli"); }
};

struct JudgeVerdict {
    QString verdict = QStringLiteral("escalate"); // allow | deny | escalate
    QString reason;
    QStringList ruleIds;
    QString risk = QStringLiteral("high");
    double uncertainty = 1.0;
    QString model;
    bool valid = false; // parsed cleanly against the schema
    QString failure;
    qint64 latencyMs = -1;
    qint64 inputTokens = -1;
    qint64 outputTokens = -1;
    QString raw;        // the model's text as returned (other tool-less reviewers reuse the transport)
    QJsonObject toJson() const;
};

class SecurityJudge {
public:
    // The judge's instructions (constitution included). No tools, JSON only.
    static QString systemPrompt(const QJsonArray &constitution);
    // The user message: envelope + rule ids + REDACTED action + provenance labels.
    static QJsonObject payload(const CanonicalAction &a, const Decision &d,
                               const IntentEnvelope *intent, int policyRev);
    // E09.02 egress check: true when nothing secret-looking remains.
    static bool egressClean(const QJsonObject &payload, QString *why = nullptr);
    // Parse the model's reply strictly; anything off-schema -> valid=false, ask.
    static JudgeVerdict parse(const QString &modelText, const QString &model);
    // OpenAI-compatible / Anthropic request bodies (no tools, low temperature).
    static QJsonObject openAiRequest(const JudgeProfile &p, const QString &system, const QJsonObject &payload);
    static QJsonObject anthropicRequest(const JudgeProfile &p, const QString &system, const QJsonObject &payload);
    static QString endpointFor(const JudgeProfile &p);
    static std::optional<JudgeProfile> profileForConnection(const QString &connection, const QString &model,
        const QString &effort, bool server, const QJsonObject &limits = {}, QString *error = nullptr);
    static QString sharedCredentialProvider(const JudgeProfile &p);
    // E09.09: the judge must not be the model that acts.
    static bool sameAsActing(const JudgeProfile &p, const QString &actingModel);
    // Compiled into Core so packaged installations can run safety evaluation
    // without a source checkout or an auxiliary Python script.
    static QJsonArray evaluationCases();
};

struct ConstitutionRule {
    QString id;
    QString text;
    QString kind = QStringLiteral("preference"); // hard | preference
    QString category; // ask | allow | deny; empty retains legacy hard/preference semantics
    bool enabled = true;
    QString actor; // optional bot id (not a display name)
    QJsonObject scope; // optional existing PolicyRule match constraints
    QString owner = QStringLiteral("user");
    qint64 effectiveAt = 0;
    qint64 expiresAt = 0;
    QStringList exceptions;
    QJsonObject match; // optional structured form of a hard rule -> a deny PolicyRule
    QJsonObject toJson() const;
    static std::optional<ConstitutionRule> fromJson(const QJsonObject &o, QString *err = nullptr);
    QVector<PolicyRule> compiledRules() const;
    bool needsReviewer() const;
    bool appliesTo(const CanonicalAction &a, qint64 nowMs = 0) const;
};

class ConstitutionStore {
public:
    explicit ConstitutionStore(QString path = QString());
    void setPath(const QString &p) { m_path = p; load(); }
    bool load();
    bool corrupt() const { return m_corrupt; }
    int version() const { return m_version; }
    QVector<ConstitutionRule> rules(qint64 nowMs = 0) const; // effective + unexpired
    bool upsert(const ConstitutionRule &r, const QString &by, QString *err = nullptr);
    bool remove(const QString &id, const QString &by);
    bool rollback(int toVersion, QString *err = nullptr);
    QJsonArray history() const { return m_history; }
    QJsonArray toJson(qint64 nowMs = 0) const;
    QJsonArray allRules() const;
    QJsonArray forAction(const CanonicalAction &a, qint64 nowMs = 0) const;
    bool hasSemanticRules(const CanonicalAction *a = nullptr, qint64 nowMs = 0) const;
    QJsonArray conflicts(const ConstitutionRule *candidate = nullptr) const;
    // Hard rules with a structured match become deny rules for the engine.
    QVector<PolicyRule> denyRules(qint64 nowMs = 0) const;
    QVector<PolicyRule> approvalRules(qint64 nowMs = 0) const;

private:
    bool save();
    QString m_path;
    bool m_corrupt = false;
    int m_version = 0;
    QVector<ConstitutionRule> m_rules;
    QJsonArray m_history; // [{version, at, by, rules:[...]}] (last 50)
};

} // namespace jarvis
