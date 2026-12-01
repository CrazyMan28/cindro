#pragma once

#include "jarvis/AgentDesktop.h"

#include <QElapsedTimer>
#include <QHash>
#include <QNetworkAccessManager>
#include <QObject>
#include <QPointer>
#include <QSet>
#include <QTimer>
#include <QWebSocket>

#include <functional>

namespace jarvis {

class DesktopRelay : public QObject {
public:
    struct Policy {
        int width = 320;
        int fps = 1;
        bool live = false;
    };

    explicit DesktopRelay(QObject *parent = nullptr);
    static Policy limit(bool live, int width, int fps);
    QString watch(QWebSocket *client, Policy policy, std::function<AgentDesktopInfo()> resolve,
                  std::function<void()> onRemove, const QString &legacySession);
    bool unwatch(QWebSocket *client, const QString &id);
    void forget(QWebSocket *client);
    void clear();

private:
    struct Watch {
        QPointer<QWebSocket> client;
        QString legacySession;
        Policy policy;
        qint64 nextFrame = 0;
        std::function<AgentDesktopInfo()> resolve;
        std::function<void()> onRemove;
    };
    struct Viewer {
        QString id;
        int port;
        QString bearer;
    };

    void tick();
    void remove(const QString &id);
    void capture(const AgentDesktopInfo &upstream, const QList<Viewer> &viewers, int width);

    QHash<QString, Watch> m_watch;
    QSet<QString> m_inFlight;
    QHash<QString, qint64> m_nextCapture;
    QNetworkAccessManager m_network;
    QTimer m_timer;
    QElapsedTimer m_clock;
};

} // namespace jarvis
