#include "jarvis/SecurityStores.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>
#include <QRandomGenerator>

#include <algorithm>

namespace jarvis {

namespace {
// A present-but-unreadable file is CORRUPT (never "empty = permissive").
QJsonObject readObj(const QString &path, bool *corrupt = nullptr)
{
    bool scratch = false;
    if (!corrupt)
        corrupt = &scratch;
    *corrupt = false;
    QFile f(path);
    if (path.isEmpty() || !f.exists())
        return {};
    if (!f.open(QIODevice::ReadOnly)) {
        *corrupt = true;
        return {};
    }
    QJsonParseError pe{};
    const QJsonDocument d = QJsonDocument::fromJson(f.readAll(), &pe);
    if (pe.error != QJsonParseError::NoError || !d.isObject()) {
        *corrupt = true;
        return {};
    }
    return d.object();
}
bool writePrivate(const QString &path, const QByteArray &data)
{
    if (path.isEmpty())
        return false;
    QDir().mkpath(QFileInfo(path).absolutePath());
    QSaveFile f(path); // atomic replace: a crash never leaves a half-written store
    if (!f.open(QIODevice::WriteOnly))
        return false;
    f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    f.write(data);
    return f.commit();
}
} // namespace

// ---- TrustDomainStore ----------------------------------------------------------
const QStringList &TrustDomainStore::domains()
{
    static const QStringList d = {QStringLiteral("personal"), QStringLiteral("school"),
                                  QStringLiteral("business"), QStringLiteral("lab"),
                                  QStringLiteral("production")};
    return d;
}

TrustDomainStore::TrustDomainStore(QString path) : m_path(std::move(path)) { load(); }

bool TrustDomainStore::load()
{
    m_tags = readObj(m_path, &m_corrupt).value(QStringLiteral("tags")).toObject();
    return !m_corrupt;
}

bool TrustDomainStore::save() const
{
    if (m_corrupt)
        return false; // never overwrite the evidence; the daemon is in policy-down
    return writePrivate(m_path, QJsonDocument(QJsonObject{{QStringLiteral("tags"), m_tags}})
                                    .toJson(QJsonDocument::Indented));
}

QString TrustDomainStore::domainOf(const QString &kind, const QString &id) const
{
    return m_tags.value(kind + QLatin1Char(':') + id).toString();
}

QString TrustDomainStore::domainOfTarget(const QString &target) const
{
    if (target.isEmpty())
        return {};
    const QString exact = m_tags.value(target).toString();
    if (!exact.isEmpty())
        return exact;
    // "repo:cindro/src/x" -> "repo:cindro"
    const int slash = target.indexOf(QLatin1Char('/'));
    return slash > 0 ? m_tags.value(target.left(slash)).toString() : QString();
}

bool TrustDomainStore::set(const QString &kind, const QString &id, const QString &domain, QString *err)
{
    static const QStringList kinds = {QStringLiteral("agent"), QStringLiteral("device"), QStringLiteral("mcp"),
                                      QStringLiteral("repo"), QStringLiteral("vm"), QStringLiteral("vault"),
                                      QStringLiteral("session")};
    if (!kinds.contains(kind) || id.isEmpty() || !domains().contains(domain)) {
        if (err)
            *err = QStringLiteral("kind must be agent|device|mcp|repo|vm|vault|session, domain one of ")
                   + domains().join(QLatin1Char('|'));
        return false;
    }
    m_tags.insert(kind + QLatin1Char(':') + id, domain);
    return save();
}

bool TrustDomainStore::clear(const QString &kind, const QString &id)
{
    m_tags.remove(kind + QLatin1Char(':') + id);
    return save();
}

// ---- KillSwitchStore -------------------------------------------------------------
const QStringList &KillSwitchStore::scopes()
{
    static const QStringList s = {QStringLiteral("agent"), QStringLiteral("device"),
                                  QStringLiteral("tool"), QStringLiteral("domain")};
    return s;
}

KillSwitchStore::KillSwitchStore(QString path) : m_path(std::move(path)) { load(); }

bool KillSwitchStore::load()
{
    m_doc = readObj(m_path, &m_corrupt);
    return !m_corrupt;
}

bool KillSwitchStore::save() const
{
    if (m_corrupt)
        return false;
    return writePrivate(m_path, QJsonDocument(m_doc).toJson(QJsonDocument::Indented));
}

bool KillSwitchStore::set(const QString &scope, const QString &id, bool on, const QString &reason, QString *err)
{
    if (!scopes().contains(scope) || id.isEmpty()) {
        if (err)
            *err = QStringLiteral("scope must be agent|device|tool|domain and id is required");
        return false;
    }
    QJsonObject s = m_doc.value(scope).toObject();
    if (on)
        s.insert(id, QJsonObject{{QStringLiteral("reason"), reason.left(200)},
                                 {QStringLiteral("at"), double(QDateTime::currentMSecsSinceEpoch())}});
    else
        s.remove(id);
    m_doc.insert(scope, s);
    return save();
}

QSet<QString> KillSwitchStore::killed(const QString &scope) const
{
    const QStringList k = m_doc.value(scope).toObject().keys();
    return QSet<QString>(k.cbegin(), k.cend());
}

QJsonArray KillSwitchStore::toJson() const
{
    QJsonArray out;
    for (const QString &scope : scopes()) {
        const QJsonObject s = m_doc.value(scope).toObject();
        for (auto it = s.begin(); it != s.end(); ++it) {
            QJsonObject o = it.value().toObject();
            o.insert(QStringLiteral("scope"), scope);
            o.insert(QStringLiteral("id"), it.key());
            out.append(o);
        }
    }
    return out;
}

// ---- SnapshotStore -----------------------------------------------------------------
SnapshotStore::SnapshotStore(QString dir) : m_dir(std::move(dir)) {}

QString SnapshotStore::take(const QString &absPath, const QString &reason, const QString &sessionId,
                            qint64 maxBytes)
{
    const QFileInfo fi(absPath);
    if (m_dir.isEmpty() || !fi.isAbsolute() || !fi.exists() || !fi.isFile() || fi.isSymLink()
        || fi.size() > maxBytes)
        return {};
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const QString id = QStringLiteral("S-%1-%2").arg(now).arg(QRandomGenerator::system()->bounded(1u << 30), 0, 36);
    const QString dir = m_dir + QLatin1Char('/') + id;
    if (!QDir().mkpath(dir))
        return {};
    QFile::setPermissions(dir, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
    if (!QFile::copy(fi.absoluteFilePath(), dir + QStringLiteral("/file")))
        return {};
    QFile::setPermissions(dir + QStringLiteral("/file"), QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    const QJsonObject meta{{QStringLiteral("id"), id},
                           {QStringLiteral("path"), fi.absoluteFilePath()},
                           {QStringLiteral("size"), double(fi.size())},
                           {QStringLiteral("at"), double(now)},
                           {QStringLiteral("reason"), reason.left(200)},
                           {QStringLiteral("session_id"), sessionId}};
    writePrivate(dir + QStringLiteral("/meta.json"), QJsonDocument(meta).toJson(QJsonDocument::Compact));
    return id;
}

QJsonArray SnapshotStore::list(int limit) const
{
    QDir d(m_dir);
    QStringList ids = d.entryList({QStringLiteral("S-*")}, QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name);
    std::reverse(ids.begin(), ids.end());
    QJsonArray out;
    for (const QString &id : ids) {
        if (out.size() >= limit)
            break;
        out.append(readObj(m_dir + QLatin1Char('/') + id + QStringLiteral("/meta.json")));
    }
    return out;
}

bool SnapshotStore::restore(const QString &id, QString *err)
{
    if (!id.startsWith(QStringLiteral("S-")) || id.contains(QLatin1Char('/')) || id.contains(QStringLiteral(".."))) {
        if (err)
            *err = QStringLiteral("bad snapshot id");
        return false;
    }
    const QString dir = m_dir + QLatin1Char('/') + id;
    const QJsonObject meta = readObj(dir + QStringLiteral("/meta.json"));
    const QString path = meta.value(QStringLiteral("path")).toString();
    if (path.isEmpty() || !QFileInfo::exists(dir + QStringLiteral("/file"))) {
        if (err)
            *err = QStringLiteral("no such snapshot");
        return false;
    }
    QFile::remove(path + QStringLiteral(".cindro-restore"));
    if (!QFile::copy(dir + QStringLiteral("/file"), path + QStringLiteral(".cindro-restore"))) {
        if (err)
            *err = QStringLiteral("cannot write next to the original");
        return false;
    }
    QFile::remove(path);
    return QFile::rename(path + QStringLiteral(".cindro-restore"), path);
}

int SnapshotStore::prune(int keep)
{
    QDir d(m_dir);
    QStringList ids = d.entryList({QStringLiteral("S-*")}, QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name);
    int n = 0;
    while (ids.size() > keep) {
        QDir(m_dir + QLatin1Char('/') + ids.takeFirst()).removeRecursively();
        ++n;
    }
    return n;
}

} // namespace jarvis
