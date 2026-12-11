#include "jarvis/ActionStore.h"
#include "jarvis/ActionCanon.h"
#include "jarvis/SchemaMigrator.h"

#include <QDateTime>
#include <QJsonDocument>
#include <QSqlQuery>
#include <QTimeZone>
#include <QVariant>
#include <QUuid>

namespace jarvis {
namespace {

constexpr auto active = "('requested','evaluating_policy','awaiting_approval','authorized','queued','executing')";
constexpr auto columns =
    "id,bot_id,session_id,task_id,tool,operation,action_hash,policy_rev,continuation,approval_id,"
    "status,created_at,expires_at,updated_at,resolved_at,attempts,deliveries,details,args,result,error,request_hash";

QString json(const QJsonObject &value)
{
    return QString::fromUtf8(QJsonDocument(value).toJson(QJsonDocument::Compact));
}

QJsonObject object(const QVariant &value)
{
    return QJsonDocument::fromJson(value.toByteArray()).object();
}

bool execute(QSqlQuery &q, const QString &sql, const QVariantList &values)
{
    if (!q.prepare(sql))
        return false;
    for (const auto &value : values)
        q.addBindValue(value.metaType().id() == QMetaType::QString && value.toString().isNull()
                      ? QVariant(QStringLiteral("")) : value);
    return q.exec();
}

} // namespace

bool ActionRow::terminal() const
{
    return status == QStringLiteral("completed") || status == QStringLiteral("denied") ||
           status == QStringLiteral("expired") || status == QStringLiteral("canceled") ||
           status == QStringLiteral("failed") || status == QStringLiteral("uncertain") ||
           status == QStringLiteral("reviewed_uncertain");
}

QJsonObject ActionRow::publicJson() const
{
    const bool recipe = operation == QStringLiteral("workspace.build.run") ||
        operation == QStringLiteral("workspace.test.run");
    const bool computer = tool.startsWith(QStringLiteral("computer_use__")) &&
        !operation.startsWith(QStringLiteral("phone.")) && !operation.startsWith(QStringLiteral("agent."));
    QJsonObject out{
        {QStringLiteral("action_id"), id}, {QStringLiteral("approval_id"), approvalId},
        {QStringLiteral("session_id"), sessionId}, {QStringLiteral("bot_id"), botId},
        {QStringLiteral("task_id"), taskId}, {QStringLiteral("tool"), tool},
        {QStringLiteral("operation"), operation}, {QStringLiteral("continuation"), continuation},
        {QStringLiteral("status"), status}, {QStringLiteral("created_at"), createdAt},
        {QStringLiteral("updated_at"), updatedAt}, {QStringLiteral("expires_at"), expiresAt},
        {QStringLiteral("attempts"), attempts}, {QStringLiteral("policy_revision"), policyRev},
        {QStringLiteral("approval_resolved_at"), resolvedAt},
        {QStringLiteral("delivery_attempts"), deliveries},
        {QStringLiteral("continuation_acknowledged"), acknowledged},
        {QStringLiteral("approval_required"), !approvalId.isEmpty()},
        {QStringLiteral("can_cancel"), status == QStringLiteral("awaiting_approval") ||
                                      status == QStringLiteral("authorized") || status == QStringLiteral("queued") ||
                                      ((recipe || computer || tool.startsWith(QStringLiteral("remote__"))) && status == QStringLiteral("executing"))},
        {QStringLiteral("error"), error}
    };
    for (const auto &key : {QStringLiteral("label"), QStringLiteral("reason"), QStringLiteral("risk"),
                            QStringLiteral("target"), QStringLiteral("target_label"), QStringLiteral("changes"), QStringLiteral("bot_name"),
                            QStringLiteral("worker_name"), QStringLiteral("parent_bot_id"), QStringLiteral("parent_bot_name"),
                            QStringLiteral("decision_source"), QStringLiteral("authorization_scope")})
        if (details.contains(key))
            out.insert(key, details.value(key));
    if ((operation == QStringLiteral("bg.start") || operation == QStringLiteral("bg.wait")) &&
        result.value(QStringLiteral("progress")).isObject())
        out.insert(QStringLiteral("progress"), result.value(QStringLiteral("progress")));
    if (recipe && result.value(QStringLiteral("passed")).isBool()) {
        const bool passed = result.value(QStringLiteral("passed")).toBool();
        const bool test = operation == QStringLiteral("workspace.test.run");
        out.insert(QStringLiteral("result_summary"), test
            ? (passed ? QStringLiteral("The build and tests passed.") : QStringLiteral("The build or tests failed."))
            : (passed ? QStringLiteral("The build passed.") : QStringLiteral("The build failed.")));
    } else if (status == QStringLiteral("completed") && !details.value(QStringLiteral("private_result")).toBool()) {
        out.insert(QStringLiteral("result"), result);
        QString summary;
        if (operation == QStringLiteral("checkin.create") || operation == QStringLiteral("checkin.update")) {
            const QString time = result.value(QStringLiteral("next_run_local")).toString();
            if (!time.isEmpty())
                summary = QStringLiteral("%1 is scheduled for %2.").arg(result.value(QStringLiteral("name")).toString(), time);
        } else if (operation == QStringLiteral("workspace.request_root")) {
            summary = QStringLiteral("Workspace “%1” is ready.").arg(result.value(QStringLiteral("name")).toString());
        } else if (operation == QStringLiteral("calendar.event.create")) {
            summary = QStringLiteral("The event was added to your calendar.");
        } else if (operation == QStringLiteral("github.pr.merge")) {
            summary = QStringLiteral("The approved pull request was merged.");
        } else if (operation == QStringLiteral("github.pr.create")) {
            summary = QStringLiteral("Draft pull request #%1 is ready for review.").arg(result.value(QStringLiteral("number")).toInteger());
        } else if (operation == QStringLiteral("permissions.request")) {
            const auto expiry = QDateTime::fromMSecsSinceEpoch(result.value(QStringLiteral("until")).toInteger(), QTimeZone::UTC);
            const QString target = details.value(QStringLiteral("target_label")).toString(result.value(QStringLiteral("target")).toString());
            summary = QStringLiteral("Permission for %1 on %2 was granted through %3 UTC.")
                .arg(result.value(QStringLiteral("tool")).toString(), target, expiry.toString(QStringLiteral("yyyy-MM-dd HH:mm:ss")));
        } else if (operation == QStringLiteral("checkin.remove")) {
            summary = QStringLiteral("The schedule was canceled.");
        }
        if (!summary.isEmpty())
            out.insert(QStringLiteral("result_summary"), summary);
    }
    return out;
}

QString ActionRow::authorizationHash() const
{
    return ActionCanon::hash(QJsonObject{
        {QStringLiteral("action_id"), id}, {QStringLiteral("bot_id"), botId},
        {QStringLiteral("session_id"), sessionId}, {QStringLiteral("task_id"), taskId},
        {QStringLiteral("operation"), operation}, {QStringLiteral("tool"), tool},
        {QStringLiteral("origin"), details.value(QStringLiteral("origin")).toString()},
        {QStringLiteral("verified_routine"), details.value(QStringLiteral("verified_routine")).toBool()},
        {QStringLiteral("task_scope_hash"), ActionCanon::hash(details.value(QStringLiteral("task_scope")).toObject())},
        {QStringLiteral("policy_action_hash"), hash},
        {QStringLiteral("arguments_hash"), ActionCanon::hash(arguments)},
        {QStringLiteral("continuation"), continuation}, {QStringLiteral("policy_revision"), policyRev},
        {QStringLiteral("expires_at"), expiresAt}
    });
}

bool ActionStore::migrate()
{
    SchemaMigrator migration(m_approvals.m_db, QStringLiteral("actions"));
    migration.addStep(1, QStringLiteral("Durable actions and continuation delivery"), {
        QStringLiteral("CREATE TABLE IF NOT EXISTS actions ("
                       " id TEXT PRIMARY KEY NOT NULL, bot_id TEXT NOT NULL, session_id TEXT NOT NULL,"
                       " task_id TEXT NOT NULL, tool TEXT NOT NULL, operation TEXT NOT NULL,"
                       " action_hash TEXT NOT NULL, policy_rev INTEGER NOT NULL, continuation TEXT NOT NULL,"
                       " approval_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,"
                       " expires_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, resolved_at INTEGER NOT NULL DEFAULT 0,"
                       " attempts INTEGER NOT NULL DEFAULT 0, deliveries INTEGER NOT NULL DEFAULT 0,"
                       " details TEXT NOT NULL, args TEXT NOT NULL, result TEXT NOT NULL DEFAULT '{}',"
                       " error TEXT NOT NULL DEFAULT '', acknowledged INTEGER NOT NULL DEFAULT 0,"
                       " next_delivery INTEGER NOT NULL DEFAULT 0, request_hash TEXT NOT NULL,"
                       " execution_owner TEXT NOT NULL DEFAULT '')"),
        QStringLiteral("CREATE UNIQUE INDEX IF NOT EXISTS idx_action_approval ON actions(approval_id) WHERE approval_id<>''"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_action_session ON actions(session_id,created_at DESC)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_action_requested ON actions(session_id,task_id,request_hash,created_at)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_action_status ON actions(status,updated_at)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_action_task ON actions(session_id,task_id,continuation,status)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_action_delivery ON actions(next_delivery)"
                       " WHERE acknowledged=0 AND continuation<>'silent'"),
        QStringLiteral("CREATE TABLE IF NOT EXISTS action_transitions ("
                       " id INTEGER PRIMARY KEY, action_id TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_action_transition ON action_transitions(action_id,id)"),
        QStringLiteral("CREATE TRIGGER IF NOT EXISTS action_history_insert AFTER INSERT ON actions"
                       " WHEN NEW.tool<>'core.event' BEGIN "
                       " INSERT INTO action_transitions(action_id,state,at) VALUES(NEW.id,'requested',NEW.created_at);"
                       " INSERT INTO action_transitions(action_id,state,at) VALUES(NEW.id,'evaluating_policy',NEW.created_at);"
                       " INSERT INTO action_transitions(action_id,state,at) VALUES(NEW.id,NEW.status,NEW.updated_at); END"),
        QStringLiteral("CREATE TRIGGER IF NOT EXISTS action_history_update AFTER UPDATE OF status ON actions"
                       " WHEN OLD.status<>NEW.status AND NEW.tool<>'core.event' BEGIN"
                       " INSERT INTO action_transitions(action_id,state,at) VALUES(NEW.id,NEW.status,NEW.updated_at); END"),
        QStringLiteral("CREATE TRIGGER IF NOT EXISTS action_history_delete AFTER DELETE ON actions BEGIN"
                       " DELETE FROM action_transitions WHERE action_id=OLD.id; END"),
        QStringLiteral("CREATE TRIGGER IF NOT EXISTS action_approval_resolved AFTER UPDATE OF state ON approvals"
                       " WHEN OLD.state='pending' AND NEW.state IN ('allow','deny','expired','cancelled') BEGIN"
                       " UPDATE actions SET status=CASE NEW.state WHEN 'allow' THEN 'authorized' WHEN 'deny' THEN 'denied'"
                       " WHEN 'cancelled' THEN 'canceled' ELSE 'expired' END,"
                       " updated_at=MAX(updated_at+1, CASE WHEN NEW.resolved_at>0 THEN NEW.resolved_at ELSE NEW.expires_at END),"
                       " resolved_at=NEW.resolved_at, args=CASE WHEN NEW.state='allow' THEN args ELSE '{}' END"
                       " WHERE approval_id=NEW.id AND status='awaiting_approval'; END")
    });
    const auto result = migration.run();
    m_ready = result.ok;
    m_executionOwner = QUuid::createUuid().toString(QUuid::WithoutBraces);
    if (!result.ok)
        m_approvals.m_lastError = result.error;
    return result.ok;
}

bool ActionStore::insert(const ActionRow &a, const ApprovalRow *approval)
{
    if (!isOpen() || !m_approvals.m_db.transaction())
        return false;
    QSqlQuery q(m_approvals.m_db);
    if ((!approval || m_approvals.insert(*approval)) &&
        execute(q, QStringLiteral("INSERT INTO actions (%1) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").arg(QLatin1String(columns)),
                {a.id, a.botId, a.sessionId, a.taskId, a.tool, a.operation, a.hash, a.policyRev,
                 a.continuation, a.approvalId, a.status, a.createdAt, a.expiresAt, a.updatedAt,
                 a.resolvedAt, a.attempts, a.deliveries, json(a.details), json(a.arguments), json(a.result), a.error, a.requestHash}) &&
        m_approvals.m_db.commit())
        return true;
    m_approvals.m_db.rollback();
    return false;
}

QVector<ActionRow> ActionStore::query(const QString &clause, const QVariantList &values)
{
    QVector<ActionRow> actions;
    if (!isOpen())
        return actions;
    QSqlQuery q(m_approvals.m_db);
    if (!execute(q, QStringLiteral("SELECT %1,acknowledged FROM actions ").arg(QLatin1String(columns)) + clause, values))
        return actions;
    while (q.next()) {
        actions.append(ActionRow{
            q.value(0).toString(), q.value(1).toString(), q.value(2).toString(), q.value(3).toString(),
            q.value(4).toString(), q.value(5).toString(), q.value(6).toString(), q.value(7).toInt(),
            q.value(8).toString(), q.value(9).toString(), q.value(10).toString(), q.value(11).toLongLong(),
            q.value(12).toLongLong(), q.value(13).toLongLong(), q.value(14).toLongLong(), q.value(15).toInt(),
            q.value(16).toInt(), object(q.value(17)), object(q.value(18)), object(q.value(19)), q.value(20).toString(), q.value(21).toString(), q.value(22).toBool()
        });
    }
    return actions;
}

std::optional<ActionRow> ActionStore::get(const QString &id)
{
    const auto rows = query(QStringLiteral("WHERE id=? LIMIT 1"), {id});
    return rows.isEmpty() ? std::nullopt : std::optional<ActionRow>(rows.first());
}

std::optional<ActionRow> ActionStore::byApproval(const QString &id)
{
    if (id.isEmpty())
        return std::nullopt;
    const auto rows = query(QStringLiteral("WHERE approval_id=? LIMIT 1"), {id});
    return rows.isEmpty() ? std::nullopt : std::optional<ActionRow>(rows.first());
}

std::optional<ActionRow> ActionStore::recent(const QString &session, const QString &task,
                                             const QString &hash, qint64 since)
{
    const auto rows = query(QStringLiteral("WHERE session_id=? AND task_id=? AND request_hash=? AND created_at>=?"
                                          " ORDER BY created_at DESC LIMIT 1"), {session, task, hash, since});
    return rows.isEmpty() ? std::nullopt : std::optional<ActionRow>(rows.first());
}

QVector<ActionRow> ActionStore::list(const QString &session, int limit)
{
    if (session.isEmpty())
        return query(QStringLiteral("WHERE tool<>'core.event' ORDER BY created_at DESC,rowid DESC LIMIT ?"), {limit});
    return query(QStringLiteral("WHERE session_id=? AND tool<>'core.event' ORDER BY created_at DESC,rowid DESC LIMIT ?"), {session, limit});
}

QVector<ActionRow> ActionStore::activeForSession(const QString &session)
{
    return query(QStringLiteral("WHERE session_id=? AND status IN ") + QLatin1String(active), {session});
}

QJsonObject ActionStore::counts(const QString &session)
{
    if (!isOpen())
        return {};
    QSqlQuery q(m_approvals.m_db);
    const QString sql = QStringLiteral(
        "SELECT COUNT(*), COALESCE(SUM(approval_id<>''),0), COALESCE(SUM(deliveries),0),"
        " COALESCE(SUM(status IN ('completed','denied','expired','failed','canceled','uncertain','reviewed_uncertain')),0),"
        " COALESCE(SUM(approval_id='' AND status IN ('completed','denied','expired','failed')),0)"
        " FROM actions WHERE tool<>'core.event'");
    if (!(session.isEmpty() ? execute(q, sql, {}) : execute(q, sql + QStringLiteral(" AND session_id=?"), {session})) ||
        !q.next())
        return {};
    const qint64 total = q.value(0).toLongLong();
    const qint64 approvals = q.value(1).toLongLong();
    const qint64 terminal = q.value(3).toLongLong();
    const qint64 automaticResolved = q.value(4).toLongLong();
    QJsonObject metrics{{QStringLiteral("managed_actions"), total},
                        {QStringLiteral("human_reviews_requested"), approvals},
                        {QStringLiteral("automatic_actions"), total - approvals},
                        {QStringLiteral("continuation_delivery_attempts"), q.value(2).toLongLong()},
                        {QStringLiteral("terminal_actions"), terminal},
                        {QStringLiteral("automatically_resolved_actions"), automaticResolved}};
    if (total > 0)
        metrics.insert(QStringLiteral("human_review_request_rate"), double(approvals) / double(total));
    if (terminal > 0)
        metrics.insert(QStringLiteral("automatic_resolution_rate"), double(automaticResolved) / double(terminal));
    return metrics;
}

QVector<ActionRow> ActionStore::runnable(int limit)
{
    return query(QStringLiteral("WHERE status IN ('authorized','queued') ORDER BY updated_at LIMIT ?"), {limit});
}

int ActionStore::outstanding(const QString &session)
{
    QSqlQuery q(m_approvals.m_db);
    const QString condition = QStringLiteral("SELECT count(*) FROM actions WHERE status IN ") + QLatin1String(active);
    const bool ok = session.isEmpty() ? execute(q, condition, {})
                                     : execute(q, condition + QStringLiteral(" AND session_id=?"), {session});
    return ok && q.next() ? q.value(0).toInt() : 10000;
}

std::optional<bool> ActionStore::hasUnsettledWork(const QString &session)
{
    if (!isOpen() || session.isEmpty())
        return std::nullopt;
    QSqlQuery q(m_approvals.m_db);
    const QString sql = QStringLiteral("SELECT 1 FROM actions WHERE session_id=? AND (status IN ") +
        QLatin1String(active) + QStringLiteral(" OR status='uncertain') LIMIT 1");
    if (!execute(q, sql, {session}))
        return std::nullopt;
    return q.next();
}

std::optional<bool> ActionStore::hasAnyUnsettledWork()
{
    if (!isOpen()) return std::nullopt;
    QSqlQuery q(m_approvals.m_db);
    const QString sql = QStringLiteral("SELECT 1 FROM actions WHERE status IN ") +
        QLatin1String(active) + QStringLiteral(" OR status='uncertain' LIMIT 1");
    if (!execute(q, sql, {})) return std::nullopt;
    return q.next();
}

bool ActionStore::hasWaiting(const QString &session, const QString &task)
{
    if (!isOpen())
        return false;
    const QString condition = QStringLiteral("SELECT 1 FROM actions WHERE session_id=? AND continuation='wait' AND status IN ")
        + QLatin1String(active);
    QSqlQuery q(m_approvals.m_db);
    return (task.isEmpty() ? execute(q, condition + QStringLiteral(" LIMIT 1"), {session})
                           : execute(q, condition + QStringLiteral(" AND task_id=? LIMIT 1"), {session, task})) && q.next();
}

bool ActionStore::hasContinuationWork(const QString &session)
{
    return continuationWorkExists(session).value_or(false);
}

std::optional<bool> ActionStore::continuationWorkExists(const QString &session)
{
    if (!isOpen() || session.isEmpty())
        return std::nullopt;
    QSqlQuery q(m_approvals.m_db);
    const QString condition = QStringLiteral("SELECT 1 FROM actions WHERE session_id=? AND (status IN ")
        + QLatin1String(active)
        + QStringLiteral(" OR (continuation<>'silent' AND acknowledged=0 AND deliveries<3)) LIMIT 1");
    if (!execute(q, condition, {session})) return std::nullopt;
    return q.next();
}

bool ActionStore::queue(const ActionRow &a, qint64 now)
{
    QSqlQuery q(m_approvals.m_db);
    return execute(q, QStringLiteral("UPDATE actions SET status='queued',updated_at=MAX(updated_at+1,?)"
                                     " WHERE id=? AND status='authorized'"), {now, a.id}) && q.numRowsAffected() == 1;
}

bool ActionStore::claim(const ActionRow &a, qint64 now, const QJsonObject &dispatchBinding)
{
    auto &db = m_approvals.m_db;
    if (!db.transaction())
        return false;
    QSqlQuery q(db);
    auto details = a.details;
    if (!dispatchBinding.isEmpty())
        details.insert(QStringLiteral("remote_dispatch"), dispatchBinding);
    const bool claimed = execute(q, QStringLiteral("UPDATE actions SET status='executing',attempts=attempts+1,updated_at=MAX(updated_at+1,?),execution_owner=?,details=?"
                                                   " WHERE id=? AND status='queued' AND attempts=0 AND expires_at>=?"),
                                 {now, m_executionOwner, json(details), a.id, now}) && q.numRowsAffected() == 1;
    bool authorized = a.approvalId.isEmpty();
    if (claimed && !authorized) {
        const auto approval = m_approvals.get(a.approvalId);
        const auto binding = approval ? approval->payload.value(QStringLiteral("binding")).toObject() : QJsonObject();
        authorized = approval && approval->sessionId == a.sessionId && approval->expiresAt == a.expiresAt &&
            approval->resolvedAt > 0 && approval->resolvedAt <= now &&
            approval->payload.value(QStringLiteral("managed_action_id")).toString() == a.id &&
            binding.value(QStringLiteral("action_hash")).toString() == a.authorizationHash() &&
            binding.value(QStringLiteral("policy_rev")).toInt(-1) == a.policyRev &&
            m_approvals.consume(a.approvalId);
    }
    if (claimed && authorized && db.commit())
        return true;
    db.rollback();
    return false;
}

bool ActionStore::recordProgress(const QString &id, const QJsonObject &result, qint64 now)
{
    QSqlQuery q(m_approvals.m_db);
    return execute(q, QStringLiteral("UPDATE actions SET result=?,updated_at=MAX(updated_at+1,?)"
                                     " WHERE id=? AND status='executing' AND execution_owner=?"),
                   {json(result), now, id, m_executionOwner}) && q.numRowsAffected() == 1;
}

bool ActionStore::finish(const ActionRow &a, const QString &status, const QJsonObject &result,
                         const QString &error, qint64 now)
{
    QSqlQuery q(m_approvals.m_db);
    return execute(q, QStringLiteral("UPDATE actions SET status=?,result=?,error=?,args='{}',"
                                     " updated_at=MAX(updated_at+1,?),next_delivery=?,execution_owner='' WHERE id=? AND status=?"
                                     " AND (status<>'executing' OR execution_owner=?)"),
                   {status, json(result), error, now, now, a.id, a.status, m_executionOwner}) && q.numRowsAffected() == 1;
}

QVector<ActionRow> ActionStore::recover(qint64 now)
{
    QSqlQuery q(m_approvals.m_db);
    execute(q, QStringLiteral("UPDATE actions SET status='uncertain',args='{}',updated_at=MAX(updated_at+1,?),next_delivery=?,execution_owner='',"
                              " error=CASE WHEN operation='github.pr.create' THEN "
                              "'Core stopped during publication. Check GitHub branch cindro/action-' || substr(id,5) || ' before retrying.' "
                              "ELSE 'Core stopped during execution. Review the target before trying again.' END"
                              " WHERE status='executing'"), {now, now});
    return query(QStringLiteral("WHERE status='uncertain' AND next_delivery=?"), {now});
}

QVector<ActionRow> ActionStore::cancelQueued(qint64 now)
{
    QSqlQuery q(m_approvals.m_db);
    execute(q, QStringLiteral("UPDATE actions SET status='canceled',args='{}',updated_at=MAX(updated_at+1,?),next_delivery=?,"
                              " error='Canceled by emergency stop.' WHERE status IN ('authorized','queued')"), {now, now});
    return query(QStringLiteral("WHERE status='canceled' AND next_delivery=?"), {now});
}

QVector<ActionRow> ActionStore::deliverable(qint64 now, int limit)
{
    return query(QStringLiteral("WHERE acknowledged=0 AND continuation<>'silent' AND deliveries<3 AND next_delivery<=?"
                                " AND status NOT IN ") + QLatin1String(active)
                 + QStringLiteral(" AND (continuation<>'wait' OR NOT EXISTS (SELECT 1 FROM actions AS pending"
                                  " WHERE pending.session_id=actions.session_id AND pending.task_id=actions.task_id"
                                  " AND pending.continuation='wait' AND pending.status IN ")
                 + QLatin1String(active) + QStringLiteral(")) ORDER BY ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY next_delivery,created_at),next_delivery,created_at LIMIT ?"), {now, limit});
}

bool ActionStore::startDelivery(const ActionRow &a, qint64 now)
{
    QSqlQuery q(m_approvals.m_db);
    const qint64 next = now + 30000 * (1LL << qBound(0, a.deliveries, 2));
    return execute(q, QStringLiteral("UPDATE actions SET deliveries=deliveries+1,next_delivery=?"
                                     " WHERE id=? AND deliveries=? AND acknowledged=0 AND deliveries<3 AND next_delivery<=?"),
                   {next, a.id, a.deliveries, now}) && q.numRowsAffected() == 1;
}

void ActionStore::acknowledge(const QString &id)
{
    QSqlQuery q(m_approvals.m_db);
    execute(q, QStringLiteral("UPDATE actions SET acknowledged=1 WHERE id=?"), {id});
}

bool ActionStore::acknowledgeSession(const QString &session)
{
    if (!isOpen() || session.isEmpty())
        return false;
    QSqlQuery q(m_approvals.m_db);
    return execute(q, QStringLiteral("UPDATE actions SET acknowledged=1 WHERE session_id=? AND status IN ('completed','denied','expired','canceled','failed')"), {session});
}

bool ActionStore::reviewUncertain(const ActionRow &action, qint64 now)
{
    if (!isOpen() || action.status != QStringLiteral("uncertain"))
        return false;
    QSqlQuery q(m_approvals.m_db);
    return execute(q, QStringLiteral("UPDATE actions SET status='reviewed_uncertain',acknowledged=1,updated_at=MAX(updated_at+1,?) WHERE id=? AND status='uncertain' AND updated_at=?"),
                   {now, action.id, action.updatedAt}) && q.numRowsAffected() == 1;
}

void ActionStore::prune(qint64 cutoff)
{
    QSqlQuery q(m_approvals.m_db);
    execute(q, QStringLiteral("DELETE FROM actions WHERE updated_at<? AND status NOT IN ") + QLatin1String(active), {cutoff});
}

} // namespace jarvis
