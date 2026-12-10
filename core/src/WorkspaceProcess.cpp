#include "jarvis/WorkspaceProcess.h"

#include "jarvis/PluginSandbox.h"
#include "jarvis/DataPaths.h"
#include "jarvis/FileBroker.h"

#include <QDir>
#include <QFileInfo>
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
    // The packaged Claude guard and its pinned Node application are static
    // runtime assets. Application data and other bot workspaces are separate.
    if (canonical == QStringLiteral("/opt/cindro/bin/claude-guard")) {
        readMount(QStringLiteral("/opt/cindro/bin"));
        readMount(QStringLiteral("/opt/cindro/claude-code-2.1.112"));
        readMount(QStringLiteral("/etc/claude-code"));
    } else if (canonical.startsWith(QStringLiteral("/opt/cindro/codex/"))) {
        readMount(QStringLiteral("/opt/cindro/codex"));
        readMount(QStringLiteral("/opt/cindro/bin"));
    } else if (!canonical.startsWith(QStringLiteral("/usr/"))) {
        readMount(canonical);
    }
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
