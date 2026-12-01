#include "jarvis/SyncManager.h"
#include "jarvis/WorkspaceExcludes.h"

#include <QDir>
#include <QEventLoop>
#include <QFile>
#include <QFileInfo>
#include <QHostAddress>
#include <QJsonArray>
#include <QJsonDocument>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QRegularExpression>
#include <QSet>
#include <QTimer>
#include <QUrl>

namespace jarvis {
namespace {
bool fail(QString *error, const QString &message)
{
    if (error)
        *error = message;
    return false;
}

QString folderPath(const QString &id)
{
    return QStringLiteral("/rest/config/folders/") + id;
}
} // namespace

SyncManager::SyncManager(QString apiKey, quint16 apiPort)
    : m_apiKey(std::move(apiKey)), m_apiPort(apiPort)
{
}

QStringList SyncManager::defaultIgnores()
{
    QStringList rules{QStringLiteral("(?i)**/.*"),
                      QStringLiteral("(?i)**/Chrome/Default"), QStringLiteral("(?i)**/Chromium/Default"),
                      QStringLiteral("(?i)**/Chrome/Profile *"), QStringLiteral("(?i)**/Chromium/Profile *"),
                      QStringLiteral("(?i)**/gh/hosts.yml")};
    auto names = workspaceExcludedNames().values();
    names.sort();
    for (const QString &name : names)
        rules << QStringLiteral("(?i)**/") + name;
    for (const QString &prefix : workspaceExcludedPrefixes())
        rules << QStringLiteral("(?i)**/") + prefix + QLatin1Char('*');
    for (const QString &suffix : workspaceExcludedSuffixes())
        rules << QStringLiteral("(?i)**/*") + suffix;
    return rules;
}

QString SyncManager::conflictOriginal(const QString &copyPath)
{
    static const QRegularExpression syncthing(QStringLiteral(
        "\\A(.+)\\.sync-conflict-[0-9]{8}-[0-9]{6}-[A-Z2-7]{7}(\\.[^./]+)?\\z"));
    static const QRegularExpression native(QStringLiteral("\\A(.+?) \\(laptop(?: [1-9][0-9]*)?\\)(\\..+)?\\z"));
    const qsizetype start = copyPath.lastIndexOf(QLatin1Char('/')) + 1;
    const QString name = copyPath.mid(start);
    auto found = syncthing.match(name);
    if (!found.hasMatch())
        found = native.match(name);
    return found.hasMatch() ? copyPath.left(start) + found.captured(1) + found.captured(2) : QString();
}

bool SyncManager::validDeviceId(const QString &id)
{
    static const QRegularExpression syntax(QStringLiteral("\\A[A-Z2-7]{7}(?:-[A-Z2-7]{7}){7}\\z"));
    return syntax.match(id).hasMatch();
}

bool SyncManager::validFolderId(const QString &id)
{
    static const QRegularExpression syntax(QStringLiteral("\\A[A-Za-z0-9_-]{1,80}\\z"));
    return syntax.match(id).hasMatch();
}

QString SyncManager::tailnetEndpoint(const QString &address, quint16 port)
{
    const QHostAddress host(address);
    if (!port || !host.scopeId().isEmpty())
        return {};
    const QString prefix = QStringLiteral("tcp://");
    if (host.protocol() == QAbstractSocket::IPv4Protocol &&
        host.isInSubnet(QHostAddress(QStringLiteral("100.64.0.0")), 10))
        return prefix + host.toString() + QLatin1Char(':') + QString::number(port);
    if (host.protocol() == QAbstractSocket::IPv6Protocol &&
        host.isInSubnet(QHostAddress(QStringLiteral("fd7a:115c:a1e0::")), 48))
        return prefix + QLatin1Char('[') + host.toString() + QStringLiteral("]:") + QString::number(port);
    return {};
}

bool SyncManager::request(const QByteArray &verb, const QString &path, const QJsonObject &payload,
                          QJsonObject *output, QString *error, int *status, QJsonArray *events) const
{
    if (error)
        error->clear();
    if (m_apiKey.isEmpty() || !m_apiPort || !path.startsWith(QStringLiteral("/rest/")))
        return fail(error, QStringLiteral("Syncthing is not configured"));
    QNetworkAccessManager network;
    network.setProxy(QNetworkProxy::NoProxy);
    QNetworkRequest req(QUrl(QStringLiteral("http://127.0.0.1:%1").arg(m_apiPort) + path));
    req.setRawHeader("X-API-Key", m_apiKey.toUtf8());
    req.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
    req.setTransferTimeout(4000);
    const QByteArray json = verb == "GET" ? QByteArray() : QJsonDocument(payload).toJson(QJsonDocument::Compact);
    QNetworkReply *reply = network.sendCustomRequest(req, verb, json);
    QEventLoop loop;
    QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
    QTimer deadline;
    deadline.setSingleShot(true);
    QObject::connect(&deadline, &QTimer::timeout, reply, &QNetworkReply::abort);
    deadline.start(5000);
    if (!reply->isFinished())
        loop.exec();
    const int code = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    if (status)
        *status = code;
    if (code < 200 || code >= 300 || reply->error() != QNetworkReply::NoError)
        return fail(error, code > 0 ? QStringLiteral("Syncthing API rejected the request (%1)").arg(code)
                                    : QStringLiteral("Syncthing API is unavailable"));
    if (output || events) {
        const auto document = QJsonDocument::fromJson(reply->readAll());
        if (output && document.isObject())
            *output = document.object();
        else if (events && document.isArray())
            *events = document.array();
        else
            return fail(error, QStringLiteral("Syncthing returned an invalid response"));
    }
    return true;
}

bool SyncManager::verifyPrivateTransport(QString *error) const
{
    QJsonObject gui, options;
    if (!request("GET", QStringLiteral("/rest/config/gui"), {}, &gui, error) ||
        !request("GET", QStringLiteral("/rest/config/options"), {}, &options, error))
        return false;
    if (gui.value(QStringLiteral("address")).toString() != QStringLiteral("127.0.0.1:%1").arg(m_apiPort) ||
        gui.value(QStringLiteral("user")).toString().isEmpty() ||
        gui.value(QStringLiteral("password")).toString().isEmpty())
        return fail(error, QStringLiteral("Syncthing management requires authenticated loopback access"));
    for (const QString &flag : {QStringLiteral("globalAnnounceEnabled"), QStringLiteral("localAnnounceEnabled"),
                                QStringLiteral("relaysEnabled"), QStringLiteral("natEnabled")})
        if (options.value(flag) != QJsonValue(false))
            return fail(error, QStringLiteral("Syncthing discovery, relays, and NAT must be disabled"));
    const auto addresses = options.value(QStringLiteral("listenAddresses")).toArray();
    if (addresses.isEmpty())
        return fail(error, QStringLiteral("Syncthing has no tailnet listener"));
    for (const auto &address : addresses) {
        const QUrl endpoint(address.toString());
        const int port = endpoint.port();
        if (port < 1 || port > 65535 || tailnetEndpoint(endpoint.host(), quint16(port)) != address.toString())
            return fail(error, QStringLiteral("Syncthing listeners must be exact tailnet TCP addresses"));
    }
    return true;
}

bool SyncManager::configurePrivateTransport(const QString &bindAddress, quint16 port, QString *error) const
{
    const QString endpoint = tailnetEndpoint(bindAddress, port);
    if (endpoint.isEmpty())
        return fail(error, QStringLiteral("choose a valid tailnet address for Syncthing"));
    QJsonObject gui;
    if (!request("GET", QStringLiteral("/rest/config/gui"), {}, &gui, error))
        return false;
    if (gui.value(QStringLiteral("address")).toString() != QStringLiteral("127.0.0.1:%1").arg(m_apiPort) ||
        gui.value(QStringLiteral("user")).toString().isEmpty() ||
        gui.value(QStringLiteral("password")).toString().isEmpty())
        return fail(error, QStringLiteral("Syncthing management requires authenticated loopback access"));
    const QJsonObject options{
        {QStringLiteral("listenAddresses"), QJsonArray{endpoint}},
        {QStringLiteral("globalAnnounceEnabled"), false},
        {QStringLiteral("localAnnounceEnabled"), false},
        {QStringLiteral("relaysEnabled"), false},
        {QStringLiteral("natEnabled"), false},
        {QStringLiteral("stunServers"), QJsonArray{}},
    };
    return request("PATCH", QStringLiteral("/rest/config/options"), options, nullptr, error) &&
           verifyPrivateTransport(error);
}

bool SyncManager::configurePeer(const SyncPeer &peer, QString *error) const
{
    if (!validDeviceId(peer.deviceId))
        return fail(error, QStringLiteral("invalid Syncthing device fingerprint"));
    const QString endpoint = tailnetEndpoint(peer.tailnetAddress, peer.port);
    if (endpoint.isEmpty())
        return fail(error, QStringLiteral("Syncthing peer address must be on the tailnet"));
    const QString path = QStringLiteral("/rest/config/devices/") + peer.deviceId;
    QJsonObject document;
    int status = 0;
    if (!request("GET", path, {}, &document, error, &status) && status != 404)
        return false;
    document.insert(QStringLiteral("deviceID"), peer.deviceId);
    document.insert(QStringLiteral("name"), peer.name.trimmed().left(80));
    document.insert(QStringLiteral("addresses"), QJsonArray{endpoint});
    document.insert(QStringLiteral("introducer"), false);
    document.insert(QStringLiteral("autoAcceptFolders"), false);
    return request("PUT", path, document, nullptr, error);
}

QJsonObject SyncManager::localStatus(QString *error) const
{
    QJsonObject status;
    if (!request("GET", QStringLiteral("/rest/system/status"), {}, &status, error))
        return {};
    return {{QStringLiteral("device_id"), status.value(QStringLiteral("myID"))}};
}

QJsonObject SyncManager::folderStatus(const QString &id, QString *error) const
{
    if (!validFolderId(id)) {
        fail(error, QStringLiteral("invalid Syncthing folder ID"));
        return {};
    }
    QJsonObject status;
    request("GET", QStringLiteral("/rest/db/status?folder=") + id, {}, &status, error);
    return status;
}

QJsonObject SyncManager::folderCompletion(const QString &id, const QString &fingerprint, QString *error) const
{
    if (!validFolderId(id) || !validDeviceId(fingerprint)) {
        fail(error, QStringLiteral("invalid Syncthing folder or peer"));
        return {};
    }
    QJsonObject result;
    request("GET", QStringLiteral("/rest/db/completion?folder=") + id + QStringLiteral("&device=") + fingerprint,
            {}, &result, error);
    return result;
}

QJsonArray SyncManager::recentFileChanges() const
{
    QJsonArray result;
    request("GET", QStringLiteral("/rest/events?events=LocalChangeDetected,RemoteChangeDetected&limit=96&timeout=1"),
            {}, nullptr, nullptr, nullptr, &result);
    return result;
}

bool SyncManager::pause(const QString &id, bool paused, QString *error) const
{
    if (!validFolderId(id))
        return fail(error, QStringLiteral("invalid Syncthing folder ID"));
    int status = 0;
    if (request("PATCH", folderPath(id), {{QStringLiteral("paused"), paused}}, nullptr, error, &status))
        return true;
    if (paused && status == 404) {
        if (error)
            error->clear();
        return true;
    }
    return false;
}

bool SyncManager::configureFolder(const SyncFolder &folder, QString *error) const
{
    const QFileInfo directory(folder.absolutePath);
    if (!validFolderId(folder.id) || !directory.isDir() ||
        directory.canonicalFilePath() != folder.absolutePath || QDir(folder.absolutePath).isRoot() ||
        folder.peers.isEmpty() ||
        QFileInfo(directory.filePath() + QStringLiteral("/.stignore")).isSymLink() ||
        QFileInfo(directory.filePath() + QStringLiteral("/.stfolder")).isSymLink())
        return fail(error, QStringLiteral("invalid Syncthing workspace or empty sharing scope"));
    if (!verifyPrivateTransport(error))
        return false;
    QSet<QString> unique;
    for (const SyncPeer &peer : folder.peers) {
        if (unique.contains(peer.deviceId) || !validDeviceId(peer.deviceId) ||
            tailnetEndpoint(peer.tailnetAddress, peer.port).isEmpty())
            return fail(error, QStringLiteral("invalid or repeated Syncthing peer"));
        unique.insert(peer.deviceId);
    }
    QJsonObject current;
    int status = 0;
    if (!request("GET", folderPath(folder.id), {}, &current, error, &status) && status != 404)
        return false;
    if (status == 200 && current.value(QStringLiteral("path")).toString() != folder.absolutePath)
        return fail(error, QStringLiteral("Syncthing folder ID already maps to another path"));
    if (status == 200 && !pause(folder.id, true, error))
        return false;
    QJsonArray devices;
    for (const SyncPeer &peer : folder.peers) {
        if (!configurePeer(peer, error))
            return false;
        devices.append(QJsonObject{{QStringLiteral("deviceID"), peer.deviceId}});
    }
    current.insert(QStringLiteral("id"), folder.id);
    current.insert(QStringLiteral("label"), folder.label.trimmed().left(80));
    current.insert(QStringLiteral("path"), folder.absolutePath);
    current.insert(QStringLiteral("type"), QStringLiteral("sendreceive"));
    current.insert(QStringLiteral("maxConflicts"), -1);
    if (!folder.versionPath.isEmpty() && current.value(QStringLiteral("versioning")).toObject().value(QStringLiteral("type")).toString().isEmpty()) {
        const QFileInfo revisions(folder.versionPath);
        if (!revisions.isAbsolute() || revisions.isSymLink() || !QDir().mkpath(folder.versionPath) ||
            revisions.canonicalFilePath() != folder.versionPath ||
            !QFile::setPermissions(folder.versionPath, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner))
            return fail(error, QStringLiteral("could not create the private Syncthing versions directory"));
        current.insert(QStringLiteral("versioning"), QJsonObject{{QStringLiteral("type"), QStringLiteral("staggered")},
            {QStringLiteral("params"), QJsonObject{{QStringLiteral("maxAge"), QStringLiteral("2592000")}}},
            {QStringLiteral("cleanupIntervalS"), 3600}, {QStringLiteral("fsType"), QStringLiteral("basic")},
            {QStringLiteral("fsPath"), folder.versionPath}});
    }
    current.insert(QStringLiteral("devices"), devices);
    current.insert(QStringLiteral("paused"), true);
    if (!request("PUT", folderPath(folder.id), current, nullptr, error))
        return false;
    const QString ignoresPath = QStringLiteral("/rest/db/ignores?folder=") + folder.id;
    QJsonObject ignores;
    if (!request("GET", ignoresPath, {}, &ignores, error))
        return false;
    QStringList exclusions = defaultIgnores();
    exclusions += folder.requiredIgnores;
    exclusions.removeDuplicates();
    QJsonArray rules = QJsonArray::fromStringList(exclusions);
    for (const auto &rule : ignores.value(QStringLiteral("ignore")).toArray()) {
        if (rule.toString().trimmed().startsWith(QStringLiteral("#include")))
            return fail(error, QStringLiteral("inline ignore rules before sharing this workspace"));
        if (!rules.contains(rule))
            rules.append(rule);
    }
    if (!request("POST", ignoresPath, {{QStringLiteral("ignore"), rules}}, &ignores, error))
        return false;
    if (!ignores.value(QStringLiteral("error")).toString().isEmpty() ||
        ignores.value(QStringLiteral("ignore")).toArray() != rules ||
        ignores.value(QStringLiteral("expanded")).toArray().isEmpty())
        return fail(error, QStringLiteral("Syncthing could not activate the workspace exclusions"));
    if (QFileInfo(folder.absolutePath).canonicalFilePath() != folder.absolutePath)
        return fail(error, QStringLiteral("the approved workspace path changed during setup"));
    return pause(folder.id, false, error);
}

} // namespace jarvis
