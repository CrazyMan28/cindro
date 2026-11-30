#pragma once

// WorktreeManager — one git worktree per coding task, with locks (E06.05).
//
// Two tasks can never hold the same worktree: the lock is a row in jarvis.db
// (worktree_locks, path PRIMARY KEY), taken in the same statement that checks
// it, so a second claim fails instead of silently sharing a checkout. A task
// that is retried gets ITS worktree back (same path, same branch): retries
// continue the work instead of starting a parallel copy.
//
//   acquire(taskId, repoPath, base) -> {path, branch}   git worktree add -b task/<id>
//   release(taskId, removeCheckout)                       unlock (+ git worktree remove)
//
// Paths: <worktreeRoot>/<repo-name>/<task-id>. Branch: cindro/task/<task-id>.

#include <QSqlDatabase>
#include <QString>
#include <QVector>
#include <optional>

namespace jarvis {

struct WorktreeLock {
    QString path;
    QString taskId;
    QString repo;
    QString branch;
    qint64 acquiredAt = 0;
};

class WorktreeManager {
public:
    WorktreeManager() = default;
    ~WorktreeManager();
    WorktreeManager(const WorktreeManager &) = delete;
    WorktreeManager &operator=(const WorktreeManager &) = delete;

    // worktreeRoot empty => <dataDir>/worktrees
    bool open(const QString &dbPath = QString(), const QString &worktreeRoot = QString(),
              const QString &connectionName = QStringLiteral("jarvis-worktrees"));
    void close();
    QString lastError() const { return m_lastError; }

    // Create (or re-take, for the same task) the task's worktree. Fails when the
    // path is locked by a DIFFERENT task, the repo is not a git repo, or git fails.
    std::optional<WorktreeLock> acquire(const QString &taskId, const QString &repoPath,
                                        const QString &baseRef = QStringLiteral("HEAD"));
    // Lock an explicit path (an existing checkout) for a task.
    bool lockPath(const QString &taskId, const QString &path, const QString &repo = QString());
    bool release(const QString &taskId, bool removeCheckout);
    std::optional<WorktreeLock> lockFor(const QString &taskId);
    std::optional<WorktreeLock> holderOf(const QString &path);
    QVector<WorktreeLock> locks();

private:
    bool git(const QString &cwd, const QStringList &args, QString *out = nullptr);
    QSqlDatabase m_db;
    QString m_conn;
    QString m_root;
    QString m_lastError;
};

} // namespace jarvis
