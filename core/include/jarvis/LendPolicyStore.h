#pragma once

// LendPolicyStore — what each paired device lends to the bots (E04.04).
//
// Pairing alone grants NOTHING: a newly paired client laptop lends no files, no
// isolated desktop, no Claude Code, no shell exec and not its real screen
// ("never"); the user can set the real screen to "ask" (an approval every time).
// The user flips each switch (Settings → Devices); bots can read but never
// write these settings (admin/device-owner only — enforced by the daemon).
//
// Stored per device id in <config>/lend_policy.json:
//   {"version":1, "devices": {"<id>": {"files":false, "desktop":false,
//     "claude":false, "exec":false, "real":"never", "paused":false,
//     "apps":[], "phone":{"<category>":"off|ask|on"}, "approved_dirs":[]}}}
//
// A dual-boot laptop (E04.09) is TWO device identities (one per OS), so each
// OS has its own lend settings and its own Claude Code switch.

#include <QJsonObject>
#include <QString>
#include <QStringList>

#include "jarvis/TaskRouter.h"

namespace jarvis {

struct DeviceLend {
    bool files = false;
    bool desktop = false;
    bool providerComputer = false; // explicit control of this provider, independent of Core's own desktop
    bool claude = false;
    bool exec = false;          // Outpost shell exec (default OFF for client laptops)
    QString real = QStringLiteral("never"); // never (default) | ask
    qint64 revision = 0;       // monotonically increases across lending changes
    bool paused = false;        // "pause lending" — everything off until resumed
    QStringList apps;           // laptop apps a bot may open in the isolated desktop
    QStringList approvedDirs;   // folders readable via Outpost (empty = none)
    QJsonObject providerEnvironments; // explicit per-provider environment lending
    QJsonObject phone;          // phone capability categories: off | ask | on

    QJsonObject toJson() const;
    static DeviceLend fromJson(const QJsonObject &o);
    // What the router sees (paused => nothing lent, real => never).
    LendSettings toRouter() const;
};

class LendPolicyStore {
public:
    // path empty => <configDir>/lend_policy.json
    explicit LendPolicyStore(QString path = QString());

    bool load();
    bool save() const;
    QString lastError() const { return m_lastError; }

    DeviceLend get(const QString &deviceId) const;
    bool has(const QString &deviceId) const { return m_devices.contains(deviceId); }
    // Patch: only keys present in `patch` change. Unknown keys are refused.
    bool set(const QString &deviceId, const QJsonObject &patch, QString *err = nullptr);
    void remove(const QString &deviceId);
    QJsonObject toJson() const;

private:
    QString m_path;
    QJsonObject m_devices; // id -> DeviceLend json
    mutable QString m_lastError;
};

} // namespace jarvis
