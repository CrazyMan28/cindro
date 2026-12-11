// Unit test for PhoneCallGate — who may ring the user's phone, and when.

#include "jarvis/PhoneCallGate.h"

#include <cstdio>

static int g_failures = 0;

static void check(bool cond, const char *what)
{
    std::fprintf(stderr, "  %s %s\n", cond ? "ok:  " : "FAIL:", what);
    if (!cond)
        ++g_failures;
}

using jarvis::PhoneCallGate;
using D = PhoneCallGate::Decision;

static PhoneCallGate::Request req(const char *origin, const char *urgency, const char *policy,
                                  qint64 now, int minute = 12 * 60)
{
    PhoneCallGate::Request r;
    r.origin = QString::fromLatin1(origin);
    r.urgency = QString::fromLatin1(urgency);
    r.policy = QString::fromLatin1(policy);
    r.nowMs = now;
    r.minuteOfDay = minute;
    return r;
}

int main()
{
    const qint64 t0 = 1'000'000'000'000LL;
    const qint64 min = 60'000;

    {
        PhoneCallGate g;
        check(g.decide(req("user", "normal", "deny", t0)).decision == D::Allow,
              "user-initiated call is allowed even when bots are denied");
        check(g.decide(req("user", "normal", "ask", t0, 23 * 60)).decision == D::Allow,
              "user-initiated call ignores quiet hours");
        check(g.decide(req("bot", "normal", "deny", t0)).decision == D::Deny, "policy deny refuses a bot");
        check(g.decide(req("bot", "normal", "ask", t0)).decision == D::Ask, "policy ask asks");
        check(g.decide(req("bot", "normal", "allow", t0)).decision == D::Ask,
              "a bot call needs approval even when outbound calls are allowed");
        check(g.decide(req("proactive", "high", "allow", t0)).decision == D::Ask,
              "proactive follows the bot rules");
        check(g.decide(req("stranger", "normal", "allow", t0)).decision == D::Deny, "unknown origin refused");
        check(g.decide(req("bot", "urgent!", "allow", t0)).decision == D::Deny, "unknown urgency refused");
    }

    {
        PhoneCallGate g; // default quiet hours 22:00-08:00
        check(g.inQuietHours(23 * 60) && g.inQuietHours(2 * 60) && !g.inQuietHours(8 * 60),
              "default quiet hours wrap midnight");
        check(g.decide(req("bot", "high", "allow", t0, 23 * 60)).decision == D::Deny,
              "non-critical bot call refused in quiet hours");
        check(g.decide(req("bot", "critical", "allow", t0, 23 * 60)).decision == D::Ask,
              "critical call in quiet hours still needs approval");
        g.setQuietHours(0, 0);
        check(g.decide(req("bot", "normal", "allow", t0, 23 * 60)).decision == D::Ask,
              "equal start and end disables quiet hours");
    }

    {
        PhoneCallGate g;
        g.noteDialed(t0);
        check(g.decide(req("bot", "normal", "allow", t0 + 5 * min)).decision == D::Deny,
              "second call within 10 minutes refused");
        check(g.decide(req("bot", "critical", "allow", t0 + 5 * min)).decision == D::Ask,
              "critical skips the spacing");
        check(g.decide(req("bot", "normal", "allow", t0 + 11 * min)).decision == D::Ask,
              "allowed (with approval) after 10 minutes");
        g.noteDialed(t0 + 11 * min);
        g.noteDialed(t0 + 22 * min);
        check(g.decide(req("bot", "critical", "allow", t0 + 40 * min)).decision == D::Deny,
              "hourly cap applies even to critical");
        check(g.decide(req("user", "normal", "allow", t0 + 40 * min)).decision == D::Allow,
              "the cap never blocks the user's own request");
        check(g.decide(req("bot", "normal", "allow", t0 + 72 * min)).decision == D::Ask,
              "cap frees up after an hour");
    }

    if (g_failures) {
        std::fprintf(stderr, "phone_call_gate_test: %d failure(s)\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "phone_call_gate_test: all passed\n");
    return 0;
}
