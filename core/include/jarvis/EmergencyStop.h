#pragma once

// EmergencyStop — the persisted "stop everything" latch behind the
// emergency.stop / emergency.resume / emergency.status RPCs (E07.05).
//
// jarvisd does the stopping (cancel every running turn and its children,
// release approvals and held turns, pause the work-queue dispatcher and the
// scheduler); this class only owns the latch and its record, so the rules are
// unit-testable and the state survives a restart: a daemon that the watchdog
// brings back after an emergency stop comes up STILL stopped.
//
// Fail closed: if the state file exists but cannot be parsed, the latch reads
// as ENGAGED (a corrupted "stop" must never silently turn back into "go").
//
// No model, network or provider is involved anywhere on this path.

#include <QJsonObject>
#include <QString>

namespace jarvis {

struct EmergencyState {
    bool engaged = false;
    qint64 since = 0;       // unix ms when engaged
    QString reason;
    QString origin;         // "desktop", "device:<id>", "watchdog", ...
    qint64 clearedAt = 0;   // unix ms of the last resume
    QString clearedBy;
    QJsonObject lastReport; // what the last stop actually stopped
    bool corrupt = false;   // state file unreadable -> treated as engaged

    QJsonObject toJson() const;
};

class EmergencyStop {
public:
    // Empty path = defaultPath() (<dataDir>/emergency_stop.json).
    explicit EmergencyStop(const QString &path = QString());

    static QString defaultPath();
    QString path() const { return m_path; }

    // Read the persisted latch (missing file = released). Returns the state.
    const EmergencyState &load();

    // Engage (or re-engage) the latch and persist it. `report` describes what
    // was stopped. Returns false only if the state could not be written (the
    // latch is still engaged in memory either way).
    bool engage(const QString &reason, const QString &origin, const QJsonObject &report);
    // Release the latch and persist. Returns false on a write error.
    bool clear(const QString &origin);

    bool isEngaged() const { return m_state.engaged; }
    const EmergencyState &state() const { return m_state; }
    QString lastError() const { return m_lastError; }

private:
    bool save();

    QString m_path;
    EmergencyState m_state;
    QString m_lastError;
};

} // namespace jarvis
