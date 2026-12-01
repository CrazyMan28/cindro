#pragma once

#include <QByteArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QtEndian>

namespace jarvis {

struct DesktopFrame {
    static constexpr int MaxImage = 2 * 1024 * 1024;
    static constexpr int MaxHeader = 4096;

    QString watchId;
    QString deskId;
    QByteArray image;

    QByteArray encode() const
    {
        if (watchId.isEmpty() || deskId.isEmpty())
            return {};
        return encodeImage({
            {QStringLiteral("t"), QStringLiteral("desktop.frame")},
            {QStringLiteral("watch_id"), watchId},
            {QStringLiteral("desk_id"), deskId}}, image);
    }

    static QByteArray encodeImage(QJsonObject fields, const QByteArray &image)
    {
        if (image.isEmpty() || image.size() > MaxImage)
            return {};
        fields.insert(QStringLiteral("len"), image.size());
        const QByteArray header = QJsonDocument(fields).toJson(QJsonDocument::Compact);
        if (header.size() > MaxHeader)
            return {};
        QByteArray frame(4, Qt::Uninitialized);
        qToBigEndian<quint32>(quint32(header.size()), frame.data());
        frame += header;
        frame += image;
        return frame;
    }

    static DesktopFrame decode(const QByteArray &payload)
    {
        if (payload.size() < 5)
            return {};
        const quint32 headerSize = qFromBigEndian<quint32>(payload.constData());
        if (headerSize == 0 || headerSize > MaxHeader || payload.size() <= 4 + qsizetype(headerSize))
            return {};
        const auto header = QJsonDocument::fromJson(payload.mid(4, headerSize)).object();
        const qsizetype imageSize = payload.size() - 4 - headerSize;
        if (header.value(QStringLiteral("t")) != QStringLiteral("desktop.frame") ||
            header.value(QStringLiteral("len")).toInteger() != imageSize || imageSize > MaxImage)
            return {};
        const auto watchId = header.value(QStringLiteral("watch_id")).toString();
        const auto deskId = header.value(QStringLiteral("desk_id")).toString();
        if (watchId.isEmpty() || deskId.isEmpty())
            return {};
        return {watchId, deskId, payload.right(imageSize)};
    }
};

} // namespace jarvis
