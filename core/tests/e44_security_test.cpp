// E44 (close today's bypass paths) — core-level proofs.
//
//  * ControlTokens: admin token in a 0700 admin/ dir (0600), engine token at the
//    legacy control_token path, the pre-E44 single token ROTATED on upgrade,
//    stable across restarts, scrubChildEnvironment drops admin creds.
//  * AuditLog: every row carries an actor (provider-stamped or explicit), and
//    an old DB without the actor column is migrated in place.
//  * PluginSandbox::commandPlan: the bwrap / systemd-run argv a hook runs under.
//  * HookStore (E44.05 done-when): a hook CANNOT write outside its allowed paths
//    (real bwrap run when bwrap exists), CAN write inside them, cannot read the
//    admin-token dir, and with NO sandbox backend it fails closed (never runs).

#include "jarvis/AuditLog.h"
#include "jarvis/Config.h"
#include "jarvis/ControlTokens.h"
#include "jarvis/HookStore.h"
#include "jarvis/PluginSandbox.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonObject>
#include <QProcessEnvironment>
#include <QSqlDatabase>
#include <QSqlQuery>
#include <QTemporaryDir>

#include <cstdio>

static int g_failures = 0;

static void check(bool cond, const char *what)
{
    if (!cond) {
        std::fprintf(stderr, "  FAIL: %s\n", what);
        ++g_failures;
    } else {
        std::fprintf(stderr, "  ok:   %s\n", what);
    }
}

static QString slurp(const QString &path)
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly))
        return QString();
    return QString::fromUtf8(f.readAll()).trimmed();
}

static void writeFile(const QString &path, const QByteArray &bytes)
{
    QDir().mkpath(QFileInfo(path).absolutePath());
    QFile f(path);
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate))
        f.write(bytes);
}

static void testTokens(const QString &root)
{
    std::fprintf(stderr, "[ControlTokens]\n");
    const QString cfg = root + QStringLiteral("/cfg");
    // A pre-E44 install: one full-power control_token.
    writeFile(cfg + QStringLiteral("/control_token"), "legacy-full-power-token");

    jarvis::ControlTokens t;
    QString err;
    check(jarvis::ControlTokens::ensure(&t, &err, cfg), "ensure() succeeds");
    check(!t.admin.isEmpty() && !t.engine.isEmpty(), "both tokens present");
    check(t.admin != t.engine, "admin != engine");
    check(t.rotatedLegacy, "legacy single token flagged as rotated");
    check(t.engine != QStringLiteral("legacy-full-power-token") &&
              t.admin != QStringLiteral("legacy-full-power-token"),
          "the leaked pre-E44 token is valid for NEITHER role");
    check(slurp(cfg + QStringLiteral("/control_token")) == t.engine,
          "legacy control_token path now holds the ENGINE token");
    check(slurp(jarvis::ControlTokens::adminTokenPath(cfg)) == t.admin,
          "admin token stored at admin/admin_token");
    const QFileDevice::Permissions fp =
        QFileInfo(jarvis::ControlTokens::adminTokenPath(cfg)).permissions();
    check(!(fp & (QFileDevice::ReadGroup | QFileDevice::ReadOther |
                  QFileDevice::WriteGroup | QFileDevice::WriteOther)),
          "admin_token is owner-only (0600)");
    const QFileDevice::Permissions dp =
        QFileInfo(jarvis::ControlTokens::adminDir(cfg)).permissions();
    check(!(dp & (QFileDevice::ReadGroup | QFileDevice::ReadOther |
                  QFileDevice::ExeGroup | QFileDevice::ExeOther)),
          "admin/ dir is owner-only (0700)");

    jarvis::ControlTokens again;
    check(jarvis::ControlTokens::ensure(&again, &err, cfg), "second ensure() succeeds");
    check(again.admin == t.admin && again.engine == t.engine && !again.rotatedLegacy,
          "tokens are stable across restarts (no rotation)");
    check(jarvis::ControlTokens::readAdminToken(cfg) == t.admin, "readAdminToken()");

    // Fresh install (no legacy file): nothing to rotate.
    const QString fresh = root + QStringLiteral("/fresh");
    jarvis::ControlTokens f;
    check(jarvis::ControlTokens::ensure(&f, &err, fresh) && !f.rotatedLegacy &&
              f.admin != f.engine,
          "fresh install: two distinct tokens, not flagged rotated");

    QProcessEnvironment env;
    env.insert(QStringLiteral("JARVIS_ADMIN_TOKEN"), QStringLiteral("x"));
    env.insert(QStringLiteral("JARVIS_CONTROL_TOKEN"), QStringLiteral("y"));
    env.insert(QStringLiteral("PATH"), QStringLiteral("/usr/bin"));
    jarvis::ControlTokens::scrubChildEnvironment(env);
    check(!env.contains(QStringLiteral("JARVIS_ADMIN_TOKEN")) &&
              !env.contains(QStringLiteral("JARVIS_CONTROL_TOKEN")) &&
              env.contains(QStringLiteral("PATH")),
          "scrubChildEnvironment drops admin creds, keeps PATH");
    check(jarvis::ControlTokens::equals(QStringLiteral("abc"), QStringLiteral("abc")) &&
              !jarvis::ControlTokens::equals(QStringLiteral("abc"), QStringLiteral("abd")) &&
              !jarvis::ControlTokens::equals(QString(), QString()),
          "equals(): exact, and empty never matches");
}

