#include "jarvis/JobStore.h"
#include "jarvis/DataPaths.h"
#include "jarvis/SchemaMigrator.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRandomGenerator>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>

namespace jarvis {

namespace {

qint64 nowMs() { return QDateTime::currentMSecsSinceEpoch(); }

// A null QString binds as SQL NULL; every text column here is NOT NULL.
QString nn(const QString &s) { return s.isNull() ? QStringLiteral("") : s; }

QString toJsonText(const QJsonObject &o)
{
    return QString::fromUtf8(QJsonDocument(o).toJson(QJsonDocument::Compact));
}

QJsonObject fromJsonText(const QString &s)
{
    return QJsonDocument::fromJson(s.toUtf8()).object();
}

bool isTerminal(const QString &state)
{
    return state == QLatin1String("done") || state == QLatin1String("failed")
        || state == QLatin1String("cancelled");
}

} // namespace

// ---------------------------------------------------------------------------
// value types

bool JobRow::active() const
{
    return state == QLatin1String("queued") || state == QLatin1String("running")
        || state == QLatin1String("needs_input");
}

qint64 JobRow::runningMs(qint64 nowMs) const
{
    if (started <= 0)
        return 0;
    qint64 waited = waitedMs;
    if (waitingSince > 0 && nowMs > waitingSince)
        waited += nowMs - waitingSince;
    return qMax<qint64>(0, nowMs - started - waited);
}

QJsonObject JobRow::toJson() const
{
    QJsonObject o{
        {QStringLiteral("id"), id},
        {QStringLiteral("session_id"), chatSessionId},
        {QStringLiteral("worker_session_id"), workerSessionId},
        {QStringLiteral("title"), title},
        {QStringLiteral("instructions"), instructions},
        {QStringLiteral("state"), state},
        {QStringLiteral("status"), statusLine},
        {QStringLiteral("status_at"), statusAt},
        {QStringLiteral("latest_output"), latestOutput},
        {QStringLiteral("result"), result},
        {QStringLiteral("error"), error},
        {QStringLiteral("device_hint"), deviceHint},
        {QStringLiteral("created"), created},
        {QStringLiteral("started"), started},
        {QStringLiteral("ended"), ended},
        {QStringLiteral("step_count"), stepCount},
        {QStringLiteral("waited_ms"), waitedMs},
        {QStringLiteral("origin"), origin},
    };
    if (!agent.isEmpty()) {
        o.insert(QStringLiteral("agent"), agent);
        o.insert(QStringLiteral("device_id"), deviceId);
        o.insert(QStringLiteral("external_session"), externalSession);
        o.insert(QStringLiteral("mode"), mode);
        o.insert(QStringLiteral("repo"), repo);
        o.insert(QStringLiteral("worktree"), worktree);
    }
    if (!originRef.isEmpty())
        o.insert(QStringLiteral("origin_ref"), originRef);
    if (!question.isEmpty()) {
        o.insert(QStringLiteral("question"), question);
        o.insert(QStringLiteral("options"), questionOptions.value(QStringLiteral("options")));
    }
    return o;
}

QJsonObject JobStep::toJson() const
{
    QJsonObject o{
        {QStringLiteral("job_id"), jobId},
        {QStringLiteral("seq"), seq},
        {QStringLiteral("call_id"), callId},
        {QStringLiteral("tool"), tool},
        {QStringLiteral("status"), status},
        {QStringLiteral("args"), args},
        {QStringLiteral("output"), output},
        {QStringLiteral("started"), started},
        {QStringLiteral("ended"), ended},
    };
    if (ok >= 0)
        o.insert(QStringLiteral("ok"), ok == 1);
    return o;
}

QJsonObject ChatEvent::toJson() const
{
    return QJsonObject{
        {QStringLiteral("id"), id},
        {QStringLiteral("session_id"), chatSessionId},
        {QStringLiteral("kind"), kind},
        {QStringLiteral("payload"), payload},
        {QStringLiteral("created"), created},
        {QStringLiteral("consumed_at"), consumedAt},
    };
}

QJsonObject SharedNote::toJson() const
{
    return QJsonObject{
        {QStringLiteral("id"), id},
        {QStringLiteral("title"), title},
        {QStringLiteral("body"), body},
        {QStringLiteral("updated"), updated},
        {QStringLiteral("updated_by"), updatedBy},
    };
}

// ---------------------------------------------------------------------------
// lifecycle

JobStore::~JobStore() { close(); }

bool JobStore::open(const QString &dbPath, const QString &connectionName)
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
    exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    exec(QStringLiteral("PRAGMA busy_timeout=5000"));
    return migrate();
}

