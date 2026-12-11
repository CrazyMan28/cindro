#include "jarvis/SessionStore.h"
#include "jarvis/DataPaths.h"
#include "jarvis/FtsQuery.h"
#include "jarvis/SchemaMigrator.h"

#include <QDir>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>
#include <algorithm>
#include <limits>

namespace jarvis {

namespace {

// Cap the text indexed per event so a huge tool output (file dump, screenshot
// OCR) can't bloat the FTS table; the full event JSON stays in events.json.
constexpr int kFtsBodyMaxChars = 8192;

// Extract the searchable plaintext of an event. Only kinds that carry human-
// meaningful text are indexed: messages, thinking, and tool results (tool name
// + output). Everything else (tool_call args, usage, state) is noise.
QString eventFtsBody(const NormalizedBrainEvent &ev)
{
    using Kind = NormalizedBrainEvent::Kind;
    QString body;
    switch (ev.kind) {
    case Kind::Message:
    case Kind::Thinking:
        body = ev.fields.value(QStringLiteral("text")).toString();
        break;
    case Kind::ToolResult:
        body = ev.fields.value(QStringLiteral("name")).toString()
             + QLatin1Char(' ')
             + ev.fields.value(QStringLiteral("output")).toString();
        break;
    default:
        return {};
    }
    body = body.trimmed();
    if (body.size() > kFtsBodyMaxChars)
        body.truncate(kFtsBodyMaxChars);
    return body;
}

} // namespace

QJsonObject SessionRow::toJson() const
{
    QJsonObject obj;
    obj.insert(QStringLiteral("id"), id);
    obj.insert(QStringLiteral("title"), title);
    obj.insert(QStringLiteral("profile"), profile);
    obj.insert(QStringLiteral("brain"), brain);
    obj.insert(QStringLiteral("model"), model);
    obj.insert(QStringLiteral("thread_id"), threadId);
    obj.insert(QStringLiteral("state"), state);
    obj.insert(QStringLiteral("parent_session_id"), parentSessionId);
    obj.insert(QStringLiteral("agent"), agent);
    obj.insert(QStringLiteral("goals"), goals);
    obj.insert(QStringLiteral("continuation_count"), continuationCount);
    obj.insert(QStringLiteral("target_ref"), targetRef);
    obj.insert(QStringLiteral("created"), created);
    obj.insert(QStringLiteral("updated"), updated);
    obj.insert(QStringLiteral("standing_bot_id"), standingBotId);
    return obj;
}

SessionStore::~SessionStore()
{
    close();
}

QString SessionStore::defaultDbPath()
{
    // BUILD_SPEC pins ~/.local/share/jarvis/jarvis.db (JARVIS_DATA_DIR overrides).
    return dataDir() + QStringLiteral("/jarvis.db");
}

bool SessionStore::open(const QString &dbPath, const QString &connectionName)
{
    const QString path = dbPath.isEmpty() ? defaultDbPath() : dbPath;

    // Ensure the parent directory exists.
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

    // Pragmas for durability + concurrent readers.
    exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    exec(QStringLiteral("PRAGMA foreign_keys=ON"));
    exec(QStringLiteral("PRAGMA busy_timeout=3000"));

    return migrate();
}

bool SessionStore::isOpen() const
{
    return m_db.isValid() && m_db.isOpen();
}

void SessionStore::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool SessionStore::exec(const QString &sql, QString *err)
{
    QSqlQuery q(m_db);
    if (!q.exec(sql)) {
        const QString e = q.lastError().text();
        m_lastError = e;
        if (err)
            *err = e;
        return false;
    }
    return true;
}

bool SessionStore::migrate()
{
    // E06.01: versioned migrations (component "sessions"). Step 1 is the
    // baseline and is idempotent, so a jarvis.db created by any older build --
    // whichever subset of the old ad-hoc ALTER TABLEs it went through -- is
    // brought to the current shape and adopted as version 1. Add new schema
    // changes as step 2, 3, ... (one-shot, transactional), never by editing
    // step 1.
    SchemaMigrator mig(m_db, QStringLiteral("sessions"));
    mig.setBaselineProbeTable(QStringLiteral("sessions"));
    mig.addStep(1, QStringLiteral("baseline: sessions, events, mcp_servers, plugins, tasks, push_tokens"),
                [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        if (!M::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS sessions ("
                " id TEXT PRIMARY KEY,"
                " title TEXT,"
                " profile TEXT,"
                " brain TEXT,"
                " model TEXT,"
                " thread_id TEXT,"
                " state TEXT,"
                " created INTEGER,"
                " updated INTEGER)"), err))
            return false;
        // Columns added over time by the old ad-hoc ALTERs (subagents,
        // persistent goals, proxmox target_ref). Same names/defaults as before.
        if (!M::addColumnIfMissing(db, QStringLiteral("sessions"), QStringLiteral("parent_session_id"), QStringLiteral("TEXT DEFAULT ''"), err) ||
            !M::addColumnIfMissing(db, QStringLiteral("sessions"), QStringLiteral("agent"), QStringLiteral("TEXT DEFAULT ''"), err) ||
            !M::addColumnIfMissing(db, QStringLiteral("sessions"), QStringLiteral("goals"), QStringLiteral("TEXT DEFAULT ''"), err) ||
            !M::addColumnIfMissing(db, QStringLiteral("sessions"), QStringLiteral("continuation_count"), QStringLiteral("INTEGER DEFAULT 0"), err) ||
            !M::addColumnIfMissing(db, QStringLiteral("sessions"), QStringLiteral("target_ref"), QStringLiteral("TEXT DEFAULT ''"), err))
            return false;

        if (!M::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS events ("
                " session_id TEXT,"
                " seq INTEGER,"
                " json TEXT,"
                " ts INTEGER,"
                " PRIMARY KEY(session_id, seq))"), err))
            return false;
        if (!M::exec(db, QStringLiteral(
                "CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, seq)"), err))
            return false;

        if (!M::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS mcp_servers ("
                " id TEXT PRIMARY KEY,"
                " name TEXT,"
                " transport TEXT,"
                " endpoint TEXT,"
                " token TEXT,"
                " enabled INTEGER,"
                " builtin INTEGER,"
                " risk TEXT,"
                " created INTEGER)"), err))
            return false;
        // Google-connectors framework: brain-injectable env-var map.
        if (!M::addColumnIfMissing(db, QStringLiteral("mcp_servers"), QStringLiteral("env"), QStringLiteral("TEXT DEFAULT ''"), err))
            return false;

