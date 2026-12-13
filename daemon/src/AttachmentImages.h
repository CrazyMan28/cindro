#pragma once

// Saving the images a user attaches to a chat. Both the control socket
// (desktop, web) and the device socket (phone) write them to the same place,
// attachments/<session>/ under the data dir: the folder the brains, the job
// attachment hand-off and a scoped worker's sandbox mount all expect.

#include "jarvis/DataPaths.h"

#include <QBuffer>
#include <QByteArray>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QImage>
#include <QImageReader>
#include <QRegularExpression>
#include <QString>

namespace jarvis {

// Path-safety for a CLIENT-SUPPLIED session id that becomes a directory segment
// (file.push / file.get / session.send attachments). A paired phone controls
// file.push{session_id}; without this a value like "../../../.config/systemd/user"
// escapes the data tree and writes attacker bytes anywhere the daemon can. Returns
// the id coerced to a single safe path segment ("" when unusable), so callers keep
// files under the data dir no matter what the client sent. Valid ids ("sess_<hex>")
// pass through unchanged.
inline QString safeSessionSegment(const QString &sessionId)
{
    static const QRegularExpression bad(QStringLiteral("[^A-Za-z0-9._-]"));
    QString s = sessionId;
    s.replace(bad, QStringLiteral("_"));    // kill '/', '\\', NUL, spaces, …
    if (s.contains(QStringLiteral("..")))   // no parent-dir traversal
        return QString();
    return s;
}

// The folder a session's attachments live in ("" for an unusable id).
inline QString attachmentDir(const QString &sessionId)
{
    const QString segment = safeSessionSegment(sessionId);
    return segment.isEmpty() ? QString() : dataDir() + QStringLiteral("/attachments/") + segment;
}

// Writes one attached image into the session's attachment folder and returns
// its path ("" on failure). A picture larger than models use (1568 px on the
// long edge) is scaled down and re-encoded, which also drops its EXIF data
// (location, camera); smaller ones are stored exactly as sent.
inline QString saveAttachmentImage(const QString &sessionId, QByteArray bytes, const QString &mime, int index)
{
    const QString dir = attachmentDir(sessionId);
    if (dir.isEmpty() || bytes.isEmpty() || !QDir().mkpath(dir))
        return {};
    QString ext = QStringLiteral("png");
    if (mime.contains(QStringLiteral("jpeg")) || mime.contains(QStringLiteral("jpg")))
        ext = QStringLiteral("jpg");
    else if (mime.contains(QStringLiteral("webp")))
        ext = QStringLiteral("webp");
    else if (mime.contains(QStringLiteral("gif")))
        ext = QStringLiteral("gif");
    constexpr int kMaxEdge = 1568;
    {
        QBuffer in(&bytes);
        in.open(QIODevice::ReadOnly);
        QImageReader reader(&in);
        reader.setAllocationLimit(128); // MB: a hostile "image" cannot exhaust memory
        reader.setAutoTransform(true);  // keep the photo upright once EXIF is gone
        const QSize size = reader.size();
        if (size.isValid() && qMax(size.width(), size.height()) > kMaxEdge &&
            reader.format() != QByteArrayLiteral("gif")) { // keep animations whole
            reader.setScaledSize(size.scaled(kMaxEdge, kMaxEdge, Qt::KeepAspectRatio));
            const QImage image = reader.read();
            QByteArray encoded;
            QBuffer out(&encoded);
            out.open(QIODevice::WriteOnly);
            const bool alpha = !image.isNull() && image.hasAlphaChannel();
            if (!image.isNull() && image.save(&out, alpha ? "PNG" : "JPEG", alpha ? -1 : 85)) {
                bytes = encoded;
                ext = alpha ? QStringLiteral("png") : QStringLiteral("jpg");
            }
        }
    }
    const QString path = dir + QStringLiteral("/img_%1_%2.%3")
        .arg(QDateTime::currentMSecsSinceEpoch()).arg(index).arg(ext);
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate) || f.write(bytes) != bytes.size())
        return {};
    return path;
}

} // namespace jarvis