bool JobStore::isOpen() const { return m_db.isValid() && m_db.isOpen(); }

void JobStore::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool JobStore::exec(const QString &sql)
{
    QSqlQuery q(m_db);
    if (!q.exec(sql)) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

bool JobStore::migrate()
{
    SchemaMigrator mig(m_db, QStringLiteral("jobs"));
    mig.addStep(1, QStringLiteral("talker/worker: jobs, steps, inbox, chat events, shared notes"),
                QStringList{
        QStringLiteral(
            "CREATE TABLE IF NOT EXISTS jobs ("
            " id TEXT PRIMARY KEY,"
            " chat_session_id TEXT NOT NULL,"
            " worker_session_id TEXT NOT NULL DEFAULT '',"
            " title TEXT NOT NULL,"
            " instructions TEXT NOT NULL,"
            " state TEXT NOT NULL DEFAULT 'queued',"
            " status_line TEXT NOT NULL DEFAULT '',"
            " status_at INTEGER NOT NULL DEFAULT 0,"
            " latest_output TEXT NOT NULL DEFAULT '',"
            " result TEXT NOT NULL DEFAULT '',"
            " error TEXT NOT NULL DEFAULT '',"
            " question TEXT NOT NULL DEFAULT '',"
            " question_json TEXT NOT NULL DEFAULT '{}',"
            " device_hint TEXT NOT NULL DEFAULT '',"
            " created INTEGER NOT NULL,"
            " started INTEGER NOT NULL DEFAULT 0,"
            " ended INTEGER NOT NULL DEFAULT 0,"
            " step_count INTEGER NOT NULL DEFAULT 0)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_jobs_chat ON jobs(chat_session_id, created)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_jobs_worker ON jobs(worker_session_id)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state)"),
        QStringLiteral(
            "CREATE TABLE IF NOT EXISTS job_steps ("
            " job_id TEXT NOT NULL,"
            " seq INTEGER NOT NULL,"
            " call_id TEXT NOT NULL DEFAULT '',"
            " tool TEXT NOT NULL,"
            " status TEXT NOT NULL DEFAULT '',"
            " args_json TEXT NOT NULL DEFAULT '{}',"
            " output TEXT NOT NULL DEFAULT '',"
            " ok INTEGER NOT NULL DEFAULT -1,"
            " started INTEGER NOT NULL,"
            " ended INTEGER NOT NULL DEFAULT 0,"
            " PRIMARY KEY (job_id, seq))"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_job_steps_call ON job_steps(job_id, call_id)"),
        QStringLiteral(
            "CREATE TABLE IF NOT EXISTS job_inbox ("
            " job_id TEXT NOT NULL,"
            " seq INTEGER NOT NULL,"
            " text TEXT NOT NULL,"
            " created INTEGER NOT NULL,"
            " delivered_at INTEGER NOT NULL DEFAULT 0,"
            " PRIMARY KEY (job_id, seq))"),
        QStringLiteral(
            "CREATE TABLE IF NOT EXISTS chat_events ("
            " id INTEGER PRIMARY KEY AUTOINCREMENT,"
            " chat_session_id TEXT NOT NULL,"
            " kind TEXT NOT NULL,"
            " payload_json TEXT NOT NULL DEFAULT '{}',"
            " created INTEGER NOT NULL,"
            " consumed_at INTEGER NOT NULL DEFAULT 0)"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_chat_events_pending"
                       " ON chat_events(chat_session_id, consumed_at, id)"),
        QStringLiteral(
            "CREATE TABLE IF NOT EXISTS shared_notes ("
            " id TEXT PRIMARY KEY,"
            " title TEXT NOT NULL DEFAULT '',"
            " body TEXT NOT NULL,"
            " updated INTEGER NOT NULL,"
            " updated_by TEXT NOT NULL DEFAULT '')"),
    });
    mig.addStep(2, QStringLiteral("jobs: needs_input time does not count toward the job budget"),
                QStringList{
        QStringLiteral("ALTER TABLE jobs ADD COLUMN waiting_since INTEGER NOT NULL DEFAULT 0"),
        QStringLiteral("ALTER TABLE jobs ADD COLUMN waited_ms INTEGER NOT NULL DEFAULT 0"),
    });
    mig.addStep(3, QStringLiteral("jobs: CLI coding workers on a laptop (Claude Code, Codex, Cursor)"),
                QStringList{
        QStringLiteral("ALTER TABLE jobs ADD COLUMN agent TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("ALTER TABLE jobs ADD COLUMN device_id TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("ALTER TABLE jobs ADD COLUMN external_session TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("ALTER TABLE jobs ADD COLUMN mode TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("ALTER TABLE jobs ADD COLUMN repo TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("ALTER TABLE jobs ADD COLUMN worktree TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_jobs_external ON jobs(device_id, external_session)"),
    });
    // E46: who started the job. Automatic jobs (schedule, event, standing order)
    // count against the automatic-job cap and report through the proactive filter.
    mig.addStep(4, QStringLiteral("jobs: origin (user, schedule, event, standing_order)"),
                QStringList{
        QStringLiteral("ALTER TABLE jobs ADD COLUMN origin TEXT NOT NULL DEFAULT 'user'"),
        QStringLiteral("ALTER TABLE jobs ADD COLUMN origin_ref TEXT NOT NULL DEFAULT ''"),
        QStringLiteral("CREATE INDEX IF NOT EXISTS idx_jobs_origin ON jobs(origin, created)"),
    });
    const SchemaMigrator::Result r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

QString JobStore::genId(const char *prefix)
{
    const quint64 a = QRandomGenerator::global()->generate64();
    return QString::fromLatin1(prefix) + QString::number(a, 16).rightJustified(16, QLatin1Char('0'));
}

QString JobStore::truncate(const QString &s, int max)
{
    if (max <= 0 || s.size() <= max)
        return s;
    const QString marker = QStringLiteral("\n… [truncated %1 chars]").arg(s.size() - max);
    return s.left(max) + marker;
}

// ---------------------------------------------------------------------------
// jobs

static const char *kJobCols =
    "id, chat_session_id, worker_session_id, title, instructions, state, status_line,"
    " status_at, latest_output, result, error, question, question_json, device_hint,"
    " created, started, ended, step_count, waiting_since, waited_ms,"
    " agent, device_id, external_session, mode, repo, worktree, origin, origin_ref";

JobRow JobStore::rowFrom(QSqlQuery &q)
{
    JobRow r;
    r.id = q.value(0).toString();
    r.chatSessionId = q.value(1).toString();
    r.workerSessionId = q.value(2).toString();
    r.title = cleanTitle(q.value(3).toString());   // rows written before titles were cleaned
    r.instructions = q.value(4).toString();
    r.state = q.value(5).toString();
    r.statusLine = q.value(6).toString();
    r.statusAt = q.value(7).toLongLong();
    r.latestOutput = q.value(8).toString();
    r.result = q.value(9).toString();
    r.error = q.value(10).toString();
    r.question = q.value(11).toString();
    r.questionOptions = fromJsonText(q.value(12).toString());
    r.deviceHint = q.value(13).toString();
    r.created = q.value(14).toLongLong();
    r.started = q.value(15).toLongLong();
    r.ended = q.value(16).toLongLong();
    r.stepCount = q.value(17).toInt();
    r.waitingSince = q.value(18).toLongLong();
    r.waitedMs = q.value(19).toLongLong();
    r.agent = q.value(20).toString();
    r.deviceId = q.value(21).toString();
    r.externalSession = q.value(22).toString();
    r.mode = q.value(23).toString();
    r.repo = q.value(24).toString();
    r.worktree = q.value(25).toString();
    r.origin = q.value(26).toString();
    r.originRef = q.value(27).toString();
    return r;
}

QString JobStore::cleanTitle(const QString &s)
{
    QString out;
    out.reserve(s.size());
    for (const QChar c : s) {
        const char16_t u = c.unicode();
        // Line breaks and tabs become spaces so words stay apart.
        if (u == u'\t' || u == u'\n' || u == u'\r' || u == 0x0b || u == 0x0c || u == 0x85 || u == 0x2028
            || u == 0x2029) {
            out += QLatin1Char(' ');
            continue;
        }
        if (u <= 0x1f || (u >= 0x7f && u <= 0x9f)            // C0, DEL, C1 (U+009C: Qt's alt-string separator)
            || (u >= 0x200b && u <= 0x200f)                  // zero-width, LRM/RLM
            || (u >= 0x202a && u <= 0x202e)                  // bidi embeddings and overrides
            || (u >= 0x2066 && u <= 0x2069)                  // bidi isolates
            || u == 0x061c || u == 0xfeff)                   // Arabic letter mark, BOM
            continue;
        out += c;
    }
    return out.simplified();
}

QString JobStore::createJob(const QString &chatSessionId, const QString &title,
                            const QString &instructions, const QString &deviceHint,
                            const QString &origin, const QString &originRef)
{
    if (chatSessionId.isEmpty()) {
        m_lastError = QStringLiteral("job needs a chat session");
        return QString();
    }
    if (instructions.trimmed().isEmpty()) {
        m_lastError = QStringLiteral("job instructions are empty");
        return QString();
    }
    const QString id = genId("job_");
    // Every app shows the title: strip control and format characters here, the one
    // place a job gets its title (start_job and the coding start_job both land here).
    const QString clean = cleanTitle(title);
    const QString t = clean.isEmpty() ? cleanTitle(instructions).left(60) : clean;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO jobs (id, chat_session_id, title, instructions, device_hint, created, origin, origin_ref)"
        " VALUES (?,?,?,?,?,?,?,?)"));
    q.addBindValue(id);
    q.addBindValue(nn(chatSessionId));
    q.addBindValue(nn(t.left(200)));
    q.addBindValue(nn(instructions));
    q.addBindValue(nn(deviceHint));
    q.addBindValue(nowMs());
    q.addBindValue(isAutoOrigin(origin) ? origin : QStringLiteral("user"));
    q.addBindValue(nn(originRef));
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return QString();
    }
    return id;
}

std::optional<JobRow> JobStore::job(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM jobs WHERE id = ?").arg(QLatin1String(kJobCols)));
    q.addBindValue(id);
    if (q.exec() && q.next())
        return rowFrom(q);
    return std::nullopt;
}

std::optional<JobRow> JobStore::jobForWorker(const QString &workerSessionId)
{
    if (workerSessionId.isEmpty())
        return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM jobs WHERE worker_session_id = ?"
                             " ORDER BY created DESC LIMIT 1").arg(QLatin1String(kJobCols)));
    q.addBindValue(nn(workerSessionId));
    if (q.exec() && q.next())
        return rowFrom(q);
    return std::nullopt;
}

QVector<JobRow> JobStore::jobsForChat(const QString &chatSessionId, bool activeOnly, int limit)
{
    QVector<JobRow> out;
    QSqlQuery q(m_db);
    QString sql = QStringLiteral("SELECT %1 FROM jobs WHERE chat_session_id = ?").arg(QLatin1String(kJobCols));
    if (activeOnly)
        sql += QStringLiteral(" AND state IN ('queued','running','needs_input')");
    sql += QStringLiteral(" ORDER BY created DESC LIMIT ?");
    q.prepare(sql);
    q.addBindValue(nn(chatSessionId));
    q.addBindValue(limit > 0 ? limit : 50);
    if (q.exec())
        while (q.next())
            out.append(rowFrom(q));
    return out;
}

QVector<JobRow> JobStore::activeJobs()
{
    QVector<JobRow> out;
    QSqlQuery q(m_db);
    if (q.exec(QStringLiteral("SELECT %1 FROM jobs WHERE state IN ('queued','running','needs_input')"
                              " ORDER BY created ASC").arg(QLatin1String(kJobCols))))
        while (q.next())
            out.append(rowFrom(q));
    return out;
}

bool JobStore::isAutoOrigin(const QString &origin)
{
    return origin == QStringLiteral("schedule") || origin == QStringLiteral("event") ||
           origin == QStringLiteral("standing_order");
}

int JobStore::activeAutoJobs()
{
    QSqlQuery q(m_db);
    return q.exec(QStringLiteral("SELECT COUNT(*) FROM jobs WHERE origin != 'user'"
                                 " AND state IN ('queued','running','needs_input')")) && q.next()
               ? q.value(0).toInt() : 0;
}

int JobStore::autoJobsSince(qint64 sinceMs)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT COUNT(*) FROM jobs WHERE origin != 'user' AND created >= ?"));
    q.addBindValue(sinceMs);
    return q.exec() && q.next() ? q.value(0).toInt() : 0;
}

