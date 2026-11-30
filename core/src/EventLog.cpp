#include "jarvis/EventLog.h"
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

QJsonObject LoggedEvent::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("gseq"), gseq);
    o.insert(QStringLiteral("ts"), ts);
    o.insert(QStringLiteral("topic"), topic);
    if (!sessionId.isEmpty())
        o.insert(QStringLiteral("session_id"), sessionId);
    if (refSeq >= 0)
        o.insert(QStringLiteral("seq"), refSeq);
    if (!data.isEmpty())
        o.insert(QStringLiteral("data"), data);
    return o;
}

EventLog::~EventLog() { close(); }

bool EventLog::open(const QString &dbPath, const QString &connectionName)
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

bool EventLog::isOpen() const { return m_db.isValid() && m_db.isOpen(); }

void EventLog::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool EventLog::migrate()
{
    SchemaMigrator mig(m_db, QStringLiteral("event_log"));
    mig.setBaselineProbeTable(QStringLiteral("event_log"));
    mig.addStep(1, QStringLiteral("baseline: event_log + idempotency"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS event_log ("
                       " gseq INTEGER PRIMARY KEY AUTOINCREMENT,"
                       " ts INTEGER NOT NULL,"
                       " topic TEXT NOT NULL,"
                       " session_id TEXT DEFAULT '',"
                       " ref_seq INTEGER NOT NULL DEFAULT -1,"
                       " data_json TEXT DEFAULT '{}')"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS idempotency ("
                       " key TEXT PRIMARY KEY,"
                       " response_json TEXT NOT NULL,"
                       " created_at INTEGER NOT NULL)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_idempotency_created"
                       " ON idempotency(created_at)"),
    });
    const SchemaMigrator::Result r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

qint64 EventLog::append(const QString &topic, const QString &sessionId, int refSeq,
                        const QJsonObject &data)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO event_log (ts,topic,session_id,ref_seq,data_json) VALUES (?,?,?,?,?)"));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(topic);
    q.addBindValue(sessionId);
    q.addBindValue(refSeq);
    q.addBindValue(QString::fromUtf8(QJsonDocument(data).toJson(QJsonDocument::Compact)));
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return -1;
    }
    return q.lastInsertId().toLongLong();
}

QVector<LoggedEvent> EventLog::since(qint64 sinceGseq, int limit, bool *hasMore)
{
    QVector<LoggedEvent> out;
    const int lim = qBound(1, limit, 5000);
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT gseq,ts,topic,session_id,ref_seq,data_json FROM event_log"
                             " WHERE gseq>? ORDER BY gseq ASC LIMIT ?"));
    q.addBindValue(sinceGseq);
    q.addBindValue(lim + 1);
    if (q.exec()) {
        while (q.next()) {
            LoggedEvent e;
            e.gseq = q.value(0).toLongLong();
            e.ts = q.value(1).toLongLong();
            e.topic = q.value(2).toString();
            e.sessionId = q.value(3).toString();
            e.refSeq = q.value(4).toInt();
            e.data = QJsonDocument::fromJson(q.value(5).toString().toUtf8()).object();
            out.push_back(e);
        }
    }
    const bool more = out.size() > lim;
    if (more)
        out.resize(lim);
    if (hasMore)
        *hasMore = more;
    return out;
}

qint64 EventLog::lastGseq()
{
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("SELECT COALESCE(MAX(gseq),0) FROM event_log")) || !q.next())
        return 0;
    return q.value(0).toLongLong();
}

int EventLog::trim(qint64 keepRows)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM event_log WHERE gseq <= (SELECT MAX(gseq) FROM event_log) - ?"));
    q.addBindValue(keepRows);
    if (!q.exec())
        return 0;
    return q.numRowsAffected();
}

QString EventLog::idempotencyKey(const QString &actor, const QString &method,
                                 const QString &requestId)
{
    return actor + QLatin1Char('|') + method + QLatin1Char('|') + requestId;
}

std::optional<QJsonObject> EventLog::cachedResponse(const QString &key)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT response_json FROM idempotency WHERE key=?"));
    q.addBindValue(key);
    if (!q.exec() || !q.next())
        return std::nullopt;
    return QJsonDocument::fromJson(q.value(0).toString().toUtf8()).object();
}

bool EventLog::storeResponse(const QString &key, const QJsonObject &response)
{
    QSqlQuery q(m_db);
    // OR IGNORE: the FIRST response wins; a racing duplicate never overwrites it.
    q.prepare(QStringLiteral(
        "INSERT OR IGNORE INTO idempotency (key,response_json,created_at) VALUES (?,?,?)"));
    q.addBindValue(key);
    q.addBindValue(QString::fromUtf8(QJsonDocument(response).toJson(QJsonDocument::Compact)));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

int EventLog::pruneIdempotency(qint64 cutoffMs)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM idempotency WHERE created_at<?"));
    q.addBindValue(cutoffMs);
    if (!q.exec())
        return 0;
    return q.numRowsAffected();
}

} // namespace jarvis
