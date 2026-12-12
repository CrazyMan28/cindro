#pragma once

// The phone subsystem's Cindro-managed env (~/.config/jarvis/phone.env).
// ONE parser and ONE writer (defined in ControlServer.cpp) for every consumer:
// phone.mcp / phone.http / the event bridge / phone.config / phone.setup and
// the call bridge, so the file format never drifts between them.

#include <QMap>
#include <QString>

namespace jarvis {

struct PhoneEnv {
    QString adminToken;
    QString deviceToken;
    QString agentToken;
    QString port = QStringLiteral("8801");
    // Non-secret Twilio / server config surfaced by phone.config (secrets are
    // reported only as has_* booleans, never echoed).
    QString twilioAccountSid;
    QString twilioAuthToken;
    QString twilioFromNumber;
    QString twilioPublicBaseUrl;
    QString twilioInboundExtension;
    QString twilioScreeningExtension;
    QString publicBaseUrl;
};

// Read fresh at each use: setup can (re)write the file after daemon start.
PhoneEnv readPhoneEnv();
// Set each key (an empty value removes it), keep every other line, write 0600.
bool writePhoneEnvKeys(const QMap<QString, QString> &kv, QString *err = nullptr);
// Launch (never wait for) a restart of jarvis-phone.service. False off systemd.
bool restartPhoneService();

} // namespace jarvis
