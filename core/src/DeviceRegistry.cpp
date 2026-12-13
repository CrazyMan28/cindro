#include "jarvis/DeviceRegistry.h"
#include "jarvis/Config.h"

#include <sodium.h>

#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSaveFile>
#include <limits>

namespace jarvis {

QJsonObject DeviceRow::toJson() const
{
    // pubkey is deliberately NOT serialized to control clients.
    QJsonObject o;
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("name"), name);
    o.insert(QStringLiteral("paired_at"), pairedAt);
    o.insert(QStringLiteral("last_seen"), lastSeen);
    o.insert(QStringLiteral("kind"), kind);
    o.insert(QStringLiteral("platform"), platform);
    o.insert(QStringLiteral("role"), role);
    if (!machineId.isEmpty())
        o.insert(QStringLiteral("machine_id"), machineId);
    o.insert(QStringLiteral("caps"), caps);
    o.insert(QStringLiteral("last_heartbeat"), lastHeartbeat);
    return o;
}

namespace {
const QStringList kKinds = {QStringLiteral("phone"), QStringLiteral("laptop"), QStringLiteral("pc"),
                            QStringLiteral("vm"), QStringLiteral("server")};
const QStringList kRoles = {QStringLiteral("phone"), QStringLiteral("client"), QStringLiteral("provider")};
} // namespace

QByteArray DeviceRegistry::signWithIdentity(const QByteArray &message) const
{
    if (m_identitySk.size() != crypto_sign_SECRETKEYBYTES)
        return QByteArray();
    QByteArray sig(crypto_sign_BYTES, 0);
    crypto_sign_detached(reinterpret_cast<unsigned char *>(sig.data()), nullptr,
                         reinterpret_cast<const unsigned char *>(message.constData()),
                         static_cast<unsigned long long>(message.size()),
                         reinterpret_cast<const unsigned char *>(m_identitySk.constData()));
    return sig;
}

bool DeviceRegistry::describe(const QString &id, const QString &kind, const QString &platform,
                              const QString &role, const QString &machineId)
{
    for (DeviceRow &r : m_devices) {
        if (r.id != id)
            continue;
        bool changed = false;
        if (kKinds.contains(kind) && r.kind != kind) { r.kind = kind; changed = true; }
        // role "admin" is never self-asserted by a device (only the desktop app
        // on the server host holds the admin token).
        if (kRoles.contains(role) && r.role != role) { r.role = role; changed = true; }
        const QString plat = platform.left(24);
        if (!plat.isEmpty() && r.platform != plat) { r.platform = plat; changed = true; }
        const QString mid = machineId.left(64);
        // Bound once (first hello after pairing): a device cannot later claim
        // another machine's id to knock it offline as a "dual-boot sibling".
        if (!mid.isEmpty() && r.machineId.isEmpty()) { r.machineId = mid; changed = true; }
        if (changed)
            persist();
        return true;
    }
    return false;
}

bool DeviceRegistry::setCaps(const QString &id, const QJsonObject &caps, qint64 heartbeatMs)
{
    for (DeviceRow &r : m_devices) {
        if (r.id != id)
            continue;
        const bool capsChanged = r.caps != caps;
        r.caps = caps;
        r.lastHeartbeat = heartbeatMs;
        // Heartbeats are frequent: persist only when the capabilities change
        // (last_heartbeat is live state, served from memory).
        if (capsChanged)
            persist();
        return true;
    }
    return false;
}

bool DeviceRegistry::setProviderPhysicalId(const QString &id, const QString &physicalId)
{
    for (DeviceRow &row : m_devices) {
        if (row.id != id || row.role != QStringLiteral("provider"))
            continue;
        const auto previous = row.machineId;
        row.machineId = physicalId;
        if (persist())
            return true;
        row.machineId = previous;
        return false;
    }
    return false;
}

bool DeviceRegistry::setProviderReport(const QString &id, const QJsonObject &report, qint64 seen)
{
    for (DeviceRow &row : m_devices) {
        if (row.id != id)
            continue;
        if (row.providerReport == report && seen - row.providerSeen < 60000)
            return true;
        const auto previous = row;
        row.providerReport = report;
        row.providerSeen = seen;
        if (persist())
            return true;
        row = previous;
        return false;
    }
    return false;
}

