#include "jarvis/BotFaceState.h"

#include <array>
#include <utility>

namespace jarvis {

namespace {

// face-spec.json "states" order — keep in sync (bot_face_state_test asserts it).
constexpr std::array<std::pair<BotFaceState::State, const char *>, 13> kNames{{
    {BotFaceState::State::Idle, "idle"},
    {BotFaceState::State::Listening, "listening"},
    {BotFaceState::State::Thinking, "thinking"},
    {BotFaceState::State::Talking, "talking"},
    {BotFaceState::State::Working, "working"},
    {BotFaceState::State::Happy, "happy"},
    {BotFaceState::State::Surprised, "surprised"},
    {BotFaceState::State::Blocked, "blocked"},
    {BotFaceState::State::Alert, "alert"},
    {BotFaceState::State::Sleeping, "sleeping"},
    {BotFaceState::State::Offline, "offline"},
    {BotFaceState::State::Approval, "approval"},
    {BotFaceState::State::UsingTool, "using_tool"},
}};

// True when `atMs` happened within the last `windowMs` of `nowMs`. "Never" (0)
// and future timestamps (clock skew) are not recent — never invent a state.
bool within(qint64 atMs, qint64 nowMs, qint64 windowMs)
{
    if (atMs <= 0 || nowMs < atMs)
        return false;
    return nowMs - atMs < windowMs;
}

} // namespace

BotFaceState::State BotFaceState::compute(const Signals &s)
{
    // face-spec.json truthfulStates.rules, in order. First match wins.
    if (!s.available)
        return State::Offline;
    if (s.urgentIncident)
        return State::Alert;
    if (s.decisionPending)
        return State::Approval;
    if (s.inputPending)
        return State::Blocked;
    if (s.paused || s.quietHours || s.desktopSuspended)
        return State::Sleeping;
    if (s.voiceListening)
        return State::Listening;
    if (s.speaking || s.streamingReply)
        return State::Talking;
    if (s.toolRunning)
        return State::UsingTool;
    if (s.workerRunning)
        return State::Working;
    if (s.turnInProgress)
        return State::Thinking;
    if (within(s.verifiedAtMs, s.nowMs, kHappyWindowMs))
        return State::Happy;
    if (within(s.lastEventAtMs, s.nowMs, kSurprisedWindowMs))
        return State::Surprised;
    return State::Idle;
}

QString BotFaceState::toString(State st)
{
    for (const auto &[state, name] : kNames) {
        if (state == st)
            return QString::fromLatin1(name);
    }
    return QStringLiteral("idle");
}

BotFaceState::State BotFaceState::fromString(const QString &name, bool *ok)
{
    for (const auto &[state, n] : kNames) {
        if (name == QLatin1String(n)) {
            if (ok)
                *ok = true;
            return state;
        }
    }
    if (ok)
        *ok = false;
    return State::Idle;
}

QStringList BotFaceState::allStateNames()
{
    QStringList out;
    out.reserve(int(kNames.size()));
    for (const auto &entry : kNames)
        out << QString::fromLatin1(entry.second);
    return out;
}

} // namespace jarvis
