#pragma once

#include <QJsonObject>
#include <QList>
#include <QMap>
#include <QString>

#include <optional>

namespace jarvis {

enum class WorkspaceAccess { None, Read, Write };

struct WorkspaceRoot {
    QString id;
    QString owner;
    QString name;
    QString serverPath;
    QMap<QString, WorkspaceAccess> shares;
    QMap<QString, QString> devicePaths;
    WorkspaceAccess ownerAccess = WorkspaceAccess::Write;

    QJsonObject toJson() const;
};

// Canonical server-side records. Callers must authorize mutations before using
// these methods. Each operation persists atomically before publishing a change.
class WorkspaceRegistry {
public:
    explicit WorkspaceRegistry(QString path);

    bool open(QString *error = nullptr);
    std::optional<WorkspaceRoot> root(const QString &id) const;
    QList<WorkspaceRoot> rootsFor(const QString &botId = {}) const;
    bool canAccess(const QString &id, const QString &botId, WorkspaceAccess required) const;

    bool addRoot(WorkspaceRoot root, QString *error = nullptr);
    bool setAccess(const QString &id, const QString &botId, WorkspaceAccess access,
                   QString *error = nullptr);
    bool revokeShares(const QString &botId, QString *error = nullptr);
    bool setDevicePath(const QString &id, const QString &deviceId, const QString &path,
                       QString *error = nullptr);

    static QString accessName(WorkspaceAccess access);
    static std::optional<WorkspaceAccess> parseAccess(const QString &name);
    static bool validDevicePath(const QString &path);

private:
    bool save(const QMap<QString, WorkspaceRoot> &roots, QString *error);

    QString m_path;
    QMap<QString, WorkspaceRoot> m_roots;
    bool m_open = false;
};

} // namespace jarvis
