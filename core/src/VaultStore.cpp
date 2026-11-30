#include "jarvis/VaultStore.h"

#include "jarvis/Redactor.h"
#include "jarvis/SecretCipher.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QRandomGenerator>
#include <QUrl>

#include <sodium.h>

namespace jarvis {

namespace {
bool writePrivate(const QString &path, const QByteArray &data)
{
    QDir().mkpath(QFileInfo(path).absolutePath());
    const QString tmp = path + QStringLiteral(".tmp");
    QFile::remove(tmp);
    QFile f(tmp);
    if (!f.open(QIODevice::WriteOnly | QIODevice::NewOnly, QFileDevice::ReadOwner | QFileDevice::WriteOwner))
        return false;
    f.write(data);
    f.close();
    QFile::remove(path);
    return QFile::rename(tmp, path);
}
QByteArray readAll(const QString &path)
{
    QFile f(path);
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}
// The vault key at rest: wrapped by the OS keyring (SecretCipher) when one
// answers; otherwise (headless server, no Secret Service) the same fallback
// secrets.json uses — the raw key in a 0600 file. ADR 0004 documents both and
// the recovery blob that covers a lost keyring.
QByteArray wrapKey(const QByteArray &key)
{
    const QByteArray p = SecretCipher::available() ? SecretCipher::protect(key) : QByteArray();
    return p.isEmpty() ? QByteArrayLiteral("raw:") + key.toBase64() : p;
}
QByteArray unwrapKey(const QByteArray &stored, bool *ok)
{
    if (stored.startsWith("raw:")) {
        const QByteArray k = QByteArray::fromBase64(stored.mid(4));
        *ok = k.size() == crypto_secretbox_KEYBYTES;
        return k;
    }
    return SecretCipher::unprotect(stored, ok);
}
QString rid(const char *prefix)
{
    QByteArray b(9, Qt::Uninitialized);
    randombytes_buf(b.data(), size_t(b.size()));
    return QString::fromLatin1(prefix) + QString::fromLatin1(b.toHex());
}
} // namespace

QJsonObject VaultEntry::toMeta() const
{
    return QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("origin"), origin},
                       {QStringLiteral("username"), username}, {QStringLiteral("profile_id"), profileId},
                       {QStringLiteral("domain"), domain}, {QStringLiteral("mode"), mode},
                       {QStringLiteral("source"), source}, {QStringLiteral("external_id"), externalId},
                       {QStringLiteral("created"), double(created)}, {QStringLiteral("last_used"), double(lastUsed)}};
}

static VaultEntry entryFrom(const QJsonObject &o)
{
    VaultEntry e;
    e.id = o.value(QStringLiteral("id")).toString();
    e.origin = o.value(QStringLiteral("origin")).toString();
    e.username = o.value(QStringLiteral("username")).toString();
    e.profileId = o.value(QStringLiteral("profile_id")).toString();
    e.domain = o.value(QStringLiteral("domain")).toString(QStringLiteral("personal"));
    e.mode = o.value(QStringLiteral("mode")).toString(QStringLiteral("ask"));
    e.source = o.value(QStringLiteral("source")).toString(QStringLiteral("local"));
    e.externalId = o.value(QStringLiteral("external_id")).toString();
    e.created = qint64(o.value(QStringLiteral("created")).toDouble());
    e.lastUsed = qint64(o.value(QStringLiteral("last_used")).toDouble());
    return e;
}

VaultStore::VaultStore(QString dir) : m_dir(std::move(dir)) {}

void VaultStore::setDir(const QString &dir)
{
    m_dir = dir;
    m_key.clear();
}

bool VaultStore::open(QString *err)
{
    if (sodium_init() < 0 || m_dir.isEmpty()) {
        if (err)
            *err = QStringLiteral("vault unavailable");
        return false;
    }
    const QString keyPath = m_dir + QStringLiteral("/vault.key");
    const QByteArray stored = readAll(keyPath);
    if (!stored.isEmpty()) {
        bool ok = false;
        const QByteArray key = unwrapKey(stored, &ok);
        if (!ok || key.size() != crypto_secretbox_KEYBYTES) {
            if (err)
                *err = QStringLiteral("cannot unlock the vault key (use the recovery blob)");
            return false;
        }
        m_key = key;
    } else {
        m_key.resize(crypto_secretbox_KEYBYTES);
        randombytes_buf(m_key.data(), size_t(m_key.size()));
        if (!writePrivate(keyPath, wrapKey(m_key))) {
            if (err)
                *err = QStringLiteral("cannot write the vault key");
            m_key.clear();
            return false;
        }
    }
    m_doc = QJsonDocument::fromJson(readAll(m_dir + QStringLiteral("/vault.json"))).object();
    return true;
}

