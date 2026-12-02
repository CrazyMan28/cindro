#include "jarvis/ApprovalStore.h"
#include "jarvis/DataPaths.h"
#include "jarvis/SchemaMigrator.h"

#include <QDateTime>
#include <QDir>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>

namespace jarvis {

namespace {
constexpr const char *kCols =
    "id,kind,ask_kind,session_id,question,options_json,risk,payload_json,subject,"
    "state,decision_note,resolved_by,created_at,expires_at,resolved_at,consumed,execution,execution_result";

qint64 nowOr(qint64 t) { return t > 0 ? t : QDateTime::currentMSecsSinceEpoch(); }

ApprovalRow rowFrom(const QSqlQuery &q)
{
    ApprovalRow r;
    r.id = q.value(0).toString();
    r.kind = q.value(1).toString();
    r.askKind = q.value(2).toString();
    r.sessionId = q.value(3).toString();
    r.question = q.value(4).toString();
    r.options = QJsonDocument::fromJson(q.value(5).toString().toUtf8()).array();
    r.risk = q.value(6).toString();
    r.payload = QJsonDocument::fromJson(q.value(7).toString().toUtf8()).object();
    r.subject = q.value(8).toString();
    r.state = q.value(9).toString();
    r.note = q.value(10).toString();
    r.resolvedBy = q.value(11).toString();
    r.createdAt = q.value(12).toLongLong();
    r.expiresAt = q.value(13).toLongLong();
    r.resolvedAt = q.value(14).toLongLong();
    r.consumed = q.value(15).toInt() != 0;
    r.execution = q.value(16).toString();
    r.executionResult = QJsonDocument::fromJson(q.value(17).toByteArray()).object();
    return r;
}
} // namespace

QJsonObject ApprovalRow::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("approval_id"), id);
    o.insert(QStringLiteral("session_id"), sessionId);
    o.insert(QStringLiteral("kind"), askKind.isEmpty() ? kind : askKind);
    o.insert(QStringLiteral("question"), question);
    o.insert(QStringLiteral("options"), options);
    o.insert(QStringLiteral("risk"), risk);
    o.insert(QStringLiteral("state"), state);
    o.insert(QStringLiteral("created_at"), createdAt);
    o.insert(QStringLiteral("expires_at"), expiresAt);
    if (!isPending()) {
        o.insert(QStringLiteral("resolved_by"), resolvedBy);
        o.insert(QStringLiteral("resolved_at"), resolvedAt);
    }
    return o;
}

ApprovalStore::~ApprovalStore() { close(); }

bool ApprovalStore::open(const QString &dbPath, const QString &connectionName)
{
    const QString path = dbPath.isEmpty() ? dataDir() + QStringLiteral("/jarvis.db") : dbPath;
    QDir dir = QFileInfo(path).absoluteDir();
    if (!dir.exists() && !dir.mkpath(QStringLiteral("."))) {
        m_lastError = QStringLiteral("failed to create db directory: ") + dir.absolutePath();
        return false;
    }
    m_connectionName = connectionName;
    if (QSqlDatabase::contains(m_connectionName))
        QSqlDatabase::removeDatabase(m_connectionName);
    m_db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), m_connectionName);
    m_db.setDatabaseName(path);
    if (!m_db.open()) {
        m_lastError = m_db.lastError().text();
        return false;
    }
    QSqlQuery(m_db).exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    QSqlQuery(m_db).exec(QStringLiteral("PRAGMA busy_timeout=3000"));
    return migrate();
}

bool ApprovalStore::isOpen() const { return m_db.isValid() && m_db.isOpen(); }