QString DeviceRegistry::devicesFilePath()
{
    return Config::configDir() + QStringLiteral("/devices.json");
}

QString DeviceRegistry::identityFilePath()
{
    return Config::configDir() + QStringLiteral("/identity.key");
}

QString DeviceRegistry::fingerprintFor(const QByteArray &pubkey)
{
    const QByteArray hash =
        QCryptographicHash::hash(pubkey, QCryptographicHash::Sha256).toHex();
    return QString::fromLatin1(hash.left(16));
}

QString DeviceRegistry::identityPublicKeyB64() const
{
    return QString::fromLatin1(m_identityPk.toBase64());
}

QString DeviceRegistry::identityFingerprint() const
{
    if (m_identityPk.isEmpty())
        return QString();
    return fingerprintFor(m_identityPk);
}

void DeviceRegistry::load()
{
    ensureIdentity();

    m_devices.clear();
    QFile f(devicesFilePath());
    if (!f.open(QIODevice::ReadOnly))
        return; // no file yet => empty registry (not an error)

    const QByteArray raw = f.readAll();
    f.close();

    QJsonParseError perr{};
    const QJsonDocument doc = QJsonDocument::fromJson(raw, &perr);
    if (perr.error != QJsonParseError::NoError || !doc.isObject())
        return;

    const QJsonArray arr = doc.object().value(QStringLiteral("devices")).toArray();
    for (const QJsonValue &v : arr) {
        const QJsonObject o = v.toObject();
        DeviceRow r;
        r.id = o.value(QStringLiteral("id")).toString();
        r.name = o.value(QStringLiteral("name")).toString();
        const auto keyField = o.value(QStringLiteral("role")) == QStringLiteral("provider")
            ? QStringLiteral("provider_pubkey") : QStringLiteral("pubkey");
        r.pubkey = QByteArray::fromBase64(o.value(keyField).toString().toLatin1());
        r.pairedAt = qint64(o.value(QStringLiteral("paired_at")).toDouble());
        r.lastSeen = qint64(o.value(QStringLiteral("last_seen")).toDouble());
        // v2 fields; a v1 file (no "version") has phones only.
        r.kind = o.value(QStringLiteral("kind")).toString(QStringLiteral("phone"));
        if (!kKinds.contains(r.kind))
            r.kind = QStringLiteral("phone");
        r.platform = o.value(QStringLiteral("platform")).toString(
            r.kind == QStringLiteral("phone") ? QStringLiteral("android") : QString());
        r.role = o.value(QStringLiteral("role")).toString(QStringLiteral("phone"));
        if (!kRoles.contains(r.role))
            r.role = QStringLiteral("phone");
        r.machineId = o.value(QStringLiteral("machine_id")).toString();
        r.caps = o.value(QStringLiteral("caps")).toObject();
        r.providerReport = o.value(QStringLiteral("provider_report")).toObject();
        r.providerSeen = o.value(QStringLiteral("provider_seen")).toInteger();
        r.credentialRevision = qMax(qint64(0), o.value(QStringLiteral("credential_revision")).toInteger());
        if (!r.id.isEmpty() && r.pubkey.size() == crypto_sign_PUBLICKEYBYTES)
            m_devices.push_back(r);
    }
}

void DeviceRegistry::ensureIdentity()
{
    const QString path = identityFilePath();

    // Make sure ~/.config/jarvis exists.
    const QFileInfo fi(path);
    QDir dir = fi.absoluteDir();
    if (!dir.exists())
        dir.mkpath(QStringLiteral("."));

    // Reuse an existing identity (pk[32] || sk[64], base64 on a single line).
    if (QFile::exists(path)) {
        QFile f(path);
        if (f.open(QIODevice::ReadOnly)) {
            const QByteArray blob = QByteArray::fromBase64(f.readAll().trimmed());
            f.close();
            if (blob.size() == crypto_sign_PUBLICKEYBYTES + crypto_sign_SECRETKEYBYTES) {
                m_identityPk = blob.left(crypto_sign_PUBLICKEYBYTES);
                m_identitySk = blob.mid(crypto_sign_PUBLICKEYBYTES);
                return;
            }
        }
    }

    // Generate a fresh ed25519 identity keypair and persist it (0600).
    unsigned char pk[crypto_sign_PUBLICKEYBYTES];
    unsigned char sk[crypto_sign_SECRETKEYBYTES];
    crypto_sign_keypair(pk, sk);
    m_identityPk = QByteArray(reinterpret_cast<const char *>(pk), sizeof(pk));
    m_identitySk = QByteArray(reinterpret_cast<const char *>(sk), sizeof(sk));

    QByteArray blob = m_identityPk + m_identitySk;
    QSaveFile f(path);
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        f.write(blob.toBase64());
        // Commit before chmod so the file exists at `path`.
        if (f.commit())
            QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    }
    // Wipe the secret-key copy held in the temporary blob.
    sodium_memzero(blob.data(), size_t(blob.size()));
}

