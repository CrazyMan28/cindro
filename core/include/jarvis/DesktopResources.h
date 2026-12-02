#pragma once

#include <QByteArray>
#include <QJsonObject>
#include <QProcess>
#include <QString>
#include <optional>

namespace jarvis {

struct DesktopBudget {
    int cpuPercent = 100;
    int memoryMiB = 2048;

    QJsonObject toJson() const;
    static std::optional<DesktopBudget> fromJson(const QJsonObject &config);
    QByteArray cpuMaxValue() const;
    QByteArray memoryMaxValue() const;
};

class DesktopResources {
public:
    ~DesktopResources();
    static bool supported();
    // Parse the actual cgroup2 superblock options for the fixed controller
    // mount, rather than accepting a similarly named mount or option.
    static bool namespaceDelegationEnabled(const QByteArray &mountInfo);
    bool create(const QString &name, const DesktopBudget &budget, QString *error);
    bool canApply(const DesktopBudget &budget, QString *error) const;
    bool setBudget(const DesktopBudget &budget, QString *error);
    bool attach(QProcess &process, QString *error) const;
    // Attach a child that already launches inside a sandbox with no cgroup mount.
    bool attachIsolated(QProcess &process, QString *error) const;
    // Confirm the kernel transition before callers release an active slot.
    // No Qt events are dispatched; a stalled transition is bounded and rolled back.
    bool freeze(bool frozen, int timeoutMs = 250) const;
    std::optional<bool> frozen() const;
    bool empty() const;
    bool terminate(int timeoutMs = 250) const;
    QJsonObject usage() const;

    bool active() const { return !m_path.isEmpty(); }

private:
    QString m_path;
    mutable qint64 m_lastUsage = -1;
    mutable qint64 m_lastSample = -1;
    mutable std::optional<double> m_cpuPercent;
};

} // namespace jarvis
