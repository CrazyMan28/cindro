#include "jarvis/WorktreeManager.h"
#include "jarvis/DataPaths.h"
#include "jarvis/SchemaMigrator.h"

#include <QDateTime>
#include <QDir>
#include <QFileInfo>
#include <QProcess>
#include <QRegularExpression>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>

namespace jarvis {

namespace {
WorktreeLock lockFrom(const QSqlQuery &q)
{
    return WorktreeLock{q.value(0).toString(), q.value(1).toString(), q.value(2).toString(),
                        q.value(3).toString(), q.value(4).toLongLong()};
}
bool safeId(const QString &s)
{
    static const QRegularExpression re(QStringLiteral("^[A-Za-z0-9_.-]{1,80}$"));
    return re.match(s).hasMatch() && s != QStringLiteral(".") && s != QStringLiteral("..");
}
} // namespace

WorktreeManager::~WorktreeManager() { close(); }

bool WorktreeManager::open(const QString &dbPath, const QString &worktreeRoot,
                           const QString &connectionName)
{
    const QString path = dbPath.isEmpty() ? dataDir() + QStringLiteral("/jarvis.db") : dbPath;
    m_root = worktreeRoot.isEmpty() ? dataDir() + QStringLiteral("/worktrees") : worktreeRoot;
    QDir().mkpath(QFileInfo(path).absolutePath());
    m_conn = connectionName;
    if (QSqlDatabase::contains(m_conn))
        QSqlDatabase::removeDatabase(m_conn);
    m_db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), m_conn);
    m_db.setDatabaseName(path);
    if (!m_db.open()) {
        m_lastError = m_db.lastError().text();
        return false;
    }
    QSqlQuery(m_db).exec(QStringLiteral("PRAGMA busy_timeout=3000"));
    SchemaMigrator mig(m_db, QStringLiteral("worktrees"));
    mig.setBaselineProbeTable(QStringLiteral("worktree_locks"));
    mig.addStep(1, QStringLiteral("baseline: worktree_locks"), QStringList{
        QStringLiteral("CREATE TABLE IF NOT EXISTS worktree_locks ("
                       " path TEXT PRIMARY KEY, task_id TEXT NOT NULL, repo TEXT NOT NULL DEFAULT '',"
                       " branch TEXT NOT NULL DEFAULT '', acquired_at INTEGER NOT NULL)"),
        QStringLiteral("CREATE UNIQUE INDEX IF NOT EXISTS idx_worktree_task ON worktree_locks(task_id)"),
    });
    const auto r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

void WorktreeManager::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_conn.isEmpty() && QSqlDatabase::contains(m_conn)) {
        QSqlDatabase::removeDatabase(m_conn);
        m_conn.clear();
    }
}

bool WorktreeManager::git(const QString &cwd, const QStringList &args, QString *out)
{
    QProcess p;
    p.setWorkingDirectory(cwd);
    p.start(QStringLiteral("git"), args);
    if (!p.waitForFinished(60000)) {
        p.kill();
        m_lastError = QStringLiteral("git timed out");
        return false;
    }
    const QString o = QString::fromUtf8(p.readAllStandardOutput()).trimmed();
    if (out)
        *out = o;
    if (p.exitStatus() != QProcess::NormalExit || p.exitCode() != 0) {
        m_lastError = QString::fromUtf8(p.readAllStandardError()).trimmed();
        return false;
    }
    return true;
}

std::optional<WorktreeLock> WorktreeManager::lockFor(const QString &taskId)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT path,task_id,repo,branch,acquired_at FROM worktree_locks WHERE task_id=?"));
    q.addBindValue(taskId);
    if (!q.exec() || !q.next())
        return std::nullopt;
    return lockFrom(q);
}

std::optional<WorktreeLock> WorktreeManager::holderOf(const QString &path)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("SELECT path,task_id,repo,branch,acquired_at FROM worktree_locks WHERE path=?"));
    q.addBindValue(QDir::cleanPath(QFileInfo(path).absoluteFilePath()));
    if (!q.exec() || !q.next())
        return std::nullopt;
    return lockFrom(q);
}

