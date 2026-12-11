#include "jarvis/KanbanStore.h"
#include "jarvis/SchemaMigrator.h"
#include "jarvis/DataPaths.h"

#include <QDateTime>
#include <QDir>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSet>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>

namespace jarvis {

std::optional<bool> KanbanStore::hasOpenTaskForOwner(const QString &ownerAgent)
{
    if (!isOpen() || ownerAgent.isEmpty()) return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM work_queue WHERE owner_agent=? "
                             "AND status NOT IN ('done','cancelled','error') LIMIT 1"));
    q.addBindValue(ownerAgent);
    if (!q.exec()) return std::nullopt;
    return q.next();
}

QJsonArray KanbanStore::companionTaskStates(const QString &ownerAgent, int limit)
{
    QJsonArray states;
    if (ownerAgent.isEmpty() || !isOpen())
        return states;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT id,status,updated FROM work_queue WHERE owner_agent=? "
                             "ORDER BY CASE WHEN status IN ('pending','running','waiting','held','blocked','stopping_hold','stopping_cancel','stop_unconfirmed_hold','stop_unconfirmed_cancel','execution_unconfirmed') "
                             "THEN 0 ELSE 1 END, updated DESC, id LIMIT ?"));
    q.addBindValue(ownerAgent);
    q.addBindValue(qBound(1, limit, 25));
    if (!q.exec())
        return states;
    static const QRegularExpression safeId(QStringLiteral("^work_[a-f0-9]{1,64}$"));
    static const QSet<QString> knownStates{QStringLiteral("pending"), QStringLiteral("running"),
        QStringLiteral("waiting"), QStringLiteral("held"), QStringLiteral("blocked"),
        QStringLiteral("done"), QStringLiteral("error"), QStringLiteral("cancelled"),
        QStringLiteral("stopping_hold"), QStringLiteral("stopping_cancel"),
        QStringLiteral("stop_unconfirmed_hold"), QStringLiteral("stop_unconfirmed_cancel"),
        QStringLiteral("execution_unconfirmed")};
    while (q.next()) {
        const QString id = q.value(0).toString();
        if (!safeId.match(id).hasMatch())
            continue;
        const QString status = q.value(1).toString();
        states.append(QJsonObject{{QStringLiteral("id"), id},
                                  {QStringLiteral("status"), knownStates.contains(status) ? status : QStringLiteral("unknown")},
                                  {QStringLiteral("updated_ms"), q.value(2).toLongLong()}});
    }
    return states;
}

namespace {
constexpr const char *kCols =
    "id,title,prompt,status,priority,brain,model,profile,session_id,"
    "parent_item_id,result,heartbeat_at,created,updated,started,ended,tags,"
    // E06.02 (step 2)
    "type,spec_json,device_affinity,lease_owner,lease_until,attempt,checkpoint_json,"
    "COALESCE(idempotency_key,''),deadline,budget_json,objective_id,worktree,thread_id,"
    "location,route_json,owner_agent,context_revision";

// A null QString binds as SQL NULL; the task columns are NOT NULL ''.
QString nn(const QString &s) { return s.isNull() ? QStringLiteral("") : s; }

QJsonObject obj(const QVariant &v)
{
    return QJsonDocument::fromJson(v.toString().toUtf8()).object();
}
QString js(const QJsonObject &o)
{
    return QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact));
}

WorkItem itemFromQuery(const QSqlQuery &q)
{
    WorkItem w;
    w.id = q.value(0).toString();
    w.title = q.value(1).toString();
    w.prompt = q.value(2).toString();
    w.status = q.value(3).toString();
    w.priority = q.value(4).toInt();
    w.brain = q.value(5).toString();
    w.model = q.value(6).toString();
    w.profile = q.value(7).toString();
    w.sessionId = q.value(8).toString();
    w.parentItemId = q.value(9).toString();
    w.result = q.value(10).toString();
    w.heartbeatAt = q.value(11).toLongLong();
    w.created = q.value(12).toLongLong();
    w.updated = q.value(13).toLongLong();
    w.started = q.value(14).toLongLong();
    w.ended = q.value(15).toLongLong();
    w.tags = q.value(16).toString();
    w.type = q.value(17).toString();
    w.spec = obj(q.value(18));
    w.deviceAffinity = q.value(19).toString();
    w.leaseOwner = q.value(20).toString();
    w.leaseUntil = q.value(21).toLongLong();
    w.attempt = q.value(22).toInt();
    w.checkpoint = obj(q.value(23));
    w.idempotencyKey = q.value(24).toString();
    w.deadline = q.value(25).toLongLong();
    w.budget = obj(q.value(26));
    w.objectiveId = q.value(27).toString();
    w.worktree = q.value(28).toString();
    w.threadId = q.value(29).toString();
    w.location = q.value(30).toString();
    w.route = obj(q.value(31));
    w.ownerAgent = q.value(32).toString();
    w.contextRevision = q.value(33).toLongLong();
    return w;
}
} // namespace

QJsonObject WorkItem::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("context_revision"), contextRevision);
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("title"), title);
    o.insert(QStringLiteral("prompt"), prompt);
    o.insert(QStringLiteral("status"), status);
    o.insert(QStringLiteral("priority"), priority);
    if (!brain.isEmpty())
        o.insert(QStringLiteral("brain"), brain);
    if (!model.isEmpty())
        o.insert(QStringLiteral("model"), model);
    if (!profile.isEmpty())
        o.insert(QStringLiteral("profile"), profile);
    o.insert(QStringLiteral("session_id"), sessionId);
    if (!parentItemId.isEmpty())
        o.insert(QStringLiteral("parent_item_id"), parentItemId);
    if (!result.isEmpty())
        o.insert(QStringLiteral("result"), result);
    o.insert(QStringLiteral("heartbeat_at"), heartbeatAt);
    o.insert(QStringLiteral("created"), created);
    o.insert(QStringLiteral("updated"), updated);
    o.insert(QStringLiteral("started"), started);
    o.insert(QStringLiteral("ended"), ended);
    if (!tags.isEmpty())
        o.insert(QStringLiteral("tags"), tags);
    // E06.02 / E06.09 / E06.11
    o.insert(QStringLiteral("type"), type);
    o.insert(QStringLiteral("spec"), spec);
    o.insert(QStringLiteral("device_affinity"), deviceAffinity);
    o.insert(QStringLiteral("lease_until"), leaseUntil);
    o.insert(QStringLiteral("attempt"), attempt);
    if (!checkpoint.isEmpty())
        o.insert(QStringLiteral("checkpoint"), checkpoint);
    if (!idempotencyKey.isEmpty())
        o.insert(QStringLiteral("idempotency_key"), idempotencyKey);
    if (deadline > 0)
        o.insert(QStringLiteral("deadline"), deadline);
    if (!budget.isEmpty())
        o.insert(QStringLiteral("budget"), budget);
    if (!objectiveId.isEmpty())
        o.insert(QStringLiteral("objective_id"), objectiveId);
    if (!worktree.isEmpty())
        o.insert(QStringLiteral("worktree"), worktree);
    if (!threadId.isEmpty())
        o.insert(QStringLiteral("thread_id"), threadId);
    o.insert(QStringLiteral("location"), location.isEmpty() ? QStringLiteral("server_desktop") : location);
    if (!route.isEmpty())
        o.insert(QStringLiteral("route"), route);
    if (!ownerAgent.isEmpty())
        o.insert(QStringLiteral("owner_agent"), ownerAgent);
    o.insert(QStringLiteral("deps"), QJsonArray::fromStringList(deps));
    return o;
}

