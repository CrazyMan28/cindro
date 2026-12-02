#pragma once

// BotFaceState — truthful bot-face state mapping (E01.04).
//
// The living bot face (design/face-spec.json) may only ever show a state the
// agent is REALLY in. This is the single, pure mapping from real signals to a
// face state, applying face-spec.json "truthfulStates.rules" in order — first
// match wins, `idle` is the fallback:
//
//    1. device or bot unavailable                      -> offline
//    2. urgent incident or failed critical task         -> alert
//    3. approval waiting on the user                    -> approval
//       response to a question needed to continue       -> blocked
//    4. paused, quiet hours or desktop suspended        -> sleeping
//    5. voice input open for this bot                   -> listening
//    6. speaking (TTS) or streaming a reply             -> talking
//    7. tool call in flight                             -> using_tool
//       worker running                                 -> working
//    8. model turn in progress without tools            -> thinking
//    9. task verified in the last 30 s                  -> happy
//   10. new event arrived in the last 1 s               -> surprised
//   11. otherwise                                       -> idle
//
// Every signal defaults to "not happening", so a caller that does not know a
// signal simply leaves it unset and that rule can never fire — the function
// never invents a state. Timestamps are epoch ms; 0 means "never". A timestamp
// in the future (clock skew) does not count as "recent".
//
// UI-only interactions (tap tricks, hover, wink/love/dizzy) are NOT states and
// are deliberately absent here; surfaces layer them on top of the state.
//
// The daemon computes this per session for `session.list` (`face_state`) from
// what it can observe (approvals, brain busy, tool in flight, streaming, last
// event, clean turn end). Surfaces that own extra signals the daemon cannot see
// (voice mic open, local TTS playback, connection lost) should fill those in
// and call compute() themselves, or override with the stricter local state.

#include <QString>
#include <QStringList>

namespace jarvis {

class BotFaceState {
public:
    enum class State {
        Idle,
        Listening,
        Thinking,
        Talking,
        Working,
        Happy,
        Surprised,
        Blocked,
        Alert,
        Sleeping,
        Offline,
        Approval,
        UsingTool,
    };

    // face-spec.json timing windows.
    static constexpr qint64 kHappyWindowMs = 30'000;    // "verified in the last 30 s"
    static constexpr qint64 kSurprisedWindowMs = 1'000; // "new event in the last 1 s"

    struct Signals {
        // Rule 1. Defaults TRUE: a caller that knows nothing about
        // reachability is talking to a live bot (it got the signals somehow).
        bool available = true;
        bool urgentIncident = false;   // rule 2: urgent incident / failed critical task
        bool decisionPending = false;  // rule 3: approval waiting
        bool inputPending = false;     // rule 3: awaiting an answer or information
        bool paused = false;           // rule 4: user paused the bot
        bool quietHours = false;       // rule 4
        bool desktopSuspended = false; // rule 4
        bool voiceListening = false;   // rule 5: mic open for THIS bot
        bool speaking = false;         // rule 6: TTS playing this bot's reply
        bool streamingReply = false;   // rule 6: assistant text streaming in
        bool toolRunning = false;      // rule 7: tool call in flight
        bool workerRunning = false;    // rule 7: subagent / worker running for it
        bool turnInProgress = false;   // rule 8: model turn in progress
        qint64 verifiedAtMs = 0;       // rule 9: last verified task completion
        qint64 lastEventAtMs = 0;      // rule 10: last event received
        qint64 nowMs = 0;              // the evaluation clock
    };

    // The mapping. Pure: same Signals -> same State.
    static State compute(const Signals &s);

    // Wire name, exactly as in face-spec.json "states" (e.g. "blocked").
    static QString toString(State st);
    // Inverse of toString(); unknown -> Idle with *ok = false.
    static State fromString(const QString &name, bool *ok = nullptr);

    // Every state, in face-spec.json "states" order.
    static QStringList allStateNames();

    // Convenience: compute() + toString().
    static QString computeName(const Signals &s) { return toString(compute(s)); }
};

} // namespace jarvis
