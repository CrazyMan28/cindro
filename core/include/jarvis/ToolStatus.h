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
#include <QString>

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
};

} // namespace jarvis
