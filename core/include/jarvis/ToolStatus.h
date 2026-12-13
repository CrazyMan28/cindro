#pragma once

// ToolStatus: the required `status` argument every gateway tool carries
// (docs/TALKER_WORKER.md, "Status field").
//
// The model fills `status` with a few words about what it is doing ("Reading
// your notes"). The gateway adds the field to every tool schema it lists and
// takes it back out of the arguments before the call is dispatched, so MCP
// servers, native tools and devices never see it. The phrase drives the
// status line in Simple mode; when a call has none, ToolLabeler supplies one.

#include <QJsonArray>
#include <QJsonObject>
#include <QSet>
#include <QString>

#include <functional>

namespace jarvis {

class ToolStatus {
public:
    static constexpr int kMaxChars = 120;

    // The property name added to every schema.
    static QString field() { return QStringLiteral("status"); }

    // Add a required `status` string property to one tool's inputSchema.
    // A schema that already defines `status` for its own purpose is left
    // alone (the tool keeps its meaning; the label falls back to ToolLabeler).
    static QJsonObject inject(const QJsonObject &tool);
    static QJsonArray injectAll(const QJsonArray &tools);

    // True when the tool's own schema already uses a `status` property, so the
    // gateway must forward it instead of stripping it.
    static bool ownsStatus(const QJsonObject &tool);

    // Remove `status` from call arguments and return it, simplified and capped.
    // Returns "" when absent or not a string.
    static QString take(QJsonObject &args);

    // The phrase to show for a call: the model's status when given, else the
    // ToolLabeler phrase for the tool and its arguments.
    static QString phrase(const QString &status, const QString &tool, const QJsonObject &args);

    // A gateway tool description without the sentences `drop` matches (one
    // naming a sibling tool this catalog does not list). Everything else is
    // kept exactly: line breaks, bullets and spacing; a line whose every
    // sentence is dropped goes whole. "e.g." / "i.e." / "etc." / "vs." do not
    // end a sentence. Returns the description unchanged when nothing matches.
    static QString withoutSentences(const QString &description,
                                    const std::function<bool(const QString &sentence)> &drop);

    // Prompt text without the sentences that name a tool this session does
    // not have. `tools` is the session's catalog (namespaced names, matched by
    // suffix too); `known` is every tool name Cindro has anywhere, so only
    // those words count as mentions; `engine` is what the session's own
    // computer-use engine serves straight to its model (not via the gateway).
    static QString withoutUnavailableTools(const QString &text, const QSet<QString> &tools,
                                           const QSet<QString> &known, const QSet<QString> &engine);
};

} // namespace jarvis
