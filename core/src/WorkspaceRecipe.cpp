#include "jarvis/WorkspaceRecipe.h"

#include "jarvis/ActionCanon.h"
#include "jarvis/DesktopResources.h"
#include "jarvis/FileBroker.h"
#include "jarvis/MemoryStore.h"
#include "jarvis/PluginSandbox.h"

#include <QCryptographicHash>
#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QProcess>
#include <QStandardPaths>

#ifdef Q_OS_LINUX
#include <cerrno>
#include <climits>
#include <fcntl.h>
#include <linux/close_range.h>
#include <sys/syscall.h>
#include <unistd.h>
#include <memory>
#endif

namespace jarvis {

bool WorkspaceRecipe::available()
{
#ifdef Q_OS_LINUX
    return QFileInfo(QStringLiteral("/usr/bin/prlimit")).isExecutable() && PluginSandbox::bwrapAvailable();
#else
    return false;
#endif
}

QString WorkspaceRecipe::capture(const QString &root, const QString &destination, QString *error,
                                 const std::function<bool(const QString &)> &mayRead, bool skipDeniedFiles,
                                 const QString &expectedRootIdentity)
{
#ifdef Q_OS_LINUX
    constexpr qint64 fileLimit = 4 * 1024 * 1024;
    constexpr qint64 totalLimit = 64 * 1024 * 1024;
    constexpr int entryLimit = 4096;
    const FileBroker broker(root, fileLimit, expectedRootIdentity);
    QCryptographicHash hash(QCryptographicHash::Sha256);
    QStringList directories{QString()};
    QElapsedTimer deadline;
    deadline.start();
    int entries = 0;
    int remainingScan = 200000;
    qint64 size = 0;
    while (!directories.isEmpty()) {
        const QString directory = directories.takeLast();
        QString cursor;
        do {
            const auto page = broker.listPage(directory, cursor, 128, qMin(10000, remainingScan));
            remainingScan -= page.examined;
            if (page.status != FileBroker::Status::Ok) {
                *error = QStringLiteral("The workspace could not be enumerated safely.");
                return {};
            }
            for (const auto &entry : page.entries) {
                if (++entries > entryLimit || deadline.elapsed() >= 2500) {
                    *error = QStringLiteral("This workspace exceeds the snapshot capture limits.");
                    return {};
                }
                const QString path = directory.isEmpty() ? entry.name : directory + QLatin1Char('/') + entry.name;
                const QString copy = destination.isEmpty() ? QString() : QDir(destination).filePath(path);
                if (entry.directory && skipDeniedFiles && mayRead && !mayRead(path))
                    continue;
                if (entry.directory) {
                    if (path.count(QLatin1Char('/')) >= 24) {
                        *error = QStringLiteral("This workspace exceeds the snapshot depth limit.");
                        return {};
                    }
                    if (!copy.isEmpty() && !QDir().mkdir(copy)) {
                        *error = QStringLiteral("Could not create the private snapshot directory.");
                        return {};
                    }
                    directories.append(path);
                    hash.addData(ActionCanon::canonicalize(QJsonArray{path}).append('\n'));
                    continue;
                }
                if (mayRead && !mayRead(path)) {
                    if (skipDeniedFiles)
                        continue;
                    *error = QStringLiteral("A workspace file is outside the current read permissions.");
                    return {};
                }
                const auto file = broker.read(path);
                if (file.status != FileBroker::Status::Ok || (size += file.contents.size()) > totalLimit) {
                    *error = QStringLiteral("A workspace file could not be captured within the snapshot size limits.");
                    return {};
                }
                const QString content = QString::fromUtf8(file.contents);
                if (MemoryStore::looksLikeCredential(content)) {
                    if (skipDeniedFiles) continue;
                    *error = QStringLiteral("Credential material was found in the workspace snapshot.");
                    return {};
                }
                const bool executable = (file.permissions & 0111) != 0;
                hash.addData(ActionCanon::canonicalize(QJsonArray{path, file.sha256, executable}).append('\n'));
                if (copy.isEmpty())
                    continue;
                QFile output(copy);
                auto permissions = QFile::ReadOwner | QFile::WriteOwner;
                if (executable)
                    permissions |= QFile::ExeOwner;
                if (!output.open(QIODevice::WriteOnly | QIODevice::NewOnly) ||
                    output.write(file.contents) != file.contents.size() || !output.flush() ||
                    !output.setPermissions(permissions)) {
                    *error = QStringLiteral("Could not write the private workspace snapshot.");
                    return {};
                }
            }
            cursor = page.next;
        } while (!cursor.isEmpty());
    }
    return QString::fromLatin1(hash.result().toHex());
#else
    Q_UNUSED(root)
    Q_UNUSED(destination)
    Q_UNUSED(mayRead)
    Q_UNUSED(skipDeniedFiles)
    Q_UNUSED(expectedRootIdentity)
    *error = QStringLiteral("Workspace recipes require Linux sandbox support.");
    return {};
#endif
}

bool WorkspaceRecipe::start(QProcess &process, const QString &snapshot, const QString &recipe,
                            bool test, QString *error, const DesktopResources *resources)
{
#ifdef Q_OS_LINUX
    const auto testBuild = [&](const QString &program) {
        return QFileInfo(QStringLiteral("/usr/bin/") + program).isExecutable();
    };
    QString script;
    if (recipe == QStringLiteral("make")) {
        if (!testBuild(QStringLiteral("make"))) {
            *error = QStringLiteral("Make is unavailable in the build sandbox.");
            return false;
        }
        script = QStringLiteral("mkdir /tmp/project && cp -a /source/. /tmp/project/ && cd /tmp/project && "
                                "make --no-print-directory -j2");
        if (test)
            script += QStringLiteral(" && make --no-print-directory -j2 test");
    } else if (recipe == QStringLiteral("cmake")) {
        if (!testBuild(QStringLiteral("cmake")) || (test && !testBuild(QStringLiteral("ctest")))) {
            *error = QStringLiteral("CMake or CTest is unavailable in the build sandbox.");
            return false;
        }
        script = QStringLiteral("cmake -S /source -B /tmp/build && cmake --build /tmp/build --parallel 2");
        if (test)
            script += QStringLiteral(" && ctest --test-dir /tmp/build --output-on-failure --no-tests=error");
    } else {
        *error = QStringLiteral("Select a Make or CMake recipe.");
        return false;
    }
    const int fd = FileBroker::openDirectory(snapshot);
    if (fd < 0) {
        *error = QStringLiteral("The private snapshot is unavailable.");
        return false;
    }
    const auto pin = std::shared_ptr<int>(new int(fd), [](int *file) { ::close(*file); delete file; });
    process.setChildProcessModifier([pin, &process] {
        if (::syscall(SYS_close_range, 3U, UINT_MAX, CLOSE_RANGE_CLOEXEC) != 0 ||
            ::fcntl(*pin, F_SETFD, 0) != 0)
            process.failChildProcessModifier("isolate build descriptors", errno);
    });
    if (resources && !resources->attachIsolated(process, error))
        return false;

    QStringList args{QStringLiteral("--die-with-parent"), QStringLiteral("--new-session"),
        QStringLiteral("--unshare-all"), QStringLiteral("--unshare-user"), QStringLiteral("--disable-userns"),
        QStringLiteral("--cap-drop"), QStringLiteral("ALL"), QStringLiteral("--clearenv"),
        QStringLiteral("--setenv"), QStringLiteral("PATH"), QStringLiteral("/usr/bin:/bin"),
        QStringLiteral("--setenv"), QStringLiteral("HOME"), QStringLiteral("/tmp"),
        QStringLiteral("--setenv"), QStringLiteral("LC_ALL"), QStringLiteral("C"),
        QStringLiteral("--proc"), QStringLiteral("/proc"), QStringLiteral("--dev"), QStringLiteral("/dev"),
        QStringLiteral("--size"), QStringLiteral("268435456"), QStringLiteral("--tmpfs"), QStringLiteral("/tmp"),
        QStringLiteral("--ro-bind-fd"), QString::number(fd), QStringLiteral("/source")};
    for (const auto &path : {QStringLiteral("/usr/bin"), QStringLiteral("/usr/lib"), QStringLiteral("/usr/lib64"),
                             QStringLiteral("/usr/libexec"), QStringLiteral("/usr/include"),
                             QStringLiteral("/usr/share"), QStringLiteral("/bin"),
                             QStringLiteral("/lib"), QStringLiteral("/lib64"), QStringLiteral("/etc/ld.so.cache"),
                             QStringLiteral("/etc/alternatives")}) {
        if (QFileInfo::exists(path))
            args << QStringLiteral("--ro-bind") << QFileInfo(path).canonicalFilePath() << path;
    }
    args << QStringLiteral("--remount-ro") << QStringLiteral("/dev")
         << QStringLiteral("--remount-ro") << QStringLiteral("/")
         << QStringLiteral("--chdir") << QStringLiteral("/source") << QStringLiteral("--")
         << QStringLiteral("/usr/bin/prlimit") << QStringLiteral("--cpu=90")
         << (resources ? QStringLiteral("--as=1610612736") : QStringLiteral("--as=402653184"))
         << QStringLiteral("--fsize=67108864") << QStringLiteral("--nproc=128") << QStringLiteral("--nofile=256")
         << QStringLiteral("--memlock=0") << QStringLiteral("--core=0")
         << QStringLiteral("--") << QStringLiteral("/bin/sh") << QStringLiteral("-c") << script;
    const QString bwrap = QStandardPaths::findExecutable(QStringLiteral("bwrap"));
    if (bwrap.isEmpty() || !available()) {
        *error = QStringLiteral("The offline build sandbox is unavailable.");
        return false;
    }
    QProcessEnvironment setupEnvironment;
    setupEnvironment.insert(QStringLiteral("PATH"), QStringLiteral("/usr/bin:/bin"));
    process.setProcessEnvironment(setupEnvironment);
    process.setInputChannelMode(QProcess::ManagedInputChannel);
    process.start(bwrap, args, QIODevice::ReadOnly);
    return true;
#else
    Q_UNUSED(process)
    Q_UNUSED(snapshot)
    Q_UNUSED(recipe)
    Q_UNUSED(test)
    Q_UNUSED(resources)
    *error = QStringLiteral("Workspace recipes require Linux sandbox support.");
    return false;
#endif
}

} // namespace jarvis