QJsonObject TaskEvent::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("ts"), ts);
    o.insert(QStringLiteral("actor"), actor);
    o.insert(QStringLiteral("action"), action);
    if (!detail.isEmpty())
        o.insert(QStringLiteral("detail"), detail);
    return o;
}

KanbanStore::~KanbanStore()
{
    close();
}

QString KanbanStore::genId()
{
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(8, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return QStringLiteral("work_") + QString::fromLatin1(bytes.toHex());
}

bool KanbanStore::open(const QString &dbPath, const QString &connectionName)
{
    const QString path =
        dbPath.isEmpty() ? dataDir() + QStringLiteral("/jarvis.db") : dbPath;
    const QFileInfo fi(path);
    QDir dir = fi.absoluteDir();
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
    exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    return migrate();
}

bool KanbanStore::isOpen() const
{
    return m_db.isValid() && m_db.isOpen();
}

void KanbanStore::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool KanbanStore::exec(const QString &sql)
{
    QSqlQuery q(m_db);
    if (!q.exec(sql)) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool KanbanStore::migrate()
{
    // E06.01: versioned migrations (component "work_queue"). E06.02's TaskStore
    // columns land here as step 2+.
    SchemaMigrator mig(m_db, QStringLiteral("work_queue"));
    mig.setBaselineProbeTable(QStringLiteral("work_queue"));
    mig.addStep(1, QStringLiteral("baseline: work_queue + status index"), QStringList{
        QStringLiteral(
            "CREATE TABLE IF NOT EXISTS work_queue ("
            " id TEXT PRIMARY KEY,"
            " title TEXT NOT NULL,"
            " prompt TEXT NOT NULL,"
            " status TEXT NOT NULL DEFAULT 'pending',"
            " priority INTEGER NOT NULL DEFAULT 0,"
            " brain TEXT DEFAULT '',"
            " model TEXT DEFAULT '',"
            " profile TEXT DEFAULT '',"
            " session_id TEXT DEFAULT '',"
            " parent_item_id TEXT DEFAULT '',"
            " result TEXT DEFAULT '',"
            " heartbeat_at INTEGER NOT NULL DEFAULT 0,"
            " created INTEGER,"
            " updated INTEGER,"
            " started INTEGER NOT NULL DEFAULT 0,"
            " ended INTEGER NOT NULL DEFAULT 0,"
            " tags TEXT DEFAULT '')"),
        // The dispatcher polls by status every 5s for the daemon's lifetime --
        // keep that scan indexed as done/cancelled rows accumulate.
        QStringLiteral(
            "CREATE INDEX IF NOT EXISTS idx_work_queue_status"
            " ON work_queue(status, priority DESC, created ASC)"),
    });
    // E06.02: the work queue becomes the durable task fabric.
    mig.addStep(2, QStringLiteral("task fabric: type/spec/lease/checkpoint/idempotency + deps + events"),
                [](QSqlDatabase &db, QString *err) {
        const struct { const char *col, *decl; } cols[] = {
            {"type", "TEXT NOT NULL DEFAULT 'agent'"},
            {"spec_json", "TEXT NOT NULL DEFAULT '{}'"},
            {"device_affinity", "TEXT NOT NULL DEFAULT ''"},
            {"lease_owner", "TEXT NOT NULL DEFAULT ''"},
            {"lease_until", "INTEGER NOT NULL DEFAULT 0"},
            {"attempt", "INTEGER NOT NULL DEFAULT 0"},
            {"checkpoint_json", "TEXT NOT NULL DEFAULT '{}'"},
            {"idempotency_key", "TEXT DEFAULT NULL"},
            {"deadline", "INTEGER NOT NULL DEFAULT 0"},
            {"budget_json", "TEXT NOT NULL DEFAULT '{}'"},
            {"objective_id", "TEXT NOT NULL DEFAULT ''"},
            {"worktree", "TEXT NOT NULL DEFAULT ''"},
            {"thread_id", "TEXT NOT NULL DEFAULT ''"},
            {"location", "TEXT NOT NULL DEFAULT ''"},
            {"route_json", "TEXT NOT NULL DEFAULT '{}'"},
            {"owner_agent", "TEXT NOT NULL DEFAULT ''"},
        };
        for (const auto &c : cols)
            if (!SchemaMigrator::addColumnIfMissing(db, QStringLiteral("work_queue"),
                                                    QString::fromLatin1(c.col),
                                                    QString::fromLatin1(c.decl), err))
                return false;
        const char *sql[] = {
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_work_queue_idem ON work_queue(idempotency_key)"
            " WHERE idempotency_key IS NOT NULL",
            "CREATE INDEX IF NOT EXISTS idx_work_queue_session ON work_queue(session_id)",
            "CREATE TABLE IF NOT EXISTS task_deps (task_id TEXT NOT NULL, dep_id TEXT NOT NULL,"
            " PRIMARY KEY (task_id, dep_id))",
            "CREATE TABLE IF NOT EXISTS task_events (id INTEGER PRIMARY KEY AUTOINCREMENT,"
            " task_id TEXT NOT NULL, ts INTEGER NOT NULL, actor TEXT NOT NULL DEFAULT '',"
            " action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '')",
            "CREATE INDEX IF NOT EXISTS idx_task_events_task ON task_events(task_id, id)",
        };
        for (const char *q : sql)
            if (!SchemaMigrator::exec(db, QString::fromLatin1(q), err))
                return false;
        return true;
    });
    mig.addStep(3, QStringLiteral("index companion task ownership"), QStringList{
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_work_queue_owner ON work_queue(owner_agent, updated DESC)"),
    });
    mig.addStep(4, QStringLiteral("durable task context revisions"), [](QSqlDatabase &db, QString *err) {
        return SchemaMigrator::addColumnIfMissing(db, QStringLiteral("work_queue"),
                   QStringLiteral("context_revision"), QStringLiteral("INTEGER NOT NULL DEFAULT 0"), err)
            && SchemaMigrator::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS task_context_revisions ("
                "task_id TEXT NOT NULL, revision INTEGER NOT NULL, text TEXT NOT NULL,"
                "actor TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(task_id,revision))"), err);
    });
    mig.addStep(5, QStringLiteral("running revision delivery records"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS task_revision_delivery ("
                       "task_id TEXT NOT NULL, revision INTEGER NOT NULL, session_id TEXT NOT NULL,"
                       "thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, state TEXT NOT NULL,"
                       "PRIMARY KEY(task_id,revision))"),
    });
    mig.addStep(6, QStringLiteral("record applied revision authority"), [](QSqlDatabase &db, QString *err) {
        return SchemaMigrator::addColumnIfMissing(db, QStringLiteral("task_revision_delivery"),
            QStringLiteral("applied_intent"), QStringLiteral("TEXT NOT NULL DEFAULT ''"), err);
    });
    mig.addStep(7, QStringLiteral("record task correction proof"), [](QSqlDatabase &db, QString *err) {
        return SchemaMigrator::addColumnIfMissing(db, QStringLiteral("task_context_revisions"),
            QStringLiteral("proof"), QStringLiteral("TEXT NOT NULL DEFAULT ''"), err);
    });
    const SchemaMigrator::Result r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

QString KanbanStore::enqueue(const QString &title, const QString &prompt, int priority,
                             const QString &brain, const QString &model,
                             const QString &profile, const QString &tags,
                             const QString &parentItemId)
{
    if (prompt.trimmed().isEmpty()) {
        m_lastError = QStringLiteral("work item prompt is empty");
        return QString();
    }
    const QString id = genId();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO work_queue (id,title,prompt,status,priority,brain,model,"
        " profile,session_id,parent_item_id,result,heartbeat_at,created,updated,"
        " started,ended,tags)"
        " VALUES (?,?,?,'pending',?,?,?,?,'',?,'',0,?,?,0,0,?)"));
    q.addBindValue(id);
    q.addBindValue(title.trimmed().isEmpty() ? prompt.left(60) : title.trimmed());
    q.addBindValue(prompt);
    q.addBindValue(priority);
    q.addBindValue(brain);
    q.addBindValue(model);
    q.addBindValue(profile);
    q.addBindValue(parentItemId);
    q.addBindValue(now);
    q.addBindValue(now);
    q.addBindValue(tags);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return QString();
    }
    return id;
}