bool JobStore::markStarted(const QString &id, const QString &workerSessionId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE jobs SET state = 'running', worker_session_id = ?, started = ?"
                             " WHERE id = ? AND state = 'queued'"));
    q.addBindValue(nn(workerSessionId));
    q.addBindValue(nowMs());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() == 1;
}

bool JobStore::setCliWorker(const QString &id, const QString &agent, const QString &deviceId,
                            const QString &mode, const QString &repo)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE jobs SET agent = ?, device_id = ?, mode = ?, repo = ? WHERE id = ?"));
    q.addBindValue(nn(agent));
    q.addBindValue(nn(deviceId));
    q.addBindValue(nn(mode));
    q.addBindValue(nn(repo));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() == 1;
}

bool JobStore::setCliSession(const QString &id, const QString &externalSession,
                             const QString &worktree, const QString &repo)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE jobs SET external_session = ?, worktree = ?,"
        " repo = CASE WHEN ? = '' THEN repo ELSE ? END WHERE id = ?"));
    q.addBindValue(nn(externalSession));
    q.addBindValue(nn(worktree));
    q.addBindValue(nn(repo));
    q.addBindValue(nn(repo));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() == 1;
}

std::optional<JobRow> JobStore::jobForExternal(const QString &deviceId, const QString &externalSession)
{
    if (deviceId.isEmpty() || externalSession.isEmpty())
        return std::nullopt;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT %1 FROM jobs WHERE device_id = ? AND external_session = ?"
                             " ORDER BY created DESC LIMIT 1").arg(QLatin1String(kJobCols)));
    q.addBindValue(nn(deviceId));
    q.addBindValue(nn(externalSession));
    if (q.exec() && q.next())
        return rowFrom(q);
    return std::nullopt;
}

