#pragma once

#include <QJsonObject>
#include <QString>
#include <functional>

namespace jarvis {

// A desktop receives an independent working copy, never a bind of a live host
// workspace. App edits publish through the existing revision-checked broker.
class DesktopWorkspace {
public:
    struct Copy {
        QString directory;
        QString digest;
        QJsonObject revisions;
        QString error;
    };
    static Copy capture(const QString &root, const QString &directory, const QString &rootId,
                        const std::function<bool(const QString &)> &mayRead = {});
    static QString revision(const QString &sha256);
};
} // namespace jarvis