std::optional<DeviceRow> DeviceRegistry::get(const QString &id) const
{
    for (const DeviceRow &r : m_devices) {
        if (r.id == id)
            return r;
    }
    return std::nullopt;
}

bool DeviceRegistry::isHiddenCharacter(char32_t c)
{
    // The same set the approval cards mark as hidden (desktop/qml/ApprovalText.js,
    // Android ApprovalWords.kt): controls, format characters (zero-width, bidi,
    // tags), line/paragraph separators, and characters that draw as nothing
    // (fillers, variation selectors), plus the whole invisible-operator block
    // U+2060–206F, unassigned ones included.
    const auto category = QChar::category(c);
    if (category == QChar::Other_Control || category == QChar::Other_Format || category == QChar::Other_Surrogate ||
        category == QChar::Separator_Line || category == QChar::Separator_Paragraph)
        return true;
    return c == 0x034F || c == 0x115F || c == 0x1160 || c == 0x17B4 || c == 0x17B5 || (c >= 0x180B && c <= 0x180F) ||
        (c >= 0x2060 && c <= 0x206F) || c == 0x3164 || c == 0xFFA0 || (c >= 0xFE00 && c <= 0xFE0F) || (c >= 0xE0000 && c <= 0xE007F) ||
        (c >= 0xE0100 && c <= 0xE01EF);
}

QString DeviceRegistry::plainName(const QString &name)
{
    // Whole code points, so a hidden character outside the BMP (a tag
    // character is a surrogate pair) is removed rather than kept as two halves.
    QString out;
    out.reserve(name.size());
    for (const char32_t c : name.toUcs4()) {
        if (!isHiddenCharacter(c))
            out.append(QString::fromUcs4(&c, 1));
    }
    return out.simplified();
}

DeviceRow DeviceRegistry::pair(const QByteArray &pubkey, const QString &nameIn)
{
    const QString name = plainName(nameIn);
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const QString id = fingerprintFor(pubkey);

    // Re-pairing an existing device updates its key/name and re-stamps.
    for (DeviceRow &r : m_devices) {
        if (r.id == id) {
            r.pubkey = pubkey;
            r.machineId.clear(); // re-pairing re-binds the machine at the next hello
            if (!name.isEmpty())
                r.name = name;
            r.pairedAt = now;
            r.lastSeen = now;
            persist();
            return r;
        }
    }

    DeviceRow r;
    r.id = id;
    r.name = name.isEmpty() ? QStringLiteral("device") : name;
    r.pubkey = pubkey;
    r.pairedAt = now;
    r.lastSeen = now;
    m_devices.push_back(r);
    persist();
    return r;
}

bool DeviceRegistry::revoke(const QString &id)
{
    for (int i = 0; i < m_devices.size(); ++i) {
        if (m_devices[i].id == id) {
            const auto previous = m_devices.takeAt(i);
            if (persist())
                return true;
            m_devices.insert(i, previous);
            return false;
        }
    }
    return false;
}

bool DeviceRegistry::pairProvider(const QByteArray &pubkey, const QString &nameIn, const QString &kind, const QString &platform)
{
    const QString name = plainName(nameIn);
    const QString id = fingerprintFor(pubkey);
    if (pubkey.size() != crypto_sign_PUBLICKEYBYTES || get(id) || keyInUse(pubkey))
        return false;
    DeviceRow row;
    row.id = id;
    row.pubkey = pubkey;
    row.name = name.isEmpty() ? QStringLiteral("Capability provider") : name;
    row.kind = kKinds.contains(kind) ? kind : QStringLiteral("server");
    row.platform = platform.left(24);
    row.role = QStringLiteral("provider");
    row.pairedAt = row.lastSeen = QDateTime::currentMSecsSinceEpoch();
    m_devices.append(row);
    if (persist())
        return true;
    m_devices.removeLast();
    return false;
}