bool VaultStore::save() const
{
    return writePrivate(m_dir + QStringLiteral("/vault.json"), QJsonDocument(m_doc).toJson(QJsonDocument::Indented));
}

QString VaultStore::normalizeOrigin(const QString &url)
{
    const QUrl u(url.contains(QStringLiteral("://")) ? url : QStringLiteral("https://") + url);
    if (!u.isValid() || u.host().isEmpty() || (u.scheme() != QStringLiteral("https") && u.scheme() != QStringLiteral("http")))
        return {};
    QString o = u.scheme() + QStringLiteral("://") + u.host().toLower();
    if (u.port() > 0 && !((u.scheme() == QStringLiteral("https") && u.port() == 443) || (u.scheme() == QStringLiteral("http") && u.port() == 80)))
        o += QLatin1Char(':') + QString::number(u.port());
    return o;
}

QString VaultStore::add(const VaultEntry &metaIn, const QString &password, QString *err)
{
    if (!isOpen()) {
        if (err)
            *err = QStringLiteral("vault is locked");
        return {};
    }
    VaultEntry meta = metaIn;
    meta.origin = normalizeOrigin(meta.origin);
    if (meta.origin.isEmpty() || password.isEmpty() || (meta.mode != QStringLiteral("auto") && meta.mode != QStringLiteral("ask"))) {
        if (err)
            *err = QStringLiteral("origin (http/https), password and mode auto|ask are required");
        return {};
    }
    meta.id = meta.id.isEmpty() ? rid("V-") : meta.id;
    meta.created = meta.created ? meta.created : QDateTime::currentMSecsSinceEpoch();
    if (!update(meta.id, meta, password))
        return {};
    Redactor::registerSecret(password);
    return meta.id;
}

bool VaultStore::update(const QString &id, const VaultEntry &meta, const QString &password)
{
    if (!isOpen())
        return false;
    QJsonObject entries = m_doc.value(QStringLiteral("entries")).toObject();
    QJsonObject o = meta.toMeta();
    o.insert(QStringLiteral("id"), id);
    const QJsonObject prev = entries.value(id).toObject();
    if (!password.isEmpty()) {
        QByteArray nonce(crypto_secretbox_NONCEBYTES, Qt::Uninitialized);
        randombytes_buf(nonce.data(), size_t(nonce.size()));
        const QByteArray pt = password.toUtf8();
        QByteArray box(int(pt.size() + crypto_secretbox_MACBYTES), Qt::Uninitialized);
        crypto_secretbox_easy(reinterpret_cast<unsigned char *>(box.data()),
                              reinterpret_cast<const unsigned char *>(pt.constData()),
                              static_cast<unsigned long long>(pt.size()),
                              reinterpret_cast<const unsigned char *>(nonce.constData()),
                              reinterpret_cast<const unsigned char *>(m_key.constData()));
        o.insert(QStringLiteral("nonce"), QString::fromLatin1(nonce.toBase64()));
        o.insert(QStringLiteral("box"), QString::fromLatin1(box.toBase64()));
    } else {
        o.insert(QStringLiteral("nonce"), prev.value(QStringLiteral("nonce")));
        o.insert(QStringLiteral("box"), prev.value(QStringLiteral("box")));
    }
    entries.insert(id, o);
    m_doc.insert(QStringLiteral("entries"), entries);
    return save();
}

bool VaultStore::remove(const QString &id)
{
    QJsonObject entries = m_doc.value(QStringLiteral("entries")).toObject();
    if (!entries.contains(id))
        return false;
    entries.remove(id);
    m_doc.insert(QStringLiteral("entries"), entries);
    return save();
}

QVector<VaultEntry> VaultStore::list() const
{
    QVector<VaultEntry> out;
    const QJsonObject entries = m_doc.value(QStringLiteral("entries")).toObject();
    for (auto it = entries.begin(); it != entries.end(); ++it)
        out << entryFrom(it.value().toObject());
    return out;
}

