#include "jarvis/DeviceProvider.h"
#include "jarvis/ActionCanon.h"

#include <QCryptographicHash>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSet>
#include <QtEndian>
#include <sodium.h>
#include <limits>

namespace jarvis {
namespace {

constexpr qsizetype maxFrame = 2 * 1024 * 1024;

QByteArray frameNonce(quint64 sequence)
{
    QByteArray nonce(crypto_aead_chacha20poly1305_ietf_NPUBBYTES, '\0');
    qToBigEndian(sequence, nonce.data() + 4);
    return nonce;
}

bool identifier(const QString &value)
{
    static const QRegularExpression pattern(QStringLiteral("\\A[a-z][a-z0-9_]{0,47}\\z"));
    return pattern.match(value).hasMatch();
}

bool schema(const QJsonValue &value, int depth = 0)
{
    if (depth > 20)
        return false;
    if (value.isObject()) {
        const auto object = value.toObject();
        for (auto it = object.constBegin(); it != object.constEnd(); ++it) {
            if (it.key() == QStringLiteral("$ref") && (!it->isString() || !it->toString().startsWith(QStringLiteral("#/"))))
                return false;
            if (!schema(it.value(), depth + 1))
                return false;
        }
    } else if (value.isArray()) {
        for (const auto &item : value.toArray())
            if (!schema(item, depth + 1))
                return false;
    }
    return true;
}

QJsonObject manifestTool(QJsonObject tool)
{
    tool.remove(QStringLiteral("available"));
    return tool;
}

} // namespace

std::optional<DeviceProviderChannel> DeviceProviderChannel::accept(const QByteArray &clientKey,
                                                                   const QByteArray &clientNonce,
                                                                   const QByteArray &challenge)
{
    if (clientKey.size() != crypto_scalarmult_curve25519_BYTES || clientNonce.size() != 32 || challenge.size() != 32)
        return std::nullopt;
    DeviceProviderChannel channel;
    channel.m_publicKey.resize(crypto_kx_PUBLICKEYBYTES);
    unsigned char secret[crypto_kx_SECRETKEYBYTES];
    unsigned char shared[crypto_scalarmult_curve25519_BYTES];
    crypto_kx_keypair(reinterpret_cast<unsigned char *>(channel.m_publicKey.data()), secret);
    const int status = crypto_scalarmult_curve25519(shared, secret,
        reinterpret_cast<const unsigned char *>(clientKey.constData()));
    sodium_memzero(secret, sizeof(secret));
    if (status != 0)
        return std::nullopt;
    channel.m_transcript = clientNonce + challenge + clientKey + channel.m_publicKey;
    const auto derive = [&channel, &shared](const QByteArray &direction) {
        QCryptographicHash hash(QCryptographicHash::Sha256);
        hash.addData(direction);
        hash.addData(channel.m_transcript);
        hash.addData(QByteArrayView(reinterpret_cast<const char *>(shared), sizeof(shared)));
        return hash.result();
    };
    channel.m_sendKey = derive(QByteArrayLiteral("cindro-provider-core-to-device-v1"));
    channel.m_receiveKey = derive(QByteArrayLiteral("cindro-provider-device-to-core-v1"));
    sodium_memzero(shared, sizeof(shared));
    return channel;
}

QJsonObject DeviceProviderChannel::seal(const QJsonObject &message)
{
    const QByteArray plain = QJsonDocument(message).toJson(QJsonDocument::Compact);
    if (plain.size() > maxFrame || m_sent == std::numeric_limits<quint64>::max())
        return {};
    const auto nonce = frameNonce(++m_sent);
    QByteArray encrypted(plain.size() + crypto_aead_chacha20poly1305_ietf_ABYTES, Qt::Uninitialized);
    crypto_aead_chacha20poly1305_ietf_encrypt(reinterpret_cast<unsigned char *>(encrypted.data()), nullptr,
        reinterpret_cast<const unsigned char *>(plain.constData()), static_cast<unsigned long long>(plain.size()),
        nullptr, 0, nullptr, reinterpret_cast<const unsigned char *>(nonce.constData()),
        reinterpret_cast<const unsigned char *>(m_sendKey.constData()));
    return {{QStringLiteral("sealed"), QString::fromLatin1(encrypted.toBase64())}};
}

std::optional<QJsonObject> DeviceProviderChannel::open(const QJsonObject &message)
{
    const QString encoded = message.value(QStringLiteral("sealed")).toString();
    if (message.size() != 1 || encoded.size() > (maxFrame + 32) * 4 / 3 ||
        m_received == std::numeric_limits<quint64>::max())
        return std::nullopt;
    const auto encrypted = QByteArray::fromBase64Encoding(encoded.toLatin1(), QByteArray::AbortOnBase64DecodingErrors);
    if (!encrypted || encrypted.decoded.size() < crypto_aead_chacha20poly1305_ietf_ABYTES ||
        encrypted.decoded.size() > maxFrame + crypto_aead_chacha20poly1305_ietf_ABYTES)
        return std::nullopt;
    const auto nonce = frameNonce(m_received + 1);
    QByteArray plain(encrypted.decoded.size() - crypto_aead_chacha20poly1305_ietf_ABYTES, Qt::Uninitialized);
    if (crypto_aead_chacha20poly1305_ietf_decrypt(reinterpret_cast<unsigned char *>(plain.data()), nullptr, nullptr,
            reinterpret_cast<const unsigned char *>(encrypted.decoded.constData()),
            static_cast<unsigned long long>(encrypted.decoded.size()), nullptr, 0,
            reinterpret_cast<const unsigned char *>(nonce.constData()),
            reinterpret_cast<const unsigned char *>(m_receiveKey.constData())) != 0)
        return std::nullopt;
    ++m_received;
    const auto decoded = QJsonDocument::fromJson(plain);
    return decoded.isObject() ? std::optional{decoded.object()} : std::nullopt;
}

std::optional<QJsonObject> deviceProviderReport(const QJsonObject &report)
{
    const auto id = report.value(QStringLiteral("provider")).toString();
    const auto version = report.value(QStringLiteral("version")).toString();
    const auto environments = report.value(QStringLiteral("environments")).toArray();
    if (!identifier(id) || version.isEmpty() || version.size() > 48 || environments.isEmpty() || environments.size() > 8 ||
        QJsonDocument(report).toJson(QJsonDocument::Compact).size() > 768 * 1024)
        return std::nullopt;
    QSet<QString> environmentIds;
    QJsonArray cleanEnvironments;
    for (const auto &entry : environments) {
        const auto environment = entry.toObject();
        const auto environmentId = environment.value(QStringLiteral("id")).toString();
        const auto type = environment.value(QStringLiteral("type")).toString();
        static const QSet<QString> types{QStringLiteral("isolated"), QStringLiteral("real"), QStringLiteral("native")};
        const auto tools = environment.value(QStringLiteral("tools"));
        if (!identifier(environmentId) || environmentIds.contains(environmentId) || !types.contains(type) ||
            !tools.isArray() || tools.toArray().size() > 192)
            return std::nullopt;
        environmentIds.insert(environmentId);
        QSet<QString> toolNames;
        QJsonArray cleanTools;
        for (const auto &entry : tools.toArray()) {
            auto tool = entry.toObject();
            const auto name = tool.value(QStringLiteral("name")).toString();
            const auto input = tool.value(QStringLiteral("inputSchema"));
            const auto output = tool.value(QStringLiteral("outputSchema"));
            const auto description = tool.value(QStringLiteral("description"));
            const auto revision = tool.value(QStringLiteral("schemaVersion"));
            if (!identifier(name) || toolNames.contains(name) || !description.isString() || description.toString().size() > 4096 ||
                revision.toInt() < 1 || !tool.value(QStringLiteral("available")).isBool() ||
                input.toObject().value(QStringLiteral("type")) != QStringLiteral("object") || !schema(input) ||
                (!output.isUndefined() && (!output.isObject() || !schema(output))) ||
                QJsonDocument(tool).toJson(QJsonDocument::Compact).size() > 32 * 1024)
                return std::nullopt;
            toolNames.insert(name);
            QJsonObject clean{{QStringLiteral("name"), name}, {QStringLiteral("description"), description},
                {QStringLiteral("schemaVersion"), revision.toInt()}, {QStringLiteral("inputSchema"), input},
                {QStringLiteral("available"), tool.value(QStringLiteral("available"))}};
            if (output.isObject())
                clean.insert(QStringLiteral("outputSchema"), output);
            for (const auto &key : {QStringLiteral("dependencies"), QStringLiteral("permissions"), QStringLiteral("constraints")}) {
                const auto items = tool.value(key);
                if (items.isUndefined())
                    continue;
                if (!items.isArray() || items.toArray().size() > 24)
                    return std::nullopt;
                for (const auto &item : items.toArray())
                    if (!item.isString() || item.toString().size() > 200)
                        return std::nullopt;
                clean.insert(key, items);
            }
            cleanTools.append(clean);
        }
        const auto revision = environment.value(QStringLiteral("permission_revision")).toInteger();
        if (revision < 0)
            return std::nullopt;
        cleanEnvironments.append(QJsonObject{{QStringLiteral("id"), environmentId}, {QStringLiteral("type"), type},
                                             {QStringLiteral("permission_revision"), revision}, {QStringLiteral("tools"), cleanTools}});
    }
    return QJsonObject{{QStringLiteral("provider"), id}, {QStringLiteral("version"), version},
                       {QStringLiteral("environments"), cleanEnvironments}};
}

QString deviceProviderToolHash(const QJsonObject &tool)
{
    return ActionCanon::hash(manifestTool(tool));
}

QString deviceProviderManifestHash(const QJsonObject &report)
{
    QJsonObject environments;
    for (const auto &entry : report.value(QStringLiteral("environments")).toArray()) {
        const auto environment = entry.toObject();
        QJsonObject tools;
        for (const auto &item : environment.value(QStringLiteral("tools")).toArray()) {
            const auto tool = item.toObject();
            tools.insert(tool.value(QStringLiteral("name")).toString(), deviceProviderToolHash(tool));
        }
        environments.insert(environment.value(QStringLiteral("id")).toString(), QJsonObject{
            {QStringLiteral("type"), environment.value(QStringLiteral("type"))}, {QStringLiteral("tools"), tools}});
    }
    return ActionCanon::hash(QJsonObject{{QStringLiteral("provider"), report.value(QStringLiteral("provider"))},
                                        {QStringLiteral("environments"), environments}});
}

} // namespace jarvis