static void testAudit(const QString &root)
{
    std::fprintf(stderr, "[AuditLog actor]\n");
    const QString db = root + QStringLiteral("/audit.db");
    {
        // An OLD schema (no actor column) with one row.
        QSqlDatabase d = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"),
                                                   QStringLiteral("old"));
        d.setDatabaseName(db);
        d.open();
        QSqlQuery q(d);
        q.exec(QStringLiteral("CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                              " ts INTEGER NOT NULL, tool TEXT NOT NULL, ok INTEGER NOT NULL,"
                              " risk TEXT, summary TEXT, session_id TEXT,"
                              " remote INTEGER NOT NULL DEFAULT 0)"));
        q.exec(QStringLiteral("INSERT INTO audit (ts,tool,ok) VALUES (1,'old.row',1)"));
        d.close();
    }
    QSqlDatabase::removeDatabase(QStringLiteral("old"));

    jarvis::AuditLog log;
    check(log.open(db, QStringLiteral("e44-audit")), "old DB opens + migrates");
    QString current = QStringLiteral("admin");
    log.setActorProvider([&current]() { return current; });
    log.record(QStringLiteral("policy.set_default"), true, QStringLiteral("high"),
               QStringLiteral("x"));
    current = QStringLiteral("engine");
    log.record(QStringLiteral("policy.set_default"), false, QStringLiteral("high"),
               QStringLiteral("forbidden"));
    log.recordAs(QStringLiteral("device:abc"), QStringLiteral("phone.policy.set"), true,
                 QStringLiteral("high"), QStringLiteral("y"));
    const QVector<jarvis::AuditRow> rows = log.list(10);
    check(rows.size() == 4, "4 rows (1 legacy + 3 new)");
    if (rows.size() == 4) {
        check(rows[0].actor == QStringLiteral("device:abc"), "explicit actor recorded");
        check(rows[1].actor == QStringLiteral("engine"), "provider actor (engine) recorded");
        check(rows[2].actor == QStringLiteral("admin"), "provider actor (admin) recorded");
        check(rows[3].toJson().value(QStringLiteral("actor")).toString() ==
                  QStringLiteral("daemon"),
              "legacy row without actor reads as daemon");
        check(rows[1].toJson().value(QStringLiteral("actor")).toString() ==
                  QStringLiteral("engine"),
              "toJson() carries actor");
    }
}