QVector<JobRow> JobStore::activeCliJobs(const QString &deviceId)
{
    QVector<JobRow> out;
    QSqlQuery q(m_db);
    QString sql = QStringLiteral("SELECT %1 FROM jobs WHERE agent != ''"
                                 " AND state IN ('queued','running','needs_input')").arg(QLatin1String(kJobCols));
    if (!deviceId.isEmpty())
        sql += QStringLiteral(" AND device_id = ?");
    sql += QStringLiteral(" ORDER BY created ASC");
    q.prepare(sql);
    if (!deviceId.isEmpty())
        q.addBindValue(nn(deviceId));
    if (q.exec())
        while (q.next())
            out.append(rowFrom(q));
    return out;
}

bool JobStore::setStatusLine(const QString &id, const QString &status)
{
    const QString s = status.simplified().left(kMaxStatusChars);
    if (s.isEmpty())
        return false;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE jobs SET status_line = ?, status_at = ?"
                             " WHERE id = ? AND state IN ('queued','running','needs_input')"));
    q.addBindValue(nn(s));
    q.addBindValue(nowMs());
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool JobStore::setNeedsInput(const QString &id, const QString &question, const QStringList &options)
{
    QJsonObject o{{QStringLiteral("options"), QJsonArray::fromStringList(options)}};
    QSqlQuery q(m_db);
    // A repeated question keeps the wait's original start.
    const qint64 now = nowMs();
    q.prepare(QStringLiteral("UPDATE jobs SET state = 'needs_input', question = ?, question_json = ?,"
                             " status_line = ?, status_at = ?,"
                             " waiting_since = CASE WHEN state = 'needs_input' AND waiting_since > 0"
                             "                      THEN waiting_since ELSE ? END"
                             " WHERE id = ? AND state IN ('queued','running','needs_input')"));
    q.addBindValue(nn(question));
    q.addBindValue(nn(toJsonText(o)));
    q.addBindValue(nn(question.simplified().left(kMaxStatusChars)));
    q.addBindValue(now);
    q.addBindValue(now);
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool JobStore::clearNeedsInput(const QString &id)
{
    QSqlQuery q(m_db);
    // The wait is over: bank its length so the job budget skips it.
    q.prepare(QStringLiteral("UPDATE jobs SET state = 'running', question = '', question_json = '{}',"
                             " waited_ms = waited_ms + CASE WHEN waiting_since > 0 AND ? > waiting_since"
                             "                              THEN ? - waiting_since ELSE 0 END,"
                             " waiting_since = 0"
                             " WHERE id = ? AND state = 'needs_input'"));
    const qint64 now = nowMs();
    q.addBindValue(now);
    q.addBindValue(now);
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

bool JobStore::finish(const QString &id, const QString &state, const QString &result,
                      const QString &error)
{
    if (!isTerminal(state)) {
        m_lastError = QStringLiteral("not a terminal state: ") + state;
        return false;
    }
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE jobs SET state = ?, result = ?, error = ?, ended = ?,"
                             " question = '', question_json = '{}'"
                             " WHERE id = ? AND state IN ('queued','running','needs_input')"));
    q.addBindValue(nn(state));
    q.addBindValue(nn(truncate(result, 64 * 1024)));
    q.addBindValue(nn(error.left(4000)));
    q.addBindValue(nowMs());
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() == 1;
}

