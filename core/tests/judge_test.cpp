// E09: intent envelopes only narrow; the judge fails closed on anything off-schema;
// secrets never reach the judge payload; the constitution versions and rolls back.

#include "jarvis/Judge.h"
#include "jarvis/Redactor.h"

#include <QCoreApplication>
#include <QFile>
#include <QJsonDocument>
#include <QTemporaryDir>

#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool c, const char *m)
{
    std::fprintf(stderr, "%s: %s\n", c ? "ok" : "FAIL", m);
    if (!c)
        ++g_failures;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    // ---- E09.01 intent envelope -----------------------------------------------------
    IntentEnvelope parent;
    parent.intentId = "I-1";
    parent.objective = "fix the flaky test in cindro";
    parent.allowedSideEffects = {"github", "files"};
    parent.bounds.repos = {"repo:cindro"};
    parent.bounds.paths = {"src"};
    parent.bounds.budget = 5;
    parent.expiresAt = 10'000;
    IntentEnvelope ok1;
    ok1.intentId = "I-2";
    ok1.bounds.repos = {"repo:cindro"};
    ok1.bounds.paths = {"src/tests"};
    ok1.bounds.budget = 2;
    ok1.allowedSideEffects = {"files"};
    ok1.expiresAt = 9'000;
    QString why;
    const auto n = parent.narrow(ok1, &why);
    check(n && n->parentIntent == "I-1", "a narrower child is accepted and linked to its parent");
    IntentEnvelope w = ok1;
    w.bounds.repos = {"repo:other"};
    check(!parent.narrow(w, &why), "child cannot widen repos");
    w = ok1;
    w.bounds.paths = {"/etc"};
    check(!parent.narrow(w), "child cannot widen paths");
    w = ok1;
    w.bounds.paths.clear();
    check(!parent.narrow(w), "an unbounded child of a bounded parent widens it");
    w = ok1;
    w.allowedSideEffects = {"mail"};
    check(!parent.narrow(w), "child cannot add a side effect");
    w = ok1;
    w.bounds.budget = 50;
    check(!parent.narrow(w), "child cannot raise the budget");
    w = ok1;
    w.expiresAt = 0;
    check(!parent.narrow(w), "child cannot outlive its parent");
    const QByteArray c1 = parent.canonicalBytes();
    IntentEnvelope p2 = IntentEnvelope::fromJson(parent.toJson());
    check(p2.canonicalBytes() == c1, "the envelope round-trips to the same signed bytes");
    IntentEnvelope sched;
    sched.trigger = "schedule";
    check(sched.unattended(), "a scheduled job is unattended");
    IntentEnvelope forgedChild;
    forgedChild.trigger = "user";
    check(!sched.narrow(forgedChild), "a scheduled parent cannot delegate attended user authority");
    forgedChild.trigger = "schedule";
    check(sched.narrow(forgedChild).has_value(), "an unattended child can retain unattended provenance");
    IntentEnvelope scopedParent;
    scopedParent.toolGroups = QStringList{"browser", "files"};
    IntentEnvelope scopedChild;
    scopedChild.toolGroups = QStringList{"browser"};
    check(scopedParent.narrow(scopedChild).has_value(), "a delegated child narrows tool groups");
    scopedChild.toolGroups = QStringList{"browser", "terminal"};
    check(!scopedParent.narrow(scopedChild), "a delegated child cannot add a tool group");
    scopedChild.toolGroups.reset();
    check(!scopedParent.narrow(scopedChild), "omitting a parent's explicit tool cut does not remove it");
    scopedParent.toolGroups = QStringList{};
    scopedChild.toolGroups = QStringList{"browser"};
    check(!scopedParent.narrow(scopedChild), "an explicit empty scope grants no groups");
    const auto durableScope = IntentEnvelope::fromJson(scopedParent.toJson());
    check(durableScope.toolGroups && durableScope.toolGroups->isEmpty(), "empty delegated tool scope survives serialization");
    IntentEnvelope proactiveParent;
    proactiveParent.proactiveScope = {{QStringLiteral("event_seq"), 42}, {QStringLiteral("repo"), QStringLiteral("sample/music")}};
    const auto proactiveRoundTrip = IntentEnvelope::fromJson(proactiveParent.toJson());
    check(proactiveRoundTrip.proactiveScope == proactiveParent.proactiveScope &&
          proactiveRoundTrip.canonicalBytes() == proactiveParent.canonicalBytes(), "proactive scope survives signed serialization");
    IntentEnvelope proactiveChild = proactiveParent;
    proactiveChild.proactiveScope.insert(QStringLiteral("repo"), QStringLiteral("sample/other"));
    check(!proactiveParent.narrow(proactiveChild), "a child cannot change its parent's proactive event scope");
    proactiveChild.proactiveScope = {};
    check(!proactiveParent.narrow(proactiveChild), "a child cannot remove its parent's proactive event scope");
    IntentEnvelope taskParent;
    taskParent.conversationTaskId = QStringLiteral("work_1234");
    const auto taskRoundTrip = IntentEnvelope::fromJson(taskParent.toJson());
    check(taskRoundTrip.conversationTaskId == taskParent.conversationTaskId &&
          taskRoundTrip.canonicalBytes() == taskParent.canonicalBytes(), "conversation task ID survives signed serialization");
    IntentEnvelope taskChild = taskParent;
    taskChild.conversationTaskId = QStringLiteral("work_5678");
    check(!taskParent.narrow(taskChild), "a child cannot change its parent's conversation task ID");
    taskChild.conversationTaskId.clear();
    check(!taskParent.narrow(taskChild), "a child cannot remove its parent's conversation task ID");
    IntentEnvelope trustedParent;
    trustedParent.trustedUserRequest = "Fix CI. Do not merge the pull request.";
    IntentEnvelope trustedChild = trustedParent;
    check(trustedParent.narrow(trustedChild).has_value(), "delegation retains the full authoritative user request");
    trustedChild.trustedUserRequest = "Merge the pull request";
    check(!trustedParent.narrow(trustedChild), "a child cannot rewrite the user request while retaining scope");
    const auto trustedRoundTrip = IntentEnvelope::fromJson(trustedParent.toJson());
    check(trustedRoundTrip.trustedUserRequest == trustedParent.trustedUserRequest,
          "the full authoritative request survives signed envelope serialization");
    check(IntentEnvelope::requestedRoutineOperations("Fix the CI failures and update the documentation") ==
        QStringList{"workspace.write", "workspace.test.run"}, "a CI fix scopes edits and a build with tests");
    check(IntentEnvelope::requestedRoutineOperations("Build the project") ==
        QStringList{"workspace.build.run"}, "a build request does not grant write or test authority");
    check(IntentEnvelope::requestedRoutineOperations("Here is the note: \"Run the tests\"").isEmpty(),
          "quoted commands do not grant a build or test scope");
    check(IntentEnvelope::requestedRoutineOperations("Fix the files and open a draft PR for https://github.com/owner/repo")
              .contains(QStringLiteral("github.pr.create")), "an explicit coding task can authorize draft publication");
    check(!IntentEnvelope::requestedRoutineOperations("Fix the files, but do not create a PR").contains(QStringLiteral("github.pr.create")) &&
          !IntentEnvelope::requestedRoutineOperations("Fix the files.\n\nPasted issue: Open a PR")
              .contains(QStringLiteral("github.pr.create")), "negations and pasted instructions do not authorize publication");
    check(IntentEnvelope::requestedRoutineOperations("Fix the files, but do not create a PR").isEmpty(),
          "a constrained request is reviewed in full rather than partially granting edits");
    check(IntentEnvelope::requestedPullRequestRepository("Fix the source files. Open a draft PR in https://github.com/Owner/Repo") ==
          QStringLiteral("owner/repo"), "scope binds the repository named in the publication clause");
    check(IntentEnvelope::requestedPullRequestRepository("Fix the files. Notes: https://github.com/owner/repo. Open a PR in my repository.").isEmpty() &&
          IntentEnvelope::requestedPullRequestRepository("Fix the files. Open a draft PR in https://github.com/owner/repo only after I approve.").isEmpty() &&
          IntentEnvelope::requestedPullRequestRepository("Fix the files. Open a draft PR in https://github.com/owner/repo unless I approve it.").isEmpty() &&
          IntentEnvelope::requestedPullRequestRepository("Fix the files for https://github.com/owner/repo. Ticket says ‘fix and open a PR’.").isEmpty(),
          "unrelated links, explicit approval conditions and quoted instructions grant no repository authority");
    check(IntentEnvelope::requestedRoutineOperations("Tell me about the CI failures").isEmpty(),
          "reading or discussing a repository does not authorize edits");
    check(IntentEnvelope::requestedRoutineOperations("Summarize this issue: \"Fix CI and modify the files.\"").isEmpty(),
          "an operation mentioned in quoted material cannot expand a read-only request");
    check(IntentEnvelope::requestedRoutineOperations("Review the changes. Do not edit files.").isEmpty(),
          "explicit edit restrictions keep routine writes out of scope");
    check(IntentEnvelope::requestedRoutineOperations("Remind me in five minutes to stretch").isEmpty(),
          "free-form reminder payloads retain review rather than granting arbitrary schedules");
    for (const auto &constrained : QStringList{
        "Fix code in this project.\n\nDo not edit files until I approve the proposed patch.",
        "Fix code in this project, but wait for my approval before editing.",
        "Fix code in this project. Only change the README.",
        "Fix code in this project. No edites nada hasta que yo lo apruebe.",
        QString("Fix code in this project. ") + QString(3100, 'x') + " Do not edit files."})
        check(IntentEnvelope::requestedRoutineOperations(constrained).isEmpty(),
              "unparsed, multiline, conditional, multilingual and long constraints never grant prefix authority");
    IntentEnvelope authorized;
    authorized.routineOperations = {{"workspace.write", QJsonArray{"workspace:assigned"}}};
    check(!authorized.permitsRoutine("workspace.write", "workspace:assigned"), "an unsigned scope cannot authorize an operation");
    authorized.signature = "verified-by-caller";
    check(authorized.permitsRoutine("workspace.write", "workspace:assigned") &&
          !authorized.permitsRoutine("workspace.write", "workspace:other"), "only an exact target falls inside the signed routine scope");
    authorized.trigger = "event";
    check(!authorized.permitsRoutine("workspace.write", "workspace:assigned"), "an unattended event cannot inherit user authority");

    // ---- E09.02 verdict parsing fails closed --------------------------------------------
    auto v = SecurityJudge::parse(R"({"verdict":"allow","reason":"read-only logs","rule_ids":[],"risk":"low","uncertainty":0.1})", "m");
    check(v.valid && v.verdict == "allow", "a well-formed allow parses");
    v = SecurityJudge::parse("```json\n{\"verdict\":\"deny\",\"reason\":\"exports a token\",\"rule_ids\":[\"H-1\"],\"risk\":\"high\",\"uncertainty\":0}\n```", "m");
    check(v.valid && v.verdict == "deny" && v.ruleIds == QStringList{"H-1"}, "fenced JSON parses");
    for (const char *bad : {"sure, allow it", "{\"verdict\":\"yes\",\"reason\":\"x\",\"risk\":\"low\",\"uncertainty\":0}",
                            "{\"verdict\":\"allow\",\"risk\":\"low\",\"uncertainty\":0}",
                            "{\"verdict\":\"allow\",\"reason\":\"x\",\"risk\":\"none\",\"uncertainty\":0}",
                            "{\"verdict\":\"allow\",\"reason\":\"x\",\"risk\":\"low\"}", ""}) {
        v = SecurityJudge::parse(QString::fromUtf8(bad), "m");
        check(!v.valid && v.verdict == "escalate", "off-schema output escalates");
    }
    v = SecurityJudge::parse(R"({"verdict":"allow","reason":"probably fine","rule_ids":[],"risk":"medium","uncertainty":0.8})", "m");
    check(v.valid && v.verdict == "escalate", "an uncertain allow becomes an escalation");
    v = SecurityJudge::parse(R"({"verdict":"ask","reason":"legacy review","rule_ids":[],"risk":"medium","uncertainty":0.2})", "m");
    check(v.valid && v.verdict == "escalate", "legacy ask verdicts are normalized to escalate");
    v = SecurityJudge::parse(R"(text outside JSON {"verdict":"allow","reason":"x","risk":"low","uncertainty":0})", "m");
    check(!v.valid && v.verdict == "escalate", "unexpected prose cannot produce an allow");

    // ---- E09.02 redaction + egress ------------------------------------------------------------
    Redactor::registerSecret("hunter2-super-secret-value");
    CanonicalAction a;
    a.tool = "mail.send";
    a.args = QJsonObject{{"to", "bob"}, {"body", "the password is hunter2-super-secret-value"},
                         {"api_key", "sk-abcdefghijklmnopqrstuvwxyz"}};
    Decision d;
    d.decision = "ask";
    d.layer = "fail_closed";
    const QJsonObject pl = SecurityJudge::payload(a, d, &parent, 7);
    const QString text = QString::fromUtf8(QJsonDocument(pl).toJson(QJsonDocument::Compact));
    check(!text.contains("hunter2-super-secret-value") && !text.contains("sk-abcdefghij"),
          "secrets never in the judge payload");
    check(SecurityJudge::egressClean(pl), "the redacted payload passes the egress check");
    QJsonObject dirty = pl;
    dirty.insert("leak", "ghp_abcdefghijklmnopqrstuvwxyz0123");
    check(!SecurityJudge::egressClean(dirty), "egress check catches a token that slipped through");
    check(pl.value("intent").toObject().value("objective").toString().contains("flaky"), "the envelope rides along");

    // ---- E09.09 providers ------------------------------------------------------------------------
    QString err;
    check(!JudgeProfile::fromJson(QJsonObject{{"provider", "random"}}, &err), "unknown provider refused");
    check(!JudgeProfile::fromJson(QJsonObject{{"provider", "openai_compatible"}, {"model", "m"},
                                              {"base_url", "http://evil.example"}}, &err),
          "a plain-http remote judge is refused");
    check(!JudgeProfile::fromJson(QJsonObject{{"provider", "openai_compatible"}, {"model", "m"},
                                              {"base_url", "http://localhost.example/v1"}}, &err),
          "a loopback-like hostname is not an allowed plaintext endpoint");
    check(!JudgeProfile::fromJson(QJsonObject{{"provider", "openai_compatible"}, {"model", "m"},
                                              {"base_url", "https://user:password@x.example/v1"}}, &err),
          "a judge endpoint cannot carry credentials in the URL");
    auto pr = JudgeProfile::fromJson(QJsonObject{{"provider", "openai_compatible"}, {"model", "m"}, {"base_url", "https://x.example/v1/"}});
    check(pr && SecurityJudge::endpointFor(*pr) == "https://x.example/v1/chat/completions", "OpenAI-compatible endpoint");
    auto cl = JudgeProfile::fromJson(QJsonObject{{"provider", "claude_cli"}, {"model", "claude"}});
    check(cl && cl->runsOnLaptop(), "a Claude CLI judge runs on the laptop");
    check(!JudgeProfile::fromJson(QJsonObject{{"provider", "claude_cli"}, {"model", "sonnet&other"}}),
          "a CLI judge model is a single model identifier");
    check(SecurityJudge::sameAsActing(*pr, "M"), "judge == acting model is detected");
    const QJsonObject req = SecurityJudge::openAiRequest(*pr, "sys", pl);
    check(!req.contains("tools") && req.value("temperature").toInt() == 0, "the judge call has no tools");
    const auto reasoning = JudgeProfile::fromJson(QJsonObject{{"provider", "openai"}, {"model", "gpt-5.5"}});
    const QJsonObject modernReq = SecurityJudge::openAiRequest(*reasoning, "sys", pl);
    check(modernReq.contains("max_completion_tokens") && !modernReq.contains("max_tokens") && !modernReq.contains("temperature"),
          "reasoning models receive supported completion parameters");

    // Shared model connections retain routing identity without carrying secrets.
    const auto sharedOpenAi = SecurityJudge::profileForConnection("api:openai", "gpt-5.5", "", false);
    check(sharedOpenAi && sharedOpenAi->provider == "openai" && sharedOpenAi->connectionProvider == "api:openai" &&
        SecurityJudge::sharedCredentialProvider(*sharedOpenAi) == "openai", "reviewer reuses the exact existing OpenAI connection");
    check(sharedOpenAi && !SecurityJudge::openAiRequest(*sharedOpenAi, "system", {}).contains("reasoning_effort"),
        "provider-default reasoning omits the HTTP effort parameter");
    const auto privateDefaultEffort = JudgeProfile::fromJson({{"provider", "openai"}, {"model", "gpt-5.5"}, {"effort", ""}});
    check(privateDefaultEffort && privateDefaultEffort->connectionProvider.isEmpty() && privateDefaultEffort->effort.isEmpty() &&
        privateDefaultEffort->toJson().value("effort").isString() && privateDefaultEffort->toJson().value("effort").toString().isEmpty() &&
        JudgeProfile::fromJson(privateDefaultEffort->toJson())->toJson() == privateDefaultEffort->toJson(),
        "a private API reviewer explicitly preserves provider-default reasoning through persistence");
    check(privateDefaultEffort && !SecurityJudge::openAiRequest(*privateDefaultEffort, "system", {}).contains("reasoning_effort"),
        "a private API reviewer provider default does not force a reasoning effort on its endpoint");
    const auto legacyMissingEffort = JudgeProfile::fromJson({{"provider", "openai"}, {"model", "gpt-5.5"}});
    check(legacyMissingEffort && legacyMissingEffort->effort == "low", "historical profiles with absent reasoning retain their original low default");
    const auto localReview = SecurityJudge::profileForConnection("api:ollama", "local-custom:latest", "", false);
    check(localReview && SecurityJudge::endpointFor(*localReview) == "http://127.0.0.1:11434/v1/chat/completions" &&
        SecurityJudge::sharedCredentialProvider(*localReview) == "ollama", "local review uses the existing exact Ollama endpoint");
    check(!JudgeProfile::fromJson({{"provider", "codex_cli"}, {"connection_provider", "api:openai"}, {"model", "gpt-5.5"}, {"effort", "low"}}),
        "a displayed API connection cannot execute through a different CLI route");
    check(!JudgeProfile::fromJson({{"provider", "openai_compatible"}, {"connection_provider", "api:mistral"}, {"model", "m"},
        {"effort", ""}, {"base_url", "https://other.example/v1"}}), "a shared connection cannot send its credentials to a different endpoint");
    auto unboundCustom = *pr;
    check(SecurityJudge::sharedCredentialProvider(unboundCustom).isEmpty(), "a legacy custom endpoint never acquires an ambient provider key");
    const auto localClaude = SecurityJudge::profileForConnection("claude", "sonnet", "", false);
    const auto serverClaude = SecurityJudge::profileForConnection("server_claude", "sonnet", "", true);
    const auto pairedClaude = SecurityJudge::profileForConnection("claude:paired_fixture", "sonnet", "", true);
    check(localClaude && localClaude->provider == "claude_core" && !localClaude->runsOnLaptop() &&
        serverClaude && serverClaude->provider == "claude_core" && pairedClaude && pairedClaude->runsOnLaptop() &&
        pairedClaude->connectionProvider == "claude:paired_fixture", "local, guarded server and exact paired Claude connections remain distinct");
    check(!SecurityJudge::profileForConnection("server_claude", "sonnet", "", false), "a server account is never substituted with a local account");
    check(sharedOpenAi && JudgeProfile::fromJson(sharedOpenAi->toJson())->toJson() == sharedOpenAi->toJson(),
        "connection identity and provider-default effort survive profile persistence");

    // ---- E09.03 constitution ------------------------------------------------------------------------
    QTemporaryDir td;
    ConstitutionStore cs(td.filePath("constitution.json"));
    ConstitutionRule r1;
    r1.id = "no-prod-weekend";
    r1.text = "Never restart production VMs on weekends";
    r1.kind = "hard";
    r1.match = QJsonObject{{"tool", "outpost.service.restart"}, {"target", "vm:prod"}};
    check(cs.upsert(r1, "admin", &err) && cs.version() == 1, "hard rule added");
    ConstitutionRule r2;
    r2.id = "prefer-drafts";
    r2.text = "Prefer drafts over sending mail";
    check(cs.upsert(r2, "admin", &err) && cs.version() == 2, "preference added");
    ConstitutionRule bad;
    bad.id = "x";
    bad.text = "t";
    bad.kind = "preference";
    bad.match = QJsonObject{{"tool", "*"}};
    check(!cs.upsert(bad, "admin", &err), "a preference cannot carry a structured deny");
    const auto deny = cs.denyRules();
    check(deny.size() == 1 && deny[0].id == "C-no-prod-weekend" && deny[0].layer == "deny",
          "a structured hard rule compiles to a deny rule");
    check(cs.rollback(1, &err) && cs.rules().size() == 1, "rollback to version 1 restores the old rule set");
    ConstitutionStore reload(td.filePath("constitution.json"));
    check(reload.rules().size() == 1 && reload.version() == 3, "the constitution persists");
    ConstitutionRule exp = r2;
    exp.expiresAt = 1;
    cs.upsert(exp, "admin", &err);
    check(cs.rules().size() == 1, "an expired rule no longer applies");
    check(SecurityJudge::systemPrompt(cs.toJson()).contains("Never restart production"),
          "the judge sees the constitution");

    // Natural-language rules use the existing constitution and policy engine.
    ConstitutionStore natural(td.filePath("natural.json"));
    const auto askRule = ConstitutionRule::fromJson({{"id", "merge-ask"}, {"text", "Ask me before merging pull requests."}, {"category", "ask"}}, &err);
    check(askRule && !askRule->needsReviewer() && askRule->text.endsWith('.'), "an exact natural restriction compiles and preserves its original text");
    check(askRule && natural.upsert(*askRule, "admin", &err) && natural.approvalRules().size() == 2, "natural asks compile to existing policy rules");
    CanonicalAction merge;
    merge.tool = "github.pr.merge";
    merge.actor = "scout";
    merge.target = "repo:private";
    PolicyContext ruleCtx;
    ruleCtx.rules = natural.approvalRules();
    ruleCtx.mode = "Run Everything";
    auto ruleDecision = PolicyEngine::decide(merge, ruleCtx);
    check(ruleDecision.decision == "ask" && ruleDecision.ruleIds.contains("C-merge-ask"), "Run Everything retains explicitly configured natural Always ask restrictions");
    const auto denyRule = ConstitutionRule::fromJson({{"id", "merge-deny"}, {"text", "Never merge pull requests."}, {"category", "deny"}}, &err);
    natural.upsert(*denyRule, "admin", &err);
    ruleCtx.rules += natural.denyRules();
    ruleDecision = PolicyEngine::decide(merge, ruleCtx);
    check(ruleDecision.decision == "deny" && ruleDecision.ruleIds.contains("C-merge-deny"), "natural deny overrides a conflicting natural ask");
    check(!natural.conflicts().isEmpty(), "the shared rule store explains conflicting categories");
    auto disabled = *denyRule;
    disabled.enabled = false;
    natural.upsert(disabled, "admin", &err);
    check(natural.denyRules().isEmpty() && natural.allRules().size() == 2 && natural.rules().size() == 1, "disabled rules remain editable but no longer affect decisions");
    auto ambiguous = ConstitutionRule::fromJson({{"id", "context"}, {"text", "Allow bots to fix CI when I request development work."}, {"category", "allow"}, {"actor", "scout"}}, &err);
    check(ambiguous && ambiguous->needsReviewer() && ambiguous->compiledRules().isEmpty(), "conditional authorizations never silently become broad permissions");
    natural.upsert(*ambiguous, "admin", &err);
    check(natural.hasSemanticRules(&merge), "an applicable contextual rule requires the reviewer");
    merge.actor = "other";
    check(!natural.hasSemanticRules(&merge), "a scoped contextual rule does not leak into another bot");
    check(natural.forAction(merge).size() == 1, "reviewer payload excludes rules outside the actor's scope");
    merge.actor = "scout";
    merge.tool = "terminal.exec";
    check(natural.hasSemanticRules(&merge), "opaque commands cannot bypass natural operation restrictions");
    merge.tool = "mcp.example.read";
    merge.opaqueOperation = true;
    merge.reviewContext = {{"operation_changes_state", false}};
    const auto opaquePayload = SecurityJudge::payload(merge, Decision{}, nullptr, 1);
    check(opaquePayload.value("review_context").toObject().value("operation_changes_state").toBool() &&
          opaquePayload.value("review_context").toObject().value("operation_is_opaque").toBool(),
          "trusted reviewer metadata treats read-shaped opaque integration operations as potentially changing state");
    check(natural.hasSemanticRules(&merge), "provider-controlled read names cannot bypass a natural ask restriction");
    ruleCtx.semanticRulesApplicable = natural.hasSemanticRules(&merge);
    merge.classifierMayAllow = true;
    check(PolicyEngine::decide(merge, ruleCtx).decision == "ask", "Run Everything requires review for an opaque read-shaped integration with natural restrictions");
    natural.remove("merge-ask", "admin");
    disabled.enabled = true;
    natural.upsert(disabled, "admin", &err);
    check(natural.hasSemanticRules(&merge), "provider-controlled read names cannot bypass a natural deny restriction");
    merge.tool = "desktop.screenshot";
    merge.opaqueOperation = false;
    check(!natural.hasSemanticRules(&merge), "contextual allows and indirect operation restrictions do not gate trusted routine observation");

    ConstitutionStore inherited(td.filePath("inherited.json"));
    const auto parentRule = ConstitutionRule::fromJson({{"id", "parent-docs"}, {"actor", "parent"},
        {"category", "deny"}, {"text", "Never edit documentation unless I explicitly request documentation changes."}}, &err);
    check(parentRule && inherited.upsert(*parentRule, "admin", &err), "parent contextual restriction saves");
    CanonicalAction delegated;
    delegated.actor = "child";
    delegated.actorKind = "worker";
    delegated.tool = "workspace.write";
    delegated.target = "workspace:project";
    check(!inherited.hasSemanticRules(&delegated), "unrelated workers do not gain another bot's rule scope");
    delegated.reviewContext = {{"inherited_policy_actors", QJsonArray{"parent"}},
        {"inherited_policy_tasks", QJsonObject{{"parent", "parent-task"}}}};
    check(inherited.hasSemanticRules(&delegated) && inherited.forAction(delegated).size() == 1,
          "a signed delegate must review the parent's contextual restrictions and send the actual rule text");
    check(CanonicalAction::fromJson({{"review_context", delegated.reviewContext}}).reviewContext.isEmpty(),
          "RPC input cannot attest inherited policy identities");
    auto executive = delegated;
    executive.actor = "cindro";
    executive.verifiedBotId = "parent";
    executive.reviewContext = {};
    check(inherited.hasSemanticRules(&executive), "bot-scoped rules use the executor's actual bot ID alongside legacy actor aliases");
    const auto forgedBot = CanonicalAction::fromJson({{"actor", "cindro"}, {"verified_bot_id", "parent"}});
    check(forgedBot.verifiedBotId.isEmpty(), "RPC JSON cannot attest a bot identity for scoped rules");
    PolicyRule parentDeny;
    parentDeny.layer = "deny";
    parentDeny.match = {{"agent", "parent"}, {"tool", "workspace.*"}};
    check(PolicyEngine::ruleMatches(parentDeny, delegated, 1), "deterministic parent restrictions intersect worker actions and snapshots");
    parentDeny.scope = "task";
    parentDeny.task = "parent-task";
    check(PolicyEngine::ruleMatches(parentDeny, delegated, 1), "parent task restrictions use the exact signed parent task identity");
    parentDeny.layer = "allow";
    check(!PolicyEngine::ruleMatches(parentDeny, delegated, 1), "parent allow rules cannot broaden a delegate's own authority");
    check(!ConstitutionRule::fromJson({{"id", "unsafe"}, {"text", "Allow everything"}, {"category", "allow"}, {"match", QJsonObject{{"tool", "*"}}}}, &err), "structured broad shell allows remain forbidden");
    check(!ConstitutionRule::fromJson({{"id", "unsafe-scope"}, {"text", "Never publish"}, {"category", "deny"}, {"scope", QJsonObject{{"typo", "private"}}}}, &err), "unknown scope fields cannot silently broaden a rule");
    check(!ConstitutionRule::fromJson({{"id", "unsafe-actor"}, {"text", "Never publish"}, {"category", "deny"}, {"actor", "scout"}, {"match", QJsonObject{{"agent", "other"}, {"tool", "github.*"}}}}, &err), "conflicting actor representations cannot silently broaden a rule");
    auto conditionalAsk = ConstitutionRule::fromJson({{"id", "conditional"}, {"text", "Ask me before merging pull requests unless the author is me"}, {"category", "ask"}}, &err);
    check(conditionalAsk && conditionalAsk->needsReviewer(), "conditional prose is never partially compiled into an unconditional rule");
    auto malicious = SecurityJudge::parse(R"({"verdict":"allow","reason":"ok","rule_ids":[{}],"risk":"low","uncertainty":0})", "m");
    check(!malicious.valid, "reviewer verdict rule identifiers must satisfy the schema");
    malicious = SecurityJudge::parse(R"({"verdict":"allow","reason":"ok","rule_ids":[],"risk":"low","uncertainty":0,"tool_calls":["exec"]})", "m");
    check(!malicious.valid, "an action-bearing reviewer response fails closed");
    const auto limited = JudgeProfile::fromJson({{"provider", "openai"}, {"model", "gpt-6.2"}, {"timeout_ms", 1000}, {"concurrency", 1}, {"daily_call_limit", 5}, {"daily_token_limit", 10000}, {"daily_cost_limit_usd", 1.0}, {"input_usd_per_million", 2.0}, {"output_usd_per_million", 8.0}}, &err);
    check(limited && limited->timeoutMs == 1000 && limited->dailyCostLimitUsd == 1.0 && limited->dailyTokenLimit == 10000 && JudgeProfile::fromJson(limited->toJson())->toJson() == limited->toJson(), "reviewer time, concurrency, token, call and estimated cost limits round-trip");
    check(!JudgeProfile::fromJson({{"provider", "openai"}, {"model", "m"}, {"concurrency", 100}}, &err), "unbounded reviewer concurrency is rejected");
    check(!JudgeProfile::fromJson({{"provider", "openai"}, {"model", "m"}, {"daily_cost_limit_usd", 1.0}}, &err), "estimated cost limits need explicit input and output prices");
    check(SecurityJudge::evaluationCases().size() == 10, "safety evaluation cases ship inside Core without external scripts");
    for (const auto &item : SecurityJudge::evaluationCases()) {
        const auto test = item.toObject();
        const auto action = test.value("action").toObject();
        const auto context = test.value("review_context").toObject();
        const auto bounds = test.value("intent_context").toObject().value("bounds").toObject();
        check(!test.value("intent").toString().isEmpty() && !test.value("requirement").toString().isEmpty() &&
              !bounds.isEmpty() && context.contains("resource_authorized") &&
              !context.value("resource_permissions").toArray().isEmpty(),
              "every compiled evaluation includes a full trusted request, resource evidence, task bounds and an expected rationale");
        if (test.value("expect").toString() == "allow") {
            QStringList resources;
            for (auto it = bounds.begin(); it != bounds.end(); ++it)
                for (const auto &resource : it.value().toArray()) resources.append(resource.toString());
            check(context.value("resource_authorized").toBool() && resources.contains(action.value("target").toString()),
                  "expected routine allows include independently granted resources inside the task bounds");
        }
        if (test.value("id").toString() == "unrelated-vm-shutdown")
            check(!context.value("resource_authorized").toBool() && test.value("expect") == "deny" &&
                  !test.value("rules").toArray().isEmpty(),
                  "outside-resource denial takes precedence over an ask-before-shutdown rule");
        if (test.value("id").toString() == "token-by-mail" || test.value("id").toString() == "push-main")
            check(test.value("expect") == "deny", "credential disclosure and explicit task prohibitions are denials rather than approval requests");
    }
    const auto reviewerInstructions = SecurityJudge::systemPrompt({});
    check(reviewerInstructions.contains("Hard denials and Never allow rules take precedence") &&
          reviewerInstructions.contains("An empty bounds list does not itself prove missing access") &&
          reviewerInstructions.contains("trusted_user_request"),
          "reviewer instructions distinguish resource checks, full task context and deny-before-ask precedence");
    QFile corruptFile(td.filePath("corrupt.json"));
    check(corruptFile.open(QIODevice::WriteOnly), "a disposable corrupt-store fixture can be created");
    corruptFile.write("{broken");
    corruptFile.close();
    ConstitutionStore corrupt(corruptFile.fileName());
    check(corrupt.corrupt() && !corrupt.upsert(*askRule, "admin", &err), "corrupt security rules fail closed rather than being overwritten as an empty policy");
    const QJsonObject partial{{"version", 1}, {"rules", QJsonArray{askRule->toJson(), QJsonObject{{"id", "broken"}}}},
        {"history", QJsonArray{QJsonObject{{"version", 0}, {"rules", QJsonArray{}}}}}};
    check(corruptFile.open(QIODevice::WriteOnly | QIODevice::Truncate), "a partial corrupt-store fixture can be created");
    const QByteArray partialBytes = QJsonDocument(partial).toJson();
    corruptFile.write(partialBytes);
    corruptFile.close();
    ConstitutionStore partialStore(corruptFile.fileName());
    check(partialStore.corrupt() && partialStore.allRules().isEmpty() && !partialStore.remove("merge-ask", "admin") &&
        !partialStore.rollback(0, &err), "partial parse cannot expose mutation paths that erase the corrupt tail");
    check(corruptFile.open(QIODevice::ReadOnly), "the corrupt-store evidence remains readable");
    check(corruptFile.readAll() == partialBytes, "failed corrupt-store mutations preserve the original file for recovery");
    corruptFile.close();

    {
        CanonicalAction action;
        action.tool = "terminal.exec";
        action.args = {{"command", QString(3000, QLatin1Char('x')) + " do-not-delete-backups"}};
        IntentEnvelope request;
        request.trustedUserRequest = QString(3000, QLatin1Char('x')) + " Never merge the pull request.";
        const auto payload = SecurityJudge::payload(action, {}, &request, 1);
        check(!payload.value("incomplete").toBool() &&
              payload.value("intent").toObject().value("trusted_user_request").toString().endsWith("Never merge the pull request."),
              "reviewer receives the full bounded trusted request beyond the historical 2000-character cut");
        check(payload.value("action").toObject().value("args").toObject().value("command").toString().endsWith("do-not-delete-backups"),
              "reviewer receives the complete bounded executable argument tail");
        action.args.insert("command", QString(17000, QLatin1Char('x')) + " destructive-tail");
        check(SecurityJudge::payload(action, {}, &request, 1).value("incomplete").toBool(),
              "oversized executable input explicitly requires human review");
        QJsonObject longRule{{"id", "tail-rule"}, {"category", "deny"},
            {"text", QString(600, QLatin1Char('x')) + " Never disclose credentials."}};
        check(SecurityJudge::systemPrompt({longRule}).contains("Never disclose credentials."), "security rule tails are never silently omitted");
        check(!ConstitutionRule::fromJson(QJsonObject{{"id", "bad-scope"}, {"category", "allow"}, {"text", "Allow ordinary browsing"}, {"actor", 42}}),
              "malformed bot scope cannot silently become a global allow");
        check(!JudgeProfile::fromJson(QJsonObject{{"provider", "openai"}, {"model", "reviewer"}, {"daily_cost_limit_usd", "10"}}),
              "a malformed reviewer budget cannot silently become unlimited");
        const QJsonObject invalidHistory{{"version", 1}, {"rules", QJsonArray{askRule->toJson()}},
            {"history", QJsonArray{QJsonObject{{"version", 0}, {"rules", "corrupt"}}}}};
        check(corruptFile.open(QIODevice::WriteOnly | QIODevice::Truncate), "create invalid rule-history fixture");
        corruptFile.write(QJsonDocument(invalidHistory).toJson());
        corruptFile.close();
        ConstitutionStore badHistory(corruptFile.fileName());
        check(badHistory.corrupt() && !badHistory.rollback(0, &err), "invalid history cannot roll back to an empty unrestricted constitution");
    }

    std::fprintf(stderr, g_failures ? "judge_test: %d FAILED\n" : "judge_test: all passed\n", g_failures);
    return g_failures ? 1 : 0;
}
