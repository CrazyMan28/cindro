#include "jarvis/DesktopWorkspace.h"
#include "jarvis/FileBroker.h"
#include "jarvis/WorkspaceRecipe.h"

#include <QDir>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>

namespace jarvis {
QString DesktopWorkspace::revision(const QString &sha256)
{
    QStringList parts;
    for (qsizetype i = 0; i < sha256.size(); i += 16) parts << sha256.mid(i, 16);
    return parts.join(QLatin1Char('.'));
}

DesktopWorkspace::Copy DesktopWorkspace::capture(const QString &root, const QString &directory,
    const QString &rootId, const std::function<bool(const QString &)> &mayRead)
{
    Copy copy;
#ifdef Q_OS_LINUX
    copy.digest = WorkspaceRecipe::capture(root, directory, &copy.error, mayRead, true);
    if (copy.digest.isEmpty()) return copy;
    const FileBroker broker(directory, 4 * 1024 * 1024);
    QStringList pending{QString()};
    int remaining = 4096;
    while (!pending.isEmpty()) {
        const QString parent = pending.takeLast();
        QString cursor;
        do {
            const auto page = broker.listPage(parent, cursor, 128);
            if (page.status != FileBroker::Status::Ok) {
                copy.error = QStringLiteral("Could not record the private workspace baseline.");
                return copy;
            }
            for (const auto &entry : page.entries) {
                if (--remaining < 0) {
                    copy.error = QStringLiteral("The private workspace baseline exceeds its entry limit.");
                    return copy;
                }
                const QString path = parent.isEmpty() ? entry.name : parent + QLatin1Char('/') + entry.name;
                if (entry.directory) pending << path;
                else {
                    const auto file = broker.read(path);
                    if (file.status != FileBroker::Status::Ok) {
                        copy.error = QStringLiteral("A private workspace file changed during capture.");
                        return copy;
                    }
                    copy.revisions.insert(path, revision(file.sha256));
                }
            }
            cursor = page.next;
        } while (!cursor.isEmpty());
    }
    const QJsonObject guide{{QStringLiteral("root_id"), rootId},
        {QStringLiteral("mode"), QStringLiteral("private_working_copy")},
        {QStringLiteral("publish_tool"), QStringLiteral("native__workspace_write")},
        {QStringLiteral("instructions"), QStringLiteral("Application edits remain in this private computer. Publish authorized UTF-8 text edits with native__workspace_write using the baseline revision below. A changed Core revision must be reconciled; never overwrite it blindly. New files omit revision. The normal workspace broker, policy and Action Manager authorize every publication.")},
        {QStringLiteral("baseline_revisions"), copy.revisions}};
    QSaveFile metadata(QDir(directory).filePath(QStringLiteral(".cindro-workspace.json")));
    const QByteArray bytes = QJsonDocument(guide).toJson(QJsonDocument::Indented);
    if (!metadata.open(QIODevice::WriteOnly) || metadata.write(bytes) != bytes.size() || !metadata.commit()) {
        copy.error = QStringLiteral("Could not record the private workspace publication guide.");
        return copy;
    }
    copy.directory = directory;
#else
    Q_UNUSED(root)
    Q_UNUSED(directory)
    Q_UNUSED(rootId)
    Q_UNUSED(mayRead)
    copy.error = QStringLiteral("Private graphical workspace views require Linux Core.");
#endif
    return copy;
}
} // namespace jarvis