std::optional<WorkItem> KanbanStore::claimNext(const QString &sessionId)
{
    // Highest priority first, FIFO within a priority band.
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
                  "SELECT %1 FROM work_queue WHERE status='pending'"
                  " ORDER BY priority DESC, created ASC LIMIT 1")
                  .arg(QLatin1String(kCols)));
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return std::nullopt;
    WorkItem w = itemFromQuery(q);

    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery up(m_db);
    // Guard on status='pending' so two dispatchers can't double-claim.
    up.prepare(QStringLiteral(
        "UPDATE work_queue SET status='running', session_id=?, heartbeat_at=?,"
        " started=?, updated=? WHERE id=? AND status='pending'"));
    up.addBindValue(sessionId);
    up.addBindValue(now);
    up.addBindValue(now);
    up.addBindValue(now);
    up.addBindValue(w.id);
    if (!up.exec() || up.numRowsAffected() == 0) {
        m_lastError = up.lastError().text();
        return std::nullopt;
    }
    w.status = QStringLiteral("running");
    w.sessionId = sessionId;
    w.heartbeatAt = now;
    w.started = now;
    w.updated = now;
    return w;
}

std::optional<WorkItem> KanbanStore::get(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM work_queue WHERE id=?")
                  .arg(QLatin1String(kCols)));
    q.addBindValue(id);
    if (!q.exec() || !q.next())
        return std::nullopt;
    WorkItem w = itemFromQuery(q);
    w.deps = depsOf(id);
    return w;
}

QVector<WorkItem> KanbanStore::list(const QString &status, int limit)
{
    QVector<WorkItem> out;
    QSqlQuery q(m_db);
    if (status.isEmpty()) {
        q.prepare(QStringLiteral(
                      "SELECT %1 FROM work_queue ORDER BY created DESC LIMIT ?")
                      .arg(QLatin1String(kCols)));
        q.addBindValue(limit);
    } else {
        q.prepare(QStringLiteral(
                      "SELECT %1 FROM work_queue WHERE status=?"
                      " ORDER BY priority DESC, created ASC LIMIT ?")
                      .arg(QLatin1String(kCols)));
        q.addBindValue(status);
        q.addBindValue(limit);
    }
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next())
        out.push_back(itemFromQuery(q));
    return out;
}

std::optional<QVector<WorkItem>> KanbanStore::matchingOwnedTasks(const QString &ownerAgent, const QString &nameOrId)
{
    if (!isOpen() || ownerAgent.isEmpty() || nameOrId.trimmed().isEmpty()) return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM work_queue WHERE owner_agent=? AND (id=? OR title=? COLLATE NOCASE) LIMIT 2")
                  .arg(QLatin1String(kCols)));
    q.addBindValue(ownerAgent);
    q.addBindValue(nameOrId);
    q.addBindValue(nameOrId);
    if (!q.exec()) { m_lastError = q.lastError().text(); return std::nullopt; }
    QVector<WorkItem> result;
    while (q.next()) result.append(itemFromQuery(q));
    return result;
}

int KanbanStore::pendingCount()
{
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("SELECT COUNT(*) FROM work_queue WHERE status='pending'")) || !q.next())
        return 0;
    return q.value(0).toInt();
}

