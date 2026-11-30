#pragma once

#include <QHash>
#include <QImage>
#include <QMutex>
#include <QQuickImageProvider>

// FrameProvider — a QQuickImageProvider that hands the latest agent-desktop
// video frame to QML. The Bridge pushes JPEG bytes (decoded to a QImage) here as
// they arrive from the per-session computer-use engine's GET /video/frame
// endpoint (Wave 5 live preview of the nested agent desktop). QML renders it via
//   Image { source: "image://jarvisframe/agent?<seq>" }
// where <seq> is bumped on every new frame so the cache is bypassed.
//
// Access is guarded by a mutex because the network reply runs on the Bridge's
// thread while the QML render thread pulls frames through requestImage().
class FrameProvider : public QQuickImageProvider
{
public:
    FrameProvider()
        : QQuickImageProvider(QQuickImageProvider::Image)
    {
    }

    // Replace the current frame. Returns true if the bytes decoded to an image.
    bool setFrame(const QByteArray &jpeg)
    {
        QImage img;
        if (!img.loadFromData(jpeg))
            return false;
        QMutexLocker lock(&m_mutex);
        m_frame = std::move(img);
        m_hasFrame = true;
        return true;
    }

    void clear()
    {
        QMutexLocker lock(&m_mutex);
        m_frame = QImage();
        m_hasFrame = false;
    }

    // E18.04: named slots, one per bot ("bot/<id>"), so several bots' computers
    // stream at once. QML: Image { source: "image://jarvisframe/bot/<id>?<seq>" }.
    bool setSlotFrame(const QString &slot, const QByteArray &jpeg)
    {
        QImage img;
        if (!img.loadFromData(jpeg))
            return false;
        QMutexLocker lock(&m_mutex);
        m_slots.insert(slot, std::move(img));
        return true;
    }
    void clearSlot(const QString &slot)
    {
        QMutexLocker lock(&m_mutex);
        m_slots.remove(slot);
    }

    bool hasFrame() const
    {
        QMutexLocker lock(&m_mutex);
        return m_hasFrame;
    }

    // QQuickImageProvider — the id/query string is ignored (we only ever serve the
    // single latest frame); the ?<seq> query exists purely to defeat QML's cache.
    QImage requestImage(const QString &id, QSize *size,
                        const QSize &requestedSize) override
    {
        QMutexLocker lock(&m_mutex);
        // id is "agent" (the current session's desktop) or a slot name; strip ?seq.
        const QString slot = id.section(QLatin1Char('?'), 0, 0);
        QImage out;
        if (slot != QLatin1String("agent") && m_slots.contains(slot))
            out = m_slots.value(slot);
        else
            out = m_hasFrame ? m_frame : placeholder();
        if (size)
            *size = out.size();
        if (requestedSize.isValid() && !requestedSize.isEmpty()
            && requestedSize != out.size()) {
            out = out.scaled(requestedSize, Qt::KeepAspectRatio,
                             Qt::SmoothTransformation);
        }
        return out;
    }

private:
    static QImage placeholder()
    {
        // A small transparent tile shown before the first frame lands.
        QImage img(16, 16, QImage::Format_ARGB32);
        img.fill(Qt::transparent);
        return img;
    }

    mutable QMutex m_mutex;
    QImage m_frame;
    bool m_hasFrame = false;
    QHash<QString, QImage> m_slots;
};
