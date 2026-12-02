#pragma once

#include <QJsonArray>
#include <QJsonObject>
#include <QStringList>

namespace jarvis {

struct SyncPeer {
    QString deviceId;
    QString name;
    QString tailnetAddress;
    quint16 port = 22000;
};

struct SyncFolder {
    QString id;
    QString label;
    QString absolutePath;
    QList<SyncPeer> peers;
    QStringList requiredIgnores;
    QString versionPath;
};

// A dedicated Syncthing instance owned by Cindro. Its REST credentials stay
// in the daemon; peers never use the loopback management interface.
class SyncManager {
public:
    explicit SyncManager(QString apiKey, quint16 apiPort = 8384);
    bool configurePrivateTransport(const QString &bindAddress, quint16 port, QString *error = nullptr) const;
    bool configureFolder(const SyncFolder &folder, QString *error = nullptr) const;
    QJsonObject localStatus(QString *error = nullptr) const;
    QJsonObject folderStatus(const QString &id, QString *error = nullptr) const;
    QJsonObject folderCompletion(const QString &id, const QString &fingerprint, QString *error) const;
    QJsonArray recentFileChanges() const;
    bool pause(const QString &id, bool paused, QString *error = nullptr) const;

    static QStringList defaultIgnores();
    static QString conflictOriginal(const QString &copyPath);
    static bool validDeviceId(const QString &id);
    static bool validFolderId(const QString &id);
    static QString tailnetEndpoint(const QString &address, quint16 port);

private:
    bool request(const QByteArray &verb, const QString &path, const QJsonObject &payload,
                 QJsonObject *output, QString *error, int *status = nullptr, QJsonArray *events = nullptr) const;
    bool configurePeer(const SyncPeer &peer, QString *error) const;
    bool verifyPrivateTransport(QString *error) const;

    const QString m_apiKey;
    const quint16 m_apiPort;
};

} // namespace jarvis
