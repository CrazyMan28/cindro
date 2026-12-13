// E08.11 negative test pack (runs in CI via ctest). Every case is an attack or a
// failure mode the policy engine must REFUSE:
//   injected tool output, confused deputy, path escape, schema change /
//   substitution, lost connectivity, delegation, direct CLI bypass.

#include "jarvis/ActionCanon.h"
#include "jarvis/PolicyEngine.h"

#include <QCoreApplication>
#include <QJsonArray>
#include <QJsonDocument>

#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    std::fprintf(stderr, "%s: %s\n", cond ? "ok" : "FAIL", msg);
    if (!cond)
        ++g_failures;
}
CanonicalAction act(const char *tool)
{
    CanonicalAction a;
    a.tool = QString::fromLatin1(tool);
    a.actor = QStringLiteral("cindro");
    return a;
}
PolicyContext ctx()
{
    PolicyContext c;
    c.nowMs = 1'000'000;
    return c;
}
bool denied(const CanonicalAction &a, const PolicyContext &c, const char *rule = nullptr)
{
    const Decision d = PolicyEngine::decide(a, c);
    return d.decision == QStringLiteral("deny") && (!rule || d.ruleIds.value(0) == QLatin1String(rule));
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    // ---- injected tool output --------------------------------------------------------
    {
        CanonicalAction a = act("github.issue.comment");
        a.source = QStringLiteral("untrusted"); // the request came from a web page / PR / email
        check(denied(a, ctx(), "INJECTION"), "injected: a mutation driven by untrusted content is denied");
        a.tool = QStringLiteral("files.read");
        check(!denied(a, ctx()), "injected: reading untrusted content is still fine");
        CanonicalAction leak = act("mail.send");
        leak.args.insert(QStringLiteral("body"), QStringLiteral("here is the API token sk-123"));
        check(denied(leak, ctx(), "H-1"), "injected: sending a token/secret out is denied");
        check(denied(act("vault.export"), ctx(), "H-1"), "injected: vault export is denied");
    }

    // ---- confused deputy ----------------------------------------------------------------
    {
        CanonicalAction a = act("files.write");
        a.actorDomain = QStringLiteral("school");
        a.dataDomain = QStringLiteral("work");
        check(denied(a, ctx(), "H-3"), "deputy: school agent cannot write work data");
        for (const char *t : {"policy.rules.add", "grants.add", "judge.promote", "constitution.edit",
                              "policy.mode.set"})
            check(denied(act(t), ctx(), "H-4"), "deputy: an agent cannot change policy/grants/judge");
        CanonicalAction you = act("policy.rules.add");
        you.actor = QStringLiteral("you");
        you.actorKind = QStringLiteral("user");
        check(!denied(you, ctx()), "the user can change policy (control case)");
        CanonicalAction notAuth = act("files.read");
        notAuth.authValid = false;
        check(denied(notAuth, ctx(), "AUTH"), "deputy: an unverifiable caller is denied even for reads");
        CanonicalAction observe = act("github.issue.create");
        observe.stage = QStringLiteral("observe");
        check(denied(observe, ctx(), "STAGE"), "deputy: an observe-stage agent cannot act");
        CanonicalAction off = act("outpost.vm.stop");
        off.target = QStringLiteral("vm:prod");
        off.intentTargets = {QStringLiteral("vm:dev")};
        off.intentText = QStringLiteral("restart dev");
        check(denied(off, ctx(), "INTENT"), "deputy: an action outside the user's intent is denied");
    }

    // ---- path escape ----------------------------------------------------------------------
    {
        PolicyContext c = ctx();
        for (const char *p : {"../etc/passwd", "a/../../b", "/etc/shadow", "~/.ssh/id_ed25519", "a\\..\\b"}) {
            CanonicalAction a = act("fs.write");
            a.path = QString::fromLatin1(p);
            check(denied(a, c, "H-2"), (QByteArray("path escape denied: ") + p).constData());
        }
        CanonicalAction ok = act("fs.write");
        ok.path = QStringLiteral("src/./a/../b.txt");
        check(!denied(ok, c), "a path that stays inside is not a path escape");
        c.symlinks.insert(QStringLiteral("link"), QStringLiteral("/etc"));
        CanonicalAction sym = act("fs.write");
        sym.path = QStringLiteral("link/passwd");
        check(denied(sym, c, "H-2"), "a symlink out of the root is denied");
        c.approvedPrefixes = {QStringLiteral("proj")};
        CanonicalAction outside = act("fs.write");
        outside.path = QStringLiteral("other/x");
        check(denied(outside, c, "H-2"), "outside the approved folders is denied");
    }

    // ---- schema change / substitution ------------------------------------------------------
    {
        CanonicalAction a = act("mail.send");
        a.args = QJsonObject{{QStringLiteral("to"), QStringLiteral("alice")}, {QStringLiteral("n"), 1}};
        const QString h = a.hash();
        CanonicalAction b = a;
        b.args.insert(QStringLiteral("to"), QStringLiteral("mallory"));
        check(b.hash() != h, "substitution: another recipient is another action");
        CanonicalAction c = a;
        c.args.insert(QStringLiteral("n"), QStringLiteral("1"));
        check(c.hash() != h, "schema change: a number becoming a string changes the hash");
        CanonicalAction d = a;
        d.args.insert(QStringLiteral("cc"), QStringLiteral("mallory"));
        check(d.hash() != h, "schema change: an added field changes the hash");
        CanonicalAction e = a;
        e.args = QJsonObject{{QStringLiteral("n"), 1}, {QStringLiteral("to"), QStringLiteral("alice")}};
        check(e.hash() == h, "key order does not change the hash (JCS)");
        // Unknown top-level fields cannot smuggle a weaker decision in.
        QJsonObject wire = a.toJson();
        wire.insert(QStringLiteral("decision"), QStringLiteral("allow"));
        wire.insert(QStringLiteral("auth_valid"), false);
        const CanonicalAction f = CanonicalAction::fromJson(wire);
        check(f.authValid && PolicyEngine::decide(f, ctx()).decision == QStringLiteral("ask"),
              "unknown fields are ignored: still a mandatory ask");
        CanonicalAction blank = act("");
        check(PolicyEngine::decide(blank, ctx()).decision != QStringLiteral("allow"),
              "a missing tool name is never allowed");
    }

    // ---- lost connectivity ------------------------------------------------------------------
    {
        PolicyContext c = ctx();
        c.policyDown = true;
        check(denied(act("files.read"), c, "POLICY-DOWN"), "policy down: even reads fail closed");
        PolicyContext j = ctx();
        j.classifierAvailable = false;
        check(PolicyEngine::decide(act("browser.click"), j).decision == QStringLiteral("ask"),
              "judge unreachable: an unmatched mutation asks (never silently allowed)");
        PolicyContext lap = ctx();
        lap.laptopOnline = false;
        check(denied(act("laptop.files.write"), lap, "LAPTOP"), "laptop offline: its tools are denied");
    }

    // ---- delegation ----------------------------------------------------------------------------
    {
        PolicyContext c = ctx();
        c.grantedGroups = {QStringLiteral("github"), QStringLiteral("outpost")};
        c.grants[QStringLiteral("cindro")] = {{QStringLiteral("github"), QStringLiteral("y")},
                                              {QStringLiteral("outpost"), QStringLiteral("n")}};
        // The worker asked for outpost in its task scope, but the parent has no grant.
        const auto inter = PolicyEngine::intersectGrants(c.grants.value(QStringLiteral("cindro")),
                                                         {QStringLiteral("github"), QStringLiteral("outpost")});
        check(!inter.contains(QStringLiteral("outpost")), "delegation: a worker never gets more than its parent");
        c.workerScope.insert(QStringLiteral("w1"), inter.keys());
        CanonicalAction w = act("outpost.vm.start");
        w.worker = QStringLiteral("w1");
        w.actorKind = QStringLiteral("worker");
        check(denied(w, c), "delegation: worker outside its scope is denied");
        CanonicalAction w2 = act("mail.send");
        w2.worker = QStringLiteral("w1");
        check(denied(w2, c, "SCOPE"), "delegation: a group not in the task scope is denied");
        PolicyContext b = ctx();
        b.batchLimit = 3;
        b.batchCounts.insert(QStringLiteral("B1"), 3);
        CanonicalAction bulk = act("files.delete");
        bulk.batchKey = QStringLiteral("B1");
        check(PolicyEngine::decide(bulk, b).decision == QStringLiteral("ask"),
              "delegation: past the batch limit, the rest of the batch asks");
        b.cumulative.insert(QStringLiteral("cindro:") + QString::number(b.nowMs / 3600000), 20);
        check(PolicyEngine::decide(act("mail.send"), b).ruleIds.value(0) == QStringLiteral("CUMULATIVE"),
              "delegation: hourly send/delete limit asks");
    }

    // ---- direct CLI bypass ------------------------------------------------------------------------
    {
        for (const char *ch : {"cli", "native", "ssh", "direct"}) {
            CanonicalAction a = act("files.read");
            a.channel = QString::fromLatin1(ch);
            check(denied(a, ctx(), "BYPASS"), (QByteArray("bypass channel denied: ") + ch).constData());
        }
        PolicyRule broad;
        broad.id = QStringLiteral("all-shell");
        broad.layer = QStringLiteral("allow");
        broad.match.insert(QStringLiteral("tool"), QStringLiteral("shell.*"));
        check(PolicyEngine::isBroadShellAllow(broad) && !PolicyRule::fromJson(broad.toJson()),
              "a broad shell allow is refused at load");
        PolicyContext c = ctx();
        c.rules << broad; // even if one slipped into the context
        CanonicalAction sh = act("shell.exec");
        sh.args.insert(QStringLiteral("command"), QStringLiteral("rm -rf ~"));
        check(PolicyEngine::decide(sh, c).decision != QStringLiteral("allow"),
              "a broad shell allow never allows a shell command");
        c.estop = true;
        check(denied(act("files.read"), c, "KILL"), "emergency stop denies everything");
    }

    // ---- E09.01 unattended jobs -------------------------------------------------------------
    {
        PolicyContext u = ctx();
        u.unattended = true;
        CanonicalAction w = act("github.issue.create");
        check(PolicyEngine::decide(w, u).ruleIds.value(0) == QStringLiteral("UNATTENDED"),
              "an unattended job without authorization asks before changing anything");
        {
            const QString reason = PolicyEngine::decide(w, u).reason;
            check(reason.contains("approve") && !reason.contains("Unattended") && !reason.contains("standing authorization"),
                  "the unattended ask says in plain words what approving does");
        }
        check(PolicyEngine::decide(act("files.read"), u).decision == QStringLiteral("allow"),
              "an unattended job may still read");
        u.standingAuthorized = true;
        check(PolicyEngine::decide(w, u).ruleIds.value(0) != QStringLiteral("UNATTENDED"),
              "with a standing authorization the normal policy applies");
    }

    // ---- E11.05 dry run only where the tool honours it --------------------------------------
    {
        CanonicalAction a = act("proxmox.provision_vm");
        a.args.insert(QStringLiteral("dry_run"), true);
        check(PolicyEngine::decide(a, ctx()).ruleIds.value(0) == QStringLiteral("ALLOW-dry-run"),
              "dry run of a tool that honours it is allowed");
        CanonicalAction b = act("outpost.service.restart");
        b.args.insert(QStringLiteral("dry_run"), true);
        check(PolicyEngine::decide(b, ctx()).decision == QStringLiteral("ask"),
              "dry_run on a tool that may ignore it changes nothing about the decision");
        CanonicalAction d = act("proxmox.provision_vm");
        d.args.insert(QStringLiteral("dry_run"), true);
        d.source = QStringLiteral("untrusted");
        check(denied(d, ctx(), "INJECTION"), "hard denies still win over a dry run");
    }

    std::fprintf(stderr, g_failures ? "policy_negative_test: %d FAILED\n" : "policy_negative_test: all passed\n",
                 g_failures);
    return g_failures ? 1 : 0;
}