        if (!M::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS plugins ("
                " id TEXT PRIMARY KEY,"
                " installed INTEGER,"
                " enabled INTEGER,"
                " verified INTEGER DEFAULT 0,"
                " granted_perms TEXT DEFAULT '',"
                " updated INTEGER)"), err))
            return false;
        // Wave 7: verification verdict + granted permissions.
        if (!M::addColumnIfMissing(db, QStringLiteral("plugins"), QStringLiteral("verified"), QStringLiteral("INTEGER DEFAULT 0"), err) ||
            !M::addColumnIfMissing(db, QStringLiteral("plugins"), QStringLiteral("granted_perms"), QStringLiteral("TEXT DEFAULT ''"), err))
            return false;

        // Contract C: queued tasks (task.queue / task.list).
        if (!M::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS tasks ("
                " id TEXT PRIMARY KEY,"
                " device_id TEXT,"
                " text TEXT,"
                " when_at INTEGER,"
                " state TEXT,"
                " session_id TEXT,"
                " created INTEGER,"
                " updated INTEGER)"), err))
            return false;

        // Contract C: per-device FCM push tokens (push.register).
        return M::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS push_tokens ("
                " device_id TEXT PRIMARY KEY,"
                " fcm_token TEXT,"
                " updated INTEGER)"), err);
    });
    mig.addStep(2, QStringLiteral("canonical bot conversations"), [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        return M::addColumnIfMissing(db, QStringLiteral("sessions"), QStringLiteral("standing_bot_id"),
                                     QStringLiteral("TEXT"), err)
            && M::exec(db, QStringLiteral("CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_standing_bot"
                                          " ON sessions(standing_bot_id) WHERE standing_bot_id IS NOT NULL"), err);
    });
    mig.addStep(3, QStringLiteral("idempotent user message IDs"), [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        return M::addColumnIfMissing(db, QStringLiteral("events"), QStringLiteral("message_id"), QStringLiteral("TEXT"), err)
            && M::exec(db, QStringLiteral("CREATE UNIQUE INDEX IF NOT EXISTS idx_events_user_message"
                                          " ON events(session_id,message_id) WHERE message_id IS NOT NULL"), err);
    });
    mig.addStep(4, QStringLiteral("indexed chat widgets and attachments"), [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        return M::addColumnIfMissing(db, QStringLiteral("events"), QStringLiteral("widget_id"), QStringLiteral("TEXT"), err)
            && M::addColumnIfMissing(db, QStringLiteral("events"), QStringLiteral("widget_live"), QStringLiteral("INTEGER DEFAULT 0"), err)
            && M::addColumnIfMissing(db, QStringLiteral("events"), QStringLiteral("attachment_id"), QStringLiteral("TEXT"), err)
            && M::exec(db, QStringLiteral("CREATE INDEX IF NOT EXISTS idx_events_widget"
                                          " ON events(session_id,widget_id,seq) WHERE widget_id IS NOT NULL"), err)
            && M::exec(db, QStringLiteral("CREATE INDEX IF NOT EXISTS idx_events_live_widgets"
                                          " ON events(session_id,widget_id,seq) WHERE widget_live=1"), err)
            && M::exec(db, QStringLiteral("CREATE INDEX IF NOT EXISTS idx_events_widget_public"
                                          " ON events(widget_id,session_id) WHERE widget_id IS NOT NULL"), err)
            && M::exec(db, QStringLiteral("CREATE INDEX IF NOT EXISTS idx_events_widget_time"
                                          " ON events(session_id,ts) WHERE widget_id IS NOT NULL"), err)
            && M::exec(db, QStringLiteral("CREATE UNIQUE INDEX IF NOT EXISTS idx_events_attachment"
                                          " ON events(session_id,attachment_id) WHERE attachment_id IS NOT NULL"), err);
    });
    mig.addStep(5, QStringLiteral("idempotent teammate messages"), [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        return M::addColumnIfMissing(db, QStringLiteral("events"), QStringLiteral("inbox_message_id"),
                                     QStringLiteral("INTEGER"), err)
            && M::exec(db, QStringLiteral("CREATE UNIQUE INDEX IF NOT EXISTS idx_events_teammate_message"
                                          " ON events(session_id,inbox_message_id) WHERE inbox_message_id IS NOT NULL"), err);
    });
    mig.addStep(6, QStringLiteral("selected device provider environment"), [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        return M::addColumnIfMissing(db, QStringLiteral("sessions"), QStringLiteral("provider_device_id"),
                   QStringLiteral("TEXT NOT NULL DEFAULT ''"), err) &&
            M::addColumnIfMissing(db, QStringLiteral("sessions"), QStringLiteral("provider_environment"),
                   QStringLiteral("TEXT NOT NULL DEFAULT ''"), err);
    });
    mig.addStep(7, QStringLiteral("durable companion turn correlation"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS companion_turns (session_id TEXT NOT NULL, request_id TEXT NOT NULL, "
                       "author TEXT NOT NULL, proof TEXT NOT NULL, state TEXT NOT NULL, user_seq INTEGER NOT NULL, "
                       "created INTEGER NOT NULL, PRIMARY KEY(session_id,request_id))"),
        QStringLiteral("CREATE UNIQUE INDEX IF NOT EXISTS idx_companion_one_running ON companion_turns(session_id) WHERE state='running'"),
    });
    const SchemaMigrator::Result mr = mig.run();
    if (!mr.ok) {
        m_lastError = mr.error;
        return false;
    }

    // Cross-session full-text search (jarvis#76 item 1): FTS5 mirror of the
    // searchable text of each event, kept in sync manually like memories_fts.
    // Soft-fail: if FTS5 is unavailable searchEvents() degrades to LIKE, so it
    // stays OUTSIDE the versioned steps (a build without FTS5 must not be stuck
    // at a lower version forever).
    if (exec(QStringLiteral(
            "CREATE VIRTUAL TABLE IF NOT EXISTS events_fts"
            " USING fts5(session_id UNINDEXED, seq UNINDEXED, body)"))) {
        backfillEventsFts();
    }

    // Seed the built-in computer-use MCP server exactly once (idempotent).
    {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral("SELECT COUNT(*) FROM mcp_servers WHERE id=?"));
        q.addBindValue(QStringLiteral("computer-use"));
        bool present = false;
        if (q.exec() && q.next())
            present = q.value(0).toInt() > 0;
        if (!present) {
            QSqlQuery ins(m_db);
            ins.prepare(QStringLiteral(
                "INSERT INTO mcp_servers"
                " (id,name,transport,endpoint,token,enabled,builtin,risk,created)"
                " VALUES (?,?,?,?,?,?,?,?,?)"));
            ins.addBindValue(QStringLiteral("computer-use"));
            ins.addBindValue(QStringLiteral("Computer Use"));
            ins.addBindValue(QStringLiteral("http"));
            ins.addBindValue(QStringLiteral("http://127.0.0.1:8794/mcp"));
            ins.addBindValue(QString());
            ins.addBindValue(1);
            ins.addBindValue(1);
            ins.addBindValue(QStringLiteral("high"));
            ins.addBindValue(QDateTime::currentMSecsSinceEpoch());
            ins.exec();
        }
    }

    return true;
}

bool SessionStore::create(const SessionRow &row, const QString &standingBotId)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO sessions"
        " (id,title,profile,brain,model,thread_id,state,parent_session_id,agent,"
        "  goals,continuation_count,target_ref,created,updated,standing_bot_id)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"));
    q.addBindValue(row.id);
    q.addBindValue(row.title);
    q.addBindValue(row.profile);
    q.addBindValue(row.brain);
    q.addBindValue(row.model);
    q.addBindValue(row.threadId);
    q.addBindValue(row.state);
    q.addBindValue(row.parentSessionId);
    q.addBindValue(row.agent);
    q.addBindValue(row.goals);
    q.addBindValue(row.continuationCount);
    q.addBindValue(row.targetRef);
    q.addBindValue(row.created != 0 ? row.created : now);
    q.addBindValue(row.updated != 0 ? row.updated : now);
    q.addBindValue(standingBotId.isEmpty() ? QString() : standingBotId);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

