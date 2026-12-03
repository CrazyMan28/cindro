#pragma once

// PolicyEngine — ONE pure decide() for every action (E08.01, E08.05, E08.06).
//
//   decide(CanonicalAction, PolicyContext) -> Decision
//     {decision: allow|ask|deny, layer, rule_ids, policy_rev, action_hash, reason, by}
//
// Precedence (from the prototype's decide(), docs/redesign/prototype/engine.js):
//
//   1. platform      policy down, unverifiable caller, emergency stop (global /
//                    actor / trust domain / tool), a call that bypassed the gateway
//   2. hard deny     user deny rules (v2), credentials never leave the vault,
//                    path escape, cross-trust-domain data, agents changing
//                    policy/grants/judge, untrusted-content mutation (injection),
//                    observe stage, outside the task's intent, worker scope
//                    (parent grant ∩ task scope), revoked grants, missing grant,
//                    user driving the desktop, laptop lending, real screen
//                    "never", Read-only/Plan mode
//   3. mandatory ask cumulative per-actor limits, user ask rules, built-in ask
//                    rules (restart, external send, merge, calendar, install,
//                    host, bulk delete, real screen, new vault domain, ...) —
//                    unless a matching, unexpired task/standing grant exists
//   4. mode Ask      every mutation asks
//   5. narrow allow  user allow rules — NEVER a broad shell allow (a rule that
//                    would allow shell/exec without an argument constraint is
//                    ignored)
//   6. routine       read/list/... inside the task's scope
//   7. classifier    the independent judge; in SHADOW mode its verdict is logged
//                    but decides nothing (-> ask)
//   8. fail closed   no judge available -> ask
//
// Rule v2 (policy_rules.json, owned by the user; agents cannot write it):
//   {id, rev, owner, layer: deny|ask|allow, match{agent, actor_kind, tool (glob),
//    trust_domain, target (prefix), path_glob, args{"/json/pointer": glob}},
//    scope: session|task|standing, task, expires_at, created_by_proof, note}
// TrustPolicyStore v1 rows {tool, app, action} convert 1:1 (app -> args./app).

#include <QJsonArray>
#include <QJsonObject>
#include <QHash>
#include <QSet>
#include <QString>
#include <QStringList>
#include <QVector>
#include <functional>
#include <optional>

namespace jarvis {

struct CanonicalAction {
    QString tool;            // e.g. "outpost.service.restart"
    QJsonObject args;
    QString target;          // e.g. "vm:voidcraft", "repo:cindro"
    QString actor;           // agent id, or "you" for the user
    QString actorKind = QStringLiteral("agent"); // agent | worker | user | engine
    QString actorDomain;     // trust domain of the actor
    QString dataDomain;      // trust domain of the data touched
    QString path;            // filesystem path the action touches (relative to root)
    QString root;
    QString source = QStringLiteral("user"); // user | untrusted (web/PR/email/file content)
    QString channel = QStringLiteral("gateway");
    QString stage;           // observe | assist | autonomous (actor's stage)
    QString task;            // task id the action belongs to
    QString worker;          // worker id when a worker acts
    QStringList intentTargets; // targets the user's request covers (empty = not checked)
    QString intentText;
    bool authValid = true;
    QString batchKey;        // E08.06: actions of one batch share it
    // Set by the native gateway after it binds an inbox operation to the
    // caller's own inbox or an authorized teammate. RPC callers cannot set it.
    bool scopedTeamOperation = false;
    QString verifiedBotId;   // native gateway identity, never taken from an RPC action
    bool verifiedNativeScope = false;  // native capability verified current ownership and arguments
    bool verifiedDesktopScope = false; // Core verified OS isolation and the desktop lease; never accepted from RPC
    bool classifierMayAllow = false;   // an executor has independently confirmed resource authority
    bool opaqueOperation = false;     // arbitrary integration metadata cannot attest that an operation is read-only
    bool localConsentEnforced = false; // pinned executor enforces device/browser consent at dispatch; never deserialized
    QJsonObject reviewContext;        // bounded policy metadata assembled by Core, not part of signed arguments

    QJsonObject toJson() const;   // the canonical action object (what gets hashed)
    // From an RPC payload (policy.decide{action}); unknown fields ignored.
    static CanonicalAction fromJson(const QJsonObject &o);
    QString hash() const;         // ActionCanon::hash(toJson())
};

struct PolicyRule {
    QString id;
    int rev = 1;
    QString owner = QStringLiteral("user");
    QString layer;           // deny | ask | allow
    QJsonObject match;
    QString scope = QStringLiteral("standing"); // session | task | standing
    QString task;
    qint64 expiresAt = 0;
    QString createdByProof;
    QString note;

    QJsonObject toJson() const;
    static std::optional<PolicyRule> fromJson(const QJsonObject &o, QString *err = nullptr);
    // TrustPolicyStore v1 {tool, app, action} -> v2.
    static PolicyRule fromV1(const QString &id, const QString &toolGlob, const QString &appGlob,
                             const QString &action);
};

struct StandingGrant {
    QString id;
    QString tool;
    QString target;
    QString task;            // empty = standing
    qint64 until = 0;        // 0 = no expiry
    QString actor;          // empty only for grants created by legacy Core
    qint64 notBefore = 0;
    QJsonObject arguments;  // canonical, exact-match constraints

