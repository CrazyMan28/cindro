#pragma once

#include <QString>
#include <QStringList>

class QProcess;

namespace jarvis {

// The daemon derives this from a parent's approved root or a task's lock.
// Empty means this is an ordinary CLI session, outside worker workspace policy.
struct WorkspaceProcess {
    QString directory;
    QString privateState;
    bool write = false;
    QString gitCommonDir;
    QString gitWorktreeDir;

    bool enabled() const { return !directory.isEmpty(); }
    QStringList attachments(const QStringList &images, const QString &sessionId) const;

    // Restrict the child mount namespace before it can read or write anything.
    // runtimeFiles are exact CLI config files and authorized message attachments.
    bool wrap(QProcess &process, QString &program, QStringList &arguments, const QStringList &runtimeFiles,
              QString *error) const;

    // Read-only paths the worker CLI itself needs inside the sandbox, beside
    // the system directories (/usr, /lib, a few /etc files). `canonical` is the
    // resolved CLI executable; `optRoot` is where cindro-core installs its
    // pinned runtimes (a parameter only so tests can use a temporary layout).
    static QStringList cliRuntimePaths(const QString &canonical,
                                       const QString &optRoot = QStringLiteral("/opt/cindro"));
};

} // namespace jarvis
