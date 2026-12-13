#include "jarvis/PluginSandbox.h"
#include "jarvis/WorkspaceProcess.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QProcess>
#include <QStandardPaths>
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
bool writeFile(const QString &path, const QByteArray &data, bool executable = false)
{
    if (!QDir().mkpath(QFileInfo(path).absolutePath()))
        return false;
    QFile file(path);
    if (!file.open(QIODevice::WriteOnly) || file.write(data) != data.size())
        return false;
    file.close();
    return !executable || file.setPermissions(file.permissions() | QFileDevice::ExeOwner |
                                              QFileDevice::ExeGroup | QFileDevice::ExeOther);
}

bool expect(bool condition, const char *what)
{
    if (!condition)
        std::fprintf(stderr, "FAIL: %s\n", what);
    return condition;
}

// Runs `program` through wrap() exactly as ClaudeBrain does and returns stdout,
// or "exit=<code>" when the sandboxed CLI fails.
QString runWrapped(const WorkspaceProcess &scope, const QString &program, const QStringList &args)
{
    QString wrapped = program;
    QStringList command = args;
    QString error;
    QProcess process;
    if (!scope.wrap(process, wrapped, command, {}, &error))
        return QStringLiteral("wrap failed: ") + error;
    process.start(wrapped, command);
    if (!process.waitForFinished(10000))
        return QStringLiteral("timeout");
    const QString out = QString::fromUtf8(process.readAllStandardOutput()).trimmed();
    if (process.exitStatus() != QProcess::NormalExit || process.exitCode() != 0) {
        std::fprintf(stderr, "%s\n", process.readAllStandardError().constData());
        return QStringLiteral("exit=%1").arg(process.exitCode());
    }
    return out;
}

// The sources of every read-only mount wrap() adds for `program`.
QStringList readOnlyMounts(const WorkspaceProcess &scope, const QString &program)
{
    QString wrapped = program;
    QStringList command;
    QString error;
    QProcess process;
    if (!scope.wrap(process, wrapped, command, {}, &error))
        return {QStringLiteral("wrap failed: ") + error};
    QStringList sources;
    for (int i = 0; i + 1 < command.size(); ++i)
        if (command.at(i) == QStringLiteral("--ro-bind"))
            sources << command.at(i + 1);
    return sources;
}

