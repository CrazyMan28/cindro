#include "RemoteServer.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>
#include <QSysInfo>
#include <QUrl>

#include <sodium.h>

RemoteServer::RemoteServer(QString configDir) : m_dir(std::move(configDir)) {}

static bool writePrivate(const QString &path, const QByteArray &data)
{
    QDir().mkpath(QFileInfo(path).absolutePath());
    QSaveFile f(path);
    if (!f.open(QIODevice::WriteOnly))
        return false;
    f.write(data);
    if (!f.commit())
        return false;
    QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    return true;
}

bool RemoteServer::load()
{
    QFile f(m_dir + QStringLiteral("/remote_server.json"));
    if (!f.open(QIODevice::ReadOnly))
        return false;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    m_url = normalizeUrl(o.value(QStringLiteral("url")).toString());
    m_deviceId = o.value(QStringLiteral("device_id")).toString();
    m_fp = o.value(QStringLiteral("fp")).toString();
    m_serverName = o.value(QStringLiteral("server_name")).toString(QStringLiteral("cindro-core"));
    return configured() && ensureKey();
}

bool RemoteServer::ensureKey()
{
    if (m_sk.size() == crypto_sign_SECRETKEYBYTES)
        return true;
    if (sodium_init() < 0) {
        m_lastError = QStringLiteral("libsodium init failed");
        return false;
    }
    const QString path = m_dir + QStringLiteral("/client_identity.key");
    QByteArray seed;
    QFile f(path);
    if (f.open(QIODevice::ReadOnly))
        seed = QByteArray::fromBase64(f.readAll().trimmed());
    if (seed.size() != crypto_sign_SEEDBYTES) {
        seed.resize(crypto_sign_SEEDBYTES);
        randombytes_buf(seed.data(), size_t(seed.size()));
        if (!writePrivate(path, seed.toBase64())) {
            m_lastError = QStringLiteral("cannot write the client key");
            return false;
        }
    }
    m_pk.resize(crypto_sign_PUBLICKEYBYTES);
    m_sk.resize(crypto_sign_SECRETKEYBYTES);
    crypto_sign_seed_keypair(reinterpret_cast<unsigned char *>(m_pk.data()),
                             reinterpret_cast<unsigned char *>(m_sk.data()),
                             reinterpret_cast<const unsigned char *>(seed.constData()));
    sodium_memzero(seed.data(), size_t(seed.size()));
    return true;
}

QString RemoteServer::publicKeyB64()
{
    return ensureKey() ? QString::fromLatin1(m_pk.toBase64()) : QString();
}

QJsonObject RemoteServer::hello(const QString &pairCode)
{
    QJsonObject h;
    h.insert(QStringLiteral("hello"), true);
    h.insert(QStringLiteral("device_pubkey"), publicKeyB64());
    h.insert(QStringLiteral("name"), QSysInfo::machineHostName());
#ifdef Q_OS_WIN
    h.insert(QStringLiteral("kind"), QStringLiteral("pc"));
    h.insert(QStringLiteral("platform"), QStringLiteral("windows"));
#else
    h.insert(QStringLiteral("kind"), QStringLiteral("laptop"));
    h.insert(QStringLiteral("platform"), QSysInfo::kernelType()); // "linux"
#endif
    // E04.09: the same physical machine (dual boot) reports the same id.
    const QByteArray mid = QSysInfo::machineUniqueId();
    if (!mid.isEmpty())
        h.insert(QStringLiteral("machine_id"), QString::fromLatin1(mid.left(64)));
    if (!pairCode.isEmpty())
        h.insert(QStringLiteral("pair_code"), pairCode);
    return h;
}

QString RemoteServer::signChallengeB64(const QString &challengeB64)
{
    if (!ensureKey())
        return QString();
    const QByteArray msg = QByteArray::fromBase64(challengeB64.toLatin1());
    QByteArray sig(crypto_sign_BYTES, 0);
    crypto_sign_detached(reinterpret_cast<unsigned char *>(sig.data()), nullptr,
                         reinterpret_cast<const unsigned char *>(msg.constData()),
                         static_cast<unsigned long long>(msg.size()),
                         reinterpret_cast<const unsigned char *>(m_sk.constData()));
    return QString::fromLatin1(sig.toBase64());
}

bool RemoteServer::savePaired(const QString &url, const QString &deviceId, const QString &fp,
                              const QString &serverName)
{
    m_url = normalizeUrl(url);
    m_deviceId = deviceId;
    m_fp = fp;
    m_serverName = serverName.isEmpty() ? QStringLiteral("cindro-core") : serverName;
    QJsonObject o;
    o.insert(QStringLiteral("url"), m_url);
    o.insert(QStringLiteral("device_id"), m_deviceId);
    o.insert(QStringLiteral("fp"), m_fp);
    o.insert(QStringLiteral("server_name"), m_serverName);
    return writePrivate(m_dir + QStringLiteral("/remote_server.json"),
                        QJsonDocument(o).toJson(QJsonDocument::Indented));
}

void RemoteServer::forget()
{
    QFile::remove(m_dir + QStringLiteral("/remote_server.json"));
    m_url.clear();
    m_deviceId.clear();
    m_fp.clear();
}

QString RemoteServer::normalizeUrl(const QString &raw)
{
    QString s = raw.trimmed();
    if (s.isEmpty())
        return QString();
    if (!s.contains(QStringLiteral("://")))
        s = QStringLiteral("ws://") + s;
    QUrl u(s);
    if (!u.isValid() || u.host().isEmpty()
        || (u.scheme() != QStringLiteral("ws") && u.scheme() != QStringLiteral("wss")))
        return QString();
    if (u.port() < 0)
        u.setPort(8796);
    if (u.path().isEmpty() || u.path() == QStringLiteral("/"))
        u.setPath(QStringLiteral("/device/ws"));
    return u.toString();
}
