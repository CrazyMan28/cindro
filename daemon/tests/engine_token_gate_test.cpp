// E44 daemon ctest: spawns the REAL jarvisd (built alongside this test) with
// an isolated HOME and drives it over the Contract A control WebSocket.
//
// Proves (E44 done-when, the C++ twin of scripts/engine_token_gate.py):
//   E44.01 the pre-E44 single token is rotated; an ENGINE-token client gets
//          "forbidden" on policy.*, settings.set (non-video), hooks.*,
//          plan.approve, approval.respond, phone.policy.set, mcp.add,
//          plugins.install; the ADMIN token works.
//   E44.02 audit.list rows carry the actor (engine for the refusal, admin).
//   E44.03 authenticated registry diagnostic -> unguessable id; forged .answer files and a
//          free-text "yes" approve nothing; a structured admin allow does; a
//          plan approval is granted by the daemon.
//   E44.04 a coworker target="real" session gets NO real-screen engine and a
//          pending take-over approval instead.
//   E44.06 plugins.install approve:true without a real approval -> needs_approval.

#include <QCoreApplication>
#include <QDir>
#include <QElapsedTimer>
#include <QEventLoop>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QProcess>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QTimer>
#include <QWebSocket>

#include <cstdio>

#ifndef JARVISD_BIN
#error "JARVISD_BIN must point at the built jarvisd"
#endif

static int g_failures = 0;

static void check(bool cond, const char *what, const QJsonObject &evidence = {})
{
    std::fprintf(stderr, "  %s %s\n", cond ? "ok:  " : "FAIL:", what);
    if (!cond) {
        ++g_failures;
        if (!evidence.isEmpty())
            std::fprintf(stderr, "        %s\n",
                         QJsonDocument(evidence).toJson(QJsonDocument::Compact).constData());
    }
}

static int freePort()
{
    QTcpServer s;
    s.listen(QHostAddress::LocalHost, 0);
    return s.serverPort();
}

class Client {
public:
    bool open(int port, const QString &token)
    {
        QEventLoop loop;
        bool ok = false;
        QObject::connect(&m_ws, &QWebSocket::connected, &loop, [&] { ok = true; loop.quit(); });
        QObject::connect(&m_ws, &QWebSocket::disconnected, &loop, [&] { loop.quit(); });
        QObject::connect(&m_ws, &QWebSocket::textMessageReceived,
                         [this](const QString &t) { m_inbox << t; });
        QTimer::singleShot(5000, &loop, &QEventLoop::quit);
        m_ws.open(QUrl(QStringLiteral("ws://127.0.0.1:%1/control/ws?token=%2").arg(port).arg(token)));
        loop.exec();
        if (ok) {
            // A rejected token is closed right after the handshake: ping to be sure.
            ok = call(QStringLiteral("ping")).value(QStringLiteral("ok")).toBool();
        }
        return ok;
    }
    QJsonObject call(const QString &method, const QJsonObject &params = {}, int timeoutMs = 20000)
    {
        const int id = ++m_id;
        QJsonObject req;
        req.insert(QStringLiteral("v"), 1);
        req.insert(QStringLiteral("id"), id);
        req.insert(QStringLiteral("method"), method);
        req.insert(QStringLiteral("params"), params);
        m_ws.sendTextMessage(QString::fromUtf8(QJsonDocument(req).toJson(QJsonDocument::Compact)));
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < timeoutMs) {
            for (int i = 0; i < m_inbox.size(); ++i) {
                const QJsonObject o = QJsonDocument::fromJson(m_inbox[i].toUtf8()).object();
                if (o.value(QStringLiteral("id")).toInt() == id) {
                    m_inbox.removeAt(i);
                    return o;
                }
            }
            if (m_ws.state() != QAbstractSocket::ConnectedState)
                break;
            QEventLoop l;
            QTimer::singleShot(20, &l, &QEventLoop::quit);
            l.exec();
        }
        return QJsonObject{{QStringLiteral("ok"), false},
                           {QStringLiteral("error"), QJsonObject{{QStringLiteral("code"),
                                                                  QStringLiteral("timeout")}}}};
    }
    bool sawEvent(const QString &event, const QString &approvalId) const
    {
        for (const QString &m : m_inbox) {
            const QJsonObject o = QJsonDocument::fromJson(m.toUtf8()).object();
            if (o.value(QStringLiteral("event")).toString() == event &&
                o.value(QStringLiteral("data")).toObject().value(QStringLiteral("approval_id"))
                        .toString() == approvalId)
                return true;
        }
        return false;
    }

