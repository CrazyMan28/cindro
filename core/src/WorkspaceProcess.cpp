#include "jarvis/WorkspaceProcess.h"

#include "jarvis/PluginSandbox.h"
#include "jarvis/DataPaths.h"
#include "jarvis/FileBroker.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStandardPaths>

#ifdef Q_OS_LINUX
#include <fcntl.h>
#include <unistd.h>
#include <memory>
#endif

namespace jarvis {

QStringList WorkspaceProcess::attachments(const QStringList &images, const QString &sessionId) const
{
    QStringList allowed;
    if (!enabled())
        return allowed;
    const QString root = QFileInfo(dataDir() + QStringLiteral("/attachments/") + sessionId).canonicalFilePath();
    for (const QString &image : images) {
        const QFileInfo file(image);
        if (!root.isEmpty() && file.isFile() && !file.isSymLink() &&
            file.canonicalFilePath().startsWith(root + QLatin1Char('/')))
            allowed << image;
    }
    return allowed;
}

namespace {
// True when mounting `mount` would expose `path` (the same directory or one
// inside it).
bool covers(const QString &mount, const QString &path)
{
    return !path.isEmpty() && !mount.isEmpty() &&
        (path == mount || mount == QStringLiteral("/") || path.startsWith(mount + QLatin1Char('/')));
}

// An installed npm package (<...>/node_modules/[@scope/]name) or Claude Code's
// own package. A package.json elsewhere is somebody's project, not the CLI.
bool isCliPackage(const QDir &dir)
{
    const QString parent = QFileInfo(dir.absolutePath()).dir().dirName();
    if (parent == QStringLiteral("node_modules"))
        return true;
    if (parent.startsWith(QLatin1Char('@')) &&
        QFileInfo(QFileInfo(dir.absolutePath()).absolutePath()).dir().dirName() == QStringLiteral("node_modules"))
        return true;
    QFile manifest(dir.filePath(QStringLiteral("package.json")));
    if (!manifest.open(QIODevice::ReadOnly))
        return false;
    return QJsonDocument::fromJson(manifest.read(1 << 20)).object().value(QStringLiteral("name")).toString() ==
        QStringLiteral("@anthropic-ai/claude-code");
}
} // namespace

QStringList WorkspaceProcess::cliRuntimePaths(const QString &canonical, const QString &optRoot)
{
    // The packaged Claude guard and its pinned Node application are static
    // runtime assets. Application data and other bot workspaces are separate.
    // The guard runs the pinned CLI on the official Node.js in <opt>/node and
    // only falls back to Fedora's nodejs24 when that is missing. Fedora's
    // builds segfault in Intl.Segmenter on CPUs without AVX, so without this
    // mount every scoped worker died with "claude exited with code 139".
    if (canonical == optRoot + QStringLiteral("/bin/claude-guard"))
        return {optRoot + QStringLiteral("/bin"), optRoot + QStringLiteral("/claude-code-2.1.112"),
                optRoot + QStringLiteral("/node"), QStringLiteral("/etc/claude-code")};
    if (canonical.startsWith(optRoot + QStringLiteral("/codex/")))
        return {optRoot + QStringLiteral("/codex"), optRoot + QStringLiteral("/bin")};
    if (canonical.startsWith(QStringLiteral("/usr/")))
        return {};

    // A native build (the official installer's ~/.local/share/claude/versions/<v>,
    // or the npm package's bin/claude.exe) is one self-contained executable.
    QStringList paths{canonical};
    QFile file(canonical);
    if (!file.open(QIODevice::ReadOnly))
        return paths;
    const QByteArray firstLine = file.readLine(512).trimmed();
    if (!firstLine.startsWith("#!"))
        return paths;

    // A script, e.g. npm's lib/node_modules/@anthropic-ai/claude-code/cli.js:
    // it loads files beside it (vendor/ripgrep, yoga.wasm), so mount its npm
    // package root, and only a real package (see isCliPackage). Never the home
    // directory, an ancestor of it or "/". The CLI path is resolved, so $HOME is
    // compared resolved too (Silverblue's /home -> /var/home) as well as as set.
    const QString homeAsSet = QDir::homePath();
    const QString home = QFileInfo(homeAsSet).canonicalFilePath();
    QDir dir = QFileInfo(canonical).dir();
    for (int depth = 0; depth < 3 && !home.isEmpty(); ++depth) {
        const QString path = dir.absolutePath();
        if (covers(path, home) || covers(path, homeAsSet) || dir.dirName() == QStringLiteral("node_modules"))
            break;
        if (QFileInfo(dir.filePath(QStringLiteral("package.json"))).isFile()) {
            if (isCliPackage(dir))
                paths = QStringList{path};
            break;
        }
        if (!dir.cdUp())
            break;
    }

    // Its interpreter, when it lives outside the system directories (an
    // official Node.js in /opt or ~/.nvm): `#!/usr/bin/env [-S] node` or
    // `#!/path/to/node`. Only the interpreter file itself is mounted: at the
    // path the shebang finds and, when that is a symlink (nvm, or
    // /usr/local/bin/node -> /opt/node/bin/node), at its target too.
    const QStringList words = QString::fromUtf8(firstLine.mid(2)).split(QLatin1Char(' '), Qt::SkipEmptyParts);
    QString interpreter = words.value(0);
    if (QFileInfo(interpreter).fileName() == QStringLiteral("env")) {
        interpreter.clear();
        for (const QString &word : words.mid(1)) {
            if (!word.startsWith(QLatin1Char('-')) && !word.contains(QLatin1Char('='))) {
                interpreter = QStandardPaths::findExecutable(word);
                break;
            }
        }
    }
    const auto isSystem = [](const QString &path) {
        for (const char *prefix : {"/usr/", "/bin/", "/sbin/", "/lib/", "/lib64/"})
            if (path.startsWith(QLatin1String(prefix)))
                return true;
        return false;
    };
    if (!interpreter.isEmpty() && QFileInfo(interpreter).isAbsolute() && QFileInfo(interpreter).isFile()) {
        const QString target = QFileInfo(interpreter).canonicalFilePath();
        if (!isSystem(interpreter))
            paths << interpreter;
        if (target != interpreter && !isSystem(target))
            paths << target;
    }
    return paths;
}

bool WorkspaceProcess::wrap(QProcess &process, QString &program, QStringList &arguments,
                            const QStringList &runtimeFiles, QString *error) const
{
    if (!enabled())
        return true;
    auto fail = [error](const QString &message) {
        if (error)
            *error = message;
        return false;
    };
#ifdef Q_OS_LINUX
    const QString sandbox = QStandardPaths::findExecutable(QStringLiteral("bwrap"));
    if (sandbox.isEmpty() || !PluginSandbox::bwrapAvailable())
        return fail(QStringLiteral("bubblewrap is required to launch a scoped server worker"));
    const QString executable = QFileInfo(program).isAbsolute() ? program : QStandardPaths::findExecutable(program);
    const QString canonical = QFileInfo(executable).canonicalFilePath();
    if (canonical.isEmpty() || !QFileInfo(canonical).isExecutable())
        return fail(QStringLiteral("the worker CLI is unavailable"));
    if (QFileInfo(directory).canonicalFilePath() != directory ||
        QFileInfo(privateState).canonicalFilePath() != privateState ||
        !QFileInfo(directory).isDir() || !QFileInfo(privateState).isDir())
        return fail(QStringLiteral("the approved worker workspace changed or is unavailable"));

    QStringList flags{QStringLiteral("--die-with-parent"), QStringLiteral("--new-session"),
                      QStringLiteral("--unshare-user"), QStringLiteral("--unshare-pid"),
                      QStringLiteral("--unshare-ipc"), QStringLiteral("--unshare-uts"),
                      QStringLiteral("--cap-drop"), QStringLiteral("ALL"),
                      QStringLiteral("--proc"), QStringLiteral("/proc"),
                      QStringLiteral("--dev"), QStringLiteral("/dev"),
                      QStringLiteral("--tmpfs"), QStringLiteral("/tmp"),
                      QStringLiteral("--setenv"), QStringLiteral("HOME"), privateState,
                      QStringLiteral("--setenv"), QStringLiteral("TMPDIR"), QStringLiteral("/tmp")};
    auto readMount = [&flags](const QString &path) {
        const QFileInfo file(path);
        if (file.exists())
            flags << QStringLiteral("--ro-bind") << file.canonicalFilePath() << path;
    };
    for (const QString &path : {QStringLiteral("/usr"), QStringLiteral("/bin"), QStringLiteral("/sbin"),
                                QStringLiteral("/lib"), QStringLiteral("/lib64"), QStringLiteral("/etc/ssl"),
                                QStringLiteral("/etc/pki"), QStringLiteral("/etc/crypto-policies"), QStringLiteral("/etc/hosts"), QStringLiteral("/etc/resolv.conf"),
                                QStringLiteral("/etc/nsswitch.conf"), QStringLiteral("/etc/ld.so.cache"),
                                QStringLiteral("/etc/localtime"), QStringLiteral("/etc/alternatives"),
                                QStringLiteral("/etc/ca-certificates"), QStringLiteral("/etc/passwd"),
                                QStringLiteral("/etc/group")})
        readMount(path);
    // Never mount a CLI directory that would also expose the worker's own
    // state, its workspace, Cindro's data or the home directory: fall back to
    // the CLI file alone.
    const QStringList protectedPaths{directory, privateState, gitCommonDir, gitWorktreeDir,
                                     QFileInfo(dataDir()).canonicalFilePath(), QDir::homePath(),
                                     QFileInfo(QDir::homePath()).canonicalFilePath()};
    bool cliMounted = false;
    for (const QString &path : cliRuntimePaths(canonical)) {
        const QString source = QFileInfo(path).canonicalFilePath();
        bool exposes = false;
        for (const QString &kept : protectedPaths)
            exposes = exposes || covers(path, kept) || covers(source, kept);
        if (exposes)
            continue;
        readMount(path);
        cliMounted = cliMounted || covers(source, canonical);
    }
    if (!cliMounted)
        readMount(canonical);
    auto pins = std::shared_ptr<QList<int>>(new QList<int>, [](QList<int> *fds) {
        for (int fd : *fds)
            ::close(fd);
        delete fds;
    });
    auto mountDirectory = [&](const QString &path, bool writable) {
        const int fd = FileBroker::openDirectory(path);
        if (fd < 0)
            return false;
        pins->append(fd);
        flags << (writable ? QStringLiteral("--bind-fd") : QStringLiteral("--ro-bind-fd"))
              << QString::number(fd) << path;
        return true;
    };
    if (!mountDirectory(privateState, true) || !mountDirectory(directory, write))
        return fail(QStringLiteral("could not open the approved workspace directories"));
    if (!gitCommonDir.isEmpty() && (!mountDirectory(gitCommonDir, false) ||
                                   !mountDirectory(gitWorktreeDir, write)))
        return fail(QStringLiteral("could not open the approved Git worktree metadata"));
    if (!gitCommonDir.isEmpty())
        flags << QStringLiteral("--setenv") << QStringLiteral("GIT_OPTIONAL_LOCKS") << QStringLiteral("0");
    for (const QString &path : runtimeFiles) {
        if (path.isEmpty())
            continue;
        if (QFileInfo(path).isDir()) {
            if (!mountDirectory(path, false))
                return fail(QStringLiteral("could not open the worker attachment directory"));
        } else if (QFileInfo(path).isFile()) {
            readMount(path);
        }
    }
    process.setChildProcessModifier([pins] {
        // FDs remain CLOEXEC in the daemon and all other children. Only the
        // bubblewrap exec inherits these pinned workspace inodes.
        for (int fd : *pins)
            ::fcntl(fd, F_SETFD, 0);
    });
    flags << QStringLiteral("--chdir") << directory << QStringLiteral("--") << canonical;
    flags += arguments;
    arguments = flags;
    program = sandbox;
    return true;
#else
    Q_UNUSED(process)
    Q_UNUSED(program)
    Q_UNUSED(arguments)
    Q_UNUSED(runtimeFiles)
    return fail(QStringLiteral("scoped worker filesystem mounts require Linux"));
#endif
}

} // namespace jarvis