bool KanbanStore::updateStatus(const QString &id, const QString &status,
                               const QString &sessionId, const QString &result)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const bool terminal = status == QStringLiteral("done") ||
                          status == QStringLiteral("error") ||
                          status == QStringLiteral("cancelled");
    // Named binds: the optional SET clauses and their values can never fall
    // out of positional sync (a silent wrong-column write with '?' binds).
    QSqlQuery q(m_db);
    QString sql = QStringLiteral("UPDATE work_queue SET status=:status, updated=:updated");
    if (!sessionId.isEmpty())
        sql += QStringLiteral(", session_id=:sid");
    if (!result.isEmpty())
        sql += QStringLiteral(", result=:result");
    if (terminal)
        sql += QStringLiteral(", ended=:ended");
    sql += QStringLiteral(" WHERE id=:id");
    q.prepare(sql);
    q.bindValue(QStringLiteral(":status"), status);
    q.bindValue(QStringLiteral(":updated"), now);
    if (!sessionId.isEmpty())
        q.bindValue(QStringLiteral(":sid"), sessionId);
    if (!result.isEmpty())
        q.bindValue(QStringLiteral(":result"), result);
    if (terminal)
        q.bindValue(QStringLiteral(":ended"), now);
    q.bindValue(QStringLiteral(":id"), id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool KanbanStore::finishStopping(const QString &id, const QString &expectedStatus)
{
    const bool holding = expectedStatus == QStringLiteral("stopping_hold");
    if (!holding && expectedStatus != QStringLiteral("stopping_cancel"))
        return false;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE work_queue SET status=?, updated=?, ended=?, lease_owner='', lease_until=0, heartbeat_at=0 WHERE id=? AND status=?"));
    q.addBindValue(holding ? QStringLiteral("held") : QStringLiteral("cancelled"));
    q.addBindValue(now);
    q.addBindValue(holding ? 0 : now);
    q.addBindValue(id);
    q.addBindValue(expectedStatus);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() == 1;
}

bool KanbanStore::markInterruptedStops()
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE work_queue SET status=CASE status WHEN 'stopping_hold' THEN 'stop_unconfirmed_hold' ELSE 'stop_unconfirmed_cancel' END, updated=? WHERE status IN ('stopping_hold','stopping_cancel')"));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool KanbanStore::markInterruptedExecutions(qint64 expiredBefore)
{
    if (!m_db.transaction()) {
        m_lastError = m_db.lastError().text();
        return false;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QString where = QStringLiteral(" WHERE status='running' AND session_id<>''");
    if (expiredBefore > 0)
        where += QStringLiteral(" AND lease_until>0 AND lease_until<?");
    QSqlQuery audit(m_db);
    audit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) SELECT id,?,'daemon','execution_unconfirmed',? FROM work_queue") + where);
    audit.addBindValue(now);
    audit.addBindValue(expiredBefore > 0 ? QStringLiteral("lease expired; outcome unknown") : QStringLiteral("Core restarted; outcome unknown"));
    if (expiredBefore > 0)
        audit.addBindValue(expiredBefore);
    if (!audit.exec()) {
        m_lastError = audit.lastError().text();
        m_db.rollback();
        return false;
    }
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE work_queue SET status='execution_unconfirmed', lease_owner='', lease_until=0, updated=?") + where);
    q.addBindValue(now);
    if (expiredBefore > 0)
        q.addBindValue(expiredBefore);
    if (!q.exec() || !m_db.commit()) {
        m_lastError = q.lastError().isValid() ? q.lastError().text() : m_db.lastError().text();
        m_db.rollback();
        return false;
    }
    return true;
}

bool KanbanStore::reconcileInterrupted(const QString &id, const QString &expectedStatus, const QString &actor)
{
    const bool alreadyStopped = expectedStatus == QStringLiteral("held") || expectedStatus == QStringLiteral("cancelled");
    if (!alreadyStopped && expectedStatus != QStringLiteral("execution_unconfirmed") &&
        expectedStatus != QStringLiteral("stop_unconfirmed_hold") &&
        expectedStatus != QStringLiteral("stop_unconfirmed_cancel"))
        return false;
    if (!m_db.transaction()) {
        m_lastError = m_db.lastError().text();
        return false;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const bool canceled = expectedStatus == QStringLiteral("stop_unconfirmed_cancel") || expectedStatus == QStringLiteral("cancelled");
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE work_queue SET status=?,lease_owner='',lease_until=0,heartbeat_at=0,updated=?,ended=? WHERE id=? AND status=?") +
        (alreadyStopped ? QStringLiteral(" AND EXISTS(SELECT 1 FROM task_revision_delivery WHERE task_id=work_queue.id AND state!='reviewed')") : QString()));
    q.addBindValue(canceled ? QStringLiteral("cancelled") : QStringLiteral("held"));
    q.addBindValue(now);
    q.addBindValue(canceled ? now : 0);
    q.addBindValue(id);
    q.addBindValue(expectedStatus);
    if (!q.exec() || q.numRowsAffected() != 1) {
        m_lastError = q.lastError().text();
        m_db.rollback();
        return false;
    }
    QSqlQuery revisionAudit(m_db);
    revisionAudit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) "
        "SELECT task_id,?,?,'revision_delivery_reviewed',printf('revision %d: %s',revision,state) "
        "FROM task_revision_delivery WHERE task_id=? AND state NOT IN ('applied','reviewed')"));
    revisionAudit.addBindValue(now); revisionAudit.addBindValue(actor); revisionAudit.addBindValue(id);
    QSqlQuery review(m_db);
    review.prepare(QStringLiteral("UPDATE task_revision_delivery SET state='reviewed' WHERE task_id=? AND state NOT IN ('applied','reviewed')"));
    review.addBindValue(id);
    if (!revisionAudit.exec() || !review.exec()) { m_db.rollback(); return false; }
    QSqlQuery audit(m_db);
    audit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) VALUES(?,?,?,'reconciled',?)"));
    audit.addBindValue(id);
    audit.addBindValue(now);
    audit.addBindValue(actor);
    audit.addBindValue(QStringLiteral("User confirmed the external work has stopped and reviewed its effects."));
    if (!audit.exec() || !m_db.commit()) {
        m_lastError = audit.lastError().isValid() ? audit.lastError().text() : m_db.lastError().text();
        m_db.rollback();
        return false;
    }
    return true;
}

bool KanbanStore::setPriority(const QString &id, int priority)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE work_queue SET priority=?, updated=? WHERE id=?"));
    q.addBindValue(priority);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool KanbanStore::heartbeat(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE work_queue SET heartbeat_at=? WHERE id=? AND status='running'"));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool KanbanStore::cancel(const QString &id)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE work_queue SET status='cancelled', updated=?, ended=?"
        " WHERE id=? AND status IN ('pending','running')"));
    q.addBindValue(now);
    q.addBindValue(now);
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool KanbanStore::remove(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "DELETE FROM work_queue WHERE id=? AND status IN ('done','error','cancelled') "
        "AND NOT EXISTS(SELECT 1 FROM task_revision_delivery WHERE task_id=work_queue.id AND state NOT IN ('applied','reviewed'))"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

int KanbanStore::reclaimStale(qint64 staleMs)
{
    const qint64 cutoff = QDateTime::currentMSecsSinceEpoch() - staleMs;
    QSqlQuery q(m_db);
    // Reclaimed items rejoin their priority band with the session link cleared
    // — the next claim runs a fresh worker session. `updated` stamps the
    // reclaim for observability.
    q.prepare(QStringLiteral(
        "UPDATE work_queue SET status='pending', session_id='', heartbeat_at=0,"
        " updated=? WHERE status='running' AND heartbeat_at < ?"));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(cutoff);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return 0;
    }
    return q.numRowsAffected();
}

bool KanbanStore::releaseClaim(const QString &id)
{
    // Unlike updateStatus() (which deliberately leaves session_id untouched
    // when the caller passes an empty sessionId, so error paths/transitions
    // don't clobber it), releasing a claim back to pending must CLEAR
    // session_id — otherwise a reclaimed item keeps pointing at a session
    // that's about to be torn down. Mirrors reclaimStale()'s single-item form.
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE work_queue SET status='pending', session_id='', heartbeat_at=0,"
        " updated=? WHERE id=?"));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

// ===========================================================================
// E06.02 TaskStore
// ===========================================================================