QString SessionStore::standingSession(const QString &botId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT id FROM sessions WHERE standing_bot_id=?"));
    q.addBindValue(botId);
    return q.exec() && q.next() ? q.value(0).toString() : QString();
}

bool SessionStore::promoteExecutiveSession(const QString &sessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET standing_bot_id='exec' WHERE id=?"
                             " AND target_ref='executive-onboarding' AND standing_bot_id IS NULL"
                             " AND NOT EXISTS (SELECT 1 FROM sessions WHERE standing_bot_id='exec')"));
    q.addBindValue(sessionId);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() == 1 || !standingSession(QStringLiteral("exec")).isEmpty();
}

bool SessionStore::restoreStandingExecutiveSession(const QString &setupId, const QString &standingId)
{
    if (!m_db.transaction()) {
        m_lastError = m_db.lastError().text();
        return false;
    }
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET standing_bot_id=NULL WHERE id=?"
                             " AND target_ref='executive-onboarding' AND standing_bot_id='exec'"));
    q.addBindValue(setupId);
    if (q.exec() && q.numRowsAffected() == 1 &&
        adoptStandingSession(QStringLiteral("exec"), standingId) && m_db.commit())
        return true;
    m_db.rollback();
    return false;
}

QString SessionStore::standingBot(const QString &sessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT standing_bot_id FROM sessions WHERE id=?"));
    q.addBindValue(sessionId);
    return q.exec() && q.next() ? q.value(0).toString() : QString();
}

bool SessionStore::adoptStandingSession(const QString &botId, const QString &sessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET standing_bot_id=? WHERE id=?"
                             " AND standing_bot_id IS NULL AND coalesce(parent_session_id,'')=''"));
    q.addBindValue(botId);
    q.addBindValue(sessionId);
    return q.exec() && q.numRowsAffected() == 1;
}

namespace {
constexpr const char *kSessionCols =
    "id,title,profile,brain,model,thread_id,state,parent_session_id,agent,"
    "goals,continuation_count,target_ref,created,updated,standing_bot_id,provider_device_id,provider_environment";

SessionRow sessionRowFromQuery(const QSqlQuery &q)
{
    SessionRow row;
    row.id = q.value(0).toString();
    row.title = q.value(1).toString();
    row.profile = q.value(2).toString();
    row.brain = q.value(3).toString();
    row.model = q.value(4).toString();
    row.threadId = q.value(5).toString();
    row.state = q.value(6).toString();
    row.parentSessionId = q.value(7).toString();
    row.agent = q.value(8).toString();
    row.goals = q.value(9).toString();
    row.continuationCount = q.value(10).toInt();
    row.targetRef = q.value(11).toString();
    row.created = q.value(12).toLongLong();
    row.updated = q.value(13).toLongLong();
    row.standingBotId = q.value(14).toString();
    row.providerDeviceId = q.value(15).toString();
    row.providerEnvironment = q.value(16).toString();
    return row;
}
} // namespace

std::optional<SessionRow> SessionStore::get(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM sessions WHERE id=?")
                  .arg(QLatin1String(kSessionCols)));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return std::nullopt;
    return sessionRowFromQuery(q);
}

QVector<SessionRow> SessionStore::list()
{
    return listChecked().value_or(QVector<SessionRow>{});
}

std::optional<QVector<SessionRow>> SessionStore::listChecked()
{
    if (!isOpen()) return std::nullopt;
    QVector<SessionRow> out;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("SELECT %1 FROM sessions ORDER BY created DESC")
                    .arg(QLatin1String(kSessionCols)))) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    while (q.next())
        out.push_back(sessionRowFromQuery(q));
    if (q.lastError().isValid()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    return out;
}

bool SessionStore::updateState(const QString &id, const QString &state)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET state=?, updated=? WHERE id=?"));
    q.addBindValue(state);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool SessionStore::updateTitle(const QString &id, const QString &title)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET title=?, updated=? WHERE id=?"));
    q.addBindValue(title);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool SessionStore::updateThreadId(const QString &id, const QString &threadId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET thread_id=?, updated=? WHERE id=?"));
    q.addBindValue(threadId);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool SessionStore::updateBrain(const QString &id, const QString &brain, const QString &model)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET brain=?, model=?, thread_id='', updated=? WHERE id=?"));
    q.addBindValue(brain);
    q.addBindValue(model.isNull() ? QStringLiteral("") : model);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool SessionStore::setGoals(const QString &id, const QString &goals)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET goals=?, updated=? WHERE id=?"));
    q.addBindValue(goals);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool SessionStore::setContinuationCount(const QString &id, int count)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET continuation_count=? WHERE id=?"));
    q.addBindValue(count);
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool SessionStore::setRemoteTarget(const QString &id, const QString &deviceId, const QString &environment)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE sessions SET provider_device_id=?, provider_environment=? WHERE id=?"));
    q.addBindValue(deviceId.isEmpty() ? QStringLiteral("") : deviceId);
    q.addBindValue(environment.isEmpty() ? QStringLiteral("") : environment);
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() == 1;
}

