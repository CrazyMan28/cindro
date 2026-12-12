#pragma once

// PhoneCallGate — decides whether a bot may ring the user's phone.
//
// Pure logic (no I/O) so the daemon, its tests and later callers (E46 proactive
// alerts) share one rule set:
//
//   origin "user"       the user asked for the call (pressed "Call me"): allowed.
//   origin "bot"        a talker decided to call (call_user tool).
//   origin "proactive"  an automatic alert (E46) — same rules as "bot".
//
// For bot/proactive calls, in order:
//   1. Phone Permissions outbound_calls == "deny"            -> Deny
//   2. hourly cap (kMaxPerHour bot calls in the last hour)   -> Deny
//   3. spacing (kMinGapMs since the last bot call), unless
//      urgency is "critical"                                 -> Deny
//   4. quiet hours: only "critical" may ring                 -> Deny (non-critical)
//   5. otherwise                                             -> Ask
//
// Bot and proactive calls therefore never ring without the user's approval;
// Allow is returned only for origin "user" (the press is the approval).
//
// The caller records each placed bot/proactive call with noteDialed() so the
// rate limits see it.

#include <QString>
#include <QVector>

namespace jarvis {

class PhoneCallGate {
public:
    enum class Decision { Allow, Ask, Deny };

    struct Request {
        QString origin = QStringLiteral("bot");   // user | bot | proactive
        QString urgency = QStringLiteral("normal"); // low | normal | high | critical
        QString policy = QStringLiteral("ask");   // outbound_calls: allow | ask | deny
        qint64 nowMs = 0;
        int minuteOfDay = 12 * 60;                // local time, 0..1439
    };

    struct Result {
        Decision decision = Decision::Deny;
        QString reason;
        QString decisionString() const;
    };

    static constexpr int kMaxPerHour = 3;
    static constexpr qint64 kMinGapMs = 10LL * 60 * 1000;

    // Quiet hours as minutes of the local day; start > end wraps midnight.
    // start == end disables quiet hours.
    void setQuietHours(int startMinute, int endMinute);
    bool inQuietHours(int minuteOfDay) const;

    Result decide(const Request &req) const;
    void noteDialed(qint64 nowMs);

    static bool validOrigin(const QString &origin);
    static bool validUrgency(const QString &urgency);

private:
    int m_quietStart = 22 * 60;
    int m_quietEnd = 8 * 60;
    QVector<qint64> m_dialed; // bot/proactive dial times, oldest first
};

} // namespace jarvis