QString KanbanStore::create(const TaskSpec &t, bool *existed)
{
    if (existed)
        *existed = false;
    if (t.prompt.trimmed().isEmpty()) {
        m_lastError = QStringLiteral("task prompt is empty");
        return QString();
    }
    static const QStringList kTypes = {QStringLiteral("user"), QStringLiteral("agent"),
                                       QStringLiteral("side_effect")};
    if (!kTypes.contains(t.type)) {
        m_lastError = QStringLiteral("type must be user, agent or side_effect");
        return QString();
    }
    if (!t.idempotencyKey.isEmpty()) {
        if (auto prior = findByIdempotencyKey(t.idempotencyKey)) {
            if (existed)
                *existed = true;
            return prior->id;
        }
    }
    for (const QString &d : t.deps) {
        if (!get(d)) {
            m_lastError = QStringLiteral("unknown dependency: ") + d;
            return QString();
        }
    }
    const QString id = genId();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO work_queue (id,title,prompt,status,priority,brain,model,profile,session_id,"
        " parent_item_id,result,heartbeat_at,created,updated,started,ended,tags,type,spec_json,"
        " device_affinity,idempotency_key,deadline,budget_json,objective_id,owner_agent)"
        " VALUES (?,?,?,'pending',?,?,?,?,'',?,'',0,?,?,0,0,?,?,?,?,?,?,?,?,?)"));
    q.addBindValue(id);
    q.addBindValue(t.title.trimmed().isEmpty() ? t.prompt.left(60) : t.title.trimmed());
    q.addBindValue(t.prompt);
    q.addBindValue(t.priority);
    q.addBindValue(nn(t.brain));
    q.addBindValue(nn(t.model));
    q.addBindValue(nn(t.profile));
    q.addBindValue(nn(t.parentItemId));
    q.addBindValue(now);
    q.addBindValue(now);
    q.addBindValue(nn(t.tags));
    q.addBindValue(t.type);
    q.addBindValue(js(t.spec));
    q.addBindValue(nn(t.deviceAffinity));
    q.addBindValue(t.idempotencyKey.isEmpty() ? QVariant() : QVariant(t.idempotencyKey));
    q.addBindValue(t.deadline);
    q.addBindValue(js(t.budget));
    q.addBindValue(nn(t.objectiveId));
    q.addBindValue(nn(t.ownerAgent));
    if (!q.exec()) {
        // A racing create with the same key lost to the UNIQUE index: return the winner.
        if (!t.idempotencyKey.isEmpty()) {
            if (auto prior = findByIdempotencyKey(t.idempotencyKey)) {
                if (existed)
                    *existed = true;
                return prior->id;
            }
        }
        m_lastError = q.lastError().text();
        return QString();
    }
    for (const QString &d : t.deps)
        addDep(id, d);
    logEvent(id, QString(), QStringLiteral("created"), t.type);
    return id;
}

QString KanbanStore::createRunningInvestigation(const TaskSpec &spec, const QString &sessionId, bool *existed)
{
    if (existed) *existed = false;
    if (!isOpen() || sessionId.isEmpty() || spec.ownerAgent.isEmpty() || spec.idempotencyKey.isEmpty() ||
        spec.type != QStringLiteral("agent") || !spec.deps.isEmpty()) {
        m_lastError = QStringLiteral("investigation needs an owner, session and idempotency key");
        return {};
    }
    if (!m_db.transaction()) {
        m_lastError = m_db.lastError().text();
        return {};
    }
    bool duplicate = false;
    const QString id = create(spec, &duplicate);
    if (id.isEmpty()) {
        m_db.rollback();
        return {};
    }
    if (duplicate) {
        const auto previous = get(id);
        if (!previous || previous->type != spec.type || previous->ownerAgent != spec.ownerAgent ||
            previous->sessionId != sessionId || previous->spec != spec.spec) {
            m_lastError = QStringLiteral("investigation idempotency key belongs to another execution");
            m_db.rollback();
            return {};
        }
    } else {
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral("UPDATE work_queue SET status='running',session_id=?,started=?,heartbeat_at=?,updated=? WHERE id=? AND status='pending'"));
        q.addBindValue(sessionId);
        q.addBindValue(now);
        q.addBindValue(now);
        q.addBindValue(now);
        q.addBindValue(id);
        if (!q.exec() || q.numRowsAffected() != 1) {
            m_lastError = q.lastError().text();
            m_db.rollback();
            return {};
        }
    }
    if (!m_db.commit()) {
        m_lastError = m_db.lastError().text();
        m_db.rollback();
        return {};
    }
    if (existed) *existed = duplicate;
    return id;
}

bool KanbanStore::finishRunningInvestigation(const QString &id, const QString &sessionId, const QString &result, bool confirmed)
{
    if (!isOpen() || id.isEmpty() || sessionId.isEmpty() || (confirmed && result.trimmed().isEmpty()))
        return false;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE work_queue SET status=?,result=?,updated=?,ended=? WHERE id=? AND session_id=? AND status='running'"));
    q.addBindValue(confirmed ? QStringLiteral("done") : QStringLiteral("execution_unconfirmed"));
    q.addBindValue(confirmed ? nn(result) : QStringLiteral(""));
    q.addBindValue(now);
    q.addBindValue(confirmed ? now : 0);
    q.addBindValue(id);
    q.addBindValue(sessionId);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() == 1;
}

std::optional<WorkItem> KanbanStore::findByIdempotencyKey(const QString &key)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM work_queue WHERE idempotency_key=?").arg(QLatin1String(kCols)));
    q.addBindValue(key);
    if (!q.exec() || !q.next())
        return std::nullopt;
    return itemFromQuery(q);
}

std::optional<WorkItem> KanbanStore::findBySession(const QString &sessionId)
{
    if (sessionId.isEmpty())
        return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM work_queue WHERE session_id=? AND status='running'"
                             " ORDER BY started DESC LIMIT 1").arg(QLatin1String(kCols)));
    q.addBindValue(sessionId);
    if (!q.exec() || !q.next())
        return std::nullopt;
    return itemFromQuery(q);
}

std::optional<bool> KanbanStore::hasUnconfirmedStop(const QString &sessionId)
{
    if (!m_db.isOpen())
        return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM work_queue WHERE session_id=? AND status IN ('stopping_hold','stopping_cancel','stop_unconfirmed_hold','stop_unconfirmed_cancel','execution_unconfirmed') LIMIT 1"));
    q.addBindValue(sessionId);
    if (!q.exec())
        return std::nullopt;
    return q.next();
}

QStringList KanbanStore::depsOf(const QString &id)
{
    QStringList out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT dep_id FROM task_deps WHERE task_id=? ORDER BY dep_id"));
    q.addBindValue(id);
    if (q.exec())
        while (q.next())
            out << q.value(0).toString();
    return out;
}

bool KanbanStore::wouldCycle(const QString &id, const QString &depId)
{
    // Adding id -> depId cycles iff id is reachable from depId.
    QStringList stack{depId};
    QSet<QString> seen;
    while (!stack.isEmpty()) {
        const QString cur = stack.takeLast();
        if (cur == id)
            return true;
        if (seen.contains(cur))
            continue;
        seen.insert(cur);
        stack << depsOf(cur);
    }
    return false;
}

bool KanbanStore::addDep(const QString &id, const QString &depId, QString *err)
{
    if (id == depId || wouldCycle(id, depId)) {
        if (err)
            *err = QStringLiteral("dependency would create a cycle");
        return false;
    }
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT OR IGNORE INTO task_deps (task_id, dep_id) VALUES (?,?)"));
    q.addBindValue(id);
    q.addBindValue(depId);
    if (!q.exec()) {
        if (err)
            *err = q.lastError().text();
        return false;
    }
    return true;
}