bool SessionStore::deleteSession(const QString &id)
{
    // Remove the session row and its event stream. Done in a transaction so a
    // crash can't leave orphaned events behind.
    m_db.transaction();

    // FTS mirror rows go first so the index can't outlive the base rows.
    {
        QSqlQuery delFts(m_db);
        delFts.prepare(QStringLiteral("DELETE FROM events_fts WHERE session_id=?"));
        delFts.addBindValue(id);
        delFts.exec(); // soft: absent events_fts (no FTS5) must not block delete
    }

    QSqlQuery delEvents(m_db);
    delEvents.prepare(QStringLiteral("DELETE FROM events WHERE session_id=?"));
    delEvents.addBindValue(id);
    if (!delEvents.exec()) {
        m_lastError = delEvents.lastError().text();
        m_db.rollback();
        return false;
    }

    QSqlQuery delTurns(m_db);
    delTurns.prepare(QStringLiteral("DELETE FROM companion_turns WHERE session_id=?"));
    delTurns.addBindValue(id);
    if (!delTurns.exec()) {
        m_lastError = delTurns.lastError().text();
        m_db.rollback();
        return false;
    }

    QSqlQuery delSession(m_db);
    delSession.prepare(QStringLiteral("DELETE FROM sessions WHERE id=?"));
    delSession.addBindValue(id);
    if (!delSession.exec()) {
        m_lastError = delSession.lastError().text();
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

int SessionStore::appendEvent(const QString &sessionId, const NormalizedBrainEvent &ev,
                              qint64 *tsOut)
{
    // Compute next seq for this session.
    int seq = 0;
    {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral(
            "SELECT COALESCE(MAX(seq), -1) + 1 FROM events WHERE session_id=?"));
        q.addBindValue(sessionId);
        if (!q.exec()) {
            m_lastError = q.lastError().text();
            return -1;
        }
        if (q.next())
            seq = q.value(0).toInt();
    }

    const QByteArray json =
        QJsonDocument(ev.toJson()).toJson(QJsonDocument::Compact);

    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO events (session_id,seq,json,ts,message_id,widget_id,widget_live,attachment_id,inbox_message_id)"
        " VALUES (?,?,?,?,?,?,?,?,?)"));
    q.addBindValue(sessionId);
    q.addBindValue(seq);
    q.addBindValue(QString::fromUtf8(json));
    const qint64 nowMs = QDateTime::currentMSecsSinceEpoch();
    q.addBindValue(nowMs);
    const QString role = ev.fields.value(QStringLiteral("role")).toString();
    const bool trackedMessage = ev.kind == NormalizedBrainEvent::Kind::Message &&
        (role == QStringLiteral("user") || role == QStringLiteral("teammate") ||
         (role == QStringLiteral("assistant") &&
          (ev.fields.value(QStringLiteral("source")) == QStringLiteral("reminder") ||
           ev.fields.value(QStringLiteral("source")) == QStringLiteral("worker_communication") ||
           ev.fields.value(QStringLiteral("source")) == QStringLiteral("queue_recovery") ||
           ev.fields.value(QStringLiteral("source")) == QStringLiteral("proactive_recovery") ||
           ev.fields.value(QStringLiteral("source")) == QStringLiteral("companion_conversation"))));
    const QString messageId = trackedMessage ? ev.fields.value(QStringLiteral("message_id")).toString() : QString();
    q.addBindValue(messageId.isEmpty() ? QString() : messageId);
    const bool widget = ev.kind == NormalizedBrainEvent::Kind::ChatCard &&
        ev.fields.value(QStringLiteral("card_type")) == QStringLiteral("widget");
    q.addBindValue(widget ? ev.fields.value(QStringLiteral("card_id")).toString() : QString());
    q.addBindValue(widget && !ev.fields.value(QStringLiteral("spec")).toObject()
                                      .value(QStringLiteral("bindings")).toObject().isEmpty());
    q.addBindValue(ev.kind == NormalizedBrainEvent::Kind::Attachment
        ? ev.fields.value(QStringLiteral("file_id")).toString() : QString());
    const qint64 inboxId = ev.kind == NormalizedBrainEvent::Kind::Message &&
        ev.fields.value(QStringLiteral("role")) == QStringLiteral("teammate")
        ? ev.fields.value(QStringLiteral("inbox_message_id")).toInteger() : 0;
    q.addBindValue(inboxId > 0 ? QVariant(inboxId) : QVariant());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return -1;
    }
    if (tsOut)
        *tsOut = nowMs;

    // Keep the FTS mirror in sync. Unlike memories_fts (upserts by id), seq
    // was freshly allocated above so no prior FTS row can exist — a plain
    // INSERT is enough, and this is the hot per-brain-event path.
    const QString body = eventFtsBody(ev);
    if (!body.isEmpty()) {
        QSqlQuery ins(m_db);
        ins.prepare(QStringLiteral(
            "INSERT INTO events_fts (session_id,seq,body) VALUES (?,?,?)"));
        ins.addBindValue(sessionId);
        ins.addBindValue(seq);
        ins.addBindValue(body);
        ins.exec(); // soft: base row already written; search just won't see it
    }
    return seq;
}

bool SessionStore::appendEventPair(const QString &sessionId, NormalizedBrainEvent *first,
                                   NormalizedBrainEvent *second)
{
    if (!isOpen() || !first || !second || first == second || !m_db.transaction())
        return false;
    qint64 firstTime = 0, secondTime = 0;
    const int firstSeq = appendEvent(sessionId, *first, &firstTime);
    const int secondSeq = firstSeq < 0 ? -1 : appendEvent(sessionId, *second, &secondTime);
    if (secondSeq < 0 || !m_db.commit()) {
        if (secondSeq >= 0)
            m_lastError = m_db.lastError().text();
        m_db.rollback();
        return false;
    }
    first->seq = firstSeq;
    first->ts = firstTime;
    second->seq = secondSeq;
    second->ts = secondTime;
    return true;
}

bool SessionStore::beginCompanionTurn(const QString &sessionId, const QString &requestId,
                                      const QString &author, const QString &proof, NormalizedBrainEvent *user)
{
    if (!isOpen() || sessionId.isEmpty() || sessionId.size() > 256 || requestId.isEmpty() || requestId.size() > 128 ||
        author.isEmpty() || author.size() > 256 || proof.isEmpty() || proof.size() > 256 || !user ||
        user->kind != NormalizedBrainEvent::Kind::Message ||
        user->fields.value(QStringLiteral("role")) != QStringLiteral("user") ||
        user->fields.value(QStringLiteral("message_id")) != requestId ||
        !user->fields.value(QStringLiteral("text")).isString() ||
        user->fields.value(QStringLiteral("text")).toString().trimmed().isEmpty() ||
        user->fields.value(QStringLiteral("text")).toString().size() > 32000 || !m_db.transaction())
        return false;
    QSqlQuery admission(m_db);
    admission.prepare(QStringLiteral("SELECT EXISTS(SELECT 1 FROM sessions WHERE id=?), "
                                     "(SELECT COUNT(*) FROM companion_turns WHERE state='running')"));
    admission.addBindValue(sessionId);
    if (!admission.exec() || !admission.next() || !admission.value(0).toBool() || admission.value(1).toInt() >= 32) {
        m_db.rollback();
        return false;
    }
    qint64 timestamp = 0;
    const int seq = appendEvent(sessionId, *user, &timestamp);
    QSqlQuery insert(m_db);
    insert.prepare(QStringLiteral("INSERT INTO companion_turns(session_id,request_id,author,proof,state,user_seq,created) "
                                  "VALUES(?,?,?,?,'running',?,?)"));
    insert.addBindValue(sessionId); insert.addBindValue(requestId); insert.addBindValue(author);
    insert.addBindValue(proof); insert.addBindValue(seq); insert.addBindValue(timestamp);
    if (seq < 0 || !insert.exec() || !m_db.commit()) {
        if (seq >= 0) m_lastError = insert.lastError().text();
        m_db.rollback();
        return false;
    }
    user->seq = seq;
    user->ts = timestamp;
    return true;
}

bool SessionStore::finishCompanionTurn(const QString &sessionId, const QString &requestId,
                                       const QString &state, NormalizedBrainEvent *reply)
{
    if (!isOpen() || sessionId.isEmpty() || sessionId.size() > 256 || requestId.isEmpty() || requestId.size() > 128 || !reply ||
        (state != QStringLiteral("completed") && state != QStringLiteral("failed") && state != QStringLiteral("interrupted")) ||
        reply->kind != NormalizedBrainEvent::Kind::Message ||
        reply->fields.value(QStringLiteral("role")) != QStringLiteral("assistant") ||
        reply->fields.value(QStringLiteral("source")) != QStringLiteral("companion_conversation") ||
        reply->fields.value(QStringLiteral("message_id")) != QStringLiteral("companion-response:") + requestId ||
        !reply->fields.value(QStringLiteral("text")).isString() ||
        reply->fields.value(QStringLiteral("text")).toString().trimmed().isEmpty() ||
        reply->fields.value(QStringLiteral("text")).toString().size() > 16000 || !m_db.transaction())
        return false;
    QSqlQuery update(m_db);
    update.prepare(QStringLiteral("UPDATE companion_turns SET state=? WHERE session_id=? AND request_id=? AND state='running'"));
    update.addBindValue(state); update.addBindValue(sessionId); update.addBindValue(requestId);
    if (!update.exec() || update.numRowsAffected() != 1) { m_db.rollback(); return false; }
    qint64 timestamp = 0;
    const int seq = appendEvent(sessionId, *reply, &timestamp);
    if (seq < 0 || !m_db.commit()) { m_db.rollback(); return false; }
    reply->seq = seq;
    reply->ts = timestamp;
    return true;
}