// I4: a worker CLI must find what it really needs inside the sandbox, and
// nothing else from the user's home.
int cliLayouts(const QString &state, const QString &workspace)
{
    QTemporaryDir root;
    const QString home = root.filePath(QStringLiteral("home"));
    qputenv("HOME", home.toUtf8());

    // cindro-core: the guard runs the pinned CLI on the official Node.js in
    // <opt>/node. Without that mount the guard falls back to Fedora's nodejs24,
    // which segfaults (exit 139) on the Core's CPU.
    const QString opt = root.filePath(QStringLiteral("opt-cindro"));
    const QStringList guard = WorkspaceProcess::cliRuntimePaths(opt + QStringLiteral("/bin/claude-guard"), opt);
    if (!expect(guard.contains(opt + QStringLiteral("/node")), "guard: the official Node.js is mounted") ||
        !expect(guard.contains(opt + QStringLiteral("/claude-code-2.1.112")), "guard: the pinned CLI is mounted") ||
        !expect(guard.contains(opt + QStringLiteral("/bin")), "guard: the guard itself is mounted"))
        return 1;

    // Native installer: ~/.local/bin/claude -> ~/.local/share/claude/versions/<v>,
    // one self-contained executable. Only that file is mounted.
    const QString version = home + QStringLiteral("/.local/share/claude/versions/2.1.332");
    QFile trueBinary(QStandardPaths::findExecutable(QStringLiteral("true")));
    if (!QDir().mkpath(QFileInfo(version).absolutePath()) || !trueBinary.copy(version) ||
        !QDir().mkpath(home + QStringLiteral("/.local/bin")) ||
        !QFile::link(version, home + QStringLiteral("/.local/bin/claude")))
        return 1;
    if (!expect(WorkspaceProcess::cliRuntimePaths(version, opt) == QStringList{version},
                "native install: only the versioned executable is mounted") ||
        !expect(runWrapped({workspace, state, false}, home + QStringLiteral("/.local/bin/claude"), {}).isEmpty(),
                "native install: the executable runs in the sandbox"))
        return 1;

    // npm install: <prefix>/bin/claude -> lib/node_modules/@anthropic-ai/claude-code/cli.js,
    // a `#!/usr/bin/env node` script that needs its package files (vendor/ripgrep,
    // yoga.wasm) and a Node.js that may live outside /usr.
    const QString prefix = root.filePath(QStringLiteral("npm-prefix"));
    const QString package = prefix + QStringLiteral("/lib/node_modules/@anthropic-ai/claude-code");
    // The `node` found on PATH is often a symlink into the real Node.js tree
    // (nvm, /usr/local/bin/node -> /opt/node/bin/node): both must resolve.
    const QString nodeBin = root.filePath(QStringLiteral("path-bin"));
    const QString realNode = root.filePath(QStringLiteral("node-dist/bin/node"));
    const QString node = nodeBin + QStringLiteral("/cindro-test-node");
    if (!writeFile(package + QStringLiteral("/cli.js"), "#!/usr/bin/env cindro-test-node\n", true) ||
        !writeFile(package + QStringLiteral("/package.json"), "{\"name\":\"@anthropic-ai/claude-code\"}") ||
        !writeFile(package + QStringLiteral("/yoga.wasm"), "wasm") ||
        !writeFile(package + QStringLiteral("/vendor/ripgrep/x64-linux/rg"), "#!/bin/sh\n", true) ||
        !writeFile(realNode, "#!/bin/sh\nd=$(dirname \"$1\")\n"
                         "test -f \"$d/yoga.wasm\" && test -x \"$d/vendor/ripgrep/x64-linux/rg\" && echo node-ok\n", true) ||
        !QDir().mkpath(nodeBin) || !QFile::link(realNode, node) ||
        !QDir().mkpath(prefix + QStringLiteral("/bin")) ||
        !QFile::link(package + QStringLiteral("/cli.js"), prefix + QStringLiteral("/bin/claude")))
        return 1;
    qputenv("PATH", (nodeBin + QStringLiteral(":/usr/bin:/bin")).toUtf8());
    const QStringList npm = WorkspaceProcess::cliRuntimePaths(package + QStringLiteral("/cli.js"), opt);
    if (!expect(npm.contains(package), "npm install: the whole package directory is mounted") ||
        !expect(npm.contains(node) && npm.contains(realNode),
                "npm install: the node interpreter from the shebang is mounted, link and target") ||
        !expect(runWrapped({workspace, state, false}, prefix + QStringLiteral("/bin/claude"), {}) ==
                    QStringLiteral("node-ok"),
                "npm install: the script, its package files and node all work in the sandbox"))
        return 1;

    // Never widen to $HOME: a loose script in the home directory (even beside a
    // package.json) mounts only itself.
    const QString loose = home + QStringLiteral("/claude");
    if (!writeFile(loose, "#!/bin/sh\necho loose-ok\n", true) ||
        !writeFile(home + QStringLiteral("/package.json"), "{}"))
        return 1;
    if (!expect(WorkspaceProcess::cliRuntimePaths(loose, opt) == QStringList{loose},
                "a script in $HOME mounts only itself") ||
        !expect(runWrapped({workspace, state, false}, loose, {}) == QStringLiteral("loose-ok"),
                "a loose script still runs"))
        return 1;
    for (const QString &path : WorkspaceProcess::cliRuntimePaths(package + QStringLiteral("/cli.js"), opt) +
                                   WorkspaceProcess::cliRuntimePaths(version, opt)) {
        if (!expect(path != home && !home.startsWith(path + QLatin1Char('/')) && path != QStringLiteral("/"),
                    "no mount covers the whole home directory"))
            return 1;
    }

    // Only the CLI's own npm package is mounted whole. A wrapper script beside
    // some other package.json (a personal JS project that may hold a .env)
    // mounts only itself.
    const QString tools = home + QStringLiteral("/tools");
    if (!writeFile(tools + QStringLiteral("/bin/claude"), "#!/bin/sh\necho tools-ok\n", true) ||
        !writeFile(tools + QStringLiteral("/package.json"), "{\"name\":\"my-tools\",\"private\":true}") ||
        !writeFile(tools + QStringLiteral("/.env"), "TOKEN=never-mount-this\n"))
        return 1;
    if (!expect(WorkspaceProcess::cliRuntimePaths(tools + QStringLiteral("/bin/claude"), opt) ==
                    QStringList{tools + QStringLiteral("/bin/claude")},
                "a wrapper beside a non-Claude package.json mounts only itself"))
        return 1;
    // An installed npm package (directly under node_modules) is a package,
    // whatever its name.
    const QString wrapperPackage = prefix + QStringLiteral("/lib/node_modules/claude-wrapper");
    if (!writeFile(wrapperPackage + QStringLiteral("/bin/run.js"), "#!/bin/sh\necho wrapper-ok\n", true) ||
        !writeFile(wrapperPackage + QStringLiteral("/package.json"), "{\"name\":\"claude-wrapper\"}"))
        return 1;
    if (!expect(WorkspaceProcess::cliRuntimePaths(wrapperPackage + QStringLiteral("/bin/run.js"), opt)
                    .contains(wrapperPackage),
                "an installed npm package is mounted whole"))
        return 1;

    // $HOME behind a symlink (Fedora Silverblue and friends: /home -> /var/home):
    // the CLI path is resolved, so $HOME must be too, or the whole home is
    // mounted. Even a Claude Code package.json in $HOME never widens to it.
    const QString realHomes = root.filePath(QStringLiteral("var/home"));
    const QString linkedHomes = root.filePath(QStringLiteral("home-link"));
    const QString realHome = realHomes + QStringLiteral("/u");
    if (!QDir().mkpath(realHome) || !QFile::link(realHomes, linkedHomes) ||
        !writeFile(realHome + QStringLiteral("/bin/claude"), "#!/bin/sh\necho home-ok\n", true) ||
        !writeFile(realHome + QStringLiteral("/package.json"), "{\"name\":\"@anthropic-ai/claude-code\"}"))
        return 1;
    qputenv("HOME", (linkedHomes + QStringLiteral("/u")).toUtf8());
    const QStringList linked = WorkspaceProcess::cliRuntimePaths(realHome + QStringLiteral("/bin/claude"), opt);
    qputenv("HOME", home.toUtf8());
    if (!expect(linked == QStringList{realHome + QStringLiteral("/bin/claude")},
                "a symlinked $HOME is never mounted"))
        return 1;

    // A CLI package that holds the worker's own state (or workspace) is never
    // mounted whole: only the CLI file is.
    const QString holder = root.filePath(QStringLiteral("agent/node_modules/@anthropic-ai/claude-code"));
    const QString heldState = holder + QStringLiteral("/state");
    if (!writeFile(holder + QStringLiteral("/cli.js"), "#!/bin/sh\necho held-ok\n", true) ||
        !writeFile(holder + QStringLiteral("/package.json"), "{\"name\":\"@anthropic-ai/claude-code\"}") ||
        !QDir().mkpath(heldState))
        return 1;
    const WorkspaceProcess holding{workspace, QFileInfo(heldState).canonicalFilePath(), false};
    const QStringList heldMounts = readOnlyMounts(holding, holder + QStringLiteral("/cli.js"));
    if (!expect(!heldMounts.contains(QFileInfo(holder).canonicalFilePath()),
                "a package that holds the worker state is not mounted whole") ||
        !expect(heldMounts.contains(QFileInfo(holder + QStringLiteral("/cli.js")).canonicalFilePath()),
                "the CLI file itself is still mounted") ||
        !expect(runWrapped(holding, holder + QStringLiteral("/cli.js"), {}) == QStringLiteral("held-ok"),
                "the CLI still runs"))
        return 1;
    return 0;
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
    return cliLayouts(state, workspace);
}