bool KanbanStore::depsSatisfied(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT COUNT(*) FROM task_deps d LEFT JOIN work_queue w ON w.id=d.dep_id"
                             " WHERE d.task_id=? AND (w.status IS NULL OR w.status<>'done')"));
    q.addBindValue(id);
    return q.exec() && q.next() && q.value(0).toInt() == 0;
}

std::optional<WorkItem> KanbanStore::claimReady(const QString &leaseOwner, qint64 leaseMs,
                                                const QStringList &affinities)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM work_queue WHERE status='pending'"
                             " ORDER BY priority DESC, created ASC LIMIT 200")
                  .arg(QLatin1String(kCols)));
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    QVector<WorkItem> candidates;
    while (q.next())
        candidates.push_back(itemFromQuery(q));
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (WorkItem w : candidates) {
        if (!w.deviceAffinity.isEmpty() && !affinities.contains(w.deviceAffinity))
            continue;
        // spec.not_before (unix ms): a task queued "for later" waits until then.
        if (w.spec.value(QStringLiteral("not_before")).toDouble(0) > double(now))
            continue;
        if (!depsSatisfied(w.id))
            continue;
        QSqlQuery up(m_db);
        // Guarded on status so two dispatchers can never double-claim.
        up.prepare(QStringLiteral(
            "UPDATE work_queue SET status='running', lease_owner=?, lease_until=?, heartbeat_at=?,"
            " attempt=attempt+1, started=CASE WHEN started=0 THEN ? ELSE started END, updated=?"
            " WHERE id=? AND status='pending'"));
        up.addBindValue(nn(leaseOwner));
        up.addBindValue(now + leaseMs);
        up.addBindValue(now);
        up.addBindValue(now);
        up.addBindValue(now);
        up.addBindValue(w.id);
        if (!up.exec() || up.numRowsAffected() == 0)
            continue;
        w.status = QStringLiteral("running");
        w.leaseOwner = leaseOwner;
        w.leaseUntil = now + leaseMs;
        w.attempt += 1;
        w.deps = depsOf(w.id);
        logEvent(w.id, leaseOwner, QStringLiteral("claimed"),
                 QStringLiteral("attempt %1%2").arg(w.attempt)
                     .arg(w.sessionId.isEmpty() ? QString() : QStringLiteral(" (resume ") + w.sessionId + QLatin1Char(')')));
        return w;
    }
    return std::nullopt;
}

bool KanbanStore::renewLease(const QString &id, qint64 leaseMs)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE work_queue SET lease_until=?, heartbeat_at=? WHERE id=? AND status='running'"));
    q.addBindValue(now + leaseMs);
    q.addBindValue(now);
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() > 0;
}

QStringList KanbanStore::reclaimExpiredLeases(qint64 nowMs)
{
    const qint64 now = nowMs > 0 ? nowMs : QDateTime::currentMSecsSinceEpoch();
    QStringList ids;
    QSqlQuery s(m_db);
    s.prepare(QStringLiteral("SELECT id FROM work_queue WHERE status='running' AND lease_until>0 AND lease_until<?"));
    s.addBindValue(now);
    if (s.exec())
        while (s.next())
            ids << s.value(0).toString();
    for (const QString &id : ids) {
        QSqlQuery u(m_db);
        // Keep session_id / thread_id / checkpoint: the next claim resumes there.
        u.prepare(QStringLiteral("UPDATE work_queue SET status='pending', lease_owner='', lease_until=0,"
                                 " updated=? WHERE id=? AND status='running'"));
        u.addBindValue(now);
        u.addBindValue(id);
        u.exec();
        logEvent(id, QStringLiteral("daemon"), QStringLiteral("lease_expired"),
                 QStringLiteral("reclaimed; resumes in the same session"));
    }
    return ids;
}

namespace {
bool setCol(QSqlDatabase &db, const QString &id, const char *col, const QVariant &v,
            const char *extraWhere = "")
{
    QSqlQuery q(db);
    q.prepare(QStringLiteral("UPDATE work_queue SET %1=?, updated=? WHERE id=?%2")
                  .arg(QLatin1String(col), QLatin1String(extraWhere)));
    q.addBindValue(v.typeId() == QMetaType::QString ? QVariant(nn(v.toString())) : v);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() > 0;
}
} // namespace

bool KanbanStore::appendContextRevision(const QString &id, qint64 expectedRevision,
                                        const QString &text, const QString &actor, const QString &proof)
{
    if (!isOpen() || expectedRevision < 0 || expectedRevision >= 16 ||
        text.trimmed().isEmpty() || text.size() > 4000 || actor.trimmed().isEmpty() || actor.size() > 256 || proof.size() > 256)
        return false;
    if (!m_db.transaction()) {
        m_lastError = m_db.lastError().text();
        return false;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery update(m_db);
    update.prepare(QStringLiteral("UPDATE work_queue SET context_revision=context_revision+1,updated=? "
                                  "WHERE id=? AND context_revision=? AND status='pending' AND session_id='' "
                                  "AND COALESCE((SELECT SUM(LENGTH(text)) FROM task_context_revisions WHERE task_id=work_queue.id),0)+?<=16000"));
    update.addBindValue(now);
    update.addBindValue(id);
    update.addBindValue(expectedRevision);
    update.addBindValue(text.size());
    if (!update.exec() || update.numRowsAffected() != 1) {
        m_lastError = update.lastError().text();
        m_db.rollback();
        return false;
    }
    QSqlQuery insert(m_db);
    insert.prepare(QStringLiteral("INSERT INTO task_context_revisions(task_id,revision,text,actor,created,proof) VALUES(?,?,?,?,?,?)"));
    insert.addBindValue(id);
    insert.addBindValue(expectedRevision + 1);
    insert.addBindValue(text);
    insert.addBindValue(actor);
    insert.addBindValue(now);
    insert.addBindValue(nn(proof));
    QSqlQuery audit(m_db);
    audit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) VALUES(?,?,?,?,?)"));
    audit.addBindValue(id);
    audit.addBindValue(now);
    audit.addBindValue(actor);
    audit.addBindValue(QStringLiteral("context_revised"));
    audit.addBindValue(QString::number(expectedRevision + 1));
    if (!insert.exec() || !audit.exec()) {
        m_lastError = insert.lastError().isValid() ? insert.lastError().text() : audit.lastError().text();
        m_db.rollback();
        return false;
    }
    if (!m_db.commit()) {
        m_lastError = m_db.lastError().text();
        m_db.rollback();
        return false;
    }
    return true;
}