std::optional<QVector<CompanionTurn>> SessionStore::runningCompanionTurns()
{
    if (!isOpen()) return std::nullopt;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("SELECT c.session_id,c.request_id,c.author,c.proof,c.state,c.user_seq,c.created, "
                               "EXISTS(SELECT 1 FROM sessions s WHERE s.id=c.session_id), "
                               "EXISTS(SELECT 1 FROM events e WHERE e.session_id=c.session_id AND e.seq=c.user_seq "
                               "AND e.message_id=c.request_id) FROM companion_turns c WHERE c.state='running' "
                               "ORDER BY c.created,c.session_id LIMIT 33"))) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    QVector<CompanionTurn> out;
    while (q.next()) {
        CompanionTurn turn{q.value(0).toString(), q.value(1).toString(), q.value(2).toString(), q.value(3).toString(),
                           q.value(4).toString(), q.value(5).toInt(), q.value(6).toLongLong()};
        if (turn.sessionId.isEmpty() || turn.sessionId.size() > 256 || turn.requestId.isEmpty() || turn.requestId.size() > 128 ||
            turn.author.isEmpty() || turn.author.size() > 256 || turn.proof.isEmpty() || turn.proof.size() > 256 ||
            turn.userSeq < 0 || !q.value(7).toBool() || !q.value(8).toBool()) {
            m_lastError = QStringLiteral("invalid in-flight companion turn");
            return std::nullopt;
        }
        out.push_back(turn);
    }
    if (out.size() > 32) {
        m_lastError = QStringLiteral("too many in-flight companion turns");
        return std::nullopt;
    }
    return out;
}

std::optional<SessionStore::WidgetHistory> SessionStore::widgetHistory(const QString &sessionId, const QString &widgetId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT (SELECT MIN(seq) FROM events WHERE session_id=:session AND widget_id=:widget),ts,json "
                             "FROM events WHERE session_id=:session AND widget_id=:widget ORDER BY seq DESC LIMIT 1"));
    q.bindValue(QStringLiteral(":session"), sessionId);
    q.bindValue(QStringLiteral(":widget"), widgetId);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return WidgetHistory{};
    return WidgetHistory{q.value(0).toInt(), q.value(1).toLongLong(),
        QJsonDocument::fromJson(q.value(2).toString().toUtf8()).object()};
}

std::optional<StoredEvent> SessionStore::latestWidgetEvent(const QString &sessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT seq,ts,json FROM events WHERE session_id=:session AND seq=("
                             "SELECT MAX(seq) FROM events WHERE session_id=:session AND widget_id IS NOT NULL)"));
    q.bindValue(QStringLiteral(":session"), sessionId);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return std::nullopt;
    const auto event = NormalizedBrainEvent::fromJson(
        QJsonDocument::fromJson(q.value(2).toString().toUtf8()).object());
    if (!event)
        return std::nullopt;
    return StoredEvent{sessionId, q.value(0).toInt(), *event, q.value(1).toLongLong()};
}

int SessionStore::recentWidgetEventCount(const QString &sessionId, qint64 since)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT COUNT(*) FROM events WHERE session_id=? AND ts>=? AND widget_id IS NOT NULL"));
    q.addBindValue(sessionId);
    q.addBindValue(since);
    if (!q.exec() || !q.next()) {
        m_lastError = q.lastError().text();
        return -1;
    }
    return q.value(0).toInt();
}

QHash<QString, QJsonObject> SessionStore::liveWidgetBindings(const QString &sessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT e.widget_id,e.json FROM events e WHERE e.session_id=? AND e.widget_live=1 "
                             "AND e.seq=(SELECT MAX(r.seq) FROM events r WHERE r.session_id=e.session_id AND r.widget_id=e.widget_id)"));
    q.addBindValue(sessionId);
    QHash<QString, QJsonObject> result;
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return result;
    }
    while (q.next()) {
        const auto event = QJsonDocument::fromJson(q.value(1).toString().toUtf8()).object();
        result.insert(q.value(0).toString(), event.value(QStringLiteral("spec")).toObject()
                     .value(QStringLiteral("bindings")).toObject());
    }
    return result;
}

QString SessionStore::chatWidgetSession(const QString &widgetId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT session_id FROM events WHERE widget_id=? LIMIT 1"));
    q.addBindValue(widgetId);
    return q.exec() && q.next() ? q.value(0).toString() : QString();
}

bool SessionStore::hasAttachment(const QString &sessionId, const QString &fileId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM events WHERE session_id=? AND attachment_id=?"));
    q.addBindValue(sessionId);
    q.addBindValue(fileId);
    return q.exec() && q.next();
}

void SessionStore::backfillEventsFts()
{
    // Only when the mirror is empty but events exist (fresh index on an old DB).
    {
        QSqlQuery cnt(m_db);
        if (!cnt.exec(QStringLiteral("SELECT COUNT(*) FROM events_fts")) || !cnt.next()
            || cnt.value(0).toLongLong() > 0)
            return;
    }
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral("SELECT session_id,seq,json FROM events")))
        return;
    m_db.transaction();
    QSqlQuery ins(m_db);
    ins.prepare(QStringLiteral(
        "INSERT INTO events_fts (session_id,seq,body) VALUES (?,?,?)"));
    while (q.next()) {
        const auto obj = QJsonDocument::fromJson(q.value(2).toString().toUtf8()).object();
        const auto ev = NormalizedBrainEvent::fromJson(obj);
        if (!ev)
            continue;
        const QString body = eventFtsBody(*ev);
        if (body.isEmpty())
            continue;
        ins.addBindValue(q.value(0).toString());
        ins.addBindValue(q.value(1).toInt());
        ins.addBindValue(body);
        ins.exec();
    }
    m_db.commit();
}

