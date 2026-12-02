#include "jarvis/PluginSandbox.h"
#include "jarvis/WorkspaceProcess.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QProcess>
#include <QTemporaryDir>

#include <cstdio>

using namespace jarvis;

namespace {
bool initGit(const QString &repo, const QString &checkout)
{
    const auto runGit = [&repo](const QStringList &args) {
        QProcess git;
        git.setWorkingDirectory(repo);
        git.start(QStringLiteral("git"), args);
        return git.waitForFinished(5000) && git.exitCode() == 0;
    };
    return QDir().mkpath(repo) &&
        runGit({QStringLiteral("init"), QStringLiteral("--quiet")}) &&
        runGit({QStringLiteral("-c"), QStringLiteral("user.name=Test Worker"), QStringLiteral("-c"),
                QStringLiteral("user.email=worker@example.invalid"), QStringLiteral("commit"),
                QStringLiteral("--quiet"), QStringLiteral("--allow-empty"), QStringLiteral("-m"),
                QStringLiteral("fixture")}) &&
        runGit({QStringLiteral("worktree"), QStringLiteral("add"), QStringLiteral("--quiet"),
                QStringLiteral("--detach"), checkout});
}
bool run(const WorkspaceProcess &scope, const QStringList &args)
{
    QString program = QStringLiteral("/usr/bin/sh");
    QStringList command = args;
    QString error;
    QProcess process;
    if (!scope.wrap(process, program, command, {}, &error)) {
        std::fprintf(stderr, "%s\n", qPrintable(error));
        return false;
    }
    process.start(program, command);
    const bool success = process.waitForFinished(5000) && process.exitCode() == 0;
    if (!success)
        std::fprintf(stderr, "%s\n", process.readAllStandardError().constData());
    return success;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    if (!PluginSandbox::bwrapAvailable())
        return 77;
    QTemporaryDir folder;
    const QString workspace = folder.filePath("allowed");
    const QString state = folder.filePath("state");
    const QString other = folder.filePath("separate");
    if (!QDir().mkpath(workspace) || !QDir().mkpath(state) || !QDir().mkpath(other))
        return 1;
    QFile secret(QDir(other).filePath("private"));
    if (!secret.open(QIODevice::WriteOnly) || secret.write("never mount this") != 16)
        return 1;
    secret.close();
    if (!QFile::link(secret.fileName(), QDir(workspace).filePath("link")))
        return 1;

    const QString script = QStringLiteral(
        "set -eu\n"
        "test \"$PWD\" = \"$1\"\n"
        "test \"$HOME\" = \"$2\"\n"
        "touch \"$HOME/runtime\"\n"
        "test ! -e \"$3\"\n"
        "test ! -e ./link\n"
        "if [ \"$4\" = write ]; then printf scoped > allowed.txt; "
        "else ! touch read-only.txt; fi");
    const QStringList command{QStringLiteral("-c"), script, QStringLiteral("probe"), workspace, state, secret.fileName()};
    if (!run({workspace, state, false}, command + QStringList{QStringLiteral("read")}) ||
        QFile::exists(QDir(workspace).filePath("read-only.txt")))
        return 1;
    if (!run({workspace, state, true}, command + QStringList{QStringLiteral("write")}) ||
        !QFile::exists(QDir(workspace).filePath("allowed.txt")))
        return 1;
    const QString repo = folder.filePath("repository");
    const QString checkout = folder.filePath("task-worktree");
    if (!initGit(repo, checkout))
        return 1;
    const QString common = QDir(repo).filePath(".git");
    WorkspaceProcess scopedTask{checkout, state, true, common, common + "/worktrees/task-worktree"};
    if (!run(scopedTask, {QStringLiteral("-c"), QStringLiteral("git status --short && "
                  "git rev-parse --is-inside-work-tree && test ! -e \"$1\""),
                  QStringLiteral("worktree"), secret.fileName()}))
        return 1;
    return 0;
}
