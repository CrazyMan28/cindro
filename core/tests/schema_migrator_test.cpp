// ctest: E06.01 schema_version table + migration runner.
//
//  * fresh DB: every store lands at its latest version, one row per component
//  * legacy fixtures (oldest + partially-ALTERed jarvis.db, no schema_version):
//    every store adopts it as baseline, missing columns are added, data is kept
//  * reopening applies nothing (idempotent)
//  * a failing step rolls back completely and blocks later steps
//  * steps must be numbered 1..N; a DB newer than the build is left alone

#include "jarvis/AuditLog.h"
#include "jarvis/KanbanStore.h"
#include "jarvis/MemoryStore.h"
#include "jarvis/Scheduler.h"
#include "jarvis/SchemaMigrator.h"
#include "jarvis/SessionStore.h"

#include <QCoreApplication>
#include <QFile>
#include <QSqlDatabase>
#include <QSqlQuery>
#include <QTemporaryDir>

#include <cstdio>

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", msg); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", msg); }
}

QString fixturesDir()
{
    const QString env = qEnvironmentVariable("JARVIS_TEST_FIXTURES");
    return env.isEmpty() ? QStringLiteral(JARVIS_SOURCE_FIXTURES) : env;
}

// Load a ';'-terminated SQL fixture into a fresh DB file.
bool loadFixture(const QString &dbPath, const QString &fixture)
{
    QFile f(fixturesDir() + QLatin1Char('/') + fixture);
    if (!f.open(QIODevice::ReadOnly))
        return false;
    QString sql;
    for (const QString &line : QString::fromUtf8(f.readAll()).split(QLatin1Char('\n')))
        if (!line.trimmed().startsWith(QStringLiteral("--")))
            sql += line + QLatin1Char('\n');
    bool ok = true;
    {
        QSqlDatabase db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), QStringLiteral("fixture"));
        db.setDatabaseName(dbPath);
        ok = db.open();
        for (const QString &stmt : sql.split(QLatin1Char(';'))) {
            if (!ok || stmt.trimmed().isEmpty())
                continue;
            QSqlQuery q(db);
            if (!q.exec(stmt)) {
                std::fprintf(stderr, "fixture stmt failed: %s\n", qPrintable(stmt.left(80)));
                ok = false;
            }
        }
        db.close();
    }
    QSqlDatabase::removeDatabase(QStringLiteral("fixture"));
    return ok;
}

struct Probe {
    QSqlDatabase db;
    explicit Probe(const QString &path)
    {
        db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), QStringLiteral("probe"));
        db.setDatabaseName(path);
        db.open();
    }
    ~Probe()
    {
        db.close();
        db = QSqlDatabase();
        QSqlDatabase::removeDatabase(QStringLiteral("probe"));
    }
    int version(const char *component) { return SchemaMigrator::currentVersion(db, QString::fromLatin1(component)); }
    bool col(const char *t, const char *c) { return SchemaMigrator::hasColumn(db, QString::fromLatin1(t), QString::fromLatin1(c)); }
    int count(const QString &sql)
    {
        QSqlQuery q(db);
        return (q.exec(sql) && q.next()) ? q.value(0).toInt() : -1;
    }
    QString str(const QString &sql)
    {
        QSqlQuery q(db);
        return (q.exec(sql) && q.next()) ? q.value(0).toString() : QString();
    }
};

// Open (and therefore migrate) every jarvis.db store against `path`.
bool openAll(const QString &path)
{
    SessionStore s; MemoryStore m; Scheduler sch; KanbanStore k; AuditLog a;
    const bool ok = s.open(path, QStringLiteral("t-s")) && m.open(path, QStringLiteral("t-m")) &&
                    sch.open(path, QStringLiteral("t-sch")) && k.open(path, QStringLiteral("t-k")) &&
                    a.open(path, QStringLiteral("t-a"));
    if (!ok)
        std::fprintf(stderr, "open errors: s=%s m=%s sch=%s k=%s a=%s\n",
                     qPrintable(s.lastError()), qPrintable(m.lastError()),
                     qPrintable(sch.lastError()), qPrintable(k.lastError()),
                     qPrintable(a.lastError()));
    return ok;
}