QVector<SessionSearchHit> SessionStore::searchEvents(const QString &query, int limit,
                                                     int contextWindow,
                                                     const QString &sessionId)
{
    QVector<SessionSearchHit> out;
    limit = qBound(1, limit <= 0 ? 20 : limit, 50);
    contextWindow = qBound(0, contextWindow, 5);

    struct RawHit { QString sid; int seq; qint64 ts; QString json; double score; };
    QVector<RawHit> raw;

    const QString fts = toFtsQuery(query);
    if (!fts.isEmpty()) {
        QSqlQuery q(m_db);
        QString sql = QStringLiteral(
            "SELECT e.session_id, e.seq, e.ts, e.json, bm25(events_fts) AS rank"
            " FROM events_fts f JOIN events e"
            "   ON e.session_id=f.session_id AND e.seq=f.seq"
            " WHERE events_fts MATCH ?");
        if (!sessionId.isEmpty())
            sql += QStringLiteral(" AND f.session_id = ?");
        sql += QStringLiteral(" ORDER BY rank ASC LIMIT ?");
        q.prepare(sql);
        q.addBindValue(fts);
        if (!sessionId.isEmpty())
            q.addBindValue(sessionId);
        q.addBindValue(limit);
        if (q.exec()) {
            while (q.next()) {
                // SQLite bm25() is a COST: more negative = better match. Expose
                // "higher = more relevant" by negating (abs() would have ranked
                // the WEAKEST hits highest). Non-negative ranks (degenerate)
                // squash toward zero, below any real match.
                const double rank = q.value(4).toDouble();
                const double score = rank < 0 ? -rank : 1.0 / (1.0 + rank);
                raw.push_back({q.value(0).toString(), q.value(1).toInt(),
                               q.value(2).toLongLong(), q.value(3).toString(),
                               score});
            }
        } else {
            m_lastError = q.lastError().text();
        }
    }

    if (raw.isEmpty()) {
        // Fallback: LIKE scan over raw event JSON (covers FTS-tokenless queries
        // and builds without FTS5). Recency-ordered, unranked.
        QSqlQuery q(m_db);
        QString sql = QStringLiteral(
            "SELECT session_id, seq, ts, json FROM events WHERE json LIKE ?");
        if (!sessionId.isEmpty())
            sql += QStringLiteral(" AND session_id = ?");
        sql += QStringLiteral(" ORDER BY ts DESC LIMIT ?");
        q.prepare(sql);
        q.addBindValue(QStringLiteral("%") + query.trimmed() + QStringLiteral("%"));
        if (!sessionId.isEmpty())
            q.addBindValue(sessionId);
        q.addBindValue(limit);
        if (!q.exec()) {
            m_lastError = q.lastError().text();
            return out;
        }
        while (q.next())
            raw.push_back({q.value(0).toString(), q.value(1).toInt(),
                           q.value(2).toLongLong(), q.value(3).toString(), 0.5});
    }

    // Session titles for hit labelling (one query per distinct session).
    QHash<QString, QString> titles;
    for (const RawHit &h : raw) {
        const auto obj = QJsonDocument::fromJson(h.json.toUtf8()).object();
        const auto ev = NormalizedBrainEvent::fromJson(obj);
        if (!ev)
            continue;
        SessionSearchHit hit;
        hit.sessionId = h.sid;
        hit.seq = h.seq;
        hit.ts = h.ts;
        hit.ev = *ev;
        hit.score = h.score;
        if (!titles.contains(h.sid)) {
            const auto row = get(h.sid);
            titles.insert(h.sid, row ? row->title : QString());
        }
        hit.sessionTitle = titles.value(h.sid);
        if (contextWindow > 0) {
            QSqlQuery c(m_db);
            c.prepare(QStringLiteral(
                "SELECT session_id,seq,json,ts FROM events"
                " WHERE session_id=? AND seq BETWEEN ? AND ? ORDER BY seq ASC"));
            c.addBindValue(h.sid);
            c.addBindValue(h.seq - contextWindow);
            c.addBindValue(h.seq + contextWindow);
            if (c.exec()) {
                while (c.next()) {
                    const auto cobj =
                        QJsonDocument::fromJson(c.value(2).toString().toUtf8()).object();
                    const auto cev = NormalizedBrainEvent::fromJson(cobj);
                    if (!cev)
                        continue;
                    StoredEvent se;
                    se.sessionId = c.value(0).toString();
                    se.seq = c.value(1).toInt();
                    se.ev = *cev;
                    se.ts = c.value(3).toLongLong();
                    hit.context.push_back(se);
                }
            }
        }
        out.push_back(hit);
    }
    return out;
}

QVector<StoredEvent> SessionStore::eventsSince(const QString &sessionId, int sinceSeq,
                                               int limit, bool *hasMore)
{
    QVector<StoredEvent> out;
    const int lim = qBound(1, limit, 5000);
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "SELECT session_id,seq,json,ts FROM events WHERE session_id=? AND seq>?"
        " ORDER BY seq ASC LIMIT ?"));
    q.addBindValue(sessionId);
    q.addBindValue(sinceSeq);
    q.addBindValue(lim + 1); // one extra row tells us whether more remain
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        if (hasMore)
            *hasMore = false;
        return out;
    }
    while (q.next()) {
        StoredEvent se;
        se.sessionId = q.value(0).toString();
        se.seq = q.value(1).toInt();
        const QJsonObject obj =
            QJsonDocument::fromJson(q.value(2).toString().toUtf8()).object();
        if (auto ev = NormalizedBrainEvent::fromJson(obj))
            se.ev = *ev;
        se.ts = q.value(3).toLongLong();
        out.push_back(se);
    }
    const bool more = out.size() > lim;
    if (more)
        out.resize(lim);
    if (hasMore)
        *hasMore = more;
    return out;
}

bool SessionStore::hasUserMessage(const QString &sessionId, const QString &messageId)
{
    return userMessageExists(sessionId, messageId).value_or(false);
}

std::optional<bool> SessionStore::userMessageExists(const QString &sessionId, const QString &messageId)
{
    if (!isOpen())
        return std::nullopt;
    if (messageId.isEmpty())
        return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM events WHERE session_id=? AND message_id=?"));
    q.addBindValue(sessionId);
    q.addBindValue(messageId);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    return q.next();
}

bool SessionStore::hasTeammateMessage(const QString &sessionId, qint64 messageId)
{
    if (messageId <= 0)
        return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT 1 FROM events WHERE session_id=? AND inbox_message_id=?"));
    q.addBindValue(sessionId);
    q.addBindValue(messageId);
    return q.exec() && q.next();
}

int SessionStore::lastSeq(const QString &sessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT COALESCE(MAX(seq), -1) FROM events WHERE session_id=?"));
    q.addBindValue(sessionId);
    if (!q.exec() || !q.next())
        return -1;
    return q.value(0).toInt();
}

QVector<StoredEvent> SessionStore::listEvents(const QString &sessionId, int limit)
{
    QVector<StoredEvent> out;
    QSqlQuery q(m_db);
    if (limit > 0) {
        // Take the most recent `limit` events, returned in ascending order.
        q.prepare(QStringLiteral(
            "SELECT session_id,seq,json,ts FROM events WHERE session_id=?"
            " ORDER BY seq DESC LIMIT ?"));
        q.addBindValue(sessionId);
        q.addBindValue(limit);
    } else {
        q.prepare(QStringLiteral(
            "SELECT session_id,seq,json,ts FROM events WHERE session_id=?"
            " ORDER BY seq ASC"));
        q.addBindValue(sessionId);
    }
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next()) {
        StoredEvent se;
        se.sessionId = q.value(0).toString();
        se.seq = q.value(1).toInt();
        const QByteArray json = q.value(2).toString().toUtf8();
        const QJsonObject obj = QJsonDocument::fromJson(json).object();
        if (auto ev = NormalizedBrainEvent::fromJson(obj))
            se.ev = *ev;
        se.ts = q.value(3).toLongLong();
        out.push_back(se);
    }
    if (limit > 0) {
        // We selected DESC for the limit; restore ascending order.
        std::reverse(out.begin(), out.end());
    }
    return out;
}

