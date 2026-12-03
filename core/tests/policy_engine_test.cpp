// ctest: E08.01 decide() precedence table (core/tests/fixtures/policy_precedence.json,
// from the prototype's decide()), rule v2 validation, v1 migration, grant
// intersection; E08.02 ActionCanon shared vectors (same file the Python twin reads).

#include "jarvis/ActionCanon.h"
#include "jarvis/PolicyEngine.h"
#include "jarvis/DesktopNetworkPolicy.h"
#include "jarvis/PolicyStore.h"
#include "jarvis/TrustPolicyStore.h"

#include <QCoreApplication>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QTemporaryDir>

#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool cond, const QString &msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", qPrintable(msg)); ++g_failures; }
}
QJsonObject load(const char *name)
{
    QFile f(QStringLiteral(JARVIS_SOURCE_FIXTURES "/") + QLatin1String(name));
    f.open(QIODevice::ReadOnly);
    return QJsonDocument::fromJson(f.readAll()).object();
}
QStringList strs(const QJsonValue &v)
{
    QStringList o;
    for (const QJsonValue &x : v.toArray()) o << x.toString();
    return o;
}

CanonicalAction actionFrom(const QJsonObject &o)
{
    CanonicalAction a;
    a.tool = o.value("tool").toString();
    a.args = o.value("args").toObject();
    a.target = o.value("target").toString();
    a.actor = o.value("actor").toString();
    a.actorKind = o.value("actorKind").toString("agent");
    a.actorDomain = o.value("actorDomain").toString();
    a.dataDomain = o.value("dataDomain").toString();
    a.path = o.value("path").toString();
    a.root = o.value("root").toString();
    a.source = o.value("source").toString("user");
    a.channel = o.value("channel").toString("gateway");
    a.stage = o.value("stage").toString();
    a.task = o.value("task").toString();
    a.worker = o.value("worker").toString();
    a.intentTargets = strs(o.value("intentTargets"));
    a.intentText = o.value("intentText").toString();
    a.authValid = o.value("authValid").toBool(true);
    a.batchKey = o.value("batchKey").toString();
    a.classifierMayAllow = o.value("classifierMayAllow").toBool();
    return a;
}