void expectCurrentSchema(Probe &p, const char *label)
{
    char buf[256];
    auto c = [&](bool cond, const char *what) {
        std::snprintf(buf, sizeof buf, "%s: %s", label, what);
        check(cond, buf);
    };
    c(p.version("sessions") == 7, "sessions at v7 (companion turn correlation)");
    c(p.version("memory") == 2, "memory at v2");
    c(p.version("scheduler") == 4, "scheduler at v4");
    c(p.version("work_queue") == 7, "work_queue at v7 (revision proofs)");
    c(p.version("audit") == 3, "audit at v3 (hash chain + actor)");
    c(p.col("sessions", "parent_session_id") && p.col("sessions", "agent") &&
          p.col("sessions", "goals") && p.col("sessions", "continuation_count") &&
          p.col("sessions", "target_ref") && p.col("sessions", "standing_bot_id") &&
          p.col("sessions", "provider_device_id") && p.col("sessions", "provider_environment"),
      "sessions has every later column");
    c(p.col("mcp_servers", "env"), "mcp_servers.env");
    c(p.col("plugins", "verified") && p.col("plugins", "granted_perms"), "plugins verified/granted_perms");
    c(p.col("memories", "scope") && p.col("memories", "entity_ref"), "memories scope/entity_ref");
    c(p.col("schedules", "target_ref") && p.col("schedules", "report_thread") &&
          p.col("schedules", "webhook_token"),
      "schedules workflow columns");
    c(p.col("events", "message_id"), "user messages have a stable ID column");
    c(p.col("events", "inbox_message_id"), "teammate messages have a separate stable ID column");
    c(p.count(QStringLiteral("SELECT COUNT(*) FROM sqlite_master WHERE name IN "
                             "('companion_turns','idx_companion_one_running')")) == 2,
      "companion turn correlation and one-running constraint exist");
    c(p.col("events", "widget_id") && p.col("events", "widget_live") && p.col("events", "attachment_id"),
      "widgets and attachments have scoped event index columns");
    c(p.col("audit", "prev_hash") && p.col("audit", "hash") && p.col("audit", "actor"),
      "audit chain + actor columns");
    c(p.count(QStringLiteral("SELECT COUNT(*) FROM sqlite_master WHERE name IN "
                             "('tasks','push_tokens','entities','memory_links','memories_fts')")) == 5,
      "tables added after the fixture exist");
}

} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir tmp;
    check(tmp.isValid(), "temp dir");

    // --- 1) fresh database ----------------------------------------------------
    {
        const QString path = tmp.filePath(QStringLiteral("fresh.db"));
        check(openAll(path), "fresh: all stores open");
        Probe p(path);
        expectCurrentSchema(p, "fresh");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM schema_version")) == 5,
              "fresh: one schema_version row per component");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM schema_migrations")) == 23,
              "fresh: twenty-three schema steps logged");
        check(p.str(QStringLiteral("SELECT description FROM schema_migrations WHERE component='sessions' AND version=1"))
                  .indexOf(QStringLiteral("adopted")) < 0,
              "fresh: baseline not marked as adopted");
    }

    // --- 2) oldest legacy fixture ---------------------------------------------
    {
        const QString path = tmp.filePath(QStringLiteral("legacy_v0.db"));
        check(loadFixture(path, QStringLiteral("legacy_jarvis_db_v0.sql")), "v0 fixture loaded");
        {
            Probe p(path);
            check(!p.col("sessions", "goals") && !p.col("plugins", "verified"),
                  "v0 fixture really is the old shape");
            check(p.count(QStringLiteral("SELECT COUNT(*) FROM sqlite_master WHERE name='schema_version'")) == 0,
                  "v0 fixture has no schema_version");
        }
        {
            SessionStore s;
            check(s.open(path, QStringLiteral("v0-s")), "v0: SessionStore opens");
            const auto row = s.get(QStringLiteral("s-legacy-1"));
            check(row.has_value() && row->title == QStringLiteral("Legacy chat"),
                  "v0: legacy session row kept");
            check(row && row->goals.isEmpty() && row->continuationCount == 0 && row->standingBotId.isEmpty() &&
                      row->providerDeviceId.isEmpty() && row->providerEnvironment.isEmpty(),
                  "v0: new columns default on legacy rows");
        }
        check(openAll(path), "v0: every store opens the legacy DB");
        Probe p(path);
        expectCurrentSchema(p, "v0");
        check(p.str(QStringLiteral("SELECT description FROM schema_migrations "
                                   "WHERE component='sessions' AND version=1"))
                  .contains(QStringLiteral("adopted existing schema")),
              "v0: sessions baseline recorded as adopted");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM memories WHERE id='m-legacy-1' AND scope='global'")) == 1,
              "v0: legacy memory kept with default scope");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM work_queue WHERE id='wq-legacy-1'")) == 1,
              "v0: legacy work item kept");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM schedules WHERE id='sch-legacy-1' AND target_ref IS NULL")) == 1,
              "v0: legacy schedule kept");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM audit WHERE hash IS NULL OR hash=''")) == 0,
              "v0: every legacy audit row chained");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM audit WHERE summary LIKE '%sk-legacyLEAKED%'")) == 0,
              "v0: secret in a legacy audit summary redacted by the chain backfill");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM audit WHERE id=3 AND risk='low'")) == 1,
              "v0: NULL legacy risk normalised to low");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM audit WHERE actor='daemon'")) == 3,
              "v0: legacy rows without an actor read as 'daemon'");
        AuditLog a;
        check(a.open(path, QStringLiteral("v0-a")), "v0: audit reopen");
        const AuditVerifyResult vr = a.verify();
        check(vr.ok && vr.rows == 3, "v0: backfilled legacy chain verifies");
        check(a.record(QStringLiteral("t"), true, QStringLiteral("low"), QStringLiteral("after")) == 4 &&
                  a.verify().ok,
              "v0: new rows chain onto the backfilled history");
    }

    // --- 3) partially migrated fixture ----------------------------------------
    {
        const QString path = tmp.filePath(QStringLiteral("legacy_partial.db"));
        check(loadFixture(path, QStringLiteral("legacy_jarvis_db_partial.sql")), "partial fixture loaded");
        check(openAll(path), "partial: every store opens");
        Probe p(path);
        expectCurrentSchema(p, "partial");
        check(p.str(QStringLiteral("SELECT agent FROM sessions WHERE id='s-mid-1'")) == QStringLiteral("researcher"),
              "partial: pre-existing ALTERed column data kept");
        check(p.str(QStringLiteral("SELECT scope FROM memories WHERE id='m-mid-1'")) == QStringLiteral("agent"),
              "partial: memories.scope value kept");
        check(p.str(QStringLiteral("SELECT target_ref FROM schedules WHERE id='sch-mid-1'")) == QStringLiteral("proxmox-lab"),
              "partial: schedules.target_ref value kept");

        // --- 4) reopening applies nothing -------------------------------------
        const int logged = p.count(QStringLiteral("SELECT COUNT(*) FROM schema_migrations"));
        check(openAll(path), "partial: reopen");
        check(p.count(QStringLiteral("SELECT COUNT(*) FROM schema_migrations")) == logged,
              "reopen is a no-op (no new steps logged)");
    }

    // --- 5) runner semantics on a scratch component ----------------------------
    {
        const QString path = tmp.filePath(QStringLiteral("runner.db"));
        QSqlDatabase db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), QStringLiteral("runner"));
        db.setDatabaseName(path);
        check(db.open(), "runner db open");
        {
            SchemaMigrator m(db, QStringLiteral("demo"));
            m.addStep(1, QStringLiteral("t1"), QStringList{QStringLiteral("CREATE TABLE t1(a INTEGER)")});
            m.addStep(2, QStringLiteral("t2"), QStringList{QStringLiteral("CREATE TABLE t2(a INTEGER)")});
            const auto r = m.run();
            check(r.ok && r.fromVersion == 0 && r.toVersion == 2 && r.applied.size() == 2,
                  "runner: steps 1..2 applied in order");
            check(!r.adoptedBaseline, "runner: no probe table -> not an adoption");
        }
        {
            // Step 3 creates a table, inserts, then fails: everything must roll
            // back and step 4 must never run.
            SchemaMigrator m(db, QStringLiteral("demo"));
            m.addStep(1, QStringLiteral("t1"), QStringList{QStringLiteral("CREATE TABLE t1(a INTEGER)")});
            m.addStep(2, QStringLiteral("t2"), QStringList{QStringLiteral("CREATE TABLE t2(a INTEGER)")});
            m.addStep(3, QStringLiteral("broken"), QStringList{
                QStringLiteral("CREATE TABLE t3(a INTEGER)"),
                QStringLiteral("INSERT INTO t1 VALUES (42)"),
                QStringLiteral("THIS IS NOT SQL")});
            m.addStep(4, QStringLiteral("t4"), QStringList{QStringLiteral("CREATE TABLE t4(a INTEGER)")});
            const auto r = m.run();
            check(!r.ok && r.error.contains(QStringLiteral("v3")), "runner: failing step reported");
            check(SchemaMigrator::currentVersion(db, QStringLiteral("demo")) == 2,
                  "runner: version stays at the last good step");
            check(!SchemaMigrator::tableExists(db, QStringLiteral("t3")),
                  "runner: DDL of the failed step rolled back");
            QSqlQuery q(db);
            check(q.exec(QStringLiteral("SELECT COUNT(*) FROM t1")) && q.next() && q.value(0).toInt() == 0,
                  "runner: DML of the failed step rolled back");
            check(!SchemaMigrator::tableExists(db, QStringLiteral("t4")),
                  "runner: later steps not run after a failure");
        }
        {
            SchemaMigrator m(db, QStringLiteral("gaps"));
            m.addStep(1, QStringLiteral("a"), QStringList{QStringLiteral("SELECT 1")});
            m.addStep(3, QStringLiteral("c"), QStringList{QStringLiteral("SELECT 1")});
            check(!m.run().ok, "runner: a gap in step numbers is refused");
            SchemaMigrator d(db, QStringLiteral("dupes"));
            d.addStep(1, QStringLiteral("a"), QStringList{QStringLiteral("SELECT 1")});
            d.addStep(1, QStringLiteral("b"), QStringList{QStringLiteral("SELECT 1")});
            check(!d.run().ok, "runner: duplicate step numbers are refused");
        }
        {
            // A DB migrated by a newer build (rollback scenario) is left alone.
            SchemaMigrator m(db, QStringLiteral("demo"));
            m.addStep(1, QStringLiteral("t1"), QStringList{QStringLiteral("CREATE TABLE t1(a INTEGER)")});
            const auto r = m.run();
            check(r.ok && r.newerThanBuild && r.toVersion == 2 && r.applied.isEmpty(),
                  "runner: newer DB version accepted untouched");
        }
        const auto rows = SchemaMigrator::versions(db);
        check(rows.size() == 1 && rows[0].component == QStringLiteral("demo") && rows[0].version == 2,
              "runner: versions() lists components");
        db.close();
        db = QSqlDatabase();
        QSqlDatabase::removeDatabase(QStringLiteral("runner"));
    }

    if (g_failures) {
        std::fprintf(stderr, "\n%d check(s) FAILED\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "\nall schema migrator checks passed\n");
    return 0;
}