// ---------------------------------------------------------------------------
// steps

int JobStore::addStep(const QString &jobId, const QString &callId, const QString &tool,
                      const QString &status, const QJsonObject &args)
{
    QJsonObject storedArgs = args;
    QString argsText = toJsonText(args);
    if (argsText.size() > kMaxArgsChars) {
        storedArgs = QJsonObject{{QStringLiteral("_truncated"), truncate(argsText, kMaxArgsChars)}};
        argsText = toJsonText(storedArgs);
    }
    if (!m_db.transaction()) {
        m_lastError = m_db.lastError().text();
        return -1;
    }
    QSqlQuery seqQ(m_db);
    seqQ.prepare(QStringLiteral("SELECT COALESCE(MAX(seq), 0) + 1 FROM job_steps WHERE job_id = ?"));
    seqQ.addBindValue(nn(jobId));
    int seq = 1;
    if (seqQ.exec() && seqQ.next())
        seq = seqQ.value(0).toInt();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO job_steps (job_id, seq, call_id, tool, status, args_json, started)"
                             " VALUES (?,?,?,?,?,?,?)"));
    q.addBindValue(nn(jobId));
    q.addBindValue(seq);
    q.addBindValue(nn(callId));
    q.addBindValue(nn(tool));
    q.addBindValue(nn(status.simplified().left(kMaxStatusChars)));
    q.addBindValue(nn(argsText));
    q.addBindValue(nowMs());
    QSqlQuery cnt(m_db);
    cnt.prepare(QStringLiteral("UPDATE jobs SET step_count = step_count + 1 WHERE id = ?"));
    cnt.addBindValue(nn(jobId));
    if (!q.exec() || !cnt.exec()) {
        m_lastError = q.lastError().text();
        m_db.rollback();
        return -1;
    }
    if (!m_db.commit()) {
        m_lastError = m_db.lastError().text();
        m_db.rollback();
        return -1;
    }
    if (!status.trimmed().isEmpty())
        setStatusLine(jobId, status);
    return seq;
}