bool DeviceRegistry::keyInUse(const QByteArray &pubkey) const
{
    for (const auto &row : m_devices)
        if (row.pubkey == pubkey)
            return true;
    return false;
}

bool DeviceRegistry::rotateProviderKey(const QString &id, qint64 revision, const QByteArray &pubkey)
{
    if (pubkey.size() != crypto_sign_PUBLICKEYBYTES || revision < 0 || id.isEmpty() || keyInUse(pubkey))
        return false;
    const auto reservedId = fingerprintFor(pubkey);
    if (get(reservedId))
        return false;
    for (auto &row : m_devices) {
        if (row.id != id || row.role != QStringLiteral("provider") || row.credentialRevision != revision ||
            revision == std::numeric_limits<qint64>::max())
            continue;
        const auto previous = row;
        row.pubkey = pubkey;
        ++row.credentialRevision;
        if (persist())
            return true;
        row = previous;
        return false;
    }
    return false;
}

void DeviceRegistry::touch(const QString &id)
{
    for (DeviceRow &r : m_devices) {
        if (r.id == id) {
            r.lastSeen = QDateTime::currentMSecsSinceEpoch();
            persist();
            return;
        }
    }
}

bool DeviceRegistry::verify(const QString &deviceId, const QByteArray &message,
                            const QByteArray &signature) const
{
    auto row = get(deviceId);
    if (!row)
        return false;
    if (row->pubkey.size() != crypto_sign_PUBLICKEYBYTES)
        return false;
    if (signature.size() != crypto_sign_BYTES)
        return false;
    return crypto_sign_verify_detached(
               reinterpret_cast<const unsigned char *>(signature.constData()),
               reinterpret_cast<const unsigned char *>(message.constData()),
               static_cast<unsigned long long>(message.size()),
               reinterpret_cast<const unsigned char *>(row->pubkey.constData())) == 0;
}

bool DeviceRegistry::persist()
{
    QJsonArray arr;
    for (const DeviceRow &r : m_devices) {
        QJsonObject o;
        o.insert(QStringLiteral("id"), r.id);
        o.insert(QStringLiteral("name"), r.name);
        // Older Core releases skip rows without the legacy phone/client key.
        const auto keyField = r.role == QStringLiteral("provider") ? QStringLiteral("provider_pubkey") : QStringLiteral("pubkey");
        o.insert(keyField, QString::fromLatin1(r.pubkey.toBase64()));
        o.insert(QStringLiteral("paired_at"), r.pairedAt);
        o.insert(QStringLiteral("last_seen"), r.lastSeen);
        o.insert(QStringLiteral("kind"), r.kind);
        o.insert(QStringLiteral("platform"), r.platform);
        o.insert(QStringLiteral("role"), r.role);
        if (!r.machineId.isEmpty())
            o.insert(QStringLiteral("machine_id"), r.machineId);
        o.insert(QStringLiteral("caps"), r.caps);
        if (!r.providerReport.isEmpty()) {
            o.insert(QStringLiteral("provider_report"), r.providerReport);
            o.insert(QStringLiteral("provider_seen"), r.providerSeen);
        }
        if (r.role == QStringLiteral("provider"))
            o.insert(QStringLiteral("credential_revision"), r.credentialRevision);
        arr.append(o);
    }
    QJsonObject root;
    root.insert(QStringLiteral("version"), kSchemaVersion);
    root.insert(QStringLiteral("devices"), arr);

    const QString path = devicesFilePath();
    QDir().mkpath(QFileInfo(path).absolutePath());

    QSaveFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        m_lastError = QStringLiteral("cannot open devices.json for write: ") + f.errorString();
        return false;
    }
    const QByteArray data = QJsonDocument(root).toJson(QJsonDocument::Indented);
    if (!f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner) || f.write(data) != data.size() || !f.commit()) {
        m_lastError = QStringLiteral("cannot commit devices.json: ") + f.errorString();
        return false;
    }
    QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    return true;
}

} // namespace jarvis
