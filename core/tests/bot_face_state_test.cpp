// ctest: BotFaceState — truthful bot-face state mapping (E01.04).
//
// One case per face-spec.json truthfulStates rule, priority-order cases (each
// rule beats every rule after it), the 30 s happy and 1 s surprised windows
// (incl. "never" and clock-skew timestamps), and a drift check that the C++
// state list + rule order equal design/face-spec.json, read at test time.

#include "jarvis/BotFaceState.h"

#include <QCoreApplication>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>

#include <cstdio>
#include <functional>
#include <vector>

using jarvis::BotFaceState;
using State = BotFaceState::State;
using Signals = BotFaceState::Signals;

namespace {
int g_failures = 0;
void check(bool cond, const QString &msg)
{
    const QByteArray m = msg.toUtf8();
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", m.constData()); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", m.constData()); }
}
void expect(const Signals &s, State want, const QString &msg)
{
    const State got = BotFaceState::compute(s);
    check(got == want, msg + QStringLiteral(" (want ") + BotFaceState::toString(want)
                           + QStringLiteral(", got ") + BotFaceState::toString(got)
                           + QStringLiteral(")"));
}

constexpr qint64 kNow = 1'800'000'000'000; // fixed clock, epoch ms

Signals base()
{
    Signals s;
    s.nowMs = kNow;
    return s;
}

// One setter per truthfulStates rule, in face-spec.json order. Each turns on
// exactly the signal(s) that rule describes. `idle` (otherwise) has none.
struct RuleCase {
    State state;
    std::function<void(Signals &)> apply;
};

