#include "jarvis/ApprovalKeyStore.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>

namespace jarvis {

ApprovalKeyStore::ApprovalKeyStore(QString path) : m_path(std::move(path))
{
    load();
}

bool ApprovalKeyStore::load()
{
    m_doc = QJsonObject();
    m_corrupt = false;
    QFile f(m_path);
    if (m_path.isEmpty() || !f.exists())
        return false;
    QJsonParseError pe{};
    const QJsonDocument d = f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll(), &pe) : QJsonDocument();
    if (pe.error != QJsonParseError::NoError || !d.isObject()) {
        m_corrupt = true; // fails closed: anyEnrolled() stays true, so the PIN can't bypass
        return false;
    }
    m_doc = d.object();
    return true;
}

bool ApprovalKeyStore::save() const
{
    if (m_corrupt || m_path.isEmpty())
        return false;
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    const QString tmp = m_path + QStringLiteral(".tmp");
    QFile::remove(tmp);
    QFile f(tmp);
    if (!f.open(QIODevice::WriteOnly | QIODevice::NewOnly, QFileDevice::ReadOwner | QFileDevice::WriteOwner))
        return false;
    f.write(QJsonDocument(m_doc).toJson(QJsonDocument::Indented));
    f.close();
    QFile::remove(m_path);
    return QFile::rename(tmp, m_path);
}

QHash<QString, QString> ApprovalKeyStore::keys(const QString &deviceId) const
{
    QHash<QString, QString> out;
    const QJsonObject o = m_doc.value(deviceId).toObject();
    for (const char *slot : {"bio", "cred"}) {
        const QString k = o.value(QLatin1String(slot)).toString();
        if (!k.isEmpty())
            out.insert(QString::fromLatin1(slot), k);
    }
    return out;
}

bool ApprovalKeyStore::anyEnrolled() const
{
    if (m_corrupt)
        return true;
    for (auto it = m_doc.begin(); it != m_doc.end(); ++it)
        if (!it.value().toObject().value(QStringLiteral("bio")).toString().isEmpty())
            return true;
    return false;
}

bool ApprovalKeyStore::enrol(const QString &deviceId, const QString &bioSpki, const QString &credSpki,
                             const QJsonObject &attestation, qint64 nowMs)
{
    if (deviceId.isEmpty() || bioSpki.isEmpty())
        return false;
    QJsonObject o{{QStringLiteral("bio"), bioSpki}, {QStringLiteral("enrolled_at"), double(nowMs)}};
    if (!credSpki.isEmpty())
        o.insert(QStringLiteral("cred"), credSpki);
    if (!attestation.isEmpty())
        o.insert(QStringLiteral("attestation"), attestation);
    m_doc.insert(deviceId, o);
    return save();
}

bool ApprovalKeyStore::remove(const QString &deviceId)
{
    if (!m_doc.contains(deviceId))
        return false;
    m_doc.remove(deviceId);
    return save();
}

QJsonObject ApprovalKeyStore::info(const QString &deviceId) const
{
    const QJsonObject o = m_doc.value(deviceId).toObject();
    QJsonObject r;
    r.insert(QStringLiteral("biometric"), !o.value(QStringLiteral("bio")).toString().isEmpty());
    r.insert(QStringLiteral("device_pin"), !o.value(QStringLiteral("cred")).toString().isEmpty());
    r.insert(QStringLiteral("enrolled_at"), o.value(QStringLiteral("enrolled_at")));
    r.insert(QStringLiteral("attested"), o.contains(QStringLiteral("attestation")));
    return r;
}

} // namespace jarvis