bool KanbanStore::stageRunningRevision(const QString &id, qint64 expectedRevision, const QString &sessionId,
                                       const QString &threadId, const QString &turnId, const QString &text, const QString &actor,
                                       const QString &proof, bool queuedBoundary)
{
    if (!isOpen() || expectedRevision < 0 || expectedRevision >= 16 || sessionId.isEmpty() || sessionId.size() > 256 ||
        threadId.isEmpty() || threadId.size() > 256 || turnId.isEmpty() || turnId.size() > 256 ||
        text.trimmed().isEmpty() || text.size() > 4000 || actor.trimmed().isEmpty() || actor.size() > 256 || proof.size() > 256)
        return false;
    if (!m_db.transaction()) return false;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery update(m_db);
    update.prepare(QStringLiteral("UPDATE work_queue SET context_revision=context_revision+1,updated=? "
        "WHERE id=? AND context_revision=? AND status='running' AND session_id=? "
        "AND COALESCE((SELECT SUM(LENGTH(text)) FROM task_context_revisions WHERE task_id=work_queue.id),0)+?<=16000 "
        "AND NOT EXISTS(SELECT 1 FROM task_revision_delivery WHERE task_id=work_queue.id AND state NOT IN ('applied','reviewed'))"));
    update.addBindValue(now); update.addBindValue(id); update.addBindValue(expectedRevision);
    update.addBindValue(sessionId); update.addBindValue(text.size());
    if (!update.exec() || update.numRowsAffected() != 1) { m_db.rollback(); return false; }
    QSqlQuery revision(m_db);
    revision.prepare(QStringLiteral("INSERT INTO task_context_revisions(task_id,revision,text,actor,created,proof) VALUES(?,?,?,?,?,?)"));
    revision.addBindValue(id); revision.addBindValue(expectedRevision + 1); revision.addBindValue(text);
    revision.addBindValue(actor); revision.addBindValue(now); revision.addBindValue(nn(proof));
    QSqlQuery delivery(m_db);
    delivery.prepare(QStringLiteral("INSERT INTO task_revision_delivery(task_id,revision,session_id,thread_id,turn_id,state) VALUES(?,?,?,?,?,?)"));
    delivery.addBindValue(id); delivery.addBindValue(expectedRevision + 1); delivery.addBindValue(sessionId);
    delivery.addBindValue(threadId); delivery.addBindValue(turnId);
    delivery.addBindValue(queuedBoundary ? QStringLiteral("queued_boundary") : QStringLiteral("pending"));
    QSqlQuery audit(m_db);
    audit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) VALUES(?,?,?,?,?)"));
    audit.addBindValue(id); audit.addBindValue(now); audit.addBindValue(actor);
    audit.addBindValue(queuedBoundary ? QStringLiteral("context_delivery_queued") : QStringLiteral("context_delivery_pending"));
    audit.addBindValue(QString::number(expectedRevision + 1));
    if (!revision.exec() || !delivery.exec() || !audit.exec() || !m_db.commit()) { m_db.rollback(); return false; }
    return true;
}

bool KanbanStore::acknowledgeRunningRevision(const QString &id, qint64 revision, const QString &sessionId,
                                             const QString &threadId, const QString &turnId)
{
    if (!isOpen() || !m_db.transaction()) return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE task_revision_delivery SET state='accepted' WHERE task_id=? AND revision=? "
                             "AND session_id=? AND thread_id=? AND turn_id=? AND state='pending' "
                             "AND EXISTS(SELECT 1 FROM work_queue WHERE id=task_revision_delivery.task_id "
                             "AND context_revision=task_revision_delivery.revision AND session_id=task_revision_delivery.session_id AND status='running')"));
    q.addBindValue(id); q.addBindValue(revision); q.addBindValue(sessionId); q.addBindValue(threadId); q.addBindValue(turnId);
    if (!q.exec() || q.numRowsAffected() != 1) { m_db.rollback(); return false; }
    QSqlQuery audit(m_db);
    audit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) VALUES(?,?,?,?,?)"));
    audit.addBindValue(id); audit.addBindValue(QDateTime::currentMSecsSinceEpoch());
    audit.addBindValue(QStringLiteral("provider")); audit.addBindValue(QStringLiteral("context_delivery_accepted"));
    audit.addBindValue(QString::number(revision));
    if (!audit.exec() || !m_db.commit()) { m_db.rollback(); return false; }
    return true;
}

bool KanbanStore::recoverRevisionDeliveries()
{
    return isOpen() && QSqlQuery(m_db).exec(QStringLiteral("UPDATE task_revision_delivery SET state='unconfirmed' WHERE state='pending'"));
}

bool KanbanStore::markRevisionDeliveryUnconfirmed(const QString &id, qint64 revision, const QString &sessionId,
                                                   const QString &threadId, const QString &turnId)
{
    if (!isOpen() || !m_db.transaction()) return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE task_revision_delivery SET state='unconfirmed' WHERE task_id=? AND revision=? "
                             "AND session_id=? AND thread_id=? AND turn_id=? AND state IN ('pending','accepted')"));
    q.addBindValue(id); q.addBindValue(revision); q.addBindValue(sessionId); q.addBindValue(threadId); q.addBindValue(turnId);
    if (!q.exec() || q.numRowsAffected() != 1) { m_db.rollback(); return false; }
    QSqlQuery audit(m_db);
    audit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) VALUES(?,?,?,?,?)"));
    audit.addBindValue(id); audit.addBindValue(QDateTime::currentMSecsSinceEpoch()); audit.addBindValue(QStringLiteral("daemon"));
    audit.addBindValue(QStringLiteral("context_delivery_unconfirmed")); audit.addBindValue(QString::number(revision));
    if (!audit.exec() || !m_db.commit()) { m_db.rollback(); return false; }
    return true;
}

bool KanbanStore::applyRunningRevision(const QString &id, qint64 revision, const QString &sessionId,
                                       const QString &threadId, const QString &turnId, const QString &signedIntentId)
{
    if (!isOpen() || signedIntentId.trimmed().isEmpty() || signedIntentId.size() > 256 || !m_db.transaction())
        return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE task_revision_delivery SET state='applied',applied_intent=? "
        "WHERE task_id=? AND revision=? AND session_id=? AND thread_id=? AND turn_id=? AND state='accepted' "
        "AND EXISTS(SELECT 1 FROM work_queue WHERE id=task_revision_delivery.task_id "
        "AND context_revision=task_revision_delivery.revision AND session_id=task_revision_delivery.session_id AND status='running')"));
    q.addBindValue(signedIntentId); q.addBindValue(id); q.addBindValue(revision); q.addBindValue(sessionId);
    q.addBindValue(threadId); q.addBindValue(turnId);
    if (!q.exec() || q.numRowsAffected() != 1) { m_db.rollback(); return false; }
    QSqlQuery audit(m_db);
    audit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) VALUES(?,?,?,?,?)"));
    audit.addBindValue(id); audit.addBindValue(QDateTime::currentMSecsSinceEpoch()); audit.addBindValue(QStringLiteral("daemon"));
    audit.addBindValue(QStringLiteral("context_delivery_applied")); audit.addBindValue(QString::number(revision));
    if (!audit.exec() || !m_db.commit()) { m_db.rollback(); return false; }
    return true;
}

std::optional<QJsonObject> KanbanStore::revisionDelivery(const QString &id, qint64 revision)
{
    if (!isOpen()) return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT session_id,thread_id,turn_id,state,applied_intent FROM task_revision_delivery WHERE task_id=? AND revision=?"));
    q.addBindValue(id); q.addBindValue(revision);
    if (!q.exec() || !q.next()) return std::nullopt;
    return QJsonObject{{QStringLiteral("session_id"), q.value(0).toString()}, {QStringLiteral("thread_id"), q.value(1).toString()},
                       {QStringLiteral("turn_id"), q.value(2).toString()}, {QStringLiteral("state"), q.value(3).toString()},
                       {QStringLiteral("applied_intent"), q.value(4).toString()}};
}

