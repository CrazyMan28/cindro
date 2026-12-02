#include "jarvis/DesktopLease.h"

#include <QUuid>
#include <limits>

namespace jarvis {
namespace {
bool validDeadline(qint64 now, qint64 ttl)
{
    return now >= 0 && ttl >= 1000 && ttl <= 15 * 60 * 1000 &&
           now <= std::numeric_limits<qint64>::max() - ttl;
}
}

DesktopLease::Result DesktopLease::acquire(const QString &desktop, const QString &holder,
    const QString &parent, qint64 now, qint64 ttlMs)
{
    if (desktop.isEmpty() || holder.isEmpty() || parent.isEmpty() || holder == parent ||
        !validDeadline(now, ttlMs))
        return {};
    if (const auto existing = m_leases.constFind(desktop); existing != m_leases.cend()) {
        if (existing->holder == holder && existing->parent != parent)
            return {};
        if (existing->holder == holder && existing->parent == parent && existing->expiresAt > now)
            return {State::Granted, *existing};
        if (existing->holder == holder)
            return {State::Queued, std::nullopt};
    }
    auto &waiting = m_waiting[desktop];
    bool present = false;
    for (const auto &entry : std::as_const(waiting)) {
        if (entry.holder == holder) {
            if (entry.parent != parent)
                return {};
            present = true;
        }
    }
    if (!present)
        waiting.append({holder, parent});
    if (m_leases.contains(desktop) || waiting.first().holder != holder)
        return {State::Queued, std::nullopt};
    waiting.removeFirst();
    if (waiting.isEmpty())
        m_waiting.remove(desktop);
    DesktopLeaseRecord record{desktop, holder, parent,
        QUuid::createUuid().toString(QUuid::Id128), now + ttlMs};
    m_leases.insert(desktop, record);
    return {State::Granted, record};
}

bool DesktopLease::renew(const QString &desktop, const QString &holder, const QString &token,
    qint64 now, qint64 ttlMs)
{
    const auto it = m_leases.find(desktop);
    if (!validDeadline(now, ttlMs) || it == m_leases.end() || it->holder != holder ||
        it->token != token || it->expiresAt <= now)
        return false;
    it->expiresAt = now + ttlMs;
    return true;
}

bool DesktopLease::release(const QString &desktop, const QString &holder, const QString &token)
{
    const auto it = m_leases.find(desktop);
    if (it == m_leases.end() || it->holder != holder || it->token != token)
        return false;
    m_leases.erase(it);
    return true;
}

void DesktopLease::cancel(const QString &holder)
{
    m_leases.removeIf([&](const auto &entry) { return entry.value().holder == holder; });
    for (auto it = m_waiting.begin(); it != m_waiting.end();) {
        auto &queue = it.value();
        queue.removeIf([&](const auto &entry) { return entry.holder == holder; });
        if (queue.isEmpty())
            it = m_waiting.erase(it);
        else
            ++it;
    }
}

std::optional<DesktopLeaseRecord> DesktopLease::lease(const QString &desktop) const
{
    const auto it = m_leases.constFind(desktop);
    return it == m_leases.cend() ? std::nullopt : std::optional<DesktopLeaseRecord>(*it);
}

QList<DesktopLeaseRecord> DesktopLease::expired(qint64 now) const
{
    QList<DesktopLeaseRecord> result;
    for (const auto &entry : m_leases)
        if (entry.expiresAt <= now)
            result.append(entry);
    return result;
}

bool DesktopLease::mayControl(const QString &desktop, const QString &holder, qint64 now) const
{
    const auto existing = lease(desktop);
    return !existing || (existing->holder == holder && existing->expiresAt > now);
}

bool DesktopLease::queued(const QString &desktop, const QString &holder) const
{
    for (const auto &entry : m_waiting.value(desktop))
        if (entry.holder == holder)
            return true;
    return false;
}

} // namespace jarvis
