#pragma once

#include <QMap>
#include <QSet>
#include <QString>

#include <optional>

namespace jarvis {

// Admission for live graphical sessions. Suspended owners hold no active slot.
class DesktopPool {
public:
    explicit DesktopPool(int limit = 0) : m_limit(limit) {}

    void setLimit(int limit) { m_limit = limit; }
    int limit() const { return m_limit; }
    // nullopt means no eligible slot. An empty string means no eviction needed.
    std::optional<QString> evictionFor(const QString &owner, const QSet<QString> &protectedOwners) const;
    void awake(const QString &owner);
    void touch(const QString &owner);
    void suspended(const QString &owner);
    void remove(const QString &owner);

private:
    int m_limit;
    quint64 m_clock = 0;
    QMap<QString, quint64> m_awake;
};

} // namespace jarvis
