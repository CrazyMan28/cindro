#pragma once

// InternalMarkers: protocol lines that belong to Cindro, never to the user's chat.
//
// The executive-onboarding skill lets a provider without native card tools
// propose setup cards as "CINDRO_CARD {json}" lines. Every later conversation
// of that bot sees the format again (its own history, prior_conversation), so
// a model keeps writing such lines in ordinary chats, talker turns and worker
// results. Models also echo the daemon's own context headers ([TALKER MODE],
// [CHAT EVENTS], [WORKER], ...) and the skill delimiters.
//
// strip() removes those lines from model-authored text; the daemon applies it
// to every non-user message it stores, broadcasts or replays. Lines are only
// matched at their start (after list/quote decoration and backticks), so a
// mention inside a sentence is left alone. Text with nothing to remove is
// returned unchanged, byte for byte.

#include <QJsonObject>
#include <QList>
#include <QString>
#include <QStringList>

namespace jarvis {

class InternalMarkers {
public:
    struct Result {
        QString text;              // what the user may see
        QList<QJsonObject> cards;  // parsed "CINDRO_CARD {json}" payloads, in order
        int invalidCards = 0;      // exact CINDRO_CARD lines whose payload is not a JSON object
        int removed = 0;           // lines removed or cut
    };

    static constexpr int kMaxCardChars = 10000;

    static Result strip(const QString &text);
    // True when strip() would change the text.
    static bool contains(const QString &text);
    // The daemon's context headers a model may echo back, e.g. "[TALKER MODE]".
    static const QStringList &headers();
};

} // namespace jarvis
