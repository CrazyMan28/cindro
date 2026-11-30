#pragma once

// ToolLabeler (E13.07) — the human activity label every tool_call event carries
// ("Checking your schedule"), so Simple mode never invents text. Every built-in
// tool (computer-use engine, Claude and Codex natives) maps; an unknown tool
// falls back to its name.

#include <QJsonObject>
#include <QString>

namespace jarvis {

class ToolLabeler {
public:
    // A short present-tense label. mcp__server__tool and server.tool prefixes are stripped.
    static QString label(const QString &tool, const QJsonObject &args = {});
    // True when the label came from a rule (not the name fallback).
    static bool known(const QString &tool);
};

} // namespace jarvis