std::optional<VaultEntry> VaultStore::get(const QString &id) const
{
    const QJsonObject o = m_doc.value(QStringLiteral("entries")).toObject().value(id).toObject();
    if (o.isEmpty())
        return std::nullopt;
    return entryFrom(o);
}

std::optional<VaultEntry> VaultStore::forOrigin(const QString &origin, const QString &profileId) const
{
    const QString o = normalizeOrigin(origin);
    for (const VaultEntry &e : list())
        if (e.origin == o && (profileId.isEmpty() || e.profileId.isEmpty() || e.profileId == profileId))
            return e;
    return std::nullopt;
}

QString VaultStore::secret(const QString &id) const
{
    if (!isOpen())
        return {};
    const QJsonObject o = m_doc.value(QStringLiteral("entries")).toObject().value(id).toObject();
    const QByteArray nonce = QByteArray::fromBase64(o.value(QStringLiteral("nonce")).toString().toLatin1());
    const QByteArray box = QByteArray::fromBase64(o.value(QStringLiteral("box")).toString().toLatin1());
    if (nonce.size() != crypto_secretbox_NONCEBYTES || box.size() < crypto_secretbox_MACBYTES)
        return {};
    QByteArray pt(int(box.size() - crypto_secretbox_MACBYTES), Qt::Uninitialized);
    if (crypto_secretbox_open_easy(reinterpret_cast<unsigned char *>(pt.data()),
                                   reinterpret_cast<const unsigned char *>(box.constData()),
                                   static_cast<unsigned long long>(box.size()),
                                   reinterpret_cast<const unsigned char *>(nonce.constData()),
                                   reinterpret_cast<const unsigned char *>(m_key.constData())) != 0)
        return {};
    const QString s = QString::fromUtf8(pt);
    sodium_memzero(pt.data(), size_t(pt.size()));
    Redactor::registerSecret(s);
    return s;
}

void VaultStore::touch(const QString &id)
{
    QJsonObject entries = m_doc.value(QStringLiteral("entries")).toObject();
    QJsonObject o = entries.value(id).toObject();
    if (o.isEmpty())
        return;
    o.insert(QStringLiteral("last_used"), double(QDateTime::currentMSecsSinceEpoch()));
    entries.insert(id, o);
    m_doc.insert(QStringLiteral("entries"), entries);
    save();
}

QStringList VaultStore::usedOrigins() const
{
    QStringList out;
    for (const QJsonValue &v : m_doc.value(QStringLiteral("used_origins")).toArray())
        out << v.toString();
    return out;
}

void VaultStore::markUsed(const QString &origin)
{
    QJsonArray a = m_doc.value(QStringLiteral("used_origins")).toArray();
    const QString o = normalizeOrigin(origin);
    if (!a.contains(QJsonValue(o))) {
        a.append(o);
        m_doc.insert(QStringLiteral("used_origins"), a);
        save();
    }
}

QByteArray VaultStore::recoveryBlob(const QString &pin, QString *err) const
{
    if (!isOpen() || pin.size() < 6) {
        if (err)
            *err = QStringLiteral("vault locked or PIN too short");
        return {};
    }
    QByteArray salt(crypto_pwhash_SALTBYTES, Qt::Uninitialized);
    randombytes_buf(salt.data(), size_t(salt.size()));
    QByteArray k(crypto_secretbox_KEYBYTES, Qt::Uninitialized);
    const QByteArray p = pin.toUtf8();
    if (crypto_pwhash(reinterpret_cast<unsigned char *>(k.data()), static_cast<unsigned long long>(k.size()), p.constData(),
                      static_cast<unsigned long long>(p.size()), reinterpret_cast<const unsigned char *>(salt.constData()),
                      crypto_pwhash_OPSLIMIT_MODERATE, crypto_pwhash_MEMLIMIT_MODERATE, crypto_pwhash_ALG_ARGON2ID13) != 0)
        return {};
    QByteArray nonce(crypto_secretbox_NONCEBYTES, Qt::Uninitialized);
    randombytes_buf(nonce.data(), size_t(nonce.size()));
    QByteArray box(int(m_key.size() + crypto_secretbox_MACBYTES), Qt::Uninitialized);
    crypto_secretbox_easy(reinterpret_cast<unsigned char *>(box.data()), reinterpret_cast<const unsigned char *>(m_key.constData()),
                          static_cast<unsigned long long>(m_key.size()), reinterpret_cast<const unsigned char *>(nonce.constData()),
                          reinterpret_cast<const unsigned char *>(k.constData()));
    sodium_memzero(k.data(), size_t(k.size()));
    return QJsonDocument(QJsonObject{{QStringLiteral("v"), 1},
                                     {QStringLiteral("salt"), QString::fromLatin1(salt.toBase64())},
                                     {QStringLiteral("nonce"), QString::fromLatin1(nonce.toBase64())},
                                     {QStringLiteral("box"), QString::fromLatin1(box.toBase64())}})
        .toJson(QJsonDocument::Compact);
}