void ApprovalStore::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool ApprovalStore::migrate()
{
    SchemaMigrator mig(m_db, QStringLiteral("approvals"));
    mig.setBaselineProbeTable(QStringLiteral("approvals"));
    mig.addStep(1, QStringLiteral("baseline: approvals + state index"), QStringList{
        QStringLiteral(
            "CREATE TABLE IF NOT EXISTS approvals ("
            " id TEXT PRIMARY KEY,"
            " kind TEXT NOT NULL,"
            " ask_kind TEXT DEFAULT '',"
            " session_id TEXT DEFAULT '',"
            " question TEXT DEFAULT '',"
            " options_json TEXT DEFAULT '[]',"
            " risk TEXT DEFAULT '',"
            " payload_json TEXT DEFAULT '{}',"
            " subject TEXT DEFAULT '',"
            " state TEXT NOT NULL DEFAULT 'pending',"
            " decision_note TEXT DEFAULT '',"
            " resolved_by TEXT DEFAULT '',"
            " created_at INTEGER NOT NULL,"
            " expires_at INTEGER NOT NULL DEFAULT 0,"
            " resolved_at INTEGER NOT NULL DEFAULT 0,"
            " consumed INTEGER NOT NULL DEFAULT 0)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_approvals_state"
                       " ON approvals(state, created_at)"),
    });
    mig.addStep(2, QStringLiteral("durable approval execution"), QStringList{
        QStringLiteral("ALTER TABLE approvals ADD COLUMN execution TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("ALTER TABLE approvals ADD COLUMN execution_result TEXT NOT NULL DEFAULT '{}'"),
    });
    const SchemaMigrator::Result r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

bool ApprovalStore::insert(const ApprovalRow &row)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO approvals (%1) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
                  .arg(QLatin1String(kCols)));
    q.addBindValue(row.id);
    q.addBindValue(row.kind);
    q.addBindValue(row.askKind);
    q.addBindValue(row.sessionId);
    q.addBindValue(row.question);
    q.addBindValue(QString::fromUtf8(QJsonDocument(row.options).toJson(QJsonDocument::Compact)));
    q.addBindValue(row.risk);
    q.addBindValue(QString::fromUtf8(QJsonDocument(row.payload).toJson(QJsonDocument::Compact)));
    q.addBindValue(row.subject);
    q.addBindValue(row.state);
    q.addBindValue(row.note);
    q.addBindValue(row.resolvedBy);
    q.addBindValue(nowOr(row.createdAt));
    q.addBindValue(row.expiresAt);
    q.addBindValue(row.resolvedAt);
    q.addBindValue(row.consumed ? 1 : 0);
    q.addBindValue(row.execution.isEmpty() ? QStringLiteral("") : row.execution);
    q.addBindValue(QString::fromUtf8(QJsonDocument(row.executionResult).toJson(QJsonDocument::Compact)));
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

std::optional<ApprovalRow> ApprovalStore::get(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM approvals WHERE id=?").arg(QLatin1String(kCols)));
    q.addBindValue(id);
    if (!q.exec() || !q.next())
        return std::nullopt;
    return rowFrom(q);
}

ApprovalStore::ResolveResult ApprovalStore::resolve(const QString &id, const QString &decision,
                                                    const QString &by, const QString &note,
                                                    qint64 nowMs, ApprovalRow *winner)
{
    const qint64 now = nowOr(nowMs);
    QSqlQuery q(m_db);
    // The whole race is decided by this one statement: only a still-pending,
    // unexpired row flips, and SQLite serializes writers.
    q.prepare(QStringLiteral(
        "UPDATE approvals SET state=?, resolved_by=?, decision_note=?, resolved_at=?"
        " WHERE id=? AND state='pending' AND (expires_at=0 OR expires_at>=?)"));
    q.addBindValue(decision);
    q.addBindValue(by);
    q.addBindValue(note);
    q.addBindValue(now);
    q.addBindValue(id);
    q.addBindValue(now);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return ResolveResult::Error;
    }
    if (q.numRowsAffected() == 1)
        return ResolveResult::Resolved;
    const auto row = get(id);
    if (!row)
        return ResolveResult::NotFound;
    if (row->isPending()) {
        // Still pending but not updated => past its expiry. Record that.
        QSqlQuery e(m_db);
        e.prepare(QStringLiteral("UPDATE approvals SET state='expired', resolved_at=?"
                                 " WHERE id=? AND state='pending'"));
        e.addBindValue(now);
        e.addBindValue(id);
        e.exec();
        return ResolveResult::Expired;
    }
    if (winner)
        *winner = *row;
    return row->state == QStringLiteral("expired") ? ResolveResult::Expired : ResolveResult::Stale;
}