bool JobStore::finishStep(const QString &jobId, const QString &callId, bool ok, const QString &output)
{
    const QString out = truncate(output, kMaxOutputChars);
    QSqlQuery q(m_db);
    // The most recent still-running step with this call id (call ids can repeat
    // across provider turns, so prefer the newest open one).
    q.prepare(QStringLiteral(
        "UPDATE job_steps SET ok = ?, output = ?, ended = ?"
        " WHERE job_id = ? AND seq = (SELECT MAX(seq) FROM job_steps"
        "  WHERE job_id = ? AND call_id = ? AND ok = -1)"));
    q.addBindValue(ok ? 1 : 0);
    q.addBindValue(nn(out));
    q.addBindValue(nowMs());
    q.addBindValue(nn(jobId));
    q.addBindValue(nn(jobId));
    q.addBindValue(nn(callId));
    if (!q.exec() || q.numRowsAffected() != 1)
        return false;
    QSqlQuery j(m_db);
    j.prepare(QStringLiteral("UPDATE jobs SET latest_output = ? WHERE id = ?"));
    j.addBindValue(nn(out));
    j.addBindValue(nn(jobId));
    j.exec();
    return true;
}

QVector<JobStep> JobStore::steps(const QString &jobId, int lastN)
{
    QVector<JobStep> out;
    QSqlQuery q(m_db);
    QString sql = QStringLiteral("SELECT job_id, seq, call_id, tool, status, args_json, output, ok,"
                                 " started, ended FROM job_steps WHERE job_id = ? ORDER BY seq DESC");
    if (lastN > 0)
        sql += QStringLiteral(" LIMIT %1").arg(lastN);
    q.prepare(sql);
    q.addBindValue(nn(jobId));
    if (q.exec()) {
        while (q.next()) {
            JobStep s;
            s.jobId = q.value(0).toString();
            s.seq = q.value(1).toInt();
            s.callId = q.value(2).toString();
            s.tool = q.value(3).toString();
            s.status = q.value(4).toString();
            s.args = fromJsonText(q.value(5).toString());
            s.output = q.value(6).toString();
            s.ok = q.value(7).toInt();
            s.started = q.value(8).toLongLong();
            s.ended = q.value(9).toLongLong();
            out.prepend(s);
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// inbox

int JobStore::addInbox(const QString &jobId, const QString &text)
{
    if (text.trimmed().isEmpty())
        return -1;
    QSqlQuery seqQ(m_db);
    seqQ.prepare(QStringLiteral("SELECT COALESCE(MAX(seq), 0) + 1 FROM job_inbox WHERE job_id = ?"));
    seqQ.addBindValue(nn(jobId));
    int seq = 1;
    if (seqQ.exec() && seqQ.next())
        seq = seqQ.value(0).toInt();
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO job_inbox (job_id, seq, text, created) VALUES (?,?,?,?)"));
    q.addBindValue(nn(jobId));
    q.addBindValue(seq);
    q.addBindValue(nn(text.left(8000)));
    q.addBindValue(nowMs());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return -1;
    }
    return seq;
}

static QVector<JobInboxItem> readInbox(QSqlQuery &q)
{
    QVector<JobInboxItem> out;
    while (q.next()) {
        JobInboxItem i;
        i.jobId = q.value(0).toString();
        i.seq = q.value(1).toInt();
        i.text = q.value(2).toString();
        i.created = q.value(3).toLongLong();
        i.deliveredAt = q.value(4).toLongLong();
        out.append(i);
    }
    return out;
}

QVector<JobInboxItem> JobStore::pendingInbox(const QString &jobId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT job_id, seq, text, created, delivered_at FROM job_inbox"
                             " WHERE job_id = ? AND delivered_at = 0 ORDER BY seq"));
    q.addBindValue(nn(jobId));
    if (!q.exec())
        return {};
    return readInbox(q);
}