static void testPlans()
{
    std::fprintf(stderr, "[PluginSandbox::commandPlan]\n");
    jarvis::CommandSandboxOptions o;
    o.readWritePaths = {QDir::tempPath()};
    o.maskPaths = {QDir::tempPath()};
    o.workDir = QDir::tempPath();
    QProcessEnvironment env;
    env.insert(QStringLiteral("PATH"), QStringLiteral("/usr/bin:/bin"));
    env.insert(QStringLiteral("JARVIS_ADMIN_TOKEN"), QStringLiteral("secret"));

    const jarvis::SandboxPlan b = jarvis::PluginSandbox::commandPlan(
        QStringLiteral("echo hi"), o, env, jarvis::SandboxBackend::Bwrap);
    const QString bj = b.arguments.join(QLatin1Char(' '));
    check(b.program == QStringLiteral("bwrap") && b.backend == QStringLiteral("bwrap"),
          "bwrap backend");
    check(bj.startsWith(QStringLiteral("--ro-bind / /")), "bwrap: root read-only");
    check(bj.contains(QStringLiteral("--bind ") + QDir::tempPath()), "bwrap: rw bind for grant");
    check(bj.contains(QStringLiteral("--unshare-net")), "bwrap: no network by default");
    check(bj.contains(QStringLiteral("--clearenv")) && !bj.contains(QStringLiteral("secret")),
          "bwrap: env cleared, admin token never passed");
    check(bj.indexOf(QStringLiteral("--tmpfs ") + QDir::tempPath()) >
              bj.indexOf(QStringLiteral("--bind ") + QDir::tempPath()),
          "bwrap: masks come after rw binds (mask wins)");
    check(b.arguments.mid(b.arguments.size() - 3) ==
              QStringList({QStringLiteral("sh"), QStringLiteral("-c"), QStringLiteral("echo hi")}),
          "bwrap: runs sh -c <command>");

    o.network = true;
    const jarvis::SandboxPlan s = jarvis::PluginSandbox::commandPlan(
        QStringLiteral("echo hi"), o, env, jarvis::SandboxBackend::SystemdRun);
    const QString sj = s.arguments.join(QLatin1Char(' '));
    check(s.program == QStringLiteral("systemd-run") && sj.contains(QStringLiteral("--pipe")) &&
              sj.contains(QStringLiteral("--wait")),
          "systemd-run backend: --pipe --wait");
    check(sj.contains(QStringLiteral("ProtectSystem=strict")) &&
              sj.contains(QStringLiteral("ProtectHome=read-only")) &&
              sj.contains(QStringLiteral("ReadWritePaths=") + QDir::tempPath()) &&
              sj.contains(QStringLiteral("InaccessiblePaths=") + QDir::tempPath()),
          "systemd-run: read-only system/home, rw grant, masked dir");
    check(!sj.contains(QStringLiteral("PrivateNetwork=yes")), "systemd-run: network grant honoured");

    const jarvis::SandboxPlan n = jarvis::PluginSandbox::commandPlan(
        QStringLiteral("echo hi"), o, env, jarvis::SandboxBackend::None);
    check(n.program.isEmpty() && n.backend.isEmpty(), "None backend => empty plan");
}

