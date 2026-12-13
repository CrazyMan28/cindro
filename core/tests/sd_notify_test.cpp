// ctest: E07.02 sd_notify without libsystemd.
//
// Binds a real AF_UNIX datagram socket (filesystem path and abstract '@'
// namespace), points NOTIFY_SOCKET at it, and checks READY=1/STATUS and the
// periodic WATCHDOG=1 pings driven by the event loop arrive. Also checks the
// no-op paths: NOTIFY_SOCKET unset, WATCHDOG_PID for another process.

#include "jarvis/SdNotify.h"

#include <QCoreApplication>
#include <QElapsedTimer>
#include <QTemporaryDir>
#include <QTimer>

#include <cstdio>
#include <cstring>

#if defined(Q_OS_UNIX)
#include <cstddef>
#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#endif

using namespace jarvis;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", msg); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", msg); }
}

#if defined(Q_OS_UNIX)
int bindDgram(const QByteArray &name)
{
    const int fd = ::socket(AF_UNIX, SOCK_DGRAM | SOCK_CLOEXEC, 0);
    sockaddr_un a{};
    a.sun_family = AF_UNIX;
    std::memcpy(a.sun_path, name.constData(), size_t(name.size()));
    socklen_t len = socklen_t(offsetof(sockaddr_un, sun_path) + size_t(name.size()));
    if (name.startsWith('@'))
        a.sun_path[0] = '\0';
    else
        len += 1;
    if (::bind(fd, reinterpret_cast<sockaddr *>(&a), len) != 0) {
        ::close(fd);
        return -1;
    }
    return fd;
}

QByteArray recvOne(int fd, int timeoutMs)
{
    pollfd p{fd, POLLIN, 0};
    if (::poll(&p, 1, timeoutMs) <= 0)
        return {};
    char buf[512];
    const ssize_t n = ::recv(fd, buf, sizeof buf, 0);
    return n > 0 ? QByteArray(buf, int(n)) : QByteArray();
}
#endif
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
#if !defined(Q_OS_UNIX)
    check(!sdnotify::notify("READY=1"), "non-unix: notify is a no-op");
    return g_failures ? 1 : 0;
#else
    qunsetenv("NOTIFY_SOCKET");
    qunsetenv("WATCHDOG_USEC");
    qunsetenv("WATCHDOG_PID");
    check(!sdnotify::available() && !sdnotify::notify("READY=1"), "unset NOTIFY_SOCKET: no-op");
    check(sdnotify::watchdogIntervalMs() == 0, "no WATCHDOG_USEC: watchdog off");
    {
        SdNotifier n;
        n.ready(QStringLiteral("x")); // must not crash or start a timer
        check(n.intervalMs() == 0 && n.pingsSent() == 0, "notifier idle without systemd");
    }

    QTemporaryDir tmp;
    const QByteArray path = (tmp.path() + QStringLiteral("/notify.sock")).toLocal8Bit();
    const int fd = bindDgram(path);
    check(fd >= 0, "bound filesystem notify socket");
    qputenv("NOTIFY_SOCKET", path);
    check(sdnotify::notify("STATUS=hello"), "send to filesystem socket");
    check(recvOne(fd, 1000) == "STATUS=hello", "datagram received verbatim");

    qputenv("WATCHDOG_USEC", "400000"); // 400 ms -> ping every 200 ms
    qputenv("WATCHDOG_PID", QByteArray::number(qint64(::getpid())));
    check(sdnotify::watchdogIntervalMs() == 200, "interval is WATCHDOG_USEC/2");
    {
        SdNotifier n;
        n.ready(QStringLiteral("control WS listening"));
        const QByteArray ready = recvOne(fd, 1000);
        check(ready == "READY=1\nSTATUS=control WS listening", "READY=1 + STATUS sent");
        check(recvOne(fd, 1000) == "WATCHDOG=1", "immediate first WATCHDOG=1");
        // Let the event loop run ~1100 ms: expect >= 3 more pings.
        QTimer::singleShot(1100, &app, &QCoreApplication::quit);
        app.exec();
        int pings = 0;
        while (recvOne(fd, 50) == "WATCHDOG=1")
            ++pings;
        std::fprintf(stderr, "event-loop pings in 1100ms: %d\n", pings);
        check(pings >= 3, "WATCHDOG=1 pings keep coming from the event loop");
        n.stopping();
        check(recvOne(fd, 1000) == "STOPPING=1", "STOPPING=1 sent");
    }

    qputenv("WATCHDOG_PID", "1");
    check(sdnotify::watchdogIntervalMs() == 0, "WATCHDOG_PID of another process: watchdog off");
    ::close(fd);

    const QByteArray abstractName = QByteArray("@cindro-sdnotify-test-") + QByteArray::number(qint64(::getpid()));
    const int afd = bindDgram(abstractName);
    check(afd >= 0, "bound abstract notify socket");
    qputenv("NOTIFY_SOCKET", abstractName);
    check(sdnotify::notify("READY=1") && recvOne(afd, 1000) == "READY=1", "abstract-namespace socket works");
    ::close(afd);

    {
        // A receiver that stops reading (a busy or wedged systemd, or a test
        // harness) must never block the daemon's event loop: once its queue is
        // full, a ping is dropped instead of waiting.
        const QByteArray fullPath = (tmp.path() + QStringLiteral("/full.sock")).toLocal8Bit();
        const int ffd = bindDgram(fullPath);
        check(ffd >= 0, "bound a notify socket that is never read");
        qputenv("NOTIFY_SOCKET", fullPath);
        QElapsedTimer t;
        t.start();
        int sent = 0;
        for (int i = 0; i < 5000 && t.elapsed() < 3000; ++i)
            sent += sdnotify::notify("WATCHDOG=1") ? 1 : 0;
        std::fprintf(stderr, "unread socket: %d of 5000 sent in %lld ms\n", sent, qint64(t.elapsed()));
        check(t.elapsed() < 2000, "notify never blocks on a receiver that stops reading");
        check(sent > 0 && sent < 5000, "pings past a full queue are dropped, not queued");
        ::close(ffd);
    }

    qputenv("NOTIFY_SOCKET", "relative/path");
    check(!sdnotify::notify("READY=1"), "relative NOTIFY_SOCKET rejected");

    if (g_failures) {
        std::fprintf(stderr, "\n%d check(s) FAILED\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "\nall sd_notify checks passed\n");
    return 0;
#endif
}
