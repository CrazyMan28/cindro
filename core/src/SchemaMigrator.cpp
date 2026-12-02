#include "jarvis/SchemaMigrator.h"

#include <QDateTime>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>

#include <algorithm>
#include <utility>

namespace jarvis {

SchemaMigrator::SchemaMigrator(QSqlDatabase db, QString component)
    : m_db(std::move(db)), m_component(std::move(component))
{
}

void SchemaMigrator::addStep(int version, const QString &description, StepFn fn)
{
    m_steps.push_back(Step{version, description, std::move(fn)});
}

void SchemaMigrator::addStep(int version, const QString &description, const QStringList &sql)
{
    addStep(version, description, [sql](QSqlDatabase &db, QString *err) {
        for (const QString &s : sql)
            if (!SchemaMigrator::exec(db, s, err))
                return false;
        return true;
    });
}

int SchemaMigrator::latestVersion() const
{
    int v = 0;
    for (const Step &s : m_steps)
        v = std::max(v, s.version);
    return v;
}

bool SchemaMigrator::exec(QSqlDatabase &db, const QString &sql, QString *err)
{
    QSqlQuery q(db);
    if (!q.exec(sql)) {
        if (err)
            *err = q.lastError().text() + QStringLiteral(" [") + sql.left(120) + QStringLiteral("]");
        return false;
    }
    return true;
}

bool SchemaMigrator::tableExists(QSqlDatabase &db, const QString &table)
{
    QSqlQuery q(db);
    q.prepare(QStringLiteral(
        "SELECT 1 FROM sqlite_master WHERE type IN ('table','view') AND name=?"));
    q.addBindValue(table);
    return q.exec() && q.next();
}

bool SchemaMigrator::hasColumn(QSqlDatabase &db, const QString &table, const QString &column)
{
    QSqlQuery q(db);
    if (!q.exec(QStringLiteral("PRAGMA table_info(%1)").arg(table)))
        return false;
    while (q.next())
        if (q.value(1).toString().compare(column, Qt::CaseInsensitive) == 0)
            return true;
    return false;
}

bool SchemaMigrator::addColumnIfMissing(QSqlDatabase &db, const QString &table,
                                        const QString &column, const QString &decl,
                                        QString *err)
{
    if (hasColumn(db, table, column))
        return true;
    return exec(db,
                QStringLiteral("ALTER TABLE %1 ADD COLUMN %2 %3").arg(table, column, decl),
                err);
}

bool SchemaMigrator::ensureMetaTables(QString *err)
{
    // A connection-level setting, harmless to repeat: wait (rather than fail)
    // when another connection to the same file holds the write lock.
    exec(m_db, QStringLiteral("PRAGMA busy_timeout=5000"));
    return exec(m_db,
                QStringLiteral("CREATE TABLE IF NOT EXISTS schema_version ("
                               " component TEXT PRIMARY KEY,"
                               " version INTEGER NOT NULL,"
                               " updated INTEGER NOT NULL)"),
                err) &&
           exec(m_db,
                QStringLiteral("CREATE TABLE IF NOT EXISTS schema_migrations ("
                               " component TEXT NOT NULL,"
                               " version INTEGER NOT NULL,"
                               " description TEXT,"
                               " applied_at INTEGER NOT NULL,"
                               " PRIMARY KEY(component, version))"),
                err);
}

int SchemaMigrator::currentVersion(QSqlDatabase &db, const QString &component)
{
    QSqlQuery q(db);
    q.prepare(QStringLiteral("SELECT version FROM schema_version WHERE component=?"));
    q.addBindValue(component);
    if (q.exec() && q.next())
        return q.value(0).toInt();
    return 0;
}

QVector<SchemaMigrator::VersionRow> SchemaMigrator::versions(QSqlDatabase &db)
{
    QVector<VersionRow> out;
    QSqlQuery q(db);
    if (!q.exec(QStringLiteral(
            "SELECT component, version, updated FROM schema_version ORDER BY component")))
        return out;
    while (q.next())
        out.push_back(VersionRow{q.value(0).toString(), q.value(1).toInt(),
                                 q.value(2).toLongLong()});
    return out;
}

SchemaMigrator::Result SchemaMigrator::run()
{
    Result r;
    if (!m_db.isValid() || !m_db.isOpen()) {
        r.error = QStringLiteral("database is not open");
        return r;
    }
    if (m_component.isEmpty()) {
        r.error = QStringLiteral("migration component name is empty");
        return r;
    }

    // Steps must be 1..N, unique, in any registration order.
    QVector<Step> steps = m_steps;
    std::sort(steps.begin(), steps.end(),
              [](const Step &a, const Step &b) { return a.version < b.version; });
    for (int i = 0; i < steps.size(); ++i) {
        if (steps[i].version != i + 1 || !steps[i].apply) {
            r.error = QStringLiteral("%1: migration steps must be numbered 1..N without "
                                     "gaps or duplicates (got v%2 at position %3)")
                          .arg(m_component)
                          .arg(steps[i].version)
                          .arg(i + 1);
            return r;
        }
    }

    const bool probeExisted = !m_probeTable.isEmpty() && tableExists(m_db, m_probeTable);
    QString err;
    if (!ensureMetaTables(&err)) {
        r.error = err;
        return r;
    }

    r.fromVersion = currentVersion(m_db, m_component);
    r.toVersion = r.fromVersion;
    const int latest = steps.isEmpty() ? 0 : steps.last().version;
    if (r.fromVersion > latest) {
        r.newerThanBuild = true;
        r.ok = true;
        return r;
    }

    for (const Step &s : std::as_const(steps)) {
        if (s.version <= r.toVersion)
            continue;
        // IMMEDIATE takes the write lock up front so two connections (or two
        // processes) cannot both decide to apply the same step.
        if (!exec(m_db, QStringLiteral("BEGIN IMMEDIATE"), &err)) {
            r.error = QStringLiteral("%1 v%2: cannot begin transaction: %3")
                          .arg(m_component).arg(s.version).arg(err);
            return r;
        }
        // Another connection may have migrated while we waited for the lock.
        const int now = currentVersion(m_db, m_component);
        if (now >= s.version) {
            exec(m_db, QStringLiteral("COMMIT"));
            r.toVersion = now;
            continue;
        }

        QString stepErr;
        bool ok = s.apply(m_db, &stepErr);
        if (ok) {
            const qint64 ts = QDateTime::currentMSecsSinceEpoch();
            QSqlQuery up(m_db);
            up.prepare(QStringLiteral(
                "INSERT INTO schema_version(component, version, updated) VALUES(?,?,?)"
                " ON CONFLICT(component) DO UPDATE SET version=excluded.version,"
                " updated=excluded.updated"));
            up.addBindValue(m_component);
            up.addBindValue(s.version);
            up.addBindValue(ts);
            ok = up.exec();
            if (!ok)
                stepErr = up.lastError().text();
            up.finish();
            if (ok) {
                const bool adopting = (s.version == 1 && r.fromVersion == 0 && probeExisted);
                QSqlQuery log(m_db);
                log.prepare(QStringLiteral(
                    "INSERT OR REPLACE INTO schema_migrations"
                    "(component, version, description, applied_at) VALUES(?,?,?,?)"));
                log.addBindValue(m_component);
                log.addBindValue(s.version);
                log.addBindValue(adopting ? s.description + QStringLiteral(" (adopted existing schema)")
                                          : s.description);
                log.addBindValue(ts);
                ok = log.exec();
                if (!ok)
                    stepErr = log.lastError().text();
                log.finish();
            }
        }
        if (!ok) {
            exec(m_db, QStringLiteral("ROLLBACK"));
            r.error = QStringLiteral("%1 v%2 (%3) failed: %4")
                          .arg(m_component).arg(s.version).arg(s.description, stepErr);
            return r;
        }
        if (!exec(m_db, QStringLiteral("COMMIT"), &err)) {
            exec(m_db, QStringLiteral("ROLLBACK"));
            r.error = QStringLiteral("%1 v%2: commit failed: %3")
                          .arg(m_component).arg(s.version).arg(err);
            return r;
        }
        if (s.version == 1 && r.fromVersion == 0 && probeExisted)
            r.adoptedBaseline = true;
        r.applied << QStringLiteral("v%1: %2").arg(s.version).arg(s.description);
        r.toVersion = s.version;
    }
    r.ok = true;
    return r;
}

} // namespace jarvis
