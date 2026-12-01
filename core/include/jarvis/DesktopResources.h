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
    bool create(const QString &name, const DesktopBudget &budget, QString *error);
    bool canApply(const DesktopBudget &budget, QString *error) const;
    bool setBudget(const DesktopBudget &budget, QString *error);
    bool attach(QProcess &process, QString *error) const;
    // Attach a child that already launches inside a sandbox with no cgroup mount.
    bool attachIsolated(QProcess &process, QString *error) const;
    bool freeze(bool frozen) const;
    QJsonObject usage() const;

    bool active() const { return !m_path.isEmpty(); }

private:
    QString m_path;
    mutable qint64 m_lastUsage = -1;
    mutable qint64 m_lastSample = -1;
    mutable std::optional<double> m_cpuPercent;
};

} // namespace jarvis
