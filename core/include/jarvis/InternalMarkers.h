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
// matched at their start, after what a renderer would not show as text:
// invisible (format/control) characters, compatibility forms (full-width
// letters), Markdown decoration (bullets, quotes, headings, emphasis, task
// boxes, table pipes, backticks) and simple HTML tags. A mention inside a
// sentence is left alone. Lines are split on \n, \r, U+2028 and U+2029, like
// the clients' renderers do. strip() is idempotent: stripping its output
// removes nothing more. Text with nothing to remove is returned unchanged,
// byte for byte; otherwise only the removed lines (and the blank lines or
// emptied code fence around them) change.

#include "jarvis/Protocol.h"

#include <QJsonObject>
#include <QList>
#include <QString>
#include <QStringList>

namespace jarvis {

class InternalMarkers {
public:
    struct Result {
        QString text;              // what the user may see
        // Parsed payloads of the one authorized card form only: a bare
        // "CINDRO_CARD {json}" line (optionally in one pair of backticks),
        // outside any code fence. Decorated, quoted, listed, fenced or
        // header-prefixed card lines are removed but never parsed.
        QList<QJsonObject> cards;
        int invalidCards = 0;      // authorized-form lines whose payload is not a JSON object
        int unauthorizedCards = 0; // card lines removed but not in the authorized form
        int removed = 0;           // lines removed or cut
    };

    static constexpr int kMaxCardChars = 10000;

    static Result strip(const QString &text);
    // True when strip() would change the text.
    static bool contains(const QString &text);
    // The daemon's context headers a model may echo back, e.g. "[TALKER MODE]".
    // An entry without its closing bracket ("[JOB ") is open: the header runs
    // to the next ']'.
    static const QStringList &headers();

    // Model-authored short items (reply chips, question options): any item
    // carrying a marker is dropped whole, so a chip never sends one.
    static QStringList withoutMarkerItems(const QStringList &items);

    // Scrubs what a client would show of a model event before it is stored or
    // sent: a non-user Message's text, Thinking text, and the user-facing
    // arguments of the message tools (send_message, say, ask_user, start_job,
    // ...) in a ToolCall/ToolResult. Returns false when a Message has nothing
    // visible left. The user's own messages and the human inbox are untouched.
    // `removed`, when given, receives the number of lines removed or cut.
    static bool scrubEvent(NormalizedBrainEvent &event, int *removed = nullptr);
};

} // namespace jarvis