bool ApprovalStore::setNote(const QString &id, const QString &note)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE approvals SET decision_note=? WHERE id=?"));
    q.addBindValue(note);
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool ApprovalStore::consume(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE approvals SET consumed=1 WHERE id=? AND state='allow' AND consumed=0 AND execution=''"));
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool ApprovalStore::claimExecution(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE approvals SET execution='executing', consumed=1"
                             " WHERE id=? AND state='allow' AND execution='ready' AND consumed=0"));
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool ApprovalStore::finishExecution(const QString &id, bool succeeded, const QJsonObject &result)
{
    const auto row = get(id);
    if (!row || row->execution != QStringLiteral("executing"))
        return false;
    auto payload = row->payload;
    auto request = payload.value(QStringLiteral("action_execution")).toObject();
    if (!request.isEmpty()) {
        request.remove(QStringLiteral("args"));
        payload.insert(QStringLiteral("action_execution"), request);
    }
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE approvals SET execution=?, execution_result=?, payload_json=?"
                             " WHERE id=? AND state='allow' AND execution='executing'"));
    q.addBindValue(succeeded ? QStringLiteral("completed") : QStringLiteral("failed"));
    q.addBindValue(QString::fromUtf8(QJsonDocument(result).toJson(QJsonDocument::Compact)));
    q.addBindValue(QString::fromUtf8(QJsonDocument(payload).toJson(QJsonDocument::Compact)));
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

QVector<ApprovalRow> ApprovalStore::executions(const QString &state)
{
    QVector<ApprovalRow> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM approvals WHERE state='allow' AND execution=? ORDER BY resolved_at")
                  .arg(QLatin1String(kCols)));
    q.addBindValue(state);
    if (q.exec())
        while (q.next())
            out.push_back(rowFrom(q));
    return out;
}

QVector<ApprovalRow> ApprovalStore::recentExecutions(const QString &sessionId, qint64 nowMs, qint64 windowMs)
{
    QVector<ApprovalRow> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM approvals WHERE session_id=? AND execution<>''"
                             " AND ((state='pending' AND expires_at>=?) OR resolved_at>=?)"
                             " ORDER BY created_at DESC")
                  .arg(QLatin1String(kCols)));
    q.addBindValue(sessionId);
    q.addBindValue(nowMs);
    q.addBindValue(nowMs - windowMs);
    if (q.exec())
        while (q.next())
            out.push_back(rowFrom(q));
    return out;
}

QVector<ApprovalRow> ApprovalStore::pending(qint64 nowMs)
{
    QVector<ApprovalRow> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM approvals WHERE state='pending'"
                             " AND (expires_at=0 OR expires_at>=?) ORDER BY created_at ASC")
                  .arg(QLatin1String(kCols)));
    q.addBindValue(nowOr(nowMs));
    if (q.exec())
        while (q.next())
            out.push_back(rowFrom(q));
    return out;
}

QStringList ApprovalStore::expire(qint64 nowMs)
{
    const qint64 now = nowOr(nowMs);
    QStringList ids;
    QSqlQuery s(m_db);
    s.prepare(QStringLiteral("SELECT id FROM approvals WHERE state='pending'"
                             " AND expires_at>0 AND expires_at<?"));
    s.addBindValue(now);
    if (s.exec())
        while (s.next())
            ids << s.value(0).toString();
    if (!ids.isEmpty()) {
        QSqlQuery u(m_db);
        u.prepare(QStringLiteral("UPDATE approvals SET state='expired', resolved_at=?"
                                 " WHERE state='pending' AND expires_at>0 AND expires_at<?"));
        u.addBindValue(now);
        u.addBindValue(now);
        u.exec();
    }
    return ids;
}

QVector<ApprovalRow> ApprovalStore::resolvedSince(qint64 sinceMs)
{
    QVector<ApprovalRow> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM approvals WHERE state<>'pending'"
                             " AND resolved_at>=? ORDER BY resolved_at ASC")
                  .arg(QLatin1String(kCols)));
    q.addBindValue(sinceMs);
    if (q.exec())
        while (q.next())
            out.push_back(rowFrom(q));
    return out;
}

int ApprovalStore::prune(qint64 cutoffMs)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM approvals WHERE state<>'pending' AND resolved_at<?"));
    q.addBindValue(cutoffMs);
    if (!q.exec())
        return 0;
    return q.numRowsAffected();
}

} // namespace jarvis