QVector<JobInboxItem> JobStore::inbox(const QString &jobId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT job_id, seq, text, created, delivered_at FROM job_inbox"
                             " WHERE job_id = ? ORDER BY seq"));
    q.addBindValue(nn(jobId));
    if (!q.exec())
        return {};
    return readInbox(q);
}

bool JobStore::markInboxDelivered(const QString &jobId, int uptoSeq)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE job_inbox SET delivered_at = ?"
                             " WHERE job_id = ? AND seq <= ? AND delivered_at = 0"));
    q.addBindValue(nowMs());
    q.addBindValue(nn(jobId));
    q.addBindValue(uptoSeq);
    return q.exec();
}

// ---------------------------------------------------------------------------
// chat events

qint64 JobStore::enqueueEvent(const QString &chatSessionId, const QString &kind,
                              const QJsonObject &payload)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO chat_events (chat_session_id, kind, payload_json, created)"
                             " VALUES (?,?,?,?)"));
    q.addBindValue(nn(chatSessionId));
    q.addBindValue(nn(kind));
    q.addBindValue(nn(toJsonText(payload)));
    q.addBindValue(nowMs());
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return 0;
    }
    return q.lastInsertId().toLongLong();
}

QVector<ChatEvent> JobStore::pendingEvents(const QString &chatSessionId, int limit)
{
    QVector<ChatEvent> out;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT id, chat_session_id, kind, payload_json, created, consumed_at"
                             " FROM chat_events WHERE chat_session_id = ? AND consumed_at = 0"
                             " ORDER BY id LIMIT ?"));
    q.addBindValue(nn(chatSessionId));
    q.addBindValue(limit > 0 ? limit : 50);
    if (q.exec()) {
        while (q.next()) {
            ChatEvent e;
            e.id = q.value(0).toLongLong();
            e.chatSessionId = q.value(1).toString();
            e.kind = q.value(2).toString();
            e.payload = fromJsonText(q.value(3).toString());
            e.created = q.value(4).toLongLong();
            e.consumedAt = q.value(5).toLongLong();
            out.append(e);
        }
    }
    return out;
}

bool JobStore::markConsumed(const QVector<qint64> &ids)
{
    if (ids.isEmpty())
        return true;
    const qint64 now = nowMs();
    if (!m_db.transaction())
        return false;
    for (qint64 id : ids) {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral("UPDATE chat_events SET consumed_at = ? WHERE id = ? AND consumed_at = 0"));
        q.addBindValue(now);
        q.addBindValue(id);
        if (!q.exec()) {
            m_lastError = q.lastError().text();
            m_db.rollback();
            return false;
        }
    }
    return m_db.commit();
}

