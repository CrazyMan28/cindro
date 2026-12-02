#include "jarvis/DesktopPool.h"

#include <limits>

namespace jarvis {

std::optional<QString> DesktopPool::evictionFor(const QString &owner, const QSet<QString> &protectedOwners) const
{
    if (m_limit <= 0 || m_awake.size() < m_limit || m_awake.contains(owner))
        return QString();

    std::optional<QString> oldest;
    auto oldestUse = std::numeric_limits<quint64>::max();
    for (auto it = m_awake.cbegin(); it != m_awake.cend(); ++it) {
        if (it.value() < oldestUse && !protectedOwners.contains(it.key())) {
            oldest = it.key();
            oldestUse = it.value();
        }
    }
    return oldest;
}

void DesktopPool::awake(const QString &owner)
{
    m_awake.insert(owner, ++m_clock);
}

void DesktopPool::touch(const QString &owner)
{
    if (const auto it = m_awake.find(owner); it != m_awake.end())
        it.value() = ++m_clock;
}

void DesktopPool::suspended(const QString &owner)
{
    remove(owner);
}

void DesktopPool::remove(const QString &owner)
{
    m_awake.remove(owner);
}

} // namespace jarvis
