#include "jarvis/FileBroker.h"
#include "jarvis/WorkspaceExcludes.h"

#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QMap>
#include <QScopeGuard>
#include <QUuid>

#ifdef Q_OS_UNIX

#include <cerrno>
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#ifdef Q_OS_LINUX
#include <linux/fs.h>
#include <sys/syscall.h>
#endif

namespace jarvis {
namespace {
using Status = FileBroker::Status;
using Result = FileBroker::Result;

QString digest(const QByteArray &contents)
{
    return QString::fromLatin1(QCryptographicHash::hash(contents, QCryptographicHash::Sha256).toHex());
}

class Descriptor {
public:
    explicit Descriptor(int fd = -1) : m_fd(fd) {}
    ~Descriptor() { reset(-1); }
    Descriptor(const Descriptor &) = delete;
    Descriptor &operator=(const Descriptor &) = delete;
    int get() const { return m_fd; }
    int take()
    {
        const int fd = m_fd;
        m_fd = -1;
        return fd;
    }
    void reset(int fd)
    {
        if (m_fd >= 0)
            ::close(m_fd);
        m_fd = fd;
    }

private:
    int m_fd;
};

Status openFailure()
{
    if (errno == ENOENT)
        return Status::Missing;
    if (errno == ELOOP || errno == ENOTDIR)
        return Status::InvalidPath;
    return Status::IoError;
}

constexpr int directoryFlags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC;

Status descend(Descriptor &parent, const QByteArray &name, bool create)
{
    int child = ::openat(parent.get(), name.constData(), directoryFlags);
    if (child < 0 && errno == ENOENT && create) {
        if (::mkdirat(parent.get(), name.constData(), 0700) != 0 && errno != EEXIST)
            return openFailure();
        child = ::openat(parent.get(), name.constData(), directoryFlags);
    }
    if (child < 0)
        return openFailure();
    parent.reset(child);
    return Status::Ok;
}

Status openParent(const QString &root, const QString &path, bool create, Descriptor &parent, QByteArray &leaf, const QString &expectedRootIdentity = {})
{
    if (!FileBroker::validPath(path))
        return Status::InvalidPath;
    parent.reset(FileBroker::openDirectory(root, expectedRootIdentity));
    if (parent.get() < 0)
        return openFailure();
    QStringList parts = path.split(QLatin1Char('/'));
    leaf = QFile::encodeName(parts.takeLast());
    for (const QString &part : parts) {
        const auto status = descend(parent, QFile::encodeName(part), create);
        if (status != Status::Ok)
            return status;
    }
    return Status::Ok;
}

Result readAt(int parent, const QByteArray &leaf, qint64 byteLimit,
              const QByteArray &knownVersion = {}, const QString &knownHash = {}, bool metadataOnly = false)
{
    Descriptor file(::openat(parent, leaf.constData(), O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    if (file.get() < 0)
        return {openFailure()};
    struct stat statBuffer {};
    if (::fstat(file.get(), &statBuffer) != 0)
        return {Status::IoError};
    // Refuse links to another inode path and special devices/FIFOs before read.
    if (!S_ISREG(statBuffer.st_mode) || statBuffer.st_nlink != 1)
        return {Status::InvalidPath};
    if (!metadataOnly && statBuffer.st_size > byteLimit)
        return {Status::TooLarge};
#ifdef Q_OS_MACOS
    const auto modified = statBuffer.st_mtimespec;
    const auto changed = statBuffer.st_ctimespec;
#else
    const auto modified = statBuffer.st_mtim;
    const auto changed = statBuffer.st_ctim;
#endif
    Result result{Status::Ok};
    result.size = qint64(statBuffer.st_size);
    result.modifiedMs = qint64(modified.tv_sec) * 1000 + modified.tv_nsec / 1000000;
    result.permissions = statBuffer.st_mode & 0777;
    result.version = QByteArray::number(qulonglong(statBuffer.st_dev)) + ':' +
                     QByteArray::number(qulonglong(statBuffer.st_ino)) + ':' +
                     QByteArray::number(result.size) + ':' +
                     QByteArray::number(qlonglong(modified.tv_sec)) + ':' +
                     QByteArray::number(qlonglong(modified.tv_nsec)) + ':' +
                     QByteArray::number(qlonglong(changed.tv_sec)) + ':' +
                     QByteArray::number(qlonglong(changed.tv_nsec));
    if (metadataOnly)
        return result;
    if (knownVersion == result.version && !knownHash.isEmpty()) {
        result.sha256 = knownHash;
        return result;
    }
    QFile stream;
    if (!stream.open(file.get(), QIODevice::ReadOnly))
        return {Status::IoError};
    result.contents = stream.read(byteLimit + 1);
    if (stream.error() != QFileDevice::NoError)
        return {Status::IoError};
    if (result.contents.size() > byteLimit)
        return {Status::TooLarge};
    result.sha256 = digest(result.contents);
    return result;
}

Status precondition(const Result &previous, const QString *baseSha)
{
    if (previous.status != Status::Ok && previous.status != Status::Missing)
        return previous.status;
    if (baseSha && *baseSha != previous.sha256)
        return Status::Conflict;
    return Status::Ok;
}

} // namespace

FileBroker::FileBroker(QString root, qint64 byteLimit, QString expectedRootIdentity)
    : m_root(std::move(root)), m_byteLimit(byteLimit), m_expectedRootIdentity(std::move(expectedRootIdentity)) {}

bool FileBroker::validPath(const QString &path)
{
    if (path.isEmpty() || path.size() > 4096 || path.contains(QChar::Null) ||
        path.contains(QLatin1Char('\\')) || path.contains(QLatin1Char(':')))
        return false;
    for (const QString &part : path.split(QLatin1Char('/'))) {
        if (part.isEmpty() || part == QStringLiteral(".") || part == QStringLiteral(".."))
            return false;
    }
    return true;
}

int FileBroker::openDirectory(const QString &absolutePath, const QString &expectedIdentity)
{
    if (!absolutePath.startsWith(QLatin1Char('/')) ||
        QDir::cleanPath(absolutePath) != absolutePath || absolutePath == QStringLiteral("/")) {
        errno = EINVAL;
        return -1;
    }
    Descriptor directory(::open("/", directoryFlags));
    if (directory.get() < 0)
        return -1;
    for (const QString &part : absolutePath.split(QLatin1Char('/'), Qt::SkipEmptyParts)) {
        const auto status = descend(directory, QFile::encodeName(part), false);
        if (status != Status::Ok)
            return -1;
    }
    if (!expectedIdentity.isEmpty() && directoryIdentity(directory.get()) != expectedIdentity) {
        errno = EACCES;
        return -1;
    }
    return directory.take();
}

QString FileBroker::directoryIdentity(int descriptor)
{
    struct stat info {};
    if (descriptor < 0 || ::fstat(descriptor, &info) != 0 || !S_ISDIR(info.st_mode)) return {};
    return QString::number(quint64(info.st_dev)) + QLatin1Char(':') + QString::number(quint64(info.st_ino));
}

FileBroker::Listing FileBroker::list(const QString &path, const QString &query, qsizetype resultLimit) const
{
    if ((!path.isEmpty() && !validPath(path)) || resultLimit < 1 || resultLimit > 100)
        return {Status::InvalidPath};
    Descriptor directory(openDirectory(m_root, m_expectedRootIdentity));
    if (directory.get() < 0)
        return {openFailure()};
    if (!path.isEmpty()) {
        for (const QString &part : path.split(QLatin1Char('/'))) {
            const Status status = descend(directory, QFile::encodeName(part), false);
            if (status != Status::Ok)
                return {status};
        }
    }
    const int fd = directory.get();
    DIR *stream = ::fdopendir(fd);
    if (!stream)
        return {openFailure()};
    directory.take(); // fdopendir now owns the descriptor
    const auto cleanup = qScopeGuard([&] { ::closedir(stream); });
    constexpr int maxExamined = 4096;
    Listing result{Status::Ok};
    for (int i = 0; i < maxExamined; ++i) {
        errno = 0;
        const dirent *entry = ::readdir(stream);
        if (!entry)
            return errno == 0 ? result : Listing{Status::IoError};
        const QByteArray bytes(entry->d_name);
        const QString name = QFile::decodeName(bytes);
        if (QFile::encodeName(name) != bytes || !validPath(name) || !name.contains(query, Qt::CaseInsensitive))
            continue;
        const QString relative = path.isEmpty() ? name : path + QLatin1Char('/') + name;
        if (workspaceSyncExcluded(relative))
            continue;
        struct stat info {};
        if (::fstatat(fd, entry->d_name, &info, AT_SYMLINK_NOFOLLOW) != 0)
            continue;
        const bool isDirectory = S_ISDIR(info.st_mode);
        if (!isDirectory && (!S_ISREG(info.st_mode) || info.st_nlink != 1))
            continue;
        if (result.entries.size() >= resultLimit)
            break;
        result.entries.append({name, isDirectory, isDirectory ? 0 : qint64(info.st_size)});
    }
    result.truncated = true;
    return result;
}

FileBroker::Page FileBroker::listPage(const QString &directory, const QString &after, int pageSize, int scanLimit) const
{
    if ((!directory.isEmpty() && (!validPath(directory) || workspaceSyncExcluded(directory))) ||
        (!after.isEmpty() && (!validPath(after) || after.contains(QLatin1Char('/')))) ||
        pageSize < 1 || pageSize > 128 || scanLimit < 1)
        return {Status::InvalidPath};

    Descriptor parent(openDirectory(m_root, m_expectedRootIdentity));
    if (parent.get() < 0)
        return {openFailure()};
    for (const QString &part : directory.split(QLatin1Char('/'), Qt::SkipEmptyParts)) {
        const auto status = descend(parent, QFile::encodeName(part), false);
        if (status != Status::Ok)
            return {status};
    }
    DIR *entries = ::fdopendir(parent.get());
    if (!entries)
        return {Status::IoError};
    const int descriptor = parent.take();
    const auto close = qScopeGuard([entries] { ::closedir(entries); });

    QMap<QString, Entry> page;
    const QString prefix = directory.isEmpty() ? QString() : directory + QLatin1Char('/');
    bool more = false;
    int scanned = 0;
    for (;;) {
        errno = 0;
        const dirent *entry = ::readdir(entries);
        if (!entry) {
            if (errno != 0)
                return {Status::IoError};
            break;
        }
        if (++scanned > scanLimit)
            return {Status::TooLarge};
        const QByteArray raw(entry->d_name);
        const QString name = QFile::decodeName(raw);
        if (name <= after || QFile::encodeName(name) != raw || !validPath(name) ||
            workspaceSyncExcluded(prefix + name))
            continue;
        struct stat item {};
        if (::fstatat(descriptor, raw.constData(), &item, AT_SYMLINK_NOFOLLOW) != 0 ||
            (!S_ISDIR(item.st_mode) && (!S_ISREG(item.st_mode) || item.st_nlink != 1)))
            continue;
        page.insert(name, Entry{name, S_ISDIR(item.st_mode), S_ISDIR(item.st_mode) ? 0 : qint64(item.st_size)});
        if (page.size() > pageSize) {
            more = true;
            page.erase(std::prev(page.end()));
        }
    }
    return {Status::Ok, page.values(), more ? page.lastKey() : QString(), scanned};
}

FileBroker::Result FileBroker::read(const QString &path) const
{
    return inspect(path, {}, {});
}

FileBroker::Result FileBroker::metadata(const QString &path) const
{
    Descriptor parent;
    QByteArray leaf;
    const Status status = openParent(m_root, path, false, parent, leaf, m_expectedRootIdentity);
    return status == Status::Ok ? readAt(parent.get(), leaf, m_byteLimit, {}, {}, true) : Result{status};
}

FileBroker::Result FileBroker::inspect(const QString &path, const QByteArray &knownVersion, const QString &knownHash) const
{
    Descriptor parent;
    QByteArray leaf;
    const Status status = openParent(m_root, path, false, parent, leaf, m_expectedRootIdentity);
    return status == Status::Ok ? readAt(parent.get(), leaf, m_byteLimit, knownVersion, knownHash)
                                : Result{status};
}

FileBroker::Result FileBroker::write(const QString &path, const QByteArray &contents, const QString *baseSha,
                                    const Result *attributes) const
{
    if (contents.size() > m_byteLimit)
        return {Status::TooLarge};
    Descriptor parent;
    QByteArray leaf;
    Status status = openParent(m_root, path, false, parent, leaf, m_expectedRootIdentity);
    if (status == Status::Missing && (!baseSha || baseSha->isEmpty()))
        status = openParent(m_root, path, true, parent, leaf, m_expectedRootIdentity);
    if (status == Status::Missing && baseSha && !baseSha->isEmpty())
        return {Status::Conflict};
    if (status != Status::Ok)
        return {status};
    const auto previous = readAt(parent.get(), leaf, m_byteLimit);
    if (const auto verify = precondition(previous, baseSha); verify != Status::Ok)
        return {verify};

    const QByteArray temporary = ".cindro-write-" + QUuid::createUuid().toByteArray(QUuid::Id128);
    Descriptor staging(::openat(parent.get(), temporary.constData(),
                                O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600));
    if (staging.get() < 0)
        return {Status::IoError};
    const auto cleanup = qScopeGuard([&] { ::unlinkat(parent.get(), temporary.constData(), 0); });
    if ((attributes || previous.status == Status::Ok) &&
        ::fchmod(staging.get(), attributes ? attributes->permissions & 0777 : previous.permissions) != 0)
        return {Status::IoError};
    QFile stream;
    if (!stream.open(staging.get(), QIODevice::WriteOnly) ||
        stream.write(contents) != contents.size() || !stream.flush())
        return {Status::IoError};
    if (attributes && attributes->modifiedMs >= 0) {
        const timespec times[]{{0, UTIME_OMIT}, {time_t(attributes->modifiedMs / 1000),
                                                long(attributes->modifiedMs % 1000) * 1000000}};
        if (::futimens(staging.get(), times) != 0)
            return {Status::IoError};
    }
    if (::fsync(staging.get()) != 0)
        return {Status::IoError};
    if (baseSha && baseSha->isEmpty()) {
        // linkat is an atomic publish-if-absent. The temp inode is unlinked
        // by the guard before we expose success to the caller.
        if (::linkat(parent.get(), temporary.constData(), parent.get(), leaf.constData(), 0) != 0)
            return {errno == EEXIST ? Status::Conflict : Status::IoError};
    } else {
        if (const auto verify = precondition(readAt(parent.get(), leaf, m_byteLimit), baseSha);
            verify != Status::Ok)
            return {verify};
        if (::renameat(parent.get(), temporary.constData(), parent.get(), leaf.constData()) != 0)
            return {Status::IoError};
    }
    Result written{Status::Ok, {}, digest(contents)};
    written.permissions = previous.status == Status::Ok ? previous.permissions : 0600;
    return written;
}

FileBroker::Result FileBroker::remove(const QString &path, const QString *baseSha) const
{
    Descriptor parent;
    QByteArray leaf;
    const Status status = openParent(m_root, path, false, parent, leaf, m_expectedRootIdentity);
    if (status != Status::Ok)
        return {status};
    const auto previous = readAt(parent.get(), leaf, m_byteLimit);
    if (previous.status == Status::Missing)
        return {Status::Missing};
    if (const auto verify = precondition(previous, baseSha); verify != Status::Ok)
        return {verify};
#ifdef Q_OS_LINUX
    if (baseSha) {
        // Claim the actual filesystem entry before checking its contents again.
        // A sync or atomic save can replace the visible path between the first
        // hash and removal. Keep a changed entry if the old path is occupied.
        const QByteArray quarantine = ".cindro-remove-" + QUuid::createUuid().toByteArray(QUuid::Id128);
        if (::syscall(SYS_renameat2, parent.get(), leaf.constData(), parent.get(),
                      quarantine.constData(), RENAME_NOREPLACE) != 0)
            return {openFailure()};
        const auto captured = readAt(parent.get(), quarantine, m_byteLimit);
        const auto verified = precondition(captured, baseSha);
        if (verified != Status::Ok) {
            ::syscall(SYS_renameat2, parent.get(), quarantine.constData(), parent.get(),
                      leaf.constData(), RENAME_NOREPLACE);
            return {Status::Conflict};
        }
        if (::unlinkat(parent.get(), quarantine.constData(), 0) != 0) {
            ::syscall(SYS_renameat2, parent.get(), quarantine.constData(), parent.get(),
                      leaf.constData(), RENAME_NOREPLACE);
            return {Status::IoError};
        }
    } else
#endif
    if (::unlinkat(parent.get(), leaf.constData(), 0) != 0)
        return {openFailure()};
    QString folder = path.section(QLatin1Char('/'), 0, -2);
    while (!folder.isEmpty()) {
        if (openParent(m_root, folder, false, parent, leaf, m_expectedRootIdentity) != Status::Ok ||
            ::unlinkat(parent.get(), leaf.constData(), AT_REMOVEDIR) != 0)
            break;
        folder = folder.section(QLatin1Char('/'), 0, -2);
    }
    return {Status::Ok, {}, {}, true};
}

} // namespace jarvis

#endif // Q_OS_UNIX