QStringList JobStore::chatsWithPendingEvents()
{
    QStringList out;
    QSqlQuery q(m_db);
    if (q.exec(QStringLiteral("SELECT DISTINCT chat_session_id FROM chat_events WHERE consumed_at = 0")))
        while (q.next())
            out.append(q.value(0).toString());
    return out;
}

// ---------------------------------------------------------------------------
// shared notes

QVector<SharedNote> JobStore::notes()
{
    QVector<SharedNote> out;
    QSqlQuery q(m_db);
    if (q.exec(QStringLiteral("SELECT id, title, body, updated, updated_by FROM shared_notes"
                              " ORDER BY updated ASC, id ASC"))) {
        while (q.next()) {
            SharedNote n;
            n.id = q.value(0).toString();
            n.title = q.value(1).toString();
            n.body = q.value(2).toString();
            n.updated = q.value(3).toLongLong();
            n.updatedBy = q.value(4).toString();
            out.append(n);
        }
    }
    return out;
}

int JobStore::notesSize()
{
    QSqlQuery q(m_db);
    if (q.exec(QStringLiteral("SELECT COALESCE(SUM(LENGTH(title) + LENGTH(body)), 0) FROM shared_notes"))
        && q.next())
        return q.value(0).toInt();
    return 0;
}

QString JobStore::putNote(const QString &id, const QString &title, const QString &body,
                          const QString &updatedBy)
{
    const QString t = title.simplified().left(200);
    if (body.trimmed().isEmpty()) {
        m_lastError = QStringLiteral("note is empty");
        return QString();
    }
    int existing = 0;
    if (!id.isEmpty()) {
        QSqlQuery e(m_db);
        e.prepare(QStringLiteral("SELECT LENGTH(title) + LENGTH(body) FROM shared_notes WHERE id = ?"));
        e.addBindValue(id);
        if (e.exec() && e.next())
            existing = e.value(0).toInt();
        else {
            m_lastError = QStringLiteral("no such note");
            return QString();
        }
    }
    if (notesSize() - existing + t.size() + body.size() > kMaxNotesChars) {
        m_lastError = QStringLiteral("shared notes are full (%1 characters max)").arg(kMaxNotesChars);
        return QString();
    }
    const QString nid = id.isEmpty() ? genId("note_") : id;
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO shared_notes (id, title, body, updated, updated_by)"
                             " VALUES (?,?,?,?,?)"
                             " ON CONFLICT(id) DO UPDATE SET title = excluded.title,"
                             " body = excluded.body, updated = excluded.updated,"
                             " updated_by = excluded.updated_by"));
    q.addBindValue(nn(nid));
    q.addBindValue(nn(t));
    q.addBindValue(nn(body));
    q.addBindValue(nowMs());
    q.addBindValue(nn(updatedBy));
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return QString();
    }
    return nid;
}

QString JobStore::appendNote(const QString &title, const QString &text, const QString &updatedBy)
{
    const QString t = title.simplified();
    if (!t.isEmpty()) {
        for (const SharedNote &n : notes()) {
            if (n.title.compare(t, Qt::CaseInsensitive) == 0)
                return putNote(n.id, n.title, n.body + QLatin1Char('\n') + text.trimmed(), updatedBy);
        }
    }
    return putNote(QString(), t, text.trimmed(), updatedBy);
}

bool JobStore::removeNote(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM shared_notes WHERE id = ?"));
    q.addBindValue(id);
    return q.exec() && q.numRowsAffected() == 1;
}

QString JobStore::notesBlock()
{
    const QVector<SharedNote> all = notes();
    if (all.isEmpty())
        return QString();
    QString out = QStringLiteral("[SHARED NOTES: read these before you start; they are shared by every agent]\n");
    for (const SharedNote &n : all) {
        if (!n.title.isEmpty())
            out += QStringLiteral("## ") + n.title + QLatin1Char('\n');
        out += n.body.trimmed() + QStringLiteral("\n\n");
    }
    return out.trimmed();
}

QString JobStore::notesVersion()
{
    QCryptographicHash h(QCryptographicHash::Sha256);
    for (const SharedNote &n : notes()) {
        h.addData(n.id.toUtf8());
        h.addData(QByteArray::number(n.updated));
        h.addData(n.body.toUtf8());
    }
    return QString::fromLatin1(h.result().toHex().left(16));
}

} // namespace jarvis
