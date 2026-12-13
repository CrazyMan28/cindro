#include "jarvis/SdNotify.h"

#include <QCoreApplication>
#include <QTimer>

#include <algorithm>

#if defined(Q_OS_UNIX)
#include <cerrno>
#include <cstddef>
#include <cstring>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#endif

namespace jarvis {

namespace sdnotify {

bool available()
{
    return !qEnvironmentVariableIsEmpty("NOTIFY_SOCKET");
}

bool notify(const QByteArray &state)
{
#if defined(Q_OS_UNIX)
    const QByteArray path = qgetenv("NOTIFY_SOCKET");
    if (path.isEmpty() || state.isEmpty())
        return false;
    if (path.at(0) != '/' && path.at(0) != '@')
        return false; // vsock and other address families are not supported
    sockaddr_un addr{};
    addr.sun_family = AF_UNIX;
    if (size_t(path.size()) >= sizeof(addr.sun_path))
        return false;
    std::memcpy(addr.sun_path, path.constData(), size_t(path.size()));
    socklen_t len = socklen_t(offsetof(sockaddr_un, sun_path) + size_t(path.size()));
    if (path.at(0) == '@')
        addr.sun_path[0] = '\0'; // abstract namespace: no trailing NUL in the length
    else
        len += 1;

    const int fd = ::socket(AF_UNIX, SOCK_DGRAM | SOCK_CLOEXEC, 0);
    if (fd < 0)
        return false;
    ssize_t n;
    // Never wait: this runs on the daemon's event loop (watchdog pings). A
    // receiver that has stopped reading would otherwise freeze the whole
    // daemon once its queue fills; a dropped ping is the right outcome.
    do {
        n = ::sendto(fd, state.constData(), size_t(state.size()), MSG_NOSIGNAL | MSG_DONTWAIT,
                     reinterpret_cast<const sockaddr *>(&addr), len);
    } while (n < 0 && errno == EINTR);
    ::close(fd);
    return n == state.size();
#else
    Q_UNUSED(state);
    return false;
#endif
}

qint64 watchdogIntervalMs()
{
#if defined(Q_OS_UNIX)
    bool ok = false;
    const qint64 usec = qEnvironmentVariable("WATCHDOG_USEC").toLongLong(&ok);
    if (!ok || usec <= 0)
        return 0;
    const QString pid = qEnvironmentVariable("WATCHDOG_PID");
    if (!pid.isEmpty() && pid.toLongLong() != qint64(::getpid()))
        return 0; // the watchdog is meant for another process
    return std::max<qint64>(usec / 2 / 1000, 1);
#else
    return 0;
#endif
}

} // namespace sdnotify

SdNotifier::SdNotifier(QObject *parent)
    : QObject(parent)
{
}

void SdNotifier::ready(const QString &statusText)
{
    QByteArray msg("READY=1");
    if (!statusText.isEmpty())
        msg += "\nSTATUS=" + statusText.toUtf8();
    sdnotify::notify(msg);

    m_intervalMs = sdnotify::watchdogIntervalMs();
    if (m_intervalMs > 0 && !m_timer) {
        m_timer = new QTimer(this);
        m_timer->setTimerType(Qt::CoarseTimer);
        connect(m_timer, &QTimer::timeout, this, &SdNotifier::ping);
        m_timer->start(int(std::min<qint64>(m_intervalMs, 24LL * 3600 * 1000)));
        ping(); // first ping right away
    }
}

void SdNotifier::status(const QString &statusText)
{
    sdnotify::notify("STATUS=" + statusText.toUtf8());
}

void SdNotifier::stopping()
{
    if (m_timer)
        m_timer->stop();
    sdnotify::notify("STOPPING=1");
}

void SdNotifier::ping()
{
    if (sdnotify::notify("WATCHDOG=1"))
        ++m_pings;
}

} // namespace jarvis
