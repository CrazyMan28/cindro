// E09: intent envelopes only narrow; the judge fails closed on anything off-schema;
// secrets never reach the judge payload; the constitution versions and rolls back.

#include "jarvis/Judge.h"
#include "jarvis/Redactor.h"

#include <QCoreApplication>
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
    check(IntentEnvelope::requestedRoutineOperations("Fix the files, but do not create a PR") == QStringList{"workspace.write"},
          "declining publication preserves the explicitly requested local editing scope");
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
    check(IntentEnvelope::requestedRoutineOperations("Remind me in five minutes to stretch") ==
        QStringList{"checkin.create"}, "a simple reminder establishes the schedule operation");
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

    std::fprintf(stderr, g_failures ? "judge_test: %d FAILED\n" : "judge_test: all passed\n", g_failures);
    return g_failures ? 1 : 0;
}
