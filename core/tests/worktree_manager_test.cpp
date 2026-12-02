// ctest: E06.05 WorktreeManager — two tasks can never take the same worktree;
// a retried task gets its own worktree back; release removes the checkout.

#include "jarvis/WorktreeManager.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QProcess>
#include <QTemporaryDir>

#include <cstdio>

using jarvis::WorktreeManager;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", msg); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", msg); }
}
bool run(const QString &cwd, const QStringList &args)
{
    QProcess p;
    p.setWorkingDirectory(cwd);
    p.start(QStringLiteral("git"), args);
    p.waitForFinished(30000);
    return p.exitCode() == 0;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir tmp;
    const QString repo = tmp.path() + QStringLiteral("/proj");
    QDir().mkpath(repo);
    qputenv("GIT_AUTHOR_NAME", "t"); qputenv("GIT_AUTHOR_EMAIL", "t@example.invalid");
    qputenv("GIT_COMMITTER_NAME", "t"); qputenv("GIT_COMMITTER_EMAIL", "t@example.invalid");
    run(repo, {QStringLiteral("init"), QStringLiteral("-q")});
    QFile f(repo + QStringLiteral("/a.txt"));
    f.open(QIODevice::WriteOnly);
    f.write("x\n");
    f.close();
    run(repo, {QStringLiteral("add"), QStringLiteral(".")});
    check(run(repo, {QStringLiteral("commit"), QStringLiteral("-qm"), QStringLiteral("init")}), "fixture repo");

    WorktreeManager wm;
    check(wm.open(tmp.path() + QStringLiteral("/j.db"), tmp.path() + QStringLiteral("/wt")), "open");
    auto a = wm.acquire(QStringLiteral("work_a"), repo);
    check(a && QFileInfo::exists(a->path + QStringLiteral("/a.txt")), "task A gets a real worktree");
    check(a && a->branch == QStringLiteral("cindro/task/work_a"), "on its own branch");
    auto again = wm.acquire(QStringLiteral("work_a"), repo);
    check(again && again->path == a->path, "retry of A gets the same worktree back");
    check(!wm.lockPath(QStringLiteral("work_b"), a->path), "task B cannot take A's worktree");
    check(wm.holderOf(a->path)->taskId == QStringLiteral("work_a"), "holderOf names A");
    auto b = wm.acquire(QStringLiteral("work_b"), repo);
    check(b && b->path != a->path, "task B gets its own worktree");
    check(!wm.acquire(QStringLiteral("../evil"), repo), "path-escaping task id refused");
    check(!wm.acquire(QStringLiteral("work_c"), tmp.path() + QStringLiteral("/notgit")), "non-repo refused");
    check(wm.locks().size() == 2, "two locks");
    check(wm.release(QStringLiteral("work_a"), true) && !QFileInfo::exists(a->path),
          "release removes the checkout");
    check(wm.lockPath(QStringLiteral("work_b2"), a->path), "a released path can be taken again");

    if (g_failures == 0)
        std::fprintf(stderr, "worktree_manager_test: all checks passed\n");
    return g_failures == 0 ? 0 : 1;
}
