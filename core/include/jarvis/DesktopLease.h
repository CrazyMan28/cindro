#pragma once

#include <QHash>
#include <QList>
#include <QString>
#include <optional>

namespace jarvis {

struct DesktopLeaseRecord {
    QString desktop;
    QString holder;
    QString parent;
    QString token;
    qint64 expiresAt = 0;
};

// Exclusive worker input ownership. Expiry revokes permission immediately but
// never hands a running desktop to another worker: Core must stop the previous
// engine and acknowledge release before the next queued holder is admitted.
class DesktopLease {
public:
    enum class State { Granted, Queued, Invalid };
    struct Result {
        State state = State::Invalid;
        std::optional<DesktopLeaseRecord> lease;
    };

    Result acquire(const QString &desktop, const QString &holder, const QString &parent,
                   qint64 now, qint64 ttlMs);
    bool renew(const QString &desktop, const QString &holder, const QString &token,
               qint64 now, qint64 ttlMs);
    bool release(const QString &desktop, const QString &holder, const QString &token);
    // Administrative cleanup must stop execution before calling this method.
    void cancel(const QString &holder);
    std::optional<DesktopLeaseRecord> lease(const QString &desktop) const;
    QList<DesktopLeaseRecord> expired(qint64 now) const;
    bool mayControl(const QString &desktop, const QString &holder, qint64 now) const;
    bool queued(const QString &desktop, const QString &holder) const;

private:
    struct Waiting { QString holder; QString parent; };
    QHash<QString, DesktopLeaseRecord> m_leases;
    QHash<QString, QList<Waiting>> m_waiting;
};

} // namespace jarvis
