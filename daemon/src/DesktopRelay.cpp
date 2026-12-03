#include "DesktopRelay.h"
#include "jarvis/DesktopFrame.h"

#include <QBuffer>
#include <QDateTime>
#include <QImageReader>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QUuid>

namespace jarvis {

DesktopRelay::DesktopRelay(QObject *parent)
    : QObject(parent)
{
    m_network.setProxy(QNetworkProxy::NoProxy);
    m_timer.setInterval(50);
    connect(&m_timer, &QTimer::timeout, this, &DesktopRelay::tick);
    m_clock.start();
}

DesktopRelay::Policy DesktopRelay::limit(bool live, int width, int fps)
{
    const int maxWidth = live ? 1920 : 320;
    const int maxFps = live ? 4 : 1;
    return {width > 0 ? qBound(96, width, maxWidth) : (live ? 960 : 320),
            fps > 0 ? qBound(1, fps, maxFps) : maxFps, live};
}

QString DesktopRelay::watch(QWebSocket *client, Policy policy, std::function<AgentDesktopInfo()> resolve,
                            std::function<void()> onRemove, const QString &legacySession)
{
    if (!client || client->state() != QAbstractSocket::ConnectedState)
        return {};
    int perClient = 0;
    for (const auto &entry : std::as_const(m_watch)) {
        if (entry.client == client)
            ++perClient;
    }
    if (perClient >= 12 || m_watch.size() >= 48)
        return {};
    const QString id = QUuid::createUuid().toString(QUuid::WithoutBraces);
    m_watch.insert(id, Watch{client, legacySession, policy, 0, std::move(resolve), std::move(onRemove)});
    if (!m_timer.isActive())
        m_timer.start();
    return id;
}

bool DesktopRelay::unwatch(QWebSocket *client, const QString &id)
{
    if (!m_watch.contains(id) || m_watch.value(id).client != client)
        return false;
    remove(id);
    return true;
}

void DesktopRelay::remove(const QString &id)
{
    const auto entry = m_watch.take(id);
    if (entry.onRemove)
        entry.onRemove();
    if (m_watch.isEmpty())
        m_timer.stop();
}

void DesktopRelay::forget(QWebSocket *client)
{
    const auto active = m_watch.keys();
    for (const auto &id : active)
        if (m_watch.value(id).client == client)
            remove(id);
}

void DesktopRelay::clear()
{
    const auto active = m_watch.keys();
    for (const auto &id : active)
        remove(id);
}

void DesktopRelay::tick()
{
    struct Pending {
        AgentDesktopInfo upstream;
        QList<Viewer> viewers;
        int width = 0;
        int fps = 1;
    };
    const qint64 now = m_clock.elapsed();
    m_nextCapture.removeIf([now](const auto &entry) { return now - entry.value() > 5000; });
    QHash<QString, Pending> pending;
    const auto active = m_watch.keys();
    for (const auto &id : active) {
        auto it = m_watch.find(id);
        if (!it->client || it->client->state() != QAbstractSocket::ConnectedState) {
            remove(id);
            continue;
        }
        if (it->nextFrame > now || it->client->bytesToWrite() > DesktopFrame::MaxImage)
            continue;
        const auto source = it->resolve();
        if (!source.up || source.ownerKey.isEmpty() || source.port < 1 || source.port > 65535 || source.bearer.isEmpty()) {
            it->nextFrame = now + 1000;
            continue;
        }
        if (m_inFlight.contains(source.ownerKey) || m_nextCapture.value(source.ownerKey) > now)
            continue;

        auto &slot = pending[source.ownerKey];
        if (slot.viewers.isEmpty())
            slot.upstream = source;
        // The sessions share a compositor, but each resolves its own engine.
        // Preserve each viewer's binding separately from the capture endpoint.
        slot.viewers.append(Viewer{id, source.port, source.bearer});
        slot.width = qMax(slot.width, it->policy.width);
        slot.fps = qMax(slot.fps, it->policy.fps);
        it->nextFrame = now + 1000 / it->policy.fps;
    }
    for (const auto &slot : std::as_const(pending)) {
        m_nextCapture.insert(slot.upstream.ownerKey, now + 1000 / slot.fps);
        capture(slot.upstream, slot.viewers, slot.width);
    }
}

void DesktopRelay::capture(const AgentDesktopInfo &source, const QList<Viewer> &viewers, int width)
{
    const QString owner = source.ownerKey;
    m_inFlight.insert(owner);
    const QUrl url(QStringLiteral("http://127.0.0.1:%1/video/frame?which=agent&width=%2&quality=%3&cursor=1")
                           .arg(source.port).arg(width).arg(width > 320 ? 85 : 60));
    QNetworkRequest request(url);
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
    request.setTransferTimeout(2000);
    request.setRawHeader("Authorization", "Bearer " + source.bearer.toUtf8());
    QNetworkReply *reply = m_network.get(request);
    reply->setReadBufferSize(DesktopFrame::MaxImage + 1);
    connect(reply, &QNetworkReply::readyRead, this, [reply] {
        if (reply->bytesAvailable() > DesktopFrame::MaxImage)
            reply->abort();
    });
    connect(reply, &QNetworkReply::finished, this, [this, reply, source, owner, viewers, width] {
        m_inFlight.remove(owner);
        reply->deleteLater();
        if (reply->error() != QNetworkReply::NoError ||
            reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt() != 200)
            return;
        const QByteArray image = reply->read(DesktopFrame::MaxImage + 1);
        if (image.size() <= 4 || image.size() > DesktopFrame::MaxImage ||
            !image.startsWith(QByteArray::fromHex("ffd8")) || !image.endsWith(QByteArray::fromHex("ffd9")))
            return;
        QHash<int, QByteArray> renditions{{width, image}};
        for (const auto &viewer : viewers) {
            const auto it = m_watch.constFind(viewer.id);
            if (it == m_watch.cend() || !it->client || it->client->bytesToWrite() > DesktopFrame::MaxImage)
                continue;
            const auto current = it->resolve();
            if (!current.up || current.ownerKey != owner || current.swaysock != source.swaysock ||
                current.port != viewer.port || current.bearer != viewer.bearer)
                continue;
            const int requested = it->policy.width;
            if (!renditions.contains(requested)) {
                QBuffer input;
                input.setData(image);
                input.open(QIODevice::ReadOnly);
                QImageReader reader(&input, "jpeg");
                const QSize size = reader.size();
                if (!size.isValid() || size.width() > 8192 || size.height() > 8192 ||
                    qint64(size.width()) * size.height() > 32 * 1024 * 1024)
                    continue;
                // Never enlarge a native frame that is narrower than requested.
                if (size.width() <= requested) {
                    renditions.insert(requested, image);
                } else {
                    reader.setScaledSize(QSize(requested, qMax(1, qRound(double(size.height()) * requested / size.width()))));
                    const QImage reduced = reader.read();
                    QBuffer output(&renditions[requested]);
                    output.open(QIODevice::WriteOnly);
                    reduced.save(&output, "JPEG", requested > 320 ? 85 : 60);
                }
            }
            const QByteArray jpeg = renditions.value(requested);
            const QByteArray wire = it->legacySession.isEmpty() ? DesktopFrame{viewer.id, owner, jpeg}.encode()
                : DesktopFrame::encodeImage({{QStringLiteral("t"), QStringLiteral("mirror.frame")},
                                             {QStringLiteral("session_id"), it->legacySession},
                                             {QStringLiteral("ts"), QDateTime::currentMSecsSinceEpoch()}}, jpeg);
            if (!wire.isEmpty())
                it->client->sendBinaryMessage(wire);
        }
    });
}

} // namespace jarvis
