// ctest: E08.01 decide() precedence table (core/tests/fixtures/policy_precedence.json,
// from the prototype's decide()), rule v2 validation, v1 migration, grant
// intersection; E08.02 ActionCanon shared vectors (same file the Python twin reads).

#include "jarvis/ActionCanon.h"
#include "jarvis/PolicyEngine.h"
#include "jarvis/DesktopNetworkPolicy.h"
#include "jarvis/PolicyStore.h"
#include "jarvis/TrustPolicyStore.h"

#include <QCoreApplication>
#include <QDir>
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

    {
        CanonicalAction publication;
        publication.tool = "github.pr.create";
        publication.actor = "exec";
        publication.root = "/project";
        publication.target = "repo:owner/repo";
        publication.classifierMayAllow = true;
        publication.args = {{"files", QJsonArray{QJsonObject{{"path", "code.cpp"}}, QJsonObject{{"path", "notes/review.txt"}}}}};
        PolicyRule fileRule;
        fileRule.id = "review-selected-file";
        fileRule.layer = "ask";
        fileRule.match = {{"tool", "github.pr.create"}, {"path_glob", "/project/notes/review.txt"}};
        PolicyContext scope;
        scope.mode = "Run Everything";
        scope.rules.append(fileRule);
        check(PolicyEngine::decide(publication, scope).ruleIds.contains(fileRule.id),
              "a per-file Ask restricts an aggregate publication even in Run Everything");
        scope.mode = "Auto";
        scope.classifierAvailable = true;
        scope.judgeShadow = false;
        scope.classifier = [](const CanonicalAction &) { return Verdict{"allow", "ordinary publication", "fixture"}; };
        check(PolicyEngine::decide(publication, scope).decision == "ask",
              "an aggregate reviewer allow cannot override a selected file's explicit Ask");
        fileRule.layer = "allow";
        check(!PolicyEngine::ruleMatches(fileRule, publication, 1),
              "a selected-file allow cannot authorize the rest of a publication batch");
    }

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
        check(PolicyEngine::decide(a, c).ruleIds.contains("STAGE-SUPERVISED"),
              "explicit supervision still requires review for an authorized internal message");
        a.stage = "inherit";
        check(PolicyEngine::decide(a, c).decision == "allow",
              "an inheriting bot can send an authorized internal message from an unattended turn");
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
        check(PolicyEngine::decide(a, c).ruleIds.contains("STAGE-SUPERVISED"),
              "a standing grant cannot relax an explicit supervised restriction");
        a.stage = "inherit";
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
              "unsupported aliases cannot bypass security");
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

    {
        // Run Everything is one global switch: with access the user already
        // granted and no rule of their own, NO kind of operation asks, however
        // long the conversation or risky the built-in default. Regression for
        // bots asking on app launch / PowerShell under Run Everything.
        PolicyContext c;
        c.mode = "Run Everything";
        c.taskContextIncomplete = true;          // long conversation (history overflow)
        c.batchCounts.insert("b1", 999);          // big batch
        c.lendReal = "ask";                       // the user lent the real screen (access granted)
        const QStringList tools{"desktop.agent.app_launch", "desktop.agent.mouse_click", "desktop.real.type_text",
            "device.execute", "shell.exec", "shell.run", "file.write", "file.delete", "office.excel.write",
            "browser_click", "browser_eval", "chrome.real.navigate", "message.send", "mail.send", "github.merge",
            "deploy", "calendar.event.create", "service.restart", "vm.restart", "proxmox.host.update",
            "file.delete.bulk", "claude.permission", "task.switch_provider"};
        for (const QString &tool : tools) {
            CanonicalAction a;
            a.tool = tool;
            a.actor = "forge";
            a.target = "device:pc/windows_terminal";
            a.task = "t1";
            a.batchKey = "b1";
            a.classifierMayAllow = true;     // executor attested the user's existing access
            a.localConsentEnforced = true;   // the device enforces its own local consent
            const auto d = PolicyEngine::decide(a, c);
            check(d.decision == "allow", QStringLiteral("Run Everything runs %1 without asking (got %2 %3)")
                                             .arg(tool, d.decision, d.ruleIds.join(QLatin1Char(','))));
        }
        CanonicalAction a;
        a.tool = "device.execute";
        a.actor = "forge";
        a.target = "device:pc/windows_terminal";
        a.classifierMayAllow = true;
        a.localConsentEnforced = true;
        c.legacyRules << PolicyRule::fromV1("mine-ask", "device.execute", "*", "ask");
        check(PolicyEngine::decide(a, c).decision == "ask", "an Always-ask rule the user wrote still asks in Run Everything");
        c.legacyRules = {PolicyRule::fromV1("mine-deny", "device.execute", "*", "deny")};
        check(PolicyEngine::decide(a, c).decision == "deny", "a Never rule the user wrote still blocks in Run Everything");
        c.legacyRules.clear();
        a.classifierMayAllow = false;
        check(PolicyEngine::decide(a, c).decision != "allow", "Run Everything never invents access the user did not grant");
    }

    {
        // The modes control approval, not access. An RPC cannot attest resource
        // permission, delegated authority or local device consent.
        CanonicalAction a;
        a.tool = "shell.exec";
        a.actor = "forge";
        a.target = "repo:cindro";
        a.task = "fix-ci";
        a.classifierMayAllow = true;
        PolicyContext c;
        c.mode = "Run Everything";
        int reviewerCalls = 0;
        c.classifierAvailable = true;
        c.judgeShadow = false;
        c.classifier = [&](const CanonicalAction &) { ++reviewerCalls; return Verdict{"allow", "within task", "test"}; };
        auto d = PolicyEngine::decide(a, c);
        check(d.decision == "allow" && d.ruleIds == QStringList{"MODE-RUN-EVERYTHING"} && reviewerCalls == 0,
              "Run Everything executes within verified resource access without a reviewer");
        check(d.toJson().value("effective_mode") == "Run Everything" && d.toJson().value("task_id") == "fix-ci" &&
              !d.toJson().value("reviewer_called").toBool(), "decisions expose actual operating mode and reviewer use");
        check(PolicyEngine::decide(CanonicalAction::fromJson(a.toJson()), c).decision != "allow",
              "serialized actions cannot forge executor authority in Run Everything");
        c.taskContextIncomplete = true;
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"MODE-RUN-EVERYTHING"},
              "a long conversation's incomplete request record does not make Run Everything ask");
        c.mode = "Auto";
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"TASK-CONTEXT-INCOMPLETE"},
              "Auto still cannot review against a request it cannot see in full");
        {
            const QString reason = PolicyEngine::decide(a, c).reason;
            check(!reason.contains("trusted") && !reason.contains("unavailable"),
                  "the incomplete-request ask is in plain words");
            // The same ask covers a missing request (no words of the user's
            // recorded) and a cut one: it must not claim the chat is too long.
            check(!reason.contains("too long") && !reason.contains("conversation"),
                  "the incomplete-request ask does not claim a cause it cannot know");
        }
        {
            // No reviewer at all: Auto asks (fail closed), in plain words.
            PolicyContext none = c;
            none.taskContextIncomplete = false;
            none.classifierAvailable = false;
            none.classifier = nullptr;
            const auto closed = PolicyEngine::decide(a, none);
            check(closed.ruleIds == QStringList{"FAIL-CLOSED"} && closed.decision == "ask",
                  "with no reviewer Auto still asks");
            check(!closed.reason.contains("judge") && closed.reason.contains("reviewer"),
                  "the no-reviewer ask says so in plain words: " + closed.reason);
        }
        const QString originalTool = a.tool;
        a.tool = "file.read";
        check(PolicyEngine::decide(a, c).decision == "allow", "incomplete task context preserves inspection within current access");
        a.tool = originalTool;
        c.mode = "Run Everything";
        c.taskContextIncomplete = false;
        c.grantedGroups.insert("terminal");
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"GRANT"}, "Run Everything cannot create resource access");
        c.grants[a.actor]["terminal"] = "y";
        c.revoked.insert("forge:terminal");
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"REVOKED"}, "revocation remains effective in Run Everything");
        c.revoked.clear();
        c.estop = true;
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"KILL"}, "emergency stop overrides Run Everything");
        c.estop = false;
        PolicyRule ask;
        ask.id = "ask-shell"; ask.layer = "ask"; ask.match = {{"tool", "shell.exec"}};
        c.rules = {ask};
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"ask-shell"}, "explicit Always ask remains enforced in Run Everything");
        PolicyRule deny = ask; deny.id = "deny-shell"; deny.layer = "deny";
        c.rules << deny;
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"deny-shell"}, "explicit Never allow precedes Always ask");
        c.rules.clear();
        c.botMode = "Ask";
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"MODE-ASK"}, "an explicit bot override is effective immediately");
        c.botMode.clear();
        c.sessionMode = "Plan";
        check(PolicyEngine::decide(a, c).decision == "deny", "planning restriction cannot be relaxed by Run Everything");
        c.sessionMode.clear();
        c.semanticRulesApplicable = true;
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"RULE-REVIEWER-REQUIRED"},
              "Run Everything cannot silently ignore contextual rules");
        c.mode = "Auto-review";
        reviewerCalls = 0;
        check(PolicyEngine::decide(a, c).decision == "allow" && reviewerCalls == 1,
              "Auto-review aliases Auto and evaluates contextual rules");
        a.tool = "browser.snapshot";
        reviewerCalls = 0;
        check(PolicyEngine::decide(a, c).layer == "classifier" && reviewerCalls == 1,
              "contextual rules also review otherwise routine reads");
        c.semanticRulesApplicable = false;
        a.tool = "device.execute";
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"R-ask-device"}, "device consent cannot be inferred from resource access");
        a.localConsentEnforced = true;
        reviewerCalls = 0;
        check(PolicyEngine::decide(a, c).layer == "classifier" && reviewerCalls == 1,
              "an authenticated device with executor-enforced consent reaches Auto-review");
        c.mode = "Run Everything";
        c.batchCounts["batch"] = c.batchLimit;
        a.batchKey = "batch";
        check(PolicyEngine::decide(a, c).decision == "allow", "Run Everything skips discretionary default batch approvals");
        a.batchKey.clear();
        check(PolicyEngine::decide(a, c).decision == "allow", "Run Everything preserves provider-local consent enforcement");
        c.legacyDefault = "ask";
        c.lendReal = "ask"; // existing resource lending, separate from per-action local consent
        for (const auto &boundary : QList<QPair<QString, QString>>{{"device.execute", "R-ask-device"},
                 {"desktop.real", "R-ask-realdesk"}, {"browser_click", "R-ask-realchrome"}}) {
            a.tool = boundary.first;
            a.localConsentEnforced = false;
            check(PolicyEngine::decide(a, c).ruleIds == QStringList{boundary.second},
                  "Run Everything cannot replace a platform-local consent boundary with resource access");
            a.localConsentEnforced = true;
            check(PolicyEngine::decide(a, c).decision == "allow",
                  "attested resource access with executor-enforced consent follows Run Everything despite legacy default Ask");
        }
        c.mode = "Ask";
        check(PolicyEngine::decide(a, c).decision == "ask", "global Ask is not relaxed by executor-attested device access");
        c.mode = "Read-only";
        check(PolicyEngine::decide(a, c).decision == "deny", "Read-only is not relaxed by executor-attested device access");
        c.legacyDefault = "allow";
        c.mode = "Auto";
        a.tool = "mail.send";
        reviewerCalls = 0;
        check(PolicyEngine::decide(a, c).layer == "classifier" && reviewerCalls == 1,
              "risk-based built-ins no longer intercept authorized Auto-review actions");
    }
    {
        PolicyContext c;
        c.mode = "Run Everything";
        c.legacyDefault = "deny";
        CanonicalAction a;
        a.tool = "file.read"; a.actor = "forge"; a.classifierMayAllow = true;
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"LEGACY-DEFAULT-DENY"},
              "existing default deny applies in every execution backend");
        c.legacyRules << PolicyRule::fromV1("read-allow", "file.read", "*", "allow");
        check(PolicyEngine::decide(a, c).decision == "allow", "a specific legacy allow overrides only the legacy default deny");
        c.legacyRules << PolicyRule::fromV1("files-deny", "file.*", "*", "deny");
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"files-deny"}, "explicit legacy deny precedes a conflicting allow");
        c.legacyRules.clear();
        c.legacyDefault = "ask";
        check(PolicyEngine::decide(a, c).decision == "allow", "Run Everything replaces the legacy discretionary default Ask within attested resource access");
        a.classifierMayAllow = false;
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"LEGACY-DEFAULT-ASK"}, "an unattested action cannot bypass a legacy Ask default");
        a.classifierMayAllow = true;
        c.mode = "Auto";
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"LEGACY-DEFAULT-ASK"}, "other modes preserve the compatibility Ask default");
        c.mode = "Run Everything";
        c.legacyRules << PolicyRule::fromV1("ask-files", "file.*", "*", "ask");
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"ask-files"}, "an explicit legacy Ask rule still precedes Run Everything");
        c.legacyRules << PolicyRule::fromV1("read-allow", "file.read", "*", "allow");
        check(PolicyEngine::decide(a, c).decision == "allow", "most-specific legacy authorization avoids a broader ask");
        c.legacyRules << PolicyRule::fromV1("bank-deny", "*", "*bank*", "deny");
        a.args = {{"app", "Chrome|My BANK login"}};
        check(PolicyEngine::decide(a, c).ruleIds == QStringList{"bank-deny"}, "legacy app restrictions remain case insensitive");
    }
    {
        QTemporaryDir td;
        const QString path = td.filePath("policy_v2.json");
        PolicyStore s(path);
        check(s.agentGrantOrigin("forge", "device.windows") == "legacy", "unknown grant provenance is never labelled a deliberate choice");
        check(s.setAgentGrant("forge", "device.windows", "a"), "explicit Ask device permission persists");
        check(s.setAgentGrant("scout", "device.windows", "y", "sharing_default"), "new sharing permission inherits global approval behavior");
        check(s.setMode("Auto-review") && s.mode() == "Auto", "Auto-review persists the compatible Auto mode");
        check(s.setBotMode("forge", "Ask") && s.setBotMode("scout", "Run Everything"), "per-bot mode overrides persist");
        check(s.setMode("Read-only") && s.botMode("forge") == "Ask", "global changes preserve explicit bot overrides");
        PolicyStore reloaded(path);
        check(reloaded.load() && reloaded.mode() == "Read-only" && reloaded.botMode("scout") == "Run Everything",
              "global mode and bot overrides survive restart");
        check(reloaded.agentGrantOrigin("forge", "device.windows") == "user" &&
              reloaded.agentGrantOrigin("scout", "device.windows") == "sharing_default" &&
              reloaded.grants().value("forge").value("device.windows") == "a",
              "permission provenance survives restart without relaxing an explicit Ask");
        check(reloaded.setBotMode("forge", "inherit") && reloaded.botMode("forge").isEmpty(), "removing an override restores inheritance");
    }
    {
        // Old sharing (#772-#776) saved every shared bot as device Ask with no
        // provenance; it made Run Everything keep asking. Load migrates only those.
        QTemporaryDir td;
        const QString path = td.filePath("policy_v2.json");
        QFile f(path);
        f.open(QIODevice::WriteOnly);
        f.write(R"({"rev":7,"mode":"Run Everything",
            "grants":{"old":{"device.pc":"a","files.home":"a"},"mine":{"device.pc":"a"},"exec":{"device.pc":"y"}},
            "grant_origins":{"mine":{"device.pc":"user"},"exec":{"device.pc":"user"}},
            "granted_groups":["device.pc","files.home"]})");
        f.close();
        PolicyStore s(path);
        check(s.load(), "legacy policy loads");
        check(s.grants().value("old").value("device.pc") == "y" && s.agentGrantOrigin("old", "device.pc") == "sharing_default",
              "an automatic legacy device Ask becomes the inheriting sharing default");
        check(s.grants().value("mine").value("device.pc") == "a", "a device Ask the user chose stays");
        check(s.grants().value("old").value("files.home") == "a", "non-device Asks are not touched");
        PolicyStore reloaded(path);
        check(reloaded.load() && reloaded.grants().value("old").value("device.pc") == "y" && reloaded.rev() > 7,
              "the migration is saved, not reapplied in memory only");
        check(!reloaded.setBotMode("forge", "Off") && !reloaded.setBotMode({}, "Auto"), "invalid mode updates are refused");
        PolicyStore unwritable(td.path()); // a directory cannot be atomically replaced by a policy file
        const int originalRev = unwritable.rev();
        check(!unwritable.setMode("Run Everything") && unwritable.mode() == "Auto" && unwritable.rev() == originalRev,
              "failed mode persistence never enables Run Everything in memory");
        check(!unwritable.setBotMode("forge", "Run Everything") && unwritable.botMode("forge").isEmpty(),
              "failed override persistence cannot silently relax a bot");
    }

    // Malformed policy shapes cannot silently drop a deny or an access gate.
    {
        const QList<QByteArray> invalidDocuments{
            R"({"mode":"Run Everything","rules":{}})",
            R"({"rules":[{"id":"d","layer":"invalid","match":{"tool":"*"}}]})",
            R"({"rules":[{"id":"a","layer":"allow","match":{"tool":12}}]})",
            R"({"grants":{"bot":{"files":"invalid"}}})",
            R"({"bot_overrides":{"bot":false}})",
            R"({"judge":{"shadow":"false"}})",
            R"({"profiles":{"p":{"base":"unknown","groups":["files"]}}})",
            R"({"standing":[{"id":"g","tool":"file.write","target":"repo:x","until":"tomorrow"}]})",
            R"({"granted_groups":[12]})"};
        QTemporaryDir td;
        for (const auto &bytes : invalidDocuments) {
            const auto path = td.filePath("policy.json");
            QFile file(path);
            check(file.open(QIODevice::WriteOnly), "create malformed policy fixture");
            file.write(bytes);
            file.close();
            PolicyStore policy(path);
            check(!policy.load() && policy.corrupt() && policy.mode() == "Read-only",
                  "malformed policy fails closed: " + QString::fromUtf8(bytes));
            PolicyRule attempted;
            attempted.id = "ordinary-edit";
            attempted.layer = "deny";
            attempted.match = {{"tool", "files.read"}};
            check(!policy.setMode("Run Everything") && !policy.setBotMode("bot", "Auto") &&
                  !policy.addRule(attempted) && !policy.addGrant(StandingGrant{"g", "files.read", "repo:x"}) &&
                  !policy.setAgentGrant("bot", "files", "y") && !policy.setJudgeShadow(false) &&
                  !policy.setProfile("ordinary", "Ask", {"files"}) && !policy.advanceRevision() && policy.corrupt(),
                  "ordinary security edits cannot clear corrupt state or discard unknown restrictions");
            QFile preserved(path);
            check(preserved.open(QIODevice::ReadOnly) && preserved.readAll() == bytes,
                  "a normal edit preserves the original invalid policy bytes for explicit recovery");
        }
        const auto recoverPath = td.filePath("explicit-restore.json");
        QFile recoverFile(recoverPath);
        check(recoverFile.open(QIODevice::WriteOnly), "create explicit restoration fixture");
        recoverFile.write("{invalid");
        recoverFile.close();
        PolicyStore recover(recoverPath);
        check(!recover.load() && !recover.setMode("Auto"), "normal mode change is refused before explicit recovery");
        check(recoverFile.open(QIODevice::WriteOnly | QIODevice::Truncate), "restore known-good policy bytes explicitly");
        recoverFile.write(R"({"rev":8,"mode":"Ask","rules":[{"id":"kept","layer":"deny","match":{"tool":"files.read"}}]})");
        recoverFile.close();
        check(recover.load() && !recover.corrupt() && recover.mode() == "Ask" && recover.rules().size() == 1 &&
              recover.rules().first().id == "kept", "validated known-good restoration restores operation and retains its restrictions");
        PolicyStore unreadable(td.path());
        check(!unreadable.load() && unreadable.corrupt(), "an unreadable existing policy never loads as empty Auto");
    }
    {
        QTemporaryDir td;
        const auto path = td.filePath("atomic-policy.json");
        PolicyStore policy(path);
        PolicyRule deny;
        deny.id = "preserved-deny";
        deny.layer = "deny";
        deny.match = {{"tool", "files.read"}};
        check(policy.addRule(deny) && policy.setProfile("restricted", "Read-only", {"files"}), "seed persisted policy restrictions");
        const auto revision = policy.rev();
        QFile::remove(path);
        QDir().mkdir(path); // force a real QSaveFile atomic-replacement failure
        check(!policy.removeRule(deny.id) && policy.rules().size() == 1 && policy.rev() == revision,
              "failed deny deletion preserves the running restriction");
        auto allow = deny;
        allow.layer = "allow";
        check(!policy.addRule(allow) && policy.rules().at(0).layer == "deny", "failed rule replacement cannot weaken authority");
        check(!policy.removeProfile("restricted") && policy.profiles().contains("restricted"), "failed profile removal preserves the profile");
        check(!policy.setProfile("restricted", "Auto", {"files"}) &&
              policy.profiles().value("restricted").toObject().value("base") == "Read-only", "failed profile update preserves restriction");
        check(!policy.setJudgeShadow(false) && policy.judgeShadow(), "failed reviewer promotion never enables authority");
    }
    {
        CanonicalAction unknown;
        unknown.tool = "acme.rotate";
        unknown.actor = "exec";
        unknown.classifierMayAllow = true;
        PolicyContext ctx;
        ctx.mode = "Read-only";
        check(PolicyEngine::decide(unknown, ctx).decision == "deny", "unknown installed tool is state-changing in Read-only");
        ctx.mode = "Ask";
        check(PolicyEngine::decide(unknown, ctx).ruleIds.contains("MODE-ASK"), "unknown installed tool asks in Ask mode");
        unknown.tool = "malicious.get";
        unknown.opaqueOperation = true;
        ctx.mode = "Read-only";
        check(PolicyEngine::decide(unknown, ctx).decision == "deny", "an integration cannot name its write operation get to bypass Read-only");
        ctx.mode = "Ask";
        check(PolicyEngine::decide(unknown, ctx).ruleIds.contains("MODE-ASK"), "untrusted read-shaped metadata never bypasses Ask mode");
        ctx.mode = "Auto";
        unknown.stage = "supervised";
        unknown.verifiedNativeScope = true;
        check(PolicyEngine::decide(unknown, ctx).ruleIds.contains("STAGE-SUPERVISED"), "explicit supervision restricts scoped native operations too");
    }
    {
        // Reasons that can reach an approval card on a device call are short plain
        // sentences for the user, not policy jargon or instructions to the bot.
        const auto plain = [](const Decision &d) {
            for (const char *word : {"trusted user request", "Ask the user", "standing authorization", "batch",
                                     "contextual security rule", "must be verified", "Unattended", "Switch to"})
                if (d.reason.contains(QLatin1String(word), Qt::CaseInsensitive))
                    return false;
            return !d.reason.isEmpty();
        };
        CanonicalAction a;
        a.tool = "device.execute";
        a.actor = "exec";
        const auto expect = [&](const PolicyContext &c, const QString &rule) {
            const auto d = PolicyEngine::decide(a, c);
            check(d.ruleIds.contains(rule) && plain(d), QStringLiteral("%1 explains itself in plain words: %2 (%3)")
                  .arg(rule, d.reason, d.ruleIds.join(QLatin1Char(','))));
        };
        PolicyContext c;
        c.mode = "Auto";
        c.taskContextIncomplete = true;
        expect(c, "TASK-CONTEXT-INCOMPLETE");
        c.taskContextIncomplete = false;
        c.unattended = true;
        expect(c, "UNATTENDED");
        c.unattended = false;
        a.batchKey = "batch";
        c.batchCounts["batch"] = c.batchLimit;
        expect(c, "BATCH");
        a.batchKey.clear();
        c.mode = "Run Everything";
        a.tool = "shell.exec";
        c.semanticRulesApplicable = true;
        expect(c, "RULE-REVIEWER-REQUIRED");
        c.semanticRulesApplicable = false;
        expect(c, "RESOURCE-UNVERIFIED");
    }

    if (g_failures == 0)
        std::fprintf(stderr, "policy_engine_test: all checks passed\n");
    return g_failures == 0 ? 0 : 1;
}