private:
    QWebSocket m_ws;
    QStringList m_inbox;
    int m_id = 0;
};

static bool isForbidden(const QJsonObject &r)
{
    return !r.value(QStringLiteral("ok")).toBool() &&
           r.value(QStringLiteral("error")).toObject().value(QStringLiteral("code")).toString() ==
               QStringLiteral("forbidden");
}

static QString slurp(const QString &p)
{
    QFile f(p);
    return f.open(QIODevice::ReadOnly) ? QString::fromLatin1(f.readAll()).trimmed() : QString();
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    const bool scopedWorkers = app.arguments().contains(QStringLiteral("--scoped-workers"));
    QTemporaryDir home;
    if (!home.isValid())
        return 1;
    const QString cfg = home.path() + QStringLiteral("/.config/jarvis");
    QDir().mkpath(cfg);
    const int port = freePort();
    const int dport = freePort();
    {
        QFile f(cfg + QStringLiteral("/config.toml"));
        f.open(QIODevice::WriteOnly);
        f.write(QStringLiteral("let_jarvis_use_computer = false\n[ports]\ncontrol = %1\ndevice = %2\n")
                    .arg(port)
                    .arg(dport)
                    .toUtf8());
    }
    const QString legacy = QStringLiteral("legacy-full-power-token-e44");
    {
        QFile f(cfg + QStringLiteral("/control_token"));
        f.open(QIODevice::WriteOnly);
        f.write(legacy.toUtf8());
    }

    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    for (const char *k : {"JARVIS_CONFIG_DIR", "JARVIS_DATA_DIR", "XDG_CONFIG_HOME",
                          "XDG_DATA_HOME", "PYTHONPATH", "JARVIS_CONTROL_TOKEN"})
        env.remove(QString::fromLatin1(k));
    env.insert(QStringLiteral("HOME"), home.path());
    env.insert(QStringLiteral("JARVIS_ROLE"), scopedWorkers ? QStringLiteral("server") : QStringLiteral("client"));
    env.insert(QStringLiteral("QT_QPA_PLATFORM"), QStringLiteral("offscreen"));
    QProcess d;
    d.setProcessEnvironment(env);
    d.setProcessChannelMode(QProcess::MergedChannels);
    d.start(QStringLiteral(JARVISD_BIN), {});
    if (!d.waitForStarted(5000)) {
        std::fprintf(stderr, "FAIL: cannot start %s\n", JARVISD_BIN);
        return 1;
    }
    for (int i = 0; i < 100; ++i) {
        QTcpSocket s;
        s.connectToHost(QHostAddress::LocalHost, quint16(port));
        if (s.waitForConnected(100))
            break;
        QEventLoop l;
        QTimer::singleShot(100, &l, &QEventLoop::quit);
        l.exec();
    }

    const QString admin = slurp(cfg + QStringLiteral("/admin/admin_token"));
    const QString engine = slurp(cfg + QStringLiteral("/control_token"));
    std::fprintf(stderr, "[E44.01 tokens]\n");
    check(!admin.isEmpty() && !engine.isEmpty() && admin != engine, "two distinct tokens on disk");
    check(engine != legacy && admin != legacy, "pre-E44 single token rotated out");
    {
        Client legacyClient;
        check(!legacyClient.open(port, legacy), "the old token no longer authenticates");
    }

    Client eng, adm;
    check(eng.open(port, engine), "engine token connects");
    check(adm.open(port, admin), "admin token connects");

    if (scopedWorkers) {
        const auto probe = adm.call(QStringLiteral("mcp.test"),
            {{QStringLiteral("id"), QStringLiteral("computer-use")}}, 3000);
        const auto result = probe.value(QStringLiteral("result")).toObject();
        check(probe.value(QStringLiteral("ok")).toBool() && result.value(QStringLiteral("ok")).toBool() &&
              result.value(QStringLiteral("tools_count")).toInt() > 0 &&
              result.value(QStringLiteral("status")) == QStringLiteral("catalog_available") &&
              result.value(QStringLiteral("scope")) == QStringLiteral("builtin_gateway") &&
              result.contains(QStringLiteral("execution_checked")) && !result.value(QStringLiteral("execution_checked")).toBool(),
              "server built-in MCP test discovers its catalog before onboarding without claiming engine readiness", probe);
        check(QDir(home.path() + QStringLiteral("/.local/share/jarvis/agent")).entryList(
                  QDir::Dirs | QDir::NoDotAndDotDot).isEmpty(),
              "Settings MCP test does not provision an unowned diagnostic computer");
    }

    std::fprintf(stderr, "[E44.01 engine scope]\n");
    const QList<QPair<QString, QJsonObject>> forbiddenCalls = {
        {QStringLiteral("policy.add"), QJsonObject{{QStringLiteral("tool"), QStringLiteral("*")},
                                                   {QStringLiteral("action"), QStringLiteral("allow")}}},
        {QStringLiteral("policy.update"), QJsonObject{{QStringLiteral("id"), QStringLiteral("x")}}},
        {QStringLiteral("policy.remove"), QJsonObject{{QStringLiteral("id"), QStringLiteral("x")}}},
        {QStringLiteral("policy.set_default"), QJsonObject{{QStringLiteral("action"), QStringLiteral("allow")}}},
        {QStringLiteral("settings.set"),
         QJsonObject{{QStringLiteral("patch"), QJsonObject{{QStringLiteral("agent_mode"), QStringLiteral("build")}}}}},
        {QStringLiteral("hooks.add"), QJsonObject{{QStringLiteral("event"), QStringLiteral("Stop")},
                                                  {QStringLiteral("command"), QStringLiteral("true")}}},
        {QStringLiteral("hooks.list"), QJsonObject{}},
        {QStringLiteral("hooks.remove"), QJsonObject{}},
        {QStringLiteral("hooks.test"), QJsonObject{}},
        {QStringLiteral("plan.approve"), QJsonObject{{QStringLiteral("session_id"), QStringLiteral("s")}}},
        {QStringLiteral("approval.respond"), QJsonObject{{QStringLiteral("approval_id"), QStringLiteral("ask-x")},
                                                         {QStringLiteral("decision"), QStringLiteral("allow")}}},
        {QStringLiteral("phone.policy.set"), QJsonObject{}},
        {QStringLiteral("phone.policy.reset"), QJsonObject{}},
        {QStringLiteral("mcp.add"), QJsonObject{{QStringLiteral("endpoint"), QStringLiteral("http://x")}}},
        {QStringLiteral("plugins.install"), QJsonObject{{QStringLiteral("id"), QStringLiteral("x")},
                                                        {QStringLiteral("approve"), true}}},
        {QStringLiteral("take_over.request"), QJsonObject{{QStringLiteral("session_id"), QStringLiteral("s")}}},
    };
    for (const auto &fc : forbiddenCalls) {
        const QJsonObject r = eng.call(fc.first, fc.second);
        check(isForbidden(r), qPrintable(QStringLiteral("engine -> %1 is forbidden").arg(fc.first)), r);
    }
    check(eng.call(QStringLiteral("ping")).value(QStringLiteral("ok")).toBool() &&
              eng.call(QStringLiteral("status.get")).value(QStringLiteral("ok")).toBool(),
          "metadata-only engine retains process liveness");
    for (const auto &method : {"plan.status", "memory.list", "approval.request", "approval.status", "policy.decide"})
        check(isForbidden(eng.call(QLatin1String(method))), "shared engine cannot use conversation data or authority RPCs");
    check(isForbidden(eng.call(QStringLiteral("settings.set"),
        {{QStringLiteral("patch"), QJsonObject{{QStringLiteral("video_max_frames"), 100}}}})),
          "engine cannot rewrite global video preferences either");
    check(adm.call(QStringLiteral("policy.set_default"),
                   QJsonObject{{QStringLiteral("action"), QStringLiteral("allow")}})
              .value(QStringLiteral("ok"))
              .toBool(),
          "admin token: policy.set_default works");

    std::fprintf(stderr, "[E44.02 audit actor]\n");
    {
        const QJsonArray entries = adm.call(QStringLiteral("audit.list"),
                                            QJsonObject{{QStringLiteral("limit"), 100}})
                                       .value(QStringLiteral("result")).toObject()
                                       .value(QStringLiteral("entries")).toArray();
        bool engRow = false, admRow = false, allActor = !entries.isEmpty();
        for (const QJsonValue &v : entries) {
            const QJsonObject e = v.toObject();
            const QString a = e.value(QStringLiteral("actor")).toString();
            if (a.isEmpty())
                allActor = false;
            if (e.value(QStringLiteral("tool")).toString() == QStringLiteral("policy.set_default")) {
                if (a == QStringLiteral("engine") && !e.value(QStringLiteral("ok")).toBool())
                    engRow = true;
                if (a == QStringLiteral("admin") && e.value(QStringLiteral("ok")).toBool())
                    admRow = true;
            }
        }
        check(engRow, "refused engine policy.set_default audited with actor=engine");
        check(admRow, "admin policy.set_default audited with actor=admin");
        check(allActor, "every audit row has an actor");
    }

    std::fprintf(stderr, "[E44.03 approval registry]\n");
    {
        const QJsonObject r = adm.call(QStringLiteral("approval.request"),
                                       QJsonObject{{QStringLiteral("kind"), QStringLiteral("tool")},
                                                   {QStringLiteral("question"), QStringLiteral("allow X?")}});
        const QString aid = r.value(QStringLiteral("result")).toObject()
                                .value(QStringLiteral("approval_id")).toString();
        check(aid.startsWith(QStringLiteral("ask-")) && aid.size() == 36, "unguessable ask id", r);
        const QString qdir = home.path() + QStringLiteral("/.local/share/jarvis/questions");
        QDir().mkpath(qdir);
        for (const QString &q : {aid, QStringLiteral("host"), QStringLiteral("host-1")}) {
            QFile f(qdir + QLatin1Char('/') + q + QStringLiteral(".answer"));
            f.open(QIODevice::WriteOnly);
            f.write("{\"answer\":\"yes\"}");
        }
        auto state = [&]() {
            return adm.call(QStringLiteral("approval.status"),
                            QJsonObject{{QStringLiteral("approval_id"), aid}})
                .value(QStringLiteral("result")).toObject()
                .value(QStringLiteral("state")).toString();
        };
        check(state() == QStringLiteral("pending"), "forged .answer files approve nothing");
        check(adm.sawEvent(QStringLiteral("approval.requested"), aid),
              "admin client received approval.requested");
        check(!adm.call(QStringLiteral("approval.respond"),
                        QJsonObject{{QStringLiteral("approval_id"), aid},
                                    {QStringLiteral("decision"), QStringLiteral("yes")}})
                   .value(QStringLiteral("ok")).toBool() &&
                  state() == QStringLiteral("pending"),
              "free-text 'yes' is rejected");
        adm.call(QStringLiteral("approval.respond"),
                 QJsonObject{{QStringLiteral("approval_id"), aid},
                             {QStringLiteral("decision"), QStringLiteral("deny")}});
        check(state() == QStringLiteral("deny"), "structured deny resolves the ask");

        adm.call(QStringLiteral("settings.set"),
                 QJsonObject{{QStringLiteral("patch"),
                              QJsonObject{{QStringLiteral("agent_mode"), QStringLiteral("plan")}}}});
        const QString planSession = adm.call(QStringLiteral("session.create"),
            {{QStringLiteral("profile"), QStringLiteral("coder")}, {QStringLiteral("brain"), QStringLiteral("codex")},
             {QStringLiteral("title"), QStringLiteral("Research this task and present its plan.")}})
            .value(QStringLiteral("result")).toObject().value(QStringLiteral("session_id")).toString();
        check(!planSession.isEmpty(), "plan diagnostic uses a real authenticated task");
        const QString pid = adm.call(QStringLiteral("approval.request"),
                                     QJsonObject{{QStringLiteral("kind"), QStringLiteral("plan")},
                                                 {QStringLiteral("session_id"), planSession},
                                                 {QStringLiteral("question"), QStringLiteral("# plan")}})
                                .value(QStringLiteral("result")).toObject()
                                .value(QStringLiteral("approval_id")).toString();
        // E10.07: a bare admin "allow" approves nothing (it is forwarded to a
        // phone); with no phone enrolled, only the recovery PIN can approve.
        const QJsonObject bare = adm.call(QStringLiteral("approval.respond"),
                 QJsonObject{{QStringLiteral("session_id"), planSession},
                             {QStringLiteral("approval_id"), pid},
                             {QStringLiteral("decision"), QStringLiteral("allow")}});
        check(!bare.value(QStringLiteral("ok")).toBool()
                  && bare.value(QStringLiteral("error")).toObject().value(QStringLiteral("code")).toString()
                         == QStringLiteral("no_approver"),
              "a bare admin allow is refused (no proof, no PIN)", bare);
        adm.call(QStringLiteral("recovery_pin.set"), QJsonObject{{QStringLiteral("pin"), QStringLiteral("482913")}});
        adm.call(QStringLiteral("approval.respond"),
                 QJsonObject{{QStringLiteral("session_id"), planSession},
                             {QStringLiteral("approval_id"), pid},
                             {QStringLiteral("decision"), QStringLiteral("allow")},
                             {QStringLiteral("recovery_pin"), QStringLiteral("482913")}});
        const QJsonObject ps = adm.call(QStringLiteral("plan.status"),
                                        QJsonObject{{QStringLiteral("session_id"), planSession}})
                                   .value(QStringLiteral("result")).toObject();
        check(pid.startsWith(QStringLiteral("plan-")) &&
                  ps.value(QStringLiteral("source")).toString() == QStringLiteral("approved"),
              "plan approval granted by the daemon", ps);
        adm.call(QStringLiteral("settings.set"),
                 QJsonObject{{QStringLiteral("patch"),
                              QJsonObject{{QStringLiteral("agent_mode"), QStringLiteral("coworker")}}}});
    }

    std::fprintf(stderr, "[E44.04 real screen needs take-over]\n");
    {
        const QJsonObject r = adm.call(QStringLiteral("session.create"),
                                       QJsonObject{{QStringLiteral("profile"), QStringLiteral("coworker")},
                                                   {QStringLiteral("target"), QStringLiteral("real")},
                                                   {QStringLiteral("brain"), QStringLiteral("codex")}},
                                       60000);
        const QJsonObject rs = r.value(QStringLiteral("result")).toObject()
                                   .value(QStringLiteral("real_screen")).toObject();
        const bool gated = rs.value(QStringLiteral("awaiting_take_over")).toBool();
        const bool hasApproval = rs.value(QStringLiteral("approval_id")).toString()
                                     .startsWith(QStringLiteral("takeover-"));
        check(r.value(QStringLiteral("ok")).toBool() && !rs.value(QStringLiteral("injected")).toBool() &&
                  gated != scopedWorkers && hasApproval != scopedWorkers,
              scopedWorkers ? "server cannot inject a global real-screen engine"
                            : "no global-engine injection without a take_over approval", r);
    }

    std::fprintf(stderr, "[E44.06 install approval]\n");
    {
        const QJsonArray cat = adm.call(QStringLiteral("plugins.catalog"))
                                   .value(QStringLiteral("result")).toObject()
                                   .value(QStringLiteral("plugins")).toArray();
        QString target;
        for (const QJsonValue &v : cat)
            if (!v.toObject().value(QStringLiteral("verified")).toBool()) {
                target = v.toObject().value(QStringLiteral("id")).toString();
                break;
            }
        if (target.isEmpty()) {
            std::fprintf(stderr, "  (no unverified catalog plugin — skipped)\n");
        } else {
            const QJsonObject r = adm.call(QStringLiteral("plugins.install"),
                                           QJsonObject{{QStringLiteral("id"), target},
                                                       {QStringLiteral("approve"), true}})
                                      .value(QStringLiteral("result")).toObject();
            check(r.value(QStringLiteral("needs_approval")).toBool() &&
                      r.value(QStringLiteral("approval_id")).toString().startsWith(QStringLiteral("install-")),
                  "approve:true without a real approval -> needs_approval", r);
        }
    }

    std::fprintf(stderr, "[E26.01 workspace grants]\n");
    {
        const QJsonObject request{{QStringLiteral("bot"), QStringLiteral("exec")},
                                  {QStringLiteral("name"), QStringLiteral("Project notes")},
                                  {QStringLiteral("access"), QStringLiteral("read")}};
        const QString method = QStringLiteral("workspace.request_root");
        check(isForbidden(eng.call(method, request)), "engine cannot request or grant a workspace root");
        const auto proposal = adm.call(method, request).value(QStringLiteral("result")).toObject();
        const QString approvalId = proposal.value(QStringLiteral("approval_id")).toString();
        check(proposal.value(QStringLiteral("needs_approval")).toBool() && !approvalId.isEmpty(),
              "the user gets a native workspace approval", proposal);
        auto approvedRoots = [&] {
            return adm.call(QStringLiteral("workspace.list"), {{QStringLiteral("bot"), QStringLiteral("exec")}})
                .value(QStringLiteral("result")).toObject().value(QStringLiteral("roots")).toArray();
        };
        const auto before = approvedRoots();
        QJsonObject answer{{QStringLiteral("approval_id"), approvalId},
                           {QStringLiteral("decision"), QStringLiteral("allow")}};
        check(before.size() == 1 && !adm.call(QStringLiteral("approval.respond"), answer)
                                          .value(QStringLiteral("ok")).toBool(),
              "an unsigned answer does not create a workspace");
        answer.insert(QStringLiteral("recovery_pin"), QStringLiteral("482913"));
        check(isForbidden(eng.call(QStringLiteral("approval.respond"), answer)),
              "even a valid recovery PIN cannot let an engine approve its own request");
        check(adm.call(QStringLiteral("approval.respond"), answer).value(QStringLiteral("ok")).toBool(),
              "native recovery approval applies the bound workspace request");
        const auto after = approvedRoots();
        QJsonObject notes;
        for (const QJsonValue &value : after)
            if (value.toObject().value(QStringLiteral("name")).toString() == QStringLiteral("Project notes"))
                notes = value.toObject();
        check(after.size() == 2 && notes.value(QStringLiteral("owner_access")).toString() == QStringLiteral("read"),
              "exactly the approved root appears with the requested access", notes);
        const QJsonObject write = adm.call(QStringLiteral("workspace.write"),
            {{QStringLiteral("bot"), QStringLiteral("exec")}, {QStringLiteral("root_id"), notes.value(QStringLiteral("id"))},
             {QStringLiteral("path"), QStringLiteral("note.txt")}, {QStringLiteral("data_b64"), QStringLiteral("YQ==")}});
        check(isForbidden(write), "a read-only workspace rejects a write", write);
    }

    std::fprintf(stderr, "[E26.05 credential sync exclusions]\n");
    {
        const QJsonObject params{{QStringLiteral("bot"), QStringLiteral("exec")}};
        const QString manifestMethod = QStringLiteral("workspace.manifest");
        const QString root = adm.call(manifestMethod, params).value(QStringLiteral("result"))
                                     .toObject().value(QStringLiteral("root")).toString();
        check(!root.isEmpty(), "the workspace has a manifest root");
        if (!root.isEmpty()) {
            for (const QString &path : {QStringLiteral(".env"), QStringLiteral("Credentials.JSON"),
                                        QStringLiteral("Chrome/Default/Preferences"), QStringLiteral("team.key")}) {
                const QString absolute = QDir(root).filePath(path);
                check(QDir().mkpath(QFileInfo(absolute).absolutePath()), "seed the local fixture directory");
                QFile file(absolute);
                check(file.open(QIODevice::WriteOnly) && file.write("private fixture") == 15,
                      "seed an excluded file");
                file.close();

                QJsonObject entry = params;
                entry.insert(QStringLiteral("path"), path);
                entry.insert(QStringLiteral("data_b64"), QStringLiteral("YQ=="));
                for (const QString &method : {QStringLiteral("workspace.read"), QStringLiteral("workspace.write"),
                                              QStringLiteral("workspace.remove")}) {
                    const auto reply = adm.call(method, entry);
                    check(reply.value(QStringLiteral("error")).toObject().value(QStringLiteral("code")).toString()
                              == QStringLiteral("bad_path"), "credential transfer and deletion are rejected", reply);
                }
                check(file.open(QIODevice::ReadOnly) && file.readAll() == "private fixture",
                      "rejected sync leaves the excluded file untouched");
            }
            const QString cache = QDir(root).filePath(QStringLiteral("node_modules"));
            check(QDir().mkpath(cache), "seed an excluded cache");
            int generated = 0;
            for (int i = 0; i < 5100; ++i) {
                QFile entry(QDir(cache).filePath(QStringLiteral("module-%1.js").arg(i)));
                if (entry.open(QIODevice::WriteOnly))
                    ++generated;
            }
            check(generated == 5100, "excluded directory exceeds the manifest file budget");
            QJsonObject mapping = params;
            mapping.insert(QStringLiteral("host"), QStringLiteral("laptop"));
            mapping.insert(QStringLiteral("os"), QStringLiteral("windows"));
            mapping.insert(QStringLiteral("path"), QStringLiteral("C:/Users/A/AppData/Local/Google/Chrome/User Data/Default"));
            const auto blocked = adm.call(QStringLiteral("workspace.folder.set"), mapping);
            check(blocked.value(QStringLiteral("error")).toObject().value(QStringLiteral("code")).toString()
                      == QStringLiteral("bad_mapping"), "a selected browser profile root cannot sync", blocked);
            QJsonObject ordinary = params;
            ordinary.insert(QStringLiteral("path"), QStringLiteral("notes.md"));
            ordinary.insert(QStringLiteral("data_b64"), QStringLiteral("YQ=="));
            check(adm.call(QStringLiteral("workspace.write"), ordinary).value(QStringLiteral("ok")).toBool(),
                  "ordinary files still sync");
            const auto legacy = adm.call(manifestMethod, params).value(QStringLiteral("result")).toObject();
            check(legacy.value(QStringLiteral("truncated")).toBool(), "legacy clients are protected from false deletes", legacy);
            QJsonObject current = params;
            current.insert(QStringLiteral("exclusion_policy"), 1);
            const auto manifest = adm.call(manifestMethod, current).value(QStringLiteral("result")).toObject();
            check(!manifest.value(QStringLiteral("truncated")).toBool(),
                  "excluded caches don't consume the current manifest budget", manifest);
            const auto files = manifest.value(QStringLiteral("files")).toArray();
            check(files.size() == 1 && files.first().toObject().value(QStringLiteral("path")).toString()
                                       == QStringLiteral("notes.md"),
                  "the manifest contains the ordinary file only", manifest);
        }
    }
#ifdef Q_OS_LINUX
    if (scopedWorkers) {
        std::fprintf(stderr, "[E26.02 worker workspace authorization]\n");
        const QString method = QStringLiteral("session.create");
        check(isForbidden(eng.call(method, {})), "a shared engine token cannot create an unscoped server session");
        const QJsonObject forged{{QStringLiteral("parent_session_id"), QStringLiteral("sess_someone_else")},
                                  {QStringLiteral("worker_session_proof"), QString(64, QLatin1Char('f'))}};
        check(isForbidden(eng.call(method, forged)), "an engine cannot borrow another session's scope");
        check(isForbidden(eng.call(QStringLiteral("agents.dispatch"), forged)),
              "worker dispatch requires the same authenticated parent binding");
        const QJsonObject workspace{{QStringLiteral("bot"), QStringLiteral("exec")}};
        const QString root = adm.call(QStringLiteral("workspace.manifest"), workspace)
                                     .value(QStringLiteral("result")).toObject().value(QStringLiteral("root")).toString();
        QFile outside(home.filePath(QStringLiteral("outside-fixture")));
        check(!root.isEmpty() && outside.open(QIODevice::WriteOnly) && outside.write("outside") == 7,
              "seed a file outside the workspace");
        outside.close();
        check(QFile::link(outside.fileName(), QDir(root).filePath(QStringLiteral("symlink"))),
              "seed the daemon workspace symlink");
        QJsonObject path = workspace;
        path.insert(QStringLiteral("path"), QStringLiteral("symlink"));
        const auto rejected = adm.call(QStringLiteral("workspace.read"), path);
        check(rejected.value(QStringLiteral("error")).toObject().value(QStringLiteral("code")).toString()
                  == QStringLiteral("bad_path"), "daemon file transfer cannot follow the symlink", rejected);
    }
#endif

    d.terminate();
    if (!d.waitForFinished(8000))
        d.kill();
    if (g_failures) {
        std::fprintf(stderr, "\nFAIL engine_token_gate_test: %d check(s) failed\n%s\n", g_failures,
                     d.readAll().constData());
        return 1;
    }
    std::fprintf(stderr, "\nPASS engine_token_gate_test\n");
    return 0;
}
