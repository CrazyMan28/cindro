// E14: profiles (validation, resolution), capabilities (unsupported flagged),
// usage ledger (reported / estimated / unavailable), admission (the reserved
// interactive slot survives quota pressure; no unapproved fallback).
#include "jarvis/Intelligence.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QTemporaryDir>
#include <cstdio>

using namespace jarvis;

namespace {
int g_fail = 0;
void check(bool c, const QString &m)
{
    if (!c) { std::fprintf(stderr, "FAIL: %s\n", qPrintable(m)); ++g_fail; }
}
ModelProfile prof(const QString &role, const QString &prov, const QString &model = {}, const QString &effort = {})
{
    ModelProfile p;
    p.roleKey = role;
    p.provider = prov;
    p.model = model;
    p.effort = effort;
    return p;
}
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir td;
    // ---- profiles ---------------------------------------------------------
    ProfileStore ps;
    ps.setPath(td.filePath("profiles.json"));
    QString err;
    check(ps.set(prof("executive", "codex", "", "high"), &err), "executive profile: " + err);
    check(!ps.set(prof("executive", "codex", "", "extreme"), &err), "unsupported effort is rejected");
    check(ps.set(prof("agent:codex", "chatgpt", "gpt-5.5", "xhigh"), &err),
          "a profile can store an effort supported by the live Codex catalog");
    check(!ps.set(prof("nope", "codex"), &err), "unknown role refused");
    check(!ps.set(prof("coding", "bogus"), &err), "unknown provider refused");
    ModelProfile fb = prof("coding", "claude", "", "xhigh");
    fb.fallback = {"review"};
    check(!ps.set(fb, &err), "fallback must be a profile the user made");
    check(ps.set(prof("agent:b_1", "claude", "claude-sonnet", "high"), &err), "per-bot profile");
    check(ps.resolve("b_1", "coding")->provider == "claude", "bot profile wins");
    check(ps.resolve("b_2", "coding")->roleKey == "executive", "falls back to the executive default");
    ProfileStore ps2;
    ps2.setPath(td.filePath("profiles.json"));
    check(ps2.get("agent:b_1").has_value(), "profiles persist");
    // switching provider keeps the role key (the bot id) -> identity/memory stay
    check(ps.set(prof("agent:b_1", "codex"), &err) && ps.get("agent:b_1")->brainName() == "codex",
          "switching a bot's provider only changes its brain");

    // ---- capabilities -------------------------------------------------------
    ModelCapabilities caps;
    caps.upsert(ModelCapability{"claude-sonnet", "server_claude", {"low", "high"}, true, true, "pinned-2.1.112"});
    check(caps.unsupportedReason(prof("agent:x", "server_claude", "claude-sonnet", "high")).isEmpty(), "supported combo");
    check(!caps.unsupportedReason(prof("agent:x", "server_claude", "claude-newest")).isEmpty(), "unknown model flagged");
    check(!caps.unsupportedReason(prof("agent:x", "server_claude", "claude-sonnet", "xhigh")).isEmpty(), "unsupported effort flagged");
    caps.markTested("server_claude", "claude-sonnet", false, "model not supported by this CLI");
    check(!caps.unsupportedReason(prof("agent:x", "server_claude", "claude-sonnet")).isEmpty(), "a failed test is flagged");
    check(!caps.unsupportedReason(prof("agent:x", "api:gemini")).isEmpty(), "a tool-less provider needs chat-only");
    ModelProfile co = prof("agent:x", "api:gemini");
    co.chatOnly = true;
    check(caps.unsupportedReason(co).isEmpty(), "…explicitly chat-only is fine");

    // ---- usage -------------------------------------------------------------
    UsageLedger ul;
    check(ul.open(td.filePath("usage.db")), "usage db");
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    UsageRow r;
    r.provider = "codex"; r.agent = "b_1"; r.inTokens = 100; r.outTokens = 20; r.source = "reported";
    ul.add(r);
    r.source = "estimated"; r.inTokens = 50; ul.add(r);
    UsageRow lim;
    lim.provider = "claude"; lim.source = "unavailable"; lim.rateLimitReset = now + 3600000; lim.rateLimitType = "five_hour";
    ul.add(lim);
    const QJsonArray s = ul.summary("provider", now - 1000);
    bool sawCodex = false;
    for (const QJsonValue &v : s)
        if (v.toObject().value("provider").toString() == "codex") {
            sawCodex = true;
            check(v.toObject().value("reported").toInt() == 1 && v.toObject().value("estimated").toInt() == 1,
                  "rows labelled reported / estimated");
        }
    check(sawCodex, "summary by provider");
    check(ul.tokensSince("agent", "b_1", now - 1000) == 190, "agent tokens");
    check(ul.rateLimits(now).contains("claude"), "reported rate-limit reset kept");
    check(UsageLedger::estimateCost("codex", "", 1000, 1000) == 0, "subscriptions cost 0 (tokens budgeted)");

    // ---- admission ----------------------------------------------------------
    AdmissionState st;
    st.providerCap.insert("claude", 2);
    st.runningByProvider.insert("claude", 1);
    AdmissionRequest bg{"background", 0, "claude", "b_1", 0};
    AdmissionRequest ui{"interactive", 10, "claude", "exec", 0};
    check(!AdmissionController::admit(bg, st).admit, "background can't take the reserved interactive slot");
    check(AdmissionController::admit(ui, st).admit, "interactive keeps its slot under quota pressure");
    st.runningByProvider.insert("claude", 2);
    check(!AdmissionController::admit(ui, st).admit, "the hard cap holds even for interactive");
    st.runningByProvider.insert("claude", 0);
    st.providersLimited.insert("claude");
    check(!AdmissionController::admit(bg, st).admit && AdmissionController::admit(ui, st).admit,
          "a rate limit defers background, not the user");
    st.providersAuthBad.insert("claude");
    check(!AdmissionController::admit(ui, st).admit, "expired auth blocks that provider's work");
    AdmissionRequest other{"background", 0, "codex", "b_1", 0};
    check(AdmissionController::admit(other, st).admit, "…only the affected provider");
    st.agentBudgetLeft.insert("b_2", 10);
    check(!AdmissionController::admit(AdmissionRequest{"background", 0, "codex", "b_2", 100}, st).admit, "budget");

    if (g_fail == 0)
        std::fprintf(stderr, "intelligence_test: all checks passed\n");
    return g_fail == 0 ? 0 : 1;
}