bool VaultStore::restoreFromRecovery(const QByteArray &blob, const QString &pin, QString *err)
{
    if (sodium_init() < 0)
        return false;
    const QJsonObject o = QJsonDocument::fromJson(blob).object();
    const QByteArray salt = QByteArray::fromBase64(o.value(QStringLiteral("salt")).toString().toLatin1());
    const QByteArray nonce = QByteArray::fromBase64(o.value(QStringLiteral("nonce")).toString().toLatin1());
    const QByteArray box = QByteArray::fromBase64(o.value(QStringLiteral("box")).toString().toLatin1());
    if (salt.size() != crypto_pwhash_SALTBYTES || nonce.size() != crypto_secretbox_NONCEBYTES
        || box.size() != crypto_secretbox_KEYBYTES + crypto_secretbox_MACBYTES) {
        if (err)
            *err = QStringLiteral("not a vault recovery blob");
        return false;
    }
    QByteArray k(crypto_secretbox_KEYBYTES, Qt::Uninitialized);
    const QByteArray p = pin.toUtf8();
    crypto_pwhash(reinterpret_cast<unsigned char *>(k.data()), static_cast<unsigned long long>(k.size()), p.constData(),
                  static_cast<unsigned long long>(p.size()), reinterpret_cast<const unsigned char *>(salt.constData()),
                  crypto_pwhash_OPSLIMIT_MODERATE, crypto_pwhash_MEMLIMIT_MODERATE, crypto_pwhash_ALG_ARGON2ID13);
    QByteArray key(crypto_secretbox_KEYBYTES, Qt::Uninitialized);
    const bool ok = crypto_secretbox_open_easy(reinterpret_cast<unsigned char *>(key.data()),
                                               reinterpret_cast<const unsigned char *>(box.constData()),
                                               static_cast<unsigned long long>(box.size()),
                                               reinterpret_cast<const unsigned char *>(nonce.constData()),
                                               reinterpret_cast<const unsigned char *>(k.constData())) == 0;
    sodium_memzero(k.data(), size_t(k.size()));
    if (!ok) {
        if (err)
            *err = QStringLiteral("wrong recovery PIN");
        return false;
    }
    m_key = key;
    writePrivate(m_dir + QStringLiteral("/vault.key"), wrapKey(m_key));
    m_doc = QJsonDocument::fromJson(readAll(m_dir + QStringLiteral("/vault.json"))).object();
    return true;
}

// ---- BrowserProfileStore -----------------------------------------------------------
QJsonObject BrowserProfile::toJson() const
{
    return QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("bot_id"), botId},
                       {QStringLiteral("trust_domain"), trustDomain},
                       {QStringLiteral("shared_with"), QJsonArray::fromStringList(sharedWith)},
                       {QStringLiteral("vault_bound"), vaultBound}, {QStringLiteral("lock_holder"), lockHolder},
                       {QStringLiteral("locked_at"), double(lockedAt)}};
}

static BrowserProfile profileFrom(const QJsonObject &o)
{
    BrowserProfile p;
    p.id = o.value(QStringLiteral("id")).toString();
    p.botId = o.value(QStringLiteral("bot_id")).toString();
    p.trustDomain = o.value(QStringLiteral("trust_domain")).toString(QStringLiteral("personal"));
    for (const QJsonValue &v : o.value(QStringLiteral("shared_with")).toArray())
        p.sharedWith << v.toString();
    p.vaultBound = o.value(QStringLiteral("vault_bound")).toBool();
    p.lockHolder = o.value(QStringLiteral("lock_holder")).toString();
    p.lockedAt = qint64(o.value(QStringLiteral("locked_at")).toDouble());
    return p;
}

