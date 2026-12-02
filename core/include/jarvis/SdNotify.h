#pragma once

// SdNotify — systemd readiness + watchdog notifications without libsystemd
// (E07.02).
//
// The sd_notify protocol is one datagram on the AF_UNIX socket named by
// $NOTIFY_SOCKET ("READY=1", "WATCHDOG=1", "STATUS=...", "STOPPING=1"). A path
// starting with '@' is in the Linux abstract namespace. When NOTIFY_SOCKET is
// unset (not under systemd, tests, Windows) every call is a cheap no-op.
//
// SdNotifier pings WATCHDOG=1 from a QTimer on the thread that owns it -- i.e.
// from jarvisd's main event loop. If that loop wedges (a handler that never
// returns, a deadlock) the pings stop and systemd's WatchdogSec kills and
// restarts the daemon. The interval is half of $WATCHDOG_USEC (systemd's own
// recommendation); $WATCHDOG_PID, when set, must match our pid.

#include <QByteArray>
#include <QObject>

class QTimer;

namespace jarvis {

namespace sdnotify {
// Send one notification. Returns true when a datagram was sent; false when
// NOTIFY_SOCKET is unset/invalid or the send failed (never throws/blocks).
bool notify(const QByteArray &state);
// True when NOTIFY_SOCKET is set.
bool available();
// Watchdog ping interval in ms derived from WATCHDOG_USEC (usec/2), or 0 when
// the watchdog is not enabled for this process.
qint64 watchdogIntervalMs();
} // namespace sdnotify

class SdNotifier : public QObject {
    Q_OBJECT
public:
    explicit SdNotifier(QObject *parent = nullptr);

    // READY=1 (+ STATUS) and start the watchdog timer when WATCHDOG_USEC is set.
    void ready(const QString &status = QString());
    void status(const QString &status);
    void stopping();

    qint64 intervalMs() const { return m_intervalMs; }
    int pingsSent() const { return m_pings; }

private:
    void ping();

    QTimer *m_timer = nullptr;
    qint64 m_intervalMs = 0;
    int m_pings = 0;
};

} // namespace jarvis
