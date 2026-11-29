#pragma once

// SchemaMigrator — versioned, ordered, transactional schema migrations for the
// SQLite stores that share jarvis.db (E06.01).
//
// Before this, every store's migrate() was CREATE TABLE IF NOT EXISTS plus a
// string of `ALTER TABLE ... ADD COLUMN` calls whose duplicate-column errors
// were silently ignored. That cannot express a rename, a backfill, or anything
// that must run exactly once, and it hides real failures.
//
// Now each store ("component") declares an ordered list of steps:
//
//     SchemaMigrator mig(m_db, QStringLiteral("sessions"));
//     mig.addStep(1, "baseline: sessions/events/...", [](QSqlDatabase &db, QString *err) {...});
//     mig.addStep(2, "add foo column", {"ALTER TABLE sessions ADD COLUMN foo TEXT"});
//     const auto r = mig.run();
//
// * `schema_version(component PRIMARY KEY, version, updated)` holds the version
//   each component is at; `schema_migrations` logs every applied step.
// * Steps run in ascending version order, each inside its own
//   BEGIN IMMEDIATE ... COMMIT together with the version bump, so a failing step
//   rolls back completely and leaves the recorded version untouched. Later steps
//   do not run after a failure.
// * Baseline adoption: step 1 of every component is written IDEMPOTENTLY
//   (CREATE ... IF NOT EXISTS + addColumnIfMissing), so a database created by an
//   older build -- whatever subset of the old ad-hoc ALTERs it went through --
//   converges on the current schema the first time it is opened, and is then
//   recorded as version 1. `Result::adoptedBaseline` says when that happened.
//   Steps >= 2 are ordinary one-shot migrations and need not be idempotent.
// * A database whose recorded version is NEWER than the steps this build knows
//   (a rollback to an older binary) is left untouched: run() succeeds with
//   `newerThanBuild = true` so the daemon still starts (migrations are additive)
//   and the caller can log it.

#include <QSqlDatabase>
#include <QString>
#include <QStringList>
#include <QVector>

#include <functional>

namespace jarvis {

class SchemaMigrator {
public:
    using StepFn = std::function<bool(QSqlDatabase &db, QString *err)>;

    struct Step {
        int version = 0;
        QString description;
        StepFn apply;
    };

    struct Result {
        bool ok = false;
        int fromVersion = 0;       // version recorded before run() (0 = none)
        int toVersion = 0;         // version recorded after run()
        bool adoptedBaseline = false; // a pre-existing, unversioned DB was adopted
        bool newerThanBuild = false;  // DB is ahead of this build's steps
        QStringList applied;       // "v<N>: <description>" for each step applied
        QString error;
    };

    struct VersionRow {
        QString component;
        int version = 0;
        qint64 updated = 0;
    };

    SchemaMigrator(QSqlDatabase db, QString component);

    // Register a step. Versions must be unique and contiguous from 1; run()
    // refuses to start otherwise (a programming error, caught by the tests).
    void addStep(int version, const QString &description, StepFn fn);
    // Convenience: a step that executes each SQL statement in order.
    void addStep(int version, const QString &description, const QStringList &sql);

    // Name of a table whose prior existence means "this DB predates
    // versioning" (sets Result::adoptedBaseline). Optional; informational.
    void setBaselineProbeTable(const QString &table) { m_probeTable = table; }

    int latestVersion() const;
    Result run();

    // --- helpers usable from steps ------------------------------------------
    static bool exec(QSqlDatabase &db, const QString &sql, QString *err = nullptr);
    static bool tableExists(QSqlDatabase &db, const QString &table);
    static bool hasColumn(QSqlDatabase &db, const QString &table, const QString &column);
    // ALTER TABLE <table> ADD COLUMN <column> <decl> only when missing. Real
    // errors are reported (unlike the old ignore-everything pattern).
    static bool addColumnIfMissing(QSqlDatabase &db, const QString &table,
                                   const QString &column, const QString &decl,
                                   QString *err = nullptr);

    // Version recorded for a component (0 when none / no table).
    static int currentVersion(QSqlDatabase &db, const QString &component);
    static QVector<VersionRow> versions(QSqlDatabase &db);

private:
    bool ensureMetaTables(QString *err);

    QSqlDatabase m_db;
    QString m_component;
    QString m_probeTable;
    QVector<Step> m_steps;
};

} // namespace jarvis
