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
};

} // namespace jarvis