std::vector<RuleCase> ruleCases()
{
    return {
        {State::Offline, [](Signals &s) { s.available = false; }},
        {State::Alert, [](Signals &s) { s.urgentIncident = true; }},
        {State::Approval, [](Signals &s) { s.decisionPending = true; }},
        {State::Blocked, [](Signals &s) { s.inputPending = true; }},
        {State::Sleeping, [](Signals &s) { s.paused = true; }},
        {State::Listening, [](Signals &s) { s.voiceListening = true; }},
        {State::Talking, [](Signals &s) { s.streamingReply = true; }},
        {State::UsingTool, [](Signals &s) { s.toolRunning = true; }},
        {State::Working, [](Signals &s) { s.workerRunning = true; }},
        {State::Thinking, [](Signals &s) { s.turnInProgress = true; }},
        {State::Happy, [](Signals &s) { s.verifiedAtMs = s.nowMs - 5'000; }},
        {State::Surprised, [](Signals &s) { s.lastEventAtMs = s.nowMs - 200; }},
        {State::Idle, [](Signals &) {}},
    };
}

QJsonObject loadSpec(const QString &path)
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly))
        return {};
    return QJsonDocument::fromJson(f.readAll()).object();
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    // --- default: nothing happening -> idle (never invent a state) ---------
    expect(base(), State::Idle, "default signals -> idle");
    expect(Signals{}, State::Idle, "zero clock, default signals -> idle");

    // --- one case per rule ------------------------------------------------
    {
        Signals s = base(); s.available = false;
        expect(s, State::Offline, "rule 1: bot unavailable -> offline");
    }
    {
        Signals s = base(); s.urgentIncident = true;
        expect(s, State::Alert, "rule 2: urgent incident -> alert");
    }
    {
        Signals s = base(); s.decisionPending = true;
        expect(s, State::Approval, "approval waiting -> approval");
        s = base(); s.inputPending = true;
        expect(s, State::Blocked, "question waiting -> blocked");
    }
    {
        Signals s = base(); s.paused = true;
        expect(s, State::Sleeping, "rule 4a: paused -> sleeping");
        s = base(); s.quietHours = true;
        expect(s, State::Sleeping, "rule 4b: quiet hours -> sleeping");
        s = base(); s.desktopSuspended = true;
        expect(s, State::Sleeping, "rule 4c: desktop suspended -> sleeping");
    }
    {
        Signals s = base(); s.voiceListening = true;
        expect(s, State::Listening, "rule 5: voice input open -> listening");
    }
    {
        Signals s = base(); s.speaking = true;
        expect(s, State::Talking, "rule 6a: TTS speaking -> talking");
        s = base(); s.streamingReply = true;
        expect(s, State::Talking, "rule 6b: streaming reply -> talking");
    }
    {
        Signals s = base(); s.toolRunning = true;
        expect(s, State::UsingTool, "tool call in flight -> using_tool");
        s = base(); s.workerRunning = true;
        expect(s, State::Working, "rule 7b: worker running -> working");
    }
    {
        Signals s = base(); s.turnInProgress = true;
        expect(s, State::Thinking, "rule 8: turn without tools -> thinking");
    }
    {
        Signals s = base(); s.verifiedAtMs = kNow - 1'000;
        expect(s, State::Happy, "rule 9: verified 1 s ago -> happy");
    }
    {
        Signals s = base(); s.lastEventAtMs = kNow - 500;
        expect(s, State::Surprised, "rule 10: event 0.5 s ago -> surprised");
    }

    // --- happy window: 30 s ----------------------------------------------
    {
        Signals s = base();
        s.verifiedAtMs = kNow;
        expect(s, State::Happy, "happy: verified just now");
        s.verifiedAtMs = kNow - (BotFaceState::kHappyWindowMs - 1);
        expect(s, State::Happy, "happy: verified 29.999 s ago");
        s.verifiedAtMs = kNow - BotFaceState::kHappyWindowMs;
        expect(s, State::Idle, "happy: verified exactly 30 s ago -> idle");
        s.verifiedAtMs = kNow - 60'000;
        expect(s, State::Idle, "happy: verified 60 s ago -> idle");
        s.verifiedAtMs = 0;
        expect(s, State::Idle, "happy: never verified -> idle");
        s.verifiedAtMs = kNow + 5'000;
        expect(s, State::Idle, "happy: future verifiedAt (clock skew) -> idle");
        check(BotFaceState::kHappyWindowMs == 30'000, "happy window is 30 s");
    }

    // --- surprised window: 1 s -------------------------------------------
    {
        Signals s = base();
        s.lastEventAtMs = kNow;
        expect(s, State::Surprised, "surprised: event just now");
        s.lastEventAtMs = kNow - (BotFaceState::kSurprisedWindowMs - 1);
        expect(s, State::Surprised, "surprised: event 0.999 s ago");
        s.lastEventAtMs = kNow - BotFaceState::kSurprisedWindowMs;
        expect(s, State::Idle, "surprised: event exactly 1 s ago -> idle");
        s.lastEventAtMs = kNow - 1'500;
        expect(s, State::Idle, "surprised: event 1.5 s ago -> idle");
        s.lastEventAtMs = 0;
        expect(s, State::Idle, "surprised: no event ever -> idle");
        s.lastEventAtMs = kNow + 300;
        expect(s, State::Idle, "surprised: future event (clock skew) -> idle");
        check(BotFaceState::kSurprisedWindowMs == 1'000, "surprised window is 1 s");
    }

    // --- priority order: each rule beats every rule after it --------------
    // For rule i, turn on the signals of rules i..end at once; rule i must win.
    {
        const auto cases = ruleCases();
        for (size_t i = 0; i < cases.size(); ++i) {
            Signals s = base();
            for (size_t j = i; j < cases.size(); ++j)
                cases[j].apply(s);
            expect(s, cases[i].state,
                   QStringLiteral("priority: ") + BotFaceState::toString(cases[i].state)
                       + QStringLiteral(" beats every later rule"));
        }
        // And the reverse: a later rule never overrides an earlier one when
        // only the pair is on.
        for (size_t i = 0; i + 1 < cases.size(); ++i) {
            for (size_t j = i + 1; j < cases.size(); ++j) {
                Signals s = base();
                cases[j].apply(s);
                cases[i].apply(s);
                if (BotFaceState::compute(s) != cases[i].state) {
                    check(false, QStringLiteral("pair priority: ")
                                     + BotFaceState::toString(cases[i].state)
                                     + QStringLiteral(" over ")
                                     + BotFaceState::toString(cases[j].state));
                }
            }
        }
        check(true, "pairwise priority sweep");
    }

    // A few realistic combinations.
    {
        Signals s = base();
        s.turnInProgress = true; s.toolRunning = true; s.lastEventAtMs = kNow;
        expect(s, State::UsingTool, "busy turn running a tool -> using_tool");
        s.decisionPending = true;
        expect(s, State::Approval, "approval mid-turn -> approval");
        s.available = false;
        expect(s, State::Offline, "unreachable bot with stale busy flags -> offline");
    }
    {
        Signals s = base();
        s.turnInProgress = true; s.streamingReply = true;
        expect(s, State::Talking, "streaming reply in a turn -> talking");
        s.voiceListening = true;
        expect(s, State::Listening, "mic open beats streaming -> listening");
    }
    {
        Signals s = base();
        s.verifiedAtMs = kNow - 100; s.lastEventAtMs = kNow - 100;
        expect(s, State::Happy, "just verified + just got event -> happy (rule 9 first)");
    }

    // --- names ------------------------------------------------------------
    {
        bool allRoundTrip = true;
        for (const QString &n : BotFaceState::allStateNames()) {
            bool ok = false;
            const State st = BotFaceState::fromString(n, &ok);
            if (!ok || BotFaceState::toString(st) != n)
                allRoundTrip = false;
        }
        check(allRoundTrip, "every state name round-trips");
        bool ok = true;
        const State st = BotFaceState::fromString(QStringLiteral("winking"), &ok);
        check(!ok && st == State::Idle, "UI-only / unknown name rejected -> idle, ok=false");
        check(BotFaceState::computeName(base()) == QStringLiteral("idle"), "computeName");
    }

    // --- drift check against design/face-spec.json -------------------------
    const QString specPath = argc > 1 ? QString::fromLocal8Bit(argv[1])
                                      : QStringLiteral(JARVIS_FACE_SPEC);
    const QJsonObject spec = loadSpec(specPath);
    check(!spec.isEmpty(), QStringLiteral("face-spec.json loads: ") + specPath);
    {
        QStringList specStates;
        for (const auto &v : spec.value(QStringLiteral("states")).toArray())
            specStates << v.toString();
        check(specStates == BotFaceState::allStateNames(),
              QStringLiteral("C++ states == face-spec.json states [")
                  + specStates.join(QLatin1Char(',')) + QStringLiteral("]"));
    }
    {
        const QJsonArray rules = spec.value(QStringLiteral("truthfulStates")).toObject()
                                     .value(QStringLiteral("rules")).toArray();
        const auto cases = ruleCases();
        check(rules.size() == int(cases.size()),
              QStringLiteral("rule count matches spec (%1)").arg(rules.size()));
        QStringList specOrder, cppOrder;
        for (const auto &r : rules)
            specOrder << r.toObject().value(QStringLiteral("state")).toString();
        for (const auto &c : cases)
            cppOrder << BotFaceState::toString(c.state);
        check(specOrder == cppOrder,
              QStringLiteral("rule order == face-spec.json truthfulStates [")
                  + specOrder.join(QLatin1Char(',')) + QStringLiteral("]"));
        check(!rules.isEmpty()
                  && rules.last().toObject().value(QStringLiteral("when")).toString()
                         == QStringLiteral("otherwise")
                  && rules.last().toObject().value(QStringLiteral("state")).toString()
                         == QStringLiteral("idle"),
              "spec fallback rule is otherwise -> idle");
        // Every rule state the spec names is a real state (no UI-only states).
        const QStringList all = BotFaceState::allStateNames();
        bool known = true;
        for (const QString &n : specOrder)
            known = known && all.contains(n);
        check(known, "every spec rule maps to a known state");
    }

    if (g_failures) {
        std::fprintf(stderr, "bot_face_state_test: %d failure(s)\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "bot_face_state_test: all passed\n");
    return 0;
}