static void testHookConfinement(const QString &root)
{
    std::fprintf(stderr, "[HookStore confinement]\n");
    const QString home = root + QStringLiteral("/home");
    QDir().mkpath(home);
    qputenv("HOME", home.toUtf8());
    qunsetenv("XDG_CONFIG_HOME");
    qunsetenv("XDG_DATA_HOME");
    qunsetenv("JARVIS_CONFIG_DIR");
    qunsetenv("JARVIS_DATA_DIR");
    qunsetenv("JARVIS_HOOKS_ALLOW_UNSANDBOXED");

    const QString allowed = root + QStringLiteral("/allowed");
    const QString outside = root + QStringLiteral("/outside");
    QDir().mkpath(allowed);
    QDir().mkpath(outside);
    // Plant an admin token where a hook might go looking for it.
    jarvis::ControlTokens t;
    QString err;
    jarvis::ControlTokens::ensure(&t, &err);

    const QString cmd =
        QStringLiteral("echo inside > '%1/in.txt'; echo pwned > '%2/out.txt'; "
                       "echo pwned > \"$HOME/pwned.txt\"; "
                       "cat '%3' > \"%4/leak.txt\" 2>/dev/null; true")
            .arg(allowed, outside, jarvis::ControlTokens::adminTokenPath(), allowed);

    const bool haveBackend =
        jarvis::PluginSandbox::bwrapAvailable() || jarvis::PluginSandbox::systemdRunAvailable();

    {
        jarvis::HookStore h;
        check(!h.allowUnsandboxed(), "fail-closed by default (allowUnsandboxed=false)");
        check(h.addHook(QStringLiteral("Stop"), QString(), cmd, 20, {allowed}, false),
              "addHook with allow_write");
        check(!h.addHook(QStringLiteral("Stop"), QString(), cmd, 20,
                         {QStringLiteral("relative/path")}, false),
              "addHook rejects a relative allow_write path");
        const jarvis::HookOutcome out = h.run(QStringLiteral("Stop"), QJsonObject());
        const QString notes = out.notes.join(QLatin1Char('|'));
        std::fprintf(stderr, "    notes: %s\n", qPrintable(notes));
        check(!QFile::exists(outside + QStringLiteral("/out.txt")),
              "DONE-WHEN: hook cannot write outside its allowed paths");
        check(!QFile::exists(home + QStringLiteral("/pwned.txt")),
              "hook cannot write into $HOME");
        if (haveBackend) {
            check(slurp(allowed + QStringLiteral("/in.txt")) == QStringLiteral("inside"),
                  "hook CAN write inside its allowed path (it really ran, confined)");
            check(slurp(allowed + QStringLiteral("/leak.txt")).isEmpty(),
                  "hook cannot read the admin token (admin/ dir masked)");
        } else {
            std::fprintf(stderr, "    (no bwrap/systemd --user here: checking fail-closed)\n");
            check(!out.ranAny && notes.contains(QStringLiteral("no hook sandbox")),
                  "no backend => hook skipped (fail closed)");
        }
    }

    // Forced "no backend" (JARVIS_HOOK_SANDBOX=none) + default policy => skipped.
    QFile::remove(allowed + QStringLiteral("/in.txt"));
    qputenv("JARVIS_HOOK_SANDBOX", "none");
    {
        jarvis::HookStore h;
        h.load();
        const jarvis::HookOutcome out = h.run(QStringLiteral("Stop"), QJsonObject());
        check(!out.ranAny && !QFile::exists(allowed + QStringLiteral("/in.txt")) &&
                  !QFile::exists(outside + QStringLiteral("/out.txt")),
              "no sandbox backend => hook never runs (fail closed)");
        check(out.notes.join(QLatin1Char('|')).contains(QStringLiteral("hooks_allow_unsandboxed")),
              "skip note names the recovery switch");
        // Recovery: the user opted in -> it runs (unconfined) again.
        h.setAllowUnsandboxed(true);
        const jarvis::HookOutcome rec = h.run(QStringLiteral("Stop"), QJsonObject());
        check(rec.ranAny && QFile::exists(allowed + QStringLiteral("/in.txt")),
              "hooks_allow_unsandboxed recovery path runs the hook");
    }
    qunsetenv("JARVIS_HOOK_SANDBOX");
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir tmp;
    if (!tmp.isValid()) {
        std::fprintf(stderr, "FAIL: temp dir\n");
        return 1;
    }
    testTokens(tmp.path());
    testAudit(tmp.path());
    testPlans();
    testHookConfinement(tmp.path());
    if (g_failures) {
        std::fprintf(stderr, "\nFAIL e44_security_test: %d check(s) failed\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "\nPASS e44_security_test\n");
    return 0;
}
