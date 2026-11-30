#include "jarvis/EmergencyStop.h"
#include "jarvis/DataPaths.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>

namespace jarvis {

QJsonObject EmergencyState::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("engaged"), engaged);
    o.insert(QStringLiteral("since"), since);
    o.insert(QStringLiteral("reason"), reason);
    o.insert(QStringLiteral("origin"), origin);
    o.insert(QStringLiteral("cleared_at"), clearedAt);
    o.insert(QStringLiteral("cleared_by"), clearedBy);
    o.insert(QStringLiteral("last_report"), lastReport);
    if (corrupt)
        o.insert(QStringLiteral("corrupt"), true);
    return o;
}

EmergencyStop::EmergencyStop(const QString &path)
    : m_path(path.isEmpty() ? defaultPath() : path)
{
}

QString EmergencyStop::defaultPath()
{
    return dataDir() + QStringLiteral("/emergency_stop.json");
}

const EmergencyState &EmergencyStop::load()
{
    m_state = EmergencyState{};
    QFile f(m_path);
    if (!f.exists())
        return m_state;
    if (!f.open(QIODevice::ReadOnly)) {
        m_state.engaged = true;
        m_state.corrupt = true;
        m_state.reason = QStringLiteral("emergency state file unreadable");
        return m_state;
    }
    QJsonParseError pe{};
    const QJsonDocument d = QJsonDocument::fromJson(f.readAll(), &pe);
    if (pe.error != QJsonParseError::NoError || !d.isObject() ||
        !d.object().value(QStringLiteral("engaged")).isBool()) {
        m_state.engaged = true; // fail closed
        m_state.corrupt = true;
        m_state.reason = QStringLiteral("emergency state file corrupt");
        return m_state;
    }
    const QJsonObject o = d.object();
    m_state.engaged = o.value(QStringLiteral("engaged")).toBool();
    m_state.since = o.value(QStringLiteral("since")).toInteger();
    m_state.reason = o.value(QStringLiteral("reason")).toString();
    m_state.origin = o.value(QStringLiteral("origin")).toString();
    m_state.clearedAt = o.value(QStringLiteral("cleared_at")).toInteger();
    m_state.clearedBy = o.value(QStringLiteral("cleared_by")).toString();
    m_state.lastReport = o.value(QStringLiteral("last_report")).toObject();
    return m_state;
}

bool EmergencyStop::engage(const QString &reason, const QString &origin,
                           const QJsonObject &report)
{
    if (!m_state.engaged || m_state.since == 0)
        m_state.since = QDateTime::currentMSecsSinceEpoch();
    m_state.engaged = true;
    m_state.corrupt = false;
    m_state.reason = reason;
    m_state.origin = origin;
    m_state.lastReport = report;
    return save();
}

bool EmergencyStop::clear(const QString &origin)
{
    m_state.engaged = false;
    m_state.corrupt = false;
    m_state.since = 0;
    m_state.clearedAt = QDateTime::currentMSecsSinceEpoch();
    m_state.clearedBy = origin;
    return save();
}

bool EmergencyStop::save()
{
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly)) {
        m_lastError = QStringLiteral("cannot write ") + m_path;
        return false;
    }
    f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    QJsonObject o = m_state.toJson();
    o.remove(QStringLiteral("corrupt"));
    f.write(QJsonDocument(o).toJson(QJsonDocument::Indented));
    if (!f.commit()) {
        m_lastError = QStringLiteral("cannot commit ") + m_path;
        return false;
    }
    return true;
}

} // namespace jarvis