    bool matches(const CanonicalAction &action, qint64 nowMs) const;
    static QString normalizedTool(const QString &tool);
    QJsonObject toJson() const;
    static StandingGrant fromJson(const QJsonObject &o);
};

struct Verdict {             // the independent judge's answer (E09)
    QString verdict;         // allow | deny | escalate
    QString reason;
    QString model;
};

struct PolicyContext {
    int policyRev = 1;
    qint64 nowMs = 0;
    bool policyDown = false;
    bool estop = false;
    QSet<QString> killedActors, killedDomains, killedTools;
    QVector<PolicyRule> rules;
    QVector<PolicyRule> legacyRules; // identifies the v1 match set for default fallback, separate from v2/NL rules
    QString legacyDefault = QStringLiteral("allow");
    QString mode = QStringLiteral("Auto"); // Auto | Ask | Read-only | Plan | custom:<name>
    QString botMode;              // explicit authenticated override; empty inherits global
    bool semanticRulesApplicable = false; // contextual user rules must be reviewed even for routine actions
    bool taskContextIncomplete = false; // authoritative user request missing/truncated; mutations cannot infer omitted constraints
    // E08.05: a custom scoped profile ("custom:<name>") = a base mode plus the
    // ONLY tool groups it may use; anything outside them is a hard deny. The
    // store resolves the name into these two fields (decide() stays pure).
    QString profileBase;           // Auto | Ask | Read-only | Plan
    QStringList profileGroups;     // empty with a custom mode = nothing allowed
    QString sessionMode;           // per-session override (session Plan mode); the stricter wins
    // grants[actor][toolGroup] = "y" (granted) | "a" (granted, asks) | "n"
    QHash<QString, QHash<QString, QString>> grants;
    QSet<QString> grantedGroups; // groups governed by grants (others need no grant)
    QSet<QString> revoked;       // "actor:group"
    QHash<QString, QStringList> workerScope; // worker id -> allowed groups
    QSet<QString> takeoverActors;
    bool laptopOnline = false;
    bool lendFiles = false, lendDesktop = false;
    QString lendReal = QStringLiteral("never");
    QHash<QString, int> cumulative; // "actor:bucket" -> count of sends/deletes
    int cumulativeLimit = 20;
    QHash<QString, int> batchCounts; // batchKey -> actions in the batch so far
    int batchLimit = 25;
    QVector<StandingGrant> standing;
    QStringList approvedPrefixes;   // path roots that are approved (empty = any relative)
    QHash<QString, QString> symlinks; // first path component -> link target
    // E11.05: tools that really honour args.dry_run (globs). A dry run of one of
    // them changes nothing, so it is allowed as routine; for any other tool the
    // flag means nothing (the tool might ignore it).
    QStringList dryRunTools = {QStringLiteral("proxmox.provision*"), QStringLiteral("policy.dry_run")};
    // E09.01: an unattended job (schedule / queue / event) acts only under a
    // standing authorization the user created; without one every change asks.
    bool unattended = false;
    bool standingAuthorized = false;
    bool classifierAvailable = false;
    QString classifierUnavailableReason;
    bool judgeShadow = true;        // E09.08: shadow until promoted
    std::function<Verdict(const CanonicalAction &)> classifier;
};

struct Decision {
    QString decision;   // allow | ask | deny
    QString layer;      // platform | hard_deny | mandatory_ask | mode | allow | routine | classifier | fail_closed | standing_grant
    QStringList ruleIds;
    int policyRev = 0;
    QString actionHash;
    QString reason;
    QString by = QStringLiteral("rule"); // rule | classifier | default
    QJsonObject shadowVerdict;           // judge verdict logged in shadow mode
    QString effectiveMode;
    QString botId;
    QString taskId;
    QJsonObject toJson() const;
};

class PolicyEngine {
public:
    static Decision decide(const CanonicalAction &a, const PolicyContext &ctx);

    // Tool -> group ("outpost", "github", "mail", ...), as the prototype.
    static QString toolGroup(const QString &tool);
    // E08.05: the mode decide() applies (custom base, stricter session mode).
    static QString effectiveMode(const PolicyContext &ctx);
    static QString normalizeMode(const QString &mode);
    static bool isMutation(const QString &tool);
    static bool isRoutine(const QString &tool);
    static bool supportsNativeStandingGrant(const QString &tool);
    static bool globMatch(const QString &glob, const QString &s);
    static bool ruleMatches(const PolicyRule &r, const CanonicalAction &a, qint64 nowMs);
    // E08.06: a subagent/worker's grant is the INTERSECTION of its parent's
    // grant and the task scope.
    static QHash<QString, QString> intersectGrants(const QHash<QString, QString> &parent,
                                                   const QStringList &taskScope);
    // "Never a broad shell allow": an allow rule for shell/exec with no
    // argument constraint is refused when loaded.
    static bool isBroadShellAllow(const PolicyRule &r);
    // E08.09: the ONE approval card every surface renders (desktop, Android,
    // phone widget): {title, why, what, target, detail{kind: command|diff|args,
    // text}, destinations[], risk, safer[], choices[once|task|standing|deny],
    // action_hash, policy_rev, rule_ids}.
    static QJsonObject approvalCard(const CanonicalAction &a, const Decision &d,
                                    const QString &risk = QString());
};

} // namespace jarvis
