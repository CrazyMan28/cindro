#pragma once

// ApprovalKeyStore — E10.01: the P-256 approval public keys each phone enrolled
// (bio = class-3 biometric key, cred = device-PIN key). Persisted 0600 at
// <config>/approval_keys.json: {"<device_id>": {"bio": spki, "cred": spki,
// "enrolled_at": ms, "attestation": {...}}}. Revoking a device drops its keys.

#include <QHash>
#include <QJsonObject>
#include <QString>

namespace jarvis {

class ApprovalKeyStore {
public:
    explicit ApprovalKeyStore(QString path = QString());
    void setPath(const QString &path) { m_path = path; load(); }
    bool load();
    bool corrupt() const { return m_corrupt; }
    QHash<QString, QString> keys(const QString &deviceId) const; // slot -> spki
    bool hasKeys(const QString &deviceId) const { return !keys(deviceId).isEmpty(); }
    bool anyEnrolled() const;
    QStringList devices() const { return m_doc.keys(); }
    bool enrol(const QString &deviceId, const QString &bioSpki, const QString &credSpki,
               const QJsonObject &attestation, qint64 nowMs);
    bool remove(const QString &deviceId);
    QJsonObject info(const QString &deviceId) const; // no key material beyond public keys

private:
    bool m_corrupt = false;
    bool save() const;
    QString m_path;
    QJsonObject m_doc;
};

} // namespace jarvis