QVector<WorktreeLock> WorktreeManager::locks()
{
    QVector<WorktreeLock> out;
    QSqlQuery q(m_db);
    if (q.exec(QStringLiteral("SELECT path,task_id,repo,branch,acquired_at FROM worktree_locks ORDER BY acquired_at")))
        while (q.next())
            out.push_back(lockFrom(q));
    return out;
}

bool WorktreeManager::lockPath(const QString &taskId, const QString &path, const QString &repo)
{
    const QString clean = QDir::cleanPath(QFileInfo(path).absoluteFilePath());
    if (auto h = holderOf(clean)) {
        if (h->taskId == taskId)
            return true; // re-take by the same task (a retry)
        m_lastError = QStringLiteral("worktree %1 is locked by task %2").arg(clean, h->taskId);
        return false;
    }
    if (auto mine = lockFor(taskId); mine && mine->path != clean) {
        m_lastError = QStringLiteral("task %1 already holds %2").arg(taskId, mine->path);
        return false;
    }
    QSqlQuery q(m_db);
    // PRIMARY KEY(path): a racing second claim fails here, never shares.
    q.prepare(QStringLiteral("INSERT INTO worktree_locks (path,task_id,repo,branch,acquired_at) VALUES (?,?,?,?,?)"));
    q.addBindValue(clean);
    q.addBindValue(taskId);
    q.addBindValue(repo.isNull() ? QStringLiteral("") : repo);
    q.addBindValue(QStringLiteral(""));
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    if (!q.exec()) {
        m_lastError = QStringLiteral("worktree is locked: ") + q.lastError().text();
        return false;
    }
    return true;
}

std::optional<WorktreeLock> WorktreeManager::acquire(const QString &taskId, const QString &repoPath,
                                                     const QString &baseRef)
{
    if (!safeId(taskId)) {
        m_lastError = QStringLiteral("bad task id");
        return std::nullopt;
    }
    if (auto mine = lockFor(taskId))
        return mine; // retry: the same task gets its own worktree back
    QString top;
    if (!git(repoPath, {QStringLiteral("rev-parse"), QStringLiteral("--show-toplevel")}, &top)) {
        m_lastError = QStringLiteral("not a git repository: ") + repoPath;
        return std::nullopt;
    }
    const QString repoName = QFileInfo(top).fileName();
    const QString path = QDir::cleanPath(m_root + QLatin1Char('/') + repoName + QLatin1Char('/') + taskId);
    const QString branch = QStringLiteral("cindro/task/") + taskId;
    if (!lockPath(taskId, path, top))
        return std::nullopt;
    QDir().mkpath(QFileInfo(path).absolutePath());
    if (!QFileInfo::exists(path)
        && !git(top, {QStringLiteral("worktree"), QStringLiteral("add"), QStringLiteral("-b"), branch,
                      path, baseRef})) {
        const QString why = m_lastError;
        release(taskId, false);
        m_lastError = QStringLiteral("git worktree add failed: ") + why;
        return std::nullopt;
    }
    QSqlQuery u(m_db);
    u.prepare(QStringLiteral("UPDATE worktree_locks SET branch=?, repo=? WHERE task_id=?"));
    u.addBindValue(branch);
    u.addBindValue(top);
    u.addBindValue(taskId);
    u.exec();
    return lockFor(taskId);
}

bool WorktreeManager::release(const QString &taskId, bool removeCheckout)
{
    const auto lock = lockFor(taskId);
    if (!lock)
        return false;
    if (removeCheckout && !lock->repo.isEmpty() && QFileInfo::exists(lock->path))
        git(lock->repo, {QStringLiteral("worktree"), QStringLiteral("remove"), QStringLiteral("--force"),
                         lock->path});
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM worktree_locks WHERE task_id=?"));
    q.addBindValue(taskId);
    return q.exec() && q.numRowsAffected() > 0;
}

} // namespace jarvis