BrowserProfileStore::BrowserProfileStore(QString dir) : m_dir(std::move(dir)) {}

void BrowserProfileStore::setDir(const QString &dir)
{
    m_dir = dir;
    m_doc = QJsonDocument::fromJson(readAll(m_dir + QStringLiteral("/profiles.json"))).object();
}

bool BrowserProfileStore::save() const
{
    return writePrivate(m_dir + QStringLiteral("/profiles.json"), QJsonDocument(m_doc).toJson(QJsonDocument::Indented));
}

QString BrowserProfileStore::profileDir(const QString &id) const
{
    return m_dir + QLatin1Char('/') + id;
}

QString BrowserProfileStore::create(const QString &botId, const QString &domain, bool vaultBound, QString *err)
{
    if (botId.isEmpty()) {
        if (err)
            *err = QStringLiteral("bot_id is required");
        return {};
    }
    BrowserProfile p;
    p.id = rid("P-");
    p.botId = botId;
    p.trustDomain = domain.isEmpty() ? QStringLiteral("personal") : domain;
    p.vaultBound = vaultBound;
    m_doc.insert(p.id, p.toJson());
    QDir().mkpath(profileDir(p.id));
    QFile::setPermissions(profileDir(p.id), QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
    save();
    return p.id;
}

bool BrowserProfileStore::share(const QString &id, const QString &botId, bool on)
{
    auto p = get(id);
    if (!p)
        return false;
    if (on && !p->sharedWith.contains(botId))
        p->sharedWith << botId;
    if (!on)
        p->sharedWith.removeAll(botId);
    m_doc.insert(id, p->toJson());
    return save();
}

bool BrowserProfileStore::remove(const QString &id)
{
    if (!m_doc.contains(id))
        return false;
    m_doc.remove(id);
    QDir(profileDir(id)).removeRecursively();
    return save();
}

QVector<BrowserProfile> BrowserProfileStore::list() const
{
    QVector<BrowserProfile> out;
    for (auto it = m_doc.begin(); it != m_doc.end(); ++it)
        out << profileFrom(it.value().toObject());
    return out;
}

std::optional<BrowserProfile> BrowserProfileStore::get(const QString &id) const
{
    if (!m_doc.contains(id))
        return std::nullopt;
    return profileFrom(m_doc.value(id).toObject());
}

bool BrowserProfileStore::acquire(const QString &id, const QString &sessionId, const QString &botId,
                                  const QString &domain, QString *err)
{
    auto p = get(id);
    auto no = [&](const QString &w) {
        if (err)
            *err = w;
        return false;
    };
    if (!p)
        return no(QStringLiteral("no such profile"));
    if (p->botId != botId && !p->sharedWith.contains(botId))
        return no(QStringLiteral("that profile belongs to %1 and is not shared with %2").arg(p->botId, botId));
    if (!domain.isEmpty() && p->trustDomain != domain)
        return no(QStringLiteral("that profile is in the %1 domain").arg(p->trustDomain));
    if (!p->lockHolder.isEmpty() && p->lockHolder != sessionId)
        return no(QStringLiteral("that profile is in use by another session"));
    p->lockHolder = sessionId;
    p->lockedAt = QDateTime::currentMSecsSinceEpoch();
    m_doc.insert(id, p->toJson());
    return save();
}

void BrowserProfileStore::release(const QString &sessionId)
{
    if (sessionId.isEmpty())
        return;
    bool changed = false;
    for (const BrowserProfile &p0 : list()) {
        if (p0.lockHolder != sessionId)
            continue;
        BrowserProfile p = p0;
        p.lockHolder.clear();
        p.lockedAt = 0;
        m_doc.insert(p.id, p.toJson());
        changed = true;
    }
    if (changed)
        save();
}

QString BrowserProfileStore::heldBy(const QString &sessionId) const
{
    if (sessionId.isEmpty())
        return {}; // an unheld profile is never "held by nobody"
    for (const BrowserProfile &p : list())
        if (p.lockHolder == sessionId)
            return p.id;
    return {};
}

} // namespace jarvis
