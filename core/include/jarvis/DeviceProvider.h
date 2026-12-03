#pragma once

#include <QByteArray>
#include <QJsonObject>
#include <QString>
#include <optional>

namespace jarvis {

// A provider runs on a separately authenticated Contract C socket. The shared
// secret is ephemeral and the transcript is authenticated by both paired keys.
class DeviceProviderChannel {
public:
    static std::optional<DeviceProviderChannel> accept(const QByteArray &clientKey,
                                                        const QByteArray &clientNonce,
                                                        const QByteArray &challenge);
    QByteArray publicKey() const { return m_publicKey; }
    QByteArray transcript() const { return m_transcript; }
    QJsonObject seal(const QJsonObject &message);
    std::optional<QJsonObject> open(const QJsonObject &message);

private:
    QByteArray m_publicKey, m_transcript, m_sendKey, m_receiveKey;
    quint64 m_sent = 0, m_received = 0;
};

// Normalize and bound advertisements before they reach the pairing store or MCP
// gateway. Dynamic health and dependencies never change the schema pin.
std::optional<QJsonObject> deviceProviderReport(const QJsonObject &report);
QString deviceProviderManifestHash(const QJsonObject &report);
QString deviceProviderToolHash(const QJsonObject &tool);

} // namespace jarvis
