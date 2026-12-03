#pragma once

#include <QString>
#include <functional>

class QProcess;

namespace jarvis {

class DesktopResources;

// Fixed build and test recipes. Source is captured using the same descriptor
// broker as workspace reads and mounted read-only in an offline sandbox.
class WorkspaceRecipe {
public:
    static bool available();
    // The caller validates that root is the registered, authorized workspace.
    static QString capture(const QString &root, const QString &destination, QString *error,
                           const std::function<bool(const QString &)> &mayRead = {},
                           bool skipDeniedFiles = false, const QString &expectedRootIdentity = {});
    static bool start(QProcess &process, const QString &snapshot, const QString &recipe,
                      bool test, QString *error, const DesktopResources *resources = nullptr);
};

} // namespace jarvis
