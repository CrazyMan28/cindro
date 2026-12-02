#include "jarvis/RecoveryPin.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>

#include <sodium.h>

namespace jarvis {

RecoveryPin::RecoveryPin(QString path) : m_path(std::move(path))
{
    load();
}

void RecoveryPin::load()
{
    QFile f(m_path);
    if (!f.open(QIODevice::ReadOnly))
        return;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    m_hash = o.value(QStringLiteral("hash")).toString();
    m_failures = o.value(QStringLiteral("failures")).toInt();
    m_lockedUntil = qint64(o.value(QStringLiteral("locked_until")).toDouble());
}

bool RecoveryPin::save() const
{
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    const QString tmp = m_path + QStringLiteral(".tmp");
    QFile::remove(tmp);
    QFile f(tmp);
    if (!f.open(QIODevice::WriteOnly | QIODevice::NewOnly, QFileDevice::ReadOwner | QFileDevice::WriteOwner))
        return false;
    const QJsonObject o{{QStringLiteral("hash"), m_hash},
                        {QStringLiteral("failures"), m_failures},
                        {QStringLiteral("locked_until"), double(m_lockedUntil)}};
    f.write(QJsonDocument(o).toJson(QJsonDocument::Compact));
    f.close();
    QFile::remove(m_path);
    return QFile::rename(tmp, m_path);
}

bool RecoveryPin::isSet() const
{
    return m_hash.startsWith(QStringLiteral("$argon2id$"));
}

bool RecoveryPin::set(const QString &pin, const QString &currentPin, QString *err)
{
    static const QRegularExpression ok(QStringLiteral("^[0-9]{6,12}$"));
    if (!ok.match(pin).hasMatch()) {
        if (err)
            *err = QStringLiteral("the recovery PIN must be 6 to 12 digits");
        return false;
    }
    if (isSet() && check(currentPin, 0) != Check::Ok) {
        if (err)
            *err = QStringLiteral("the current recovery PIN is required to change it");
        return false;
    }
    if (sodium_init() < 0)
        return false;
    char out[crypto_pwhash_STRBYTES];
    const QByteArray p = pin.toUtf8();
    if (crypto_pwhash_str(out, p.constData(), static_cast<unsigned long long>(p.size()),
                          crypto_pwhash_OPSLIMIT_MODERATE, crypto_pwhash_MEMLIMIT_MODERATE) != 0) {
        if (err)
            *err = QStringLiteral("out of memory hashing the PIN");
        return false;
    }
    m_hash = QString::fromLatin1(out);
    m_failures = 0;
    m_lockedUntil = 0;
    return save();
}

RecoveryPin::Check RecoveryPin::check(const QString &pin, qint64 nowMs)
{
    load(); // another process / a restart may have changed the lockout
    if (!isSet())
        return Check::NotSet;
    if (nowMs == 0)
        nowMs = QDateTime::currentMSecsSinceEpoch();
    if (m_lockedUntil > nowMs)
        return Check::LockedOut;
    if (sodium_init() < 0)
        return Check::Wrong;
    const QByteArray h = m_hash.toLatin1();
    const QByteArray p = pin.toUtf8();
    if (!pin.isEmpty()
        && crypto_pwhash_str_verify(h.constData(), p.constData(), static_cast<unsigned long long>(p.size())) == 0) {
        m_failures = 0;
        m_lockedUntil = 0;
        save();
        return Check::Ok;
    }
    if (++m_failures >= kMaxTries) {
        m_failures = 0;
        m_lockedUntil = nowMs + kLockMs;
    }
    save();
    return m_lockedUntil > nowMs ? Check::LockedOut : Check::Wrong;
}

} // namespace jarvis