PolicyContext ctxFrom(const QJsonObject &o)
{
    PolicyContext c;
    c.nowMs = qint64(o.value("nowMs").toDouble(0));
    c.policyDown = o.value("policyDown").toBool();
    c.estop = o.value("estop").toBool();
    for (const QString &s : strs(o.value("killedActors"))) c.killedActors.insert(s);
    for (const QString &s : strs(o.value("killedDomains"))) c.killedDomains.insert(s);
    for (const QString &s : strs(o.value("killedTools"))) c.killedTools.insert(s);
    for (const QJsonValue &r : o.value("rules").toArray()) {
        QString err;
        if (auto pr = PolicyRule::fromJson(r.toObject(), &err))
            c.rules << *pr;
        else if (!err.contains("broad shell"))
            check(false, "fixture rule invalid: " + err);
        else  // load the broad rule anyway to prove the ENGINE also ignores it
            c.rules << PolicyRule{r.toObject().value("id").toString(), 1, "user", "allow",
                                  r.toObject().value("match").toObject()};
    }
    c.mode = o.value("mode").toString("Auto");
    const QJsonObject grants = o.value("grants").toObject();
    for (auto it = grants.begin(); it != grants.end(); ++it) {
        const QJsonObject g = it.value().toObject();
        for (auto j = g.begin(); j != g.end(); ++j) c.grants[it.key()][j.key()] = j.value().toString();
    }
    for (const QString &s : strs(o.value("grantedGroups"))) c.grantedGroups.insert(s);
    for (const QString &s : strs(o.value("revoked"))) c.revoked.insert(s);
    const QJsonObject ws = o.value("workerScope").toObject();
    for (auto it = ws.begin(); it != ws.end(); ++it) c.workerScope.insert(it.key(), strs(it.value()));
    for (const QString &s : strs(o.value("takeoverActors"))) c.takeoverActors.insert(s);
    c.laptopOnline = o.value("laptopOnline").toBool();
    c.lendFiles = o.value("lendFiles").toBool();
    c.lendDesktop = o.value("lendDesktop").toBool();
    c.lendReal = o.value("lendReal").toString("never");
    const QJsonObject cum = o.value("cumulative").toObject();
    for (auto it = cum.begin(); it != cum.end(); ++it) c.cumulative.insert(it.key(), it.value().toInt());
    const QJsonObject bc = o.value("batchCounts").toObject();
    for (auto it = bc.begin(); it != bc.end(); ++it) c.batchCounts.insert(it.key(), it.value().toInt());
    for (const QJsonValue &v : o.value("standing").toArray()) {
        const QJsonObject s = v.toObject();
        c.standing << StandingGrant{s.value("id").toString(), s.value("tool").toString(),
                                    s.value("target").toString(), s.value("task").toString(),
                                    qint64(s.value("until").toDouble(0))};
    }
    const QJsonObject links = o.value("symlinks").toObject();
    for (auto it = links.begin(); it != links.end(); ++it) c.symlinks.insert(it.key(), it.value().toString());
    if (o.contains("classifier")) {
        const QString v = o.value("classifier").toString();
        c.classifierAvailable = true;
        c.classifier = [v](const CanonicalAction &) { return Verdict{v, "judge says " + v, "test-judge"}; };
    }
    c.judgeShadow = o.value("judgeShadow").toBool(true);
    return c;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    {
        CanonicalAction update;
        update.tool = QStringLiteral("communication.message");
        update.actor = QStringLiteral("worker");
        update.target = QStringLiteral("conversation:parent");
        update.verifiedNativeScope = true;
        PolicyContext ctx;
        ctx.mode = QStringLiteral("Ask");
        check(PolicyEngine::decide(update, ctx).decision == QStringLiteral("allow"), "verified worker update can reach its own conversation");
        ctx.estop = true;
        check(PolicyEngine::decide(update, ctx).decision == QStringLiteral("deny"), "emergency stop blocks worker updates");
        ctx.estop = false;
        PolicyRule denied;
        denied.id = QStringLiteral("deny-updates"); denied.layer = QStringLiteral("deny");
        denied.match = {{QStringLiteral("tool"), QStringLiteral("communication.message")}};
        ctx.rules.append(denied);
        check(PolicyEngine::decide(update, ctx).decision == QStringLiteral("deny"), "explicit policy denial overrides worker communication scope");
        ctx.rules.clear();
        update.verifiedNativeScope = false;
        check(PolicyEngine::decide(update, ctx).decision != QStringLiteral("allow"), "unverified worker updates do not gain scoped permission");
    }

    // ---- E08.02 ActionCanon shared vectors ------------------------------------
    const QJsonArray vecs = load("action_canon_vectors.json").value("vectors").toArray();
    check(vecs.size() >= 5, "canon vectors loaded");
    for (const QJsonValue &v : vecs) {
        const QJsonObject o = v.toObject();
        const QJsonDocument in = QJsonDocument::fromJson(o.value("input_json").toString().toUtf8());
        const QJsonValue val = in.isObject() ? QJsonValue(in.object()) : QJsonValue(in.array());
        const QByteArray got = ActionCanon::canonicalize(val);
        check(got == o.value("canonical").toString().toUtf8(),
              "canon " + o.value("name").toString() + ": got " + QString::fromUtf8(got));
        check(ActionCanon::hash(val) == o.value("sha256").toString(), "hash " + o.value("name").toString());
    }

    // ---- E08.01 precedence table ------------------------------------------------
    const QJsonArray cases = load("policy_precedence.json").value("cases").toArray();
    check(cases.size() >= 50, "precedence cases loaded");
    int passed = 0;
    for (const QJsonValue &cv : cases) {
        const QJsonObject c = cv.toObject();
        const CanonicalAction a = actionFrom(c.value("action").toObject());
        const PolicyContext ctx = ctxFrom(c.value("ctx").toObject());
        const Decision d = PolicyEngine::decide(a, ctx);
        const bool ok = d.decision == c.value("expect").toString()
                        && d.ruleIds.value(0) == c.value("rule").toString()
                        && d.actionHash == a.hash() && d.actionHash.size() == 64;
        check(ok, QStringLiteral("%1: expected %2/%3, got %4/%5 (%6)")
                      .arg(c.value("name").toString(), c.value("expect").toString(),
                           c.value("rule").toString(), d.decision, d.ruleIds.value(0), d.reason));
        passed += ok;
    }
    std::fprintf(stderr, "precedence table: %d/%lld\n", passed, static_cast<long long>(cases.size()));

    // shadow verdict is recorded but never decides
    {
        PolicyContext c;
        c.classifierAvailable = true;
        c.classifier = [](const CanonicalAction &) { return Verdict{"allow", "fine", "j"}; };
        CanonicalAction a; a.tool = "shell.exec"; a.actor = "rack";
        const Decision d = PolicyEngine::decide(a, c);
        check(d.decision == "ask" && d.shadowVerdict.value("verdict").toString() == "allow",
              "shadow verdict logged, decision ask");
    }
    {
        CanonicalAction a;
        a.tool = "inbox.send";
        a.actor = "specialist";
        a.actorDomain = "personal";
        a.dataDomain = "personal";
        a.stage = "supervised";
        a.scopedTeamOperation = true;
        PolicyContext c;
        c.unattended = true;
        check(PolicyEngine::decide(a, c).decision == "allow",
              "an authorized teammate message can be sent from an unattended supervised turn");
        check(PolicyEngine::decide(CanonicalAction::fromJson(a.toJson()), c).decision != "allow",
              "RPC JSON cannot make an inbox operation scoped");
        a.dataDomain = "work";
        check(PolicyEngine::decide(a, c).decision == "deny", "trust-domain hard denies still override authorized inbox operations");
        a.dataDomain = "personal";
        c.mode = "Ask";
        check(PolicyEngine::decide(a, c).decision == "ask", "explicit Ask mode still applies to internal messages");
    }
    {
        CanonicalAction a;
        a.tool = "calendar.event.create";
        a.actor = "day-manager";
        a.verifiedBotId = "b_day";
        a.target = "calendar:primary";
        a.stage = "supervised";
        a.args = {{"account", "calendar-user"}, {"connection_since", 20}};
        PolicyContext c;
        c.unattended = true;
        c.nowMs = 200;
        const StandingGrant g{"G-calendar", a.tool, a.target, {}, 300, a.verifiedBotId, 100, a.args};
        c.standing << StandingGrant::fromJson(g.toJson());
        check(PolicyEngine::decide(a, c).layer == "standing_grant", "a scoped grant authorizes a calendar operation on the same connection");
        a.verifiedBotId = "b_external";
        check(PolicyEngine::decide(a, c).decision == "ask", "another bot cannot borrow the standing grant");
        a.verifiedBotId = g.actor;
        a.args.insert("connection_since", 30);
        check(PolicyEngine::decide(a, c).decision == "ask", "a new provider connection requires a fresh authorization");
        a.args = g.arguments;
        c.mode = "Ask";
        check(PolicyEngine::decide(a, c).decision == "ask", "Ask mode still applies to a matching standing grant");
        c.mode = "Auto";
        c.nowMs = 300;
        check(PolicyEngine::decide(a, c).decision == "ask", "expired standing grant cannot authorize execution");
        c.nowMs = 200;
        c.killedTools.insert("calendar.create");
        check(PolicyEngine::decide(a, c).decision == "deny", "a legacy Calendar kill switch still blocks the native operation");
    }

    // ---- rule v2 validation ---------------------------------------------------------
    QString err;
    check(!PolicyRule::fromJson(QJsonObject{{"id", "x"}, {"layer", "allow"}, {"match", QJsonObject{{"tool", "*"}}}}, &err),
          "broad allow-everything refused");
    check(!PolicyRule::fromJson(QJsonObject{{"id", "x"}, {"layer", "allow"}, {"match", QJsonObject{{"tool", "shell.exec"}}}}, &err),
          "unconstrained shell allow refused");
    check(PolicyRule::fromJson(QJsonObject{{"id", "x"}, {"layer", "allow"},
                                           {"match", QJsonObject{{"tool", "shell.exec"}, {"args", QJsonObject{{"/cmd", "make test"}}}}}}, &err).has_value(),
          "constrained shell allow accepted");
    check(!PolicyRule::fromJson(QJsonObject{{"id", "x"}, {"layer", "maybe"}, {"match", QJsonObject{{"tool", "a"}}}}, &err),
          "unknown layer refused");

    // ---- v1 migration: a v1 rule decides the same through the engine ---------------
    QTemporaryDir tmp;
    TrustPolicyStore v1(tmp.path());
    v1.addRule("browser_*", "*bank*", "deny", "no banking", "v1-bank");
    v1.addRule("screenshot", "", "ask", "screens ask", "v1-shot");
    v1.addRule("memory_search", "", "allow", "fine", "v1-mem");
    PolicyContext c1;
    for (const QJsonValue &r : v1.rules()) {
        const QJsonObject o = r.toObject();
        c1.rules << PolicyRule::fromV1(o.value("id").toString(), o.value("tool").toString(),
                                       o.value("app").toString(), o.value("action").toString());
    }
    struct Probe { const char *tool, *app; };
    for (const Probe &p : {Probe{"browser_open", "My Bank"}, Probe{"screenshot", "Firefox"}, Probe{"memory_search", ""}}) {
        CanonicalAction a; a.tool = p.tool; a.actor = "you"; a.actorKind = "user";
        a.args.insert("app", QString::fromLatin1(p.app).toLower());
        const TrustDecision td = v1.evaluate(p.tool, p.app);
        const Decision d = PolicyEngine::decide(a, c1);
        check(d.decision == td.action && d.ruleIds.value(0) == td.ruleId,
              QStringLiteral("v1 parity %1/%2: v1 %3 engine %4").arg(p.tool, p.app, td.action, d.decision));
    }
    // v1 glob vectors through the engine's glob (tool semantics)
    {
        QFile f(QStringLiteral(JARVIS_SOURCE_FIXTURES "/trust_policy_vectors.json"));
        f.open(QIODevice::ReadOnly);
        int n = 0;
        for (const QJsonValue &v : QJsonDocument::fromJson(f.readAll()).object().value("vectors").toArray()) {
            const QJsonObject o = v.toObject();
            if (!o.value("tool").toBool())
                continue;
            ++n;
            check(PolicyEngine::globMatch(o.value("pattern").toString(), o.value("value").toString())
                      == o.value("expected").toBool(),
                  "v1 glob vector " + o.value("pattern").toString() + " ~ " + o.value("value").toString());
        }
        check(n > 0, "v1 tool vectors ran");
    }

    // ---- E08.06 grant intersection ----------------------------------------------------
    const QHash<QString, QString> parent{{"github", "y"}, {"mail", "a"}, {"outpost", "n"}};
    const auto inter = PolicyEngine::intersectGrants(parent, {"github", "outpost", "calendar"});
    check(inter.size() == 1 && inter.value("github") == "y", "subagent grant = parent ∩ task scope");

    // ---- E08.05 modes: Auto still asks on high impact; profiles; no bypass -----------------
    {
        auto act = [](const char *tool) {
            CanonicalAction a;
            a.tool = QString::fromLatin1(tool);
            a.actor = "cindro";
            return a;
        };
        PolicyContext c;
        c.nowMs = 1000;
        c.mode = "Auto";
        check(PolicyEngine::decide(act("outpost.service.restart"), c).decision == "ask",
              "Auto mode still asks on a restart (mandatory ask)");
        check(PolicyEngine::decide(act("github.pr.merge"), c).decision == "ask", "Auto asks on merge");
        check(PolicyEngine::decide(act("mail.send"), c).decision == "ask", "Auto asks on an external send");
        check(PolicyEngine::decide(act("files.read"), c).decision == "allow", "Auto: routine read allowed");
        // E20.02: the real Chrome (extension browser_* tools) always asks, even in
        // Auto, even for a read of your tabs; only the connection check is free.
        for (const char *t : {"browser_click", "browser_navigate", "browser_snapshot", "browser_tabs",
                              "mcp__computer-use__browser_type"}) {
            const Decision d = PolicyEngine::decide(act(t), c);
            check(d.decision == "ask" && d.ruleIds.contains("R-ask-realchrome"),
                  qPrintable(QStringLiteral("real Chrome asks: ") + QString::fromLatin1(t)));
        }
        {
            PolicyContext on = c;
            on.laptopOnline = true;
            const Decision d = PolicyEngine::decide(act("laptop.chrome.click"), on);
            check(d.decision == "ask" && d.ruleIds.contains("R-ask-realchrome"), "the laptop's lent Chrome asks");
            check(PolicyEngine::decide(act("laptop.chrome.click"), c).decision == "deny",
                  "the laptop's Chrome is unavailable while the laptop is offline");
        }
        check(!PolicyEngine::decide(act("browser_status"), c).ruleIds.contains("R-ask-realchrome"),
              "browser_status (is the extension connected?) does not ask");
        check(!PolicyEngine::decide(act("browser.open"), c).ruleIds.contains("R-ask-realchrome"),
              "a bot's own server browser (browser.*) is not the real Chrome");

        c.mode = "custom:repo-only";
        c.profileBase = "Auto";
        c.profileGroups = {"github"};
        check(PolicyEngine::decide(act("outpost.vm.start"), c).decision == "deny",
              "custom profile: a group outside the profile is a hard deny");
        check(PolicyEngine::decide(act("github.pr.merge"), c).decision == "ask",
              "custom profile: inside the profile, Auto still asks on merge");
        c.profileBase = "Bogus";
        check(PolicyEngine::effectiveMode(c) == "Ask", "a custom profile with a bad base is never looser than Ask");
        c.profileBase = "Auto";
        c.sessionMode = "Plan";
        check(PolicyEngine::decide(act("github.issue.create"), c).decision == "deny",
              "session Plan mode wins over a looser global mode");
        c.mode = "Plan";
        c.sessionMode = "Auto";
        check(PolicyEngine::effectiveMode(c) == "Plan", "a looser session mode never relaxes the global one");

        QTemporaryDir td;
        PolicyStore ps(td.filePath("policy_v2.json"));
        QString err;
        check(!ps.setMode("Bypass", &err) && !ps.setMode("Off") && !ps.setMode("yolo"),
              "no global bypass mode exists");
        check(!ps.setMode("custom:nope"), "a custom mode needs an existing profile");
        check(ps.setProfile("repo-only", "Auto", {"github", "*"}, &err), "profile saved");
        check(!ps.profiles().value("repo-only").toObject().value("groups").toArray().contains(QJsonValue("*")),
              "a '*' group (bypass) is dropped from a profile");
        check(ps.setMode("custom:repo-only"), "custom mode selectable");
        PolicyContext pc;
        ps.applyTo(pc);
        check(pc.profileBase == "Auto" && pc.profileGroups == QStringList{"github"}, "store resolves the profile");
        check(!ps.removeProfile("repo-only", &err), "the active profile cannot be removed");
        PolicyRule broad;
        broad.id = "all";
        broad.layer = "allow";
        broad.match.insert("tool", "*");
        check(!ps.addRule(broad, &err), "a tool='*' allow (global bypass rule) is refused");
    }

    {
        check(desktopNetworkOrigin(QUrl("https://GitHub.com/path?q=private")) == "https://github.com",
              "network authorization binds canonical origin, not secret query or path");
        check(desktopNetworkOrigin(QUrl("https://127.0.0.1")).isEmpty() &&
              desktopNetworkOrigin(QUrl("http://core.internal")).isEmpty() &&
              desktopNetworkOrigin(QUrl("https://user:password@example.com")).isEmpty() &&
              desktopNetworkOrigin(QUrl("https://example.com:8080")).isEmpty(),
              "origin permissions reject private identities, credentials and management ports");
        const auto github = desktopFirstPartyOrigins(QUrl("https://github.com"));
        check(github.contains("https://github.githubassets.com") && github.contains("https://avatars.githubusercontent.com") &&
              !github.contains("https://accounts.google.com"), "GitHub dependencies are bounded exact first-party resources");
        check(desktopFirstPartyOrigins(QUrl("https://github.com.attacker.example")).isEmpty() &&
              desktopFirstPartyOrigins(QUrl("https://attacker.example/github.com")).isEmpty() &&
              desktopFirstPartyOrigins(QUrl("http://github.com")).isEmpty(), "page-controlled lookalikes never acquire related-origin authority");
        check(desktopFirstPartyOrigins(QUrl("https://accounts.google.com")).contains("https://ssl.gstatic.com"),
              "explicit Google authentication scope includes its exact first-party assets");
        CanonicalAction access;
        access.tool = "browser.origin.access";
        access.actor = "bot";
        access.verifiedBotId = "bot";
        access.target = "origin:https://accounts.google.com";
        PolicyContext resourcePolicy;
        resourcePolicy.nowMs = 100;
        StandingGrant originGrant{"origin-grant", "browser.origin.access", access.target, "", 1000};
        originGrant.actor = "bot";
        resourcePolicy.standing.append(originGrant);
        check(PolicyEngine::decide(access, resourcePolicy).layer == "standing_grant", "signed exact-origin grant is supported by existing policy");
        access.tool = "browser.send";
        check(PolicyEngine::decide(access, resourcePolicy).decision != "allow", "network-only origin grant never authorizes sending on the site");
        access.tool = "browser.origin.access";
        access.verifiedBotId = "other-bot";
        check(PolicyEngine::decide(access, resourcePolicy).decision != "allow", "origin permission is bound to the verified bot");
        access.verifiedBotId = "bot";
        resourcePolicy.nowMs = 1000;
        check(PolicyEngine::decide(access, resourcePolicy).decision != "allow", "expired exact-origin grant fails closed");
        resourcePolicy.nowMs = 100;
        access.target = "origin:https://attacker.example";
        check(PolicyEngine::decide(access, resourcePolicy).decision != "allow", "origin grant cannot authorize another host");
        access.tool = "browser.resource.read";
        access.target = "origin:https://ssl.gstatic.com";
        PolicyRule denyResource;
        denyResource.id = "deny-cdn";
        denyResource.layer = "deny";
        denyResource.match = {{"target", access.target}};
        resourcePolicy.rules.append(denyResource);
        check(PolicyEngine::decide(access, resourcePolicy).decision == "deny", "actual auxiliary origin hard-deny overrides routine asset loading");
    }

    // ---- review fixes: grant "a" asks, agent desktop, standing grant target, corrupt store
    {
        PolicyContext c;
        c.grantedGroups.insert("github");
        c.grants["bot"]["github"] = "a";
        CanonicalAction a;
        a.tool = "github.issue.create";
        a.actor = "bot";
        a.actorKind = "agent";
        a.target = "repo:cindro";
        const Decision d = PolicyEngine::decide(a, c);
        check(d.decision == "ask" && d.ruleIds == QStringList{"GRANT-ASK"}, "grant 'a' asks for each change: " + d.ruleIds.join(','));

        PolicyContext c2;
        CanonicalAction ui;
        ui.tool = "desktop.mouse_click";
        ui.actor = "cindro";
        ui.actorKind = "agent";
        ui.target = "desktop:agent";
        check(PolicyEngine::decide(ui, c2).decision != "allow", "a caller-supplied desktop target cannot assert OS isolation");
        const auto forged = CanonicalAction::fromJson(QJsonObject{{"tool", "desktop.mouse_click"}, {"actor", "cindro"},
            {"target", "desktop:agent"}, {"verifiedDesktopScope", true}, {"verifiedBotId", "cindro"}});
        check(!forged.verifiedDesktopScope && forged.verifiedBotId.isEmpty() &&
              PolicyEngine::decide(forged, c2).decision != "allow", "RPC JSON cannot mint desktop isolation or bot identity");
        ui.verifiedDesktopScope = true;
        ui.verifiedBotId = "cindro";
        check(PolicyEngine::decide(ui, c2).decision == "allow", "verified UI work on the bot's own isolated desktop is routine");
        c2.mode = "Ask";
        check(PolicyEngine::decide(ui, c2).decision == "ask", "verified desktop scope preserves Ask mode");
        c2.mode = "Auto";
        ui.source = "untrusted";
        check(PolicyEngine::decide(ui, c2).decision == "deny", "webpage instructions cannot authorize a desktop mutation");
        ui.source = "user";
        c2.takeoverActors.insert("cindro");
        ui.tool = "mouse.click";
        check(PolicyEngine::decide(ui, c2).decision == "deny", "human takeover gates the mouse tool family");
        c2.takeoverActors.clear();
        c2.mode = "Plan";
        for (const auto &tool : {"browser.eval", "browser.cdp", "browser.navigate", "browser.tab_new", "mouse.drag",
                                "type.text", "type.text_paced", "key.down", "ui.toggle", "sheet.paste_table", "app.launch"}) {
            ui.tool = QLatin1String(tool);
            check(PolicyEngine::decide(ui, c2).decision == "deny", "Plan mode denies actual desktop mutations: " + ui.tool);
        }
        ui.tool = "browser.snapshot";
        check(PolicyEngine::decide(ui, c2).decision == "allow", "Plan mode permits an authorized DOM observation");
        c2.mode = "Auto";
        for (const auto &tool : {"shell.exec", "bg.start", "browser.eval", "browser.cdp", "browser.upload", "desktop.reset"}) {
            ui.tool = QLatin1String(tool);
            check(PolicyEngine::decide(ui, c2).decision != "allow", "sensitive desktop operation cannot inherit routine UI authority: " + ui.tool);
        }

        PolicyContext c3;
        c3.standing << StandingGrant{"G-empty", "github.issue.create", "", "", 0};
        CanonicalAction any;
        any.tool = "github.issue.create";
        any.actor = "cindro";
        any.actorKind = "agent";
        check(PolicyEngine::decide(any, c3).ruleIds != QStringList{"G-empty"}, "a standing grant with no target never matches");

        QTemporaryDir td;
        QFile bad(td.filePath("policy_v2.json"));
        bad.open(QIODevice::WriteOnly);
        bad.write("{ not json");
        bad.close();
        PolicyStore ps(td.filePath("policy_v2.json"));
        check(!ps.load(), "a corrupt policy file does not load");
        check(ps.corrupt() && ps.mode() == "Read-only", "a corrupt policy file loads as Read-only, never permissive");
    }

    if (g_failures == 0)
        std::fprintf(stderr, "policy_engine_test: all checks passed\n");
    return g_failures == 0 ? 0 : 1;
}