std::optional<bool> KanbanStore::hasRevisionHold(const QString &sessionId)
{
    if (!isOpen() || sessionId.isEmpty()) return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM task_revision_delivery WHERE session_id=? AND state NOT IN ('applied','reviewed') LIMIT 1"));
    q.addBindValue(sessionId);
    if (!q.exec()) return std::nullopt;
    return q.next();
}

bool KanbanStore::markRevisionExecutionUnconfirmed(const QString &id, const QString &sessionId)
{
    if (!isOpen() || id.isEmpty() || sessionId.isEmpty() || !m_db.transaction()) return false;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE work_queue SET status='execution_unconfirmed',lease_owner='',lease_until=0,updated=? "
                             "WHERE id=? AND session_id=? AND status='running'"));
    q.addBindValue(now); q.addBindValue(id); q.addBindValue(sessionId);
    if (!q.exec() || q.numRowsAffected() != 1) { m_db.rollback(); return false; }
    QSqlQuery audit(m_db);
    audit.prepare(QStringLiteral("INSERT INTO task_events(task_id,ts,actor,action,detail) VALUES(?,?,?,?,?)"));
    audit.addBindValue(id); audit.addBindValue(now); audit.addBindValue(QStringLiteral("daemon"));
    audit.addBindValue(QStringLiteral("execution_unconfirmed"));
    audit.addBindValue(QStringLiteral("provider turn ended while task authorization or correction was unresolved"));
    if (!audit.exec() || !m_db.commit()) { m_db.rollback(); return false; }
    return true;
}

std::optional<QVector<QJsonObject>> KanbanStore::contextRevisions(const QString &id)
{
    if (!isOpen())
        return std::nullopt;
    QVector<QJsonObject> result;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT revision,text,actor,created,proof FROM task_context_revisions WHERE task_id=? ORDER BY revision"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    while (q.next())
        result.append(QJsonObject{{QStringLiteral("revision"), q.value(0).toLongLong()},
                                  {QStringLiteral("text"), q.value(1).toString()},
                                  {QStringLiteral("actor"), q.value(2).toString()},
                                  {QStringLiteral("created"), q.value(3).toLongLong()},
                                  {QStringLiteral("proof"), q.value(4).toString()}});
    return result;
}

bool KanbanStore::setCheckpoint(const QString &id, const QJsonObject &cp)
{
    const bool ok = setCol(m_db, id, "checkpoint_json", js(cp));
    if (ok)
        logEvent(id, QString(), QStringLiteral("checkpoint"), cp.value(QStringLiteral("step")).toString());
    return ok;
}
bool KanbanStore::setThread(const QString &id, const QString &t) { return setCol(m_db, id, "thread_id", t); }
bool KanbanStore::setSession(const QString &id, const QString &s) { return setCol(m_db, id, "session_id", s); }
bool KanbanStore::setWorktree(const QString &id, const QString &w) { return setCol(m_db, id, "worktree", w); }

bool KanbanStore::setLocation(const QString &id, const QString &location, const QJsonObject &route)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE work_queue SET location=?, route_json=?, updated=? WHERE id=?"));
    q.addBindValue(nn(location));
    q.addBindValue(js(route));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() > 0;
}

bool KanbanStore::queueUntilOnline(const QString &id, const QString &needs)
{
    const bool ok = setCol(m_db, id, "status", QStringLiteral("waiting"),
                           " AND status IN ('pending','running')");
    if (ok)
        logEvent(id, QStringLiteral("router"), QStringLiteral("waiting"), needs);
    return ok;
}

QVector<WorkItem> KanbanStore::waiting() { return list(QStringLiteral("waiting"), 500); }

bool KanbanStore::releaseWaiting(const QString &id)
{
    const bool ok = setCol(m_db, id, "status", QStringLiteral("pending"), " AND status='waiting'");
    if (ok)
        logEvent(id, QStringLiteral("router"), QStringLiteral("released"), QStringLiteral("device online"));
    return ok;
}

bool KanbanStore::hold(const QString &id)
{
    // A running task is held only once its worker stops (the daemon cancels it).
    const bool ok = setCol(m_db, id, "status", QStringLiteral("held"),
                           " AND status IN ('pending','running','waiting')");
    if (ok)
        logEvent(id, QString(), QStringLiteral("held"));
    return ok;
}

bool KanbanStore::resume(const QString &id)
{
    const bool ok = setCol(m_db, id, "status", QStringLiteral("pending"),
        " AND status='held' AND NOT EXISTS(SELECT 1 FROM task_revision_delivery WHERE task_id=work_queue.id AND state NOT IN ('applied','reviewed'))");
    if (ok)
        logEvent(id, QString(), QStringLiteral("resumed"));
    return ok;
}

bool KanbanStore::retry(const QString &id)
{
    QSqlQuery q(m_db);
    // A retry is a deliberate fresh run: new session, cleared lease.
    q.prepare(QStringLiteral("UPDATE work_queue SET status='pending', session_id='', thread_id='',"
                             " lease_owner='', lease_until=0, heartbeat_at=0, ended=0, updated=?"
                             " WHERE id=? AND status IN ('error','cancelled','blocked')"
                             " AND NOT EXISTS(SELECT 1 FROM task_revision_delivery WHERE task_id=work_queue.id AND state NOT IN ('applied','reviewed'))"));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    const bool ok = q.exec() && q.numRowsAffected() > 0;
    if (ok)
        logEvent(id, QString(), QStringLiteral("retry"));
    return ok;
}

bool KanbanStore::reassign(const QString &id, const QString &affinity)
{
    const bool ok = setCol(m_db, id, "device_affinity", affinity,
                           " AND status IN ('pending','held','waiting','error','blocked')");
    if (ok)
        logEvent(id, QString(), QStringLiteral("reassigned"), affinity.isEmpty() ? QStringLiteral("any") : affinity);
    return ok;
}

void KanbanStore::logEvent(const QString &id, const QString &actor, const QString &action,
                           const QString &detail)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO task_events (task_id, ts, actor, action, detail) VALUES (?,?,?,?,?)"));
    q.addBindValue(id);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(nn(actor));
    q.addBindValue(action);
    q.addBindValue(nn(detail));
    q.exec();
}

QVector<TaskEvent> KanbanStore::events(const QString &id, int limit)
{
    QVector<TaskEvent> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT ts, actor, action, detail FROM task_events WHERE task_id=?"
                             " ORDER BY id ASC LIMIT ?"));
    q.addBindValue(id);
    q.addBindValue(limit);
    if (q.exec())
        while (q.next())
            out.push_back(TaskEvent{q.value(0).toLongLong(), q.value(1).toString(),
                                    q.value(2).toString(), q.value(3).toString()});
    return out;
}

} // namespace jarvis
