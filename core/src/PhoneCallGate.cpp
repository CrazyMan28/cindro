#include "jarvis/PhoneCallGate.h"

namespace jarvis {

QString PhoneCallGate::Result::decisionString() const
{
    switch (decision) {
    case Decision::Allow: return QStringLiteral("allow");
    case Decision::Ask: return QStringLiteral("ask");
    case Decision::Deny: break;
    }
    return QStringLiteral("deny");
}

void PhoneCallGate::setQuietHours(int startMinute, int endMinute)
{
    m_quietStart = qBound(0, startMinute, 24 * 60 - 1);
    m_quietEnd = qBound(0, endMinute, 24 * 60 - 1);
}

bool PhoneCallGate::inQuietHours(int minuteOfDay) const
{
    if (m_quietStart == m_quietEnd)
        return false;
    if (m_quietStart < m_quietEnd)
        return minuteOfDay >= m_quietStart && minuteOfDay < m_quietEnd;
    return minuteOfDay >= m_quietStart || minuteOfDay < m_quietEnd;
}

bool PhoneCallGate::validOrigin(const QString &origin)
{
    return origin == QStringLiteral("user") || origin == QStringLiteral("bot") ||
           origin == QStringLiteral("proactive");
}

bool PhoneCallGate::validUrgency(const QString &urgency)
{
    return urgency == QStringLiteral("low") || urgency == QStringLiteral("normal") ||
           urgency == QStringLiteral("high") || urgency == QStringLiteral("critical");
}

PhoneCallGate::Result PhoneCallGate::decide(const Request &req) const
{
    const auto result = [](Decision d, const QString &why) { return Result{d, why}; };
    if (!validOrigin(req.origin))
        return result(Decision::Deny, QStringLiteral("Unknown call origin."));
    if (!validUrgency(req.urgency))
        return result(Decision::Deny, QStringLiteral("Urgency must be low, normal, high or critical."));
    if (req.origin == QStringLiteral("user"))
        return result(Decision::Allow, QStringLiteral("You asked for this call."));

    if (req.policy == QStringLiteral("deny"))
        return result(Decision::Deny,
                      QStringLiteral("Phone Permissions do not allow bots to call you."));

    int lastHour = 0;
    qint64 last = 0;
    for (qint64 t : m_dialed) {
        if (req.nowMs - t < 3600LL * 1000)
            ++lastHour;
        last = qMax(last, t);
    }
    if (lastHour >= kMaxPerHour)
        return result(Decision::Deny,
                      QStringLiteral("Bots already called you %1 times in the last hour.").arg(lastHour));
    const bool critical = req.urgency == QStringLiteral("critical");
    if (!critical && last > 0 && req.nowMs - last < kMinGapMs)
        return result(Decision::Deny,
                      QStringLiteral("A bot called you less than 10 minutes ago. Send a message instead."));
    if (inQuietHours(req.minuteOfDay)) {
        if (critical)
            return result(Decision::Ask,
                          QStringLiteral("It is quiet hours, so even a critical call needs your approval."));
        return result(Decision::Deny,
                      QStringLiteral("It is quiet hours. Only critical calls may ring now."));
    }
    // A bot never rings the user unasked: every bot or proactive call needs the
    // user's approval, whatever Phone Permissions says beyond "deny".
    return result(Decision::Ask, QStringLiteral("You approve every call a bot wants to make."));
}

void PhoneCallGate::noteDialed(qint64 nowMs)
{
    m_dialed.append(nowMs);
    while (!m_dialed.isEmpty() && nowMs - m_dialed.first() > 3600LL * 1000)
        m_dialed.removeFirst();
}

} // namespace jarvis