namespace {
// Cut one string field of an event to `maxChars`, tagging the event so a client
// can say "(N chars, truncated)". No-op when the field is short or maxChars<=0.
void capField(QJsonObject &fields, const QString &key, int maxChars)
{
    if (maxChars <= 0)
        return;
    const QJsonValue v = fields.value(key);
    if (!v.isString())
        return;
    const QString s = v.toString();
    if (s.size() <= maxChars)
        return;
    fields.insert(key, s.left(maxChars));
    fields.insert(QStringLiteral("truncated"), true);
    // Keep the LARGEST original length if several fields were cut.
    const int prev = fields.value(QStringLiteral("full_chars")).toInt(0);
    fields.insert(QStringLiteral("full_chars"), qMax(prev, int(s.size())));
}
} // namespace

SessionStore::HistoryPage SessionStore::historyPage(const QString &sessionId, int beforeSeq,
                                                    int maxItems, int maxFieldChars,
                                                    NormalizedBrainEvent (*project)(NormalizedBrainEvent))
{
    using K = NormalizedBrainEvent::Kind;
    HistoryPage page;
    if (maxItems <= 0)
        maxItems = 100;
    // Newest-first accumulation; reversed to ascending at the end.
    QVector<StoredEvent> rev;
    rev.reserve(maxItems);
    constexpr int kBatch = 512;
    int cursor = beforeSeq < 0 ? std::numeric_limits<int>::max() : beforeSeq;
    bool stopped = false;
    bool exhausted = false;

    while (!stopped && !exhausted) {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral(
            "SELECT seq,json,ts FROM events WHERE session_id=? AND seq<?"
            " ORDER BY seq DESC LIMIT ?"));
        q.addBindValue(sessionId);
        q.addBindValue(cursor);
        q.addBindValue(kBatch);
        if (!q.exec()) {
            m_lastError = q.lastError().text();
            break;
        }
        int rows = 0;
        while (q.next()) {
            ++rows;
            const int seq = q.value(0).toInt();
            cursor = seq;
            const QJsonObject obj =
                QJsonDocument::fromJson(q.value(1).toString().toUtf8()).object();
            auto ev = NormalizedBrainEvent::fromJson(obj);
            if (!ev) {
                page.oldestSeq = seq;
                continue;
            }
            switch (ev->kind) {
            case K::Usage:
            case K::ThreadStarted:
            case K::DrivingState:
            case K::Unknown:
                page.oldestSeq = seq; // consumed, nothing to render
                continue;
            default:
                break;
            }
            if (ev->kind == K::ChatCard && ev->fields.value(QStringLiteral("card_type")) == QStringLiteral("widget")) {
                if (ev->fields.contains(QStringLiteral("origin_seq"))) {
                    page.oldestSeq = seq; // revisions render at the original card's position
                    continue;
                }
                QSqlQuery latest(m_db);
                latest.prepare(QStringLiteral("SELECT json FROM events WHERE session_id=? AND widget_id=? ORDER BY seq DESC LIMIT 1"));
                latest.addBindValue(sessionId);
                latest.addBindValue(ev->fields.value(QStringLiteral("card_id")).toString());
                if (latest.exec() && latest.next()) {
                    const QJsonObject content = QJsonDocument::fromJson(latest.value(0).toString().toUtf8()).object();
                    if (auto revision = NormalizedBrainEvent::fromJson(content)) {
                        revision->fields.remove(QStringLiteral("origin_seq"));
                        ev = std::move(revision);
                    }
                }
            }
            // Coalesce a run of thinking chunks: walking DESC, this (older) chunk
            // goes IN FRONT of the newer block we already hold. Merging never adds
            // an item, so a long reasoning block is kept whole across the limit.
            if (ev->kind == K::Thinking && !rev.isEmpty()
                && rev.last().ev.kind == K::Thinking) {
                StoredEvent &blk = rev.last();
                blk.ev.fields.insert(
                    QStringLiteral("text"),
                    ev->fields.value(QStringLiteral("text")).toString()
                        + blk.ev.fields.value(QStringLiteral("text")).toString());
                blk.seq = seq;
                blk.ts = q.value(2).toLongLong();
                page.oldestSeq = seq;
                continue;
            }
            if (rev.size() >= maxItems) {
                // Page full: leave this row for the next page.
                stopped = true;
                break;
            }
            StoredEvent se;
            se.sessionId = sessionId;
            se.seq = seq;
            se.ev = *ev;
            se.ts = q.value(2).toLongLong();
            rev.push_back(se);
            page.oldestSeq = seq;
        }
        if (rows < kBatch)
            exhausted = true;
    }

    // hasMore: we stopped on a full page, or there are rows older than the cursor
    // we consumed (exhausted==true means the last batch came back short).
    page.hasMore = stopped;

    std::reverse(rev.begin(), rev.end());
    for (StoredEvent &se : rev) {
        if (project)
            se.ev = project(std::move(se.ev));
        QJsonObject &f = se.ev.fields;
        switch (se.ev.kind) {
        case K::Message:
        case K::Thinking:
            capField(f, QStringLiteral("text"), maxFieldChars);
            break;
        case K::ToolResult:
            capField(f, QStringLiteral("output"), maxFieldChars);
            break;
        case K::Diff:
            capField(f, QStringLiteral("patch"), maxFieldChars);
            break;
        default:
            break;
        }
    }
    page.events = std::move(rev);
    return page;
}

// --- MCP servers -----------------------------------------------------------

QJsonObject McpServerRow::toJson() const
{
    // NOTE: token AND env are intentionally never serialized (env may reference
    // secrets). `connected`/`tools_count` are live probe results filled in by the
    // caller (mcp.test), defaulted here.
    QJsonObject o;
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("name"), name);
    o.insert(QStringLiteral("transport"), transport);
    o.insert(QStringLiteral("endpoint"), endpoint);
    o.insert(QStringLiteral("enabled"), enabled);
    o.insert(QStringLiteral("builtin"), builtin);
    o.insert(QStringLiteral("connected"), false);
    o.insert(QStringLiteral("tools_count"), 0);
    o.insert(QStringLiteral("has_token"), !token.isEmpty());
    o.insert(QStringLiteral("risk"), risk);
    return o;
}

static McpServerRow readMcpRow(QSqlQuery &q)
{
    McpServerRow r;
    r.id = q.value(0).toString();
    r.name = q.value(1).toString();
    r.transport = q.value(2).toString();
    r.endpoint = q.value(3).toString();
    r.token = q.value(4).toString();
    r.enabled = q.value(5).toInt() != 0;
    r.builtin = q.value(6).toInt() != 0;
    r.risk = q.value(7).toString();
    r.created = q.value(8).toLongLong();
    const QString envJson = q.value(9).toString();
    if (!envJson.isEmpty()) {
        const QJsonDocument d = QJsonDocument::fromJson(envJson.toUtf8());
        if (d.isObject())
            r.env = d.object();
    }
    return r;
}

QVector<McpServerRow> SessionStore::listMcpServers()
{
    QVector<McpServerRow> out;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral(
            "SELECT id,name,transport,endpoint,token,enabled,builtin,risk,created,env"
            " FROM mcp_servers ORDER BY builtin DESC, created ASC"))) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next())
        out.push_back(readMcpRow(q));
    return out;
}

std::optional<McpServerRow> SessionStore::getMcpServer(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "SELECT id,name,transport,endpoint,token,enabled,builtin,risk,created,env"
        " FROM mcp_servers WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return std::nullopt;
    return readMcpRow(q);
}

