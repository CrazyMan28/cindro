#pragma once

#include <QByteArray>
#include <QList>
#include <QString>
#include <QList>

#ifdef Q_OS_UNIX
namespace jarvis {

// Opens each directory relative to its already-open parent. A symlink or
// reparse point cannot become part of the authorized path.
class FileBroker {
public:
    enum class Status { Ok, Missing, InvalidPath, TooLarge, Conflict, IoError };

    struct Result {
        Status status = Status::IoError;
        QByteArray contents;
        QString sha256;
        bool removed = false;
        qint64 size = 0;
        qint64 modifiedMs = 0;
        QByteArray version;
        uint permissions = 0;
    };

    struct Entry {
        QString name;
        bool directory = false;
        qint64 size = 0;
    };
    struct Listing {
        Status status = Status::IoError;
        QList<Entry> entries;
        bool truncated = false;
    };

    struct Page {
        Status status;
        QList<Entry> entries;
        QString next;
        int examined = 0;
    };

    explicit FileBroker(QString root, qint64 byteLimit, QString expectedRootIdentity = {});
    Listing list(const QString &path, const QString &query, qsizetype resultLimit) const;
    Result read(const QString &path) const;
    Result metadata(const QString &path) const;
    Page listPage(const QString &directory, const QString &after, int pageSize, int scanLimit = 100000) const;
    Result inspect(const QString &path, const QByteArray &knownVersion, const QString &knownHash) const;
    Result write(const QString &path, const QByteArray &contents,
                 const QString *baseSha = nullptr, const Result *attributes = nullptr) const;
    Result remove(const QString &path, const QString *baseSha = nullptr) const;

    static bool validPath(const QString &path);
    static int openDirectory(const QString &absolutePath, const QString &expectedIdentity = {}); // caller closes descriptor
    static QString directoryIdentity(int descriptor); // device + inode, read from the opened directory

private:
    QString m_root;
    qint64 m_byteLimit;
    QString m_expectedRootIdentity;
};

} // namespace jarvis
#endif