bool SessionStore::addMcpServer(const McpServerRow &row)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT OR REPLACE INTO mcp_servers"
        " (id,name,transport,endpoint,token,enabled,builtin,risk,created,env)"
        " VALUES (?,?,?,?,?,?,?,?,?,?)"));
    q.addBindValue(row.id);
    q.addBindValue(row.name);
    q.addBindValue(row.transport);
    q.addBindValue(row.endpoint);
    q.addBindValue(row.token);
    q.addBindValue(row.enabled ? 1 : 0);
    q.addBindValue(row.builtin ? 1 : 0);
    q.addBindValue(row.risk);
    q.addBindValue(row.created != 0 ? row.created
                                    : QDateTime::currentMSecsSinceEpoch());
    q.addBindValue(row.env.isEmpty()
                       ? QString()
                       : QString::fromUtf8(QJsonDocument(row.env)
                                               .toJson(QJsonDocument::Compact)));
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool SessionStore::removeMcpServer(const QString &id)
{
    // Built-in servers (computer-use) are protected from removal.
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM mcp_servers WHERE id=? AND builtin=0"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool SessionStore::setMcpEnabled(const QString &id, bool enabled)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE mcp_servers SET enabled=? WHERE id=?"));
    q.addBindValue(enabled ? 1 : 0);
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

// --- plugins ---------------------------------------------------------------

static PluginRow readPluginRow(QSqlQuery &q)
{
    PluginRow r;
    r.id = q.value(0).toString();
    r.installed = q.value(1).toInt() != 0;
    r.enabled = q.value(2).toInt() != 0;
    r.verified = q.value(3).toInt() != 0;
    const QString perms = q.value(4).toString();
    if (!perms.isEmpty())
        r.grantedPermissions = perms.split(QLatin1Char(','), Qt::SkipEmptyParts);
    r.updated = q.value(5).toLongLong();
    return r;
}

QVector<PluginRow> SessionStore::listPlugins()
{
    QVector<PluginRow> out;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral(
            "SELECT id,installed,enabled,verified,granted_perms,updated FROM plugins"))) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next())
        out.push_back(readPluginRow(q));
    return out;
}

std::optional<PluginRow> SessionStore::getPlugin(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "SELECT id,installed,enabled,verified,granted_perms,updated"
        " FROM plugins WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return std::nullopt;
    return readPluginRow(q);
}

bool SessionStore::upsertPlugin(const PluginRow &row)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT OR REPLACE INTO plugins"
        " (id,installed,enabled,verified,granted_perms,updated)"
        " VALUES (?,?,?,?,?,?)"));
    q.addBindValue(row.id);
    q.addBindValue(row.installed ? 1 : 0);
    q.addBindValue(row.enabled ? 1 : 0);
    q.addBindValue(row.verified ? 1 : 0);
    q.addBindValue(row.grantedPermissions.join(QLatin1Char(',')));
    q.addBindValue(row.updated != 0 ? row.updated
                                    : QDateTime::currentMSecsSinceEpoch());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool SessionStore::removePlugin(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM plugins WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

// --- tasks ------------------------------------------------------------------

QJsonObject TaskRow::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("device_id"), deviceId);
    o.insert(QStringLiteral("text"), text);
    o.insert(QStringLiteral("when"), whenAt);
    o.insert(QStringLiteral("state"), state);
    o.insert(QStringLiteral("session_id"), sessionId);
    o.insert(QStringLiteral("created"), created);
    o.insert(QStringLiteral("updated"), updated);
    return o;
}

static TaskRow readTaskRow(QSqlQuery &q)
{
    TaskRow r;
    r.id = q.value(0).toString();
    r.deviceId = q.value(1).toString();
    r.text = q.value(2).toString();
    r.whenAt = q.value(3).toLongLong();
    r.state = q.value(4).toString();
    r.sessionId = q.value(5).toString();
    r.created = q.value(6).toLongLong();
    r.updated = q.value(7).toLongLong();
    return r;
}

bool SessionStore::createTask(const TaskRow &row)
{
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO tasks"
        " (id,device_id,text,when_at,state,session_id,created,updated)"
        " VALUES (?,?,?,?,?,?,?,?)"));
    q.addBindValue(row.id);
    q.addBindValue(row.deviceId);
    q.addBindValue(row.text);
    q.addBindValue(row.whenAt);
    q.addBindValue(row.state.isEmpty() ? QStringLiteral("queued") : row.state);
    q.addBindValue(row.sessionId);
    q.addBindValue(row.created != 0 ? row.created : now);
    q.addBindValue(row.updated != 0 ? row.updated : now);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

QVector<TaskRow> SessionStore::listTasks(const QString &deviceId)
{
    QVector<TaskRow> out;
    QSqlQuery q(m_db);
    if (deviceId.isEmpty()) {
        q.prepare(QStringLiteral(
            "SELECT id,device_id,text,when_at,state,session_id,created,updated"
            " FROM tasks ORDER BY created DESC"));
    } else {
        q.prepare(QStringLiteral(
            "SELECT id,device_id,text,when_at,state,session_id,created,updated"
            " FROM tasks WHERE device_id=? ORDER BY created DESC"));
        q.addBindValue(deviceId);
    }
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next())
        out.push_back(readTaskRow(q));
    return out;
}

std::optional<TaskRow> SessionStore::getTask(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "SELECT id,device_id,text,when_at,state,session_id,created,updated"
        " FROM tasks WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return std::nullopt;
    return readTaskRow(q);
}

bool SessionStore::updateTaskState(const QString &id, const QString &state,
                                   const QString &sessionId)
{
    QSqlQuery q(m_db);
    if (sessionId.isEmpty()) {
        q.prepare(QStringLiteral("UPDATE tasks SET state=?, updated=? WHERE id=?"));
        q.addBindValue(state);
        q.addBindValue(QDateTime::currentMSecsSinceEpoch());
        q.addBindValue(id);
    } else {
        q.prepare(QStringLiteral(
            "UPDATE tasks SET state=?, session_id=?, updated=? WHERE id=?"));
        q.addBindValue(state);
        q.addBindValue(sessionId);
        q.addBindValue(QDateTime::currentMSecsSinceEpoch());
        q.addBindValue(id);
    }
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

// --- push tokens ------------------------------------------------------------

bool SessionStore::upsertPushToken(const PushTokenRow &row)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT OR REPLACE INTO push_tokens (device_id,fcm_token,updated)"
        " VALUES (?,?,?)"));
    q.addBindValue(row.deviceId);
    q.addBindValue(row.fcmToken);
    q.addBindValue(row.updated != 0 ? row.updated
                                    : QDateTime::currentMSecsSinceEpoch());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

QVector<PushTokenRow> SessionStore::listPushTokens()
{
    QVector<PushTokenRow> out;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral(
            "SELECT device_id,fcm_token,updated FROM push_tokens"))) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next()) {
        PushTokenRow r;
        r.deviceId = q.value(0).toString();
        r.fcmToken = q.value(1).toString();
        r.updated = q.value(2).toLongLong();
        out.push_back(r);
    }
    return out;
}

bool SessionStore::removePushToken(const QString &deviceId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM push_tokens WHERE device_id=?"));
    q.addBindValue(deviceId);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

} // namespace jarvis
