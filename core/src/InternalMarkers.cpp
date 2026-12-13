#include "jarvis/InternalMarkers.h"

#include <QJsonDocument>
#include <QRegularExpression>
#include <QVector>

namespace jarvis {

namespace {

const QString kCard = QStringLiteral("CINDRO_CARD");

// Headers whose end is open ("[AUTO-CONTINUE 2/5]", "[JOB job_...]"): cut
// through the closing bracket.
const QStringList &openHeaders()
{
    static const QStringList h{QStringLiteral("[AUTO-CONTINUE"), QStringLiteral("[INBOX ·"),
                               QStringLiteral("[JOB job_")};
    return h;
}

// The line as a model would decorate it: list bullets, quotes, numbering and
// inline-code backticks are not part of the marker.
QString undecorate(const QString &line)
{
    static const QRegularExpression deco(QStringLiteral("^(?:(?:[-*•>]|\\d+[.)])\\s+)+"));
    QString t = line.trimmed();
    t.remove(deco);
    while (t.startsWith(QLatin1Char('`')))
        t.remove(0, 1);
    while (t.endsWith(QLatin1Char('`')))
        t.chop(1);
    return t.trimmed();
}

struct Line {
    QString text;
    bool removed = false;
};

} // namespace

const QStringList &InternalMarkers::headers()
{
    // Context the daemon puts in front of a model (ControlServer*.cpp,
    // SkillStore, ContextCompiler). Upper-case and bracketed on purpose, so
    // ordinary prose ("[1]", "[Note]") never matches.
    static const QStringList h{
        QStringLiteral("[TALKER MODE]"), QStringLiteral("[WORKER]"), QStringLiteral("[CHAT EVENTS]"),
        QStringLiteral("[THE USER SAID]"), QStringLiteral("[ON A PHONE CALL]"), QStringLiteral("[PROACTIVE]"),
        QStringLiteral("[YOUR NEWER POWERS]"), QStringLiteral("[SKILL INVOKED]"), QStringLiteral("[SUBAGENT DONE]"),
        QStringLiteral("[HOOK CONTEXT]"), QStringLiteral("[ACTIVE GOAL]"), QStringLiteral("[TOOL LOOP WARNING]"),
        QStringLiteral("[TOOL LOOP GUARDRAIL]"), QStringLiteral("[HANDOFF]"), QStringLiteral("[CONVERSATION]"),
        QStringLiteral("[JOBS]"), QStringLiteral("[THIS CALL]")};
    return h;
}

InternalMarkers::Result InternalMarkers::strip(const QString &text)
{
    static const QRegularExpression card(QStringLiteral("^CINDRO_CARD(?=$|[\\s:{])"),
                                         QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression skillDelimiter(QStringLiteral("^[─━\\-=\\s]*(?:BEGIN|END) SKILL\\b"));
    Result r;
    QVector<Line> lines;
    const QStringList raw = text.split(QLatin1Char('\n'));
    lines.reserve(raw.size());
    for (const QString &line : raw) {
        const QString t = undecorate(line);
        if (t.isEmpty() || (!t.startsWith(QLatin1Char('[')) && !t.contains(QStringLiteral("SKILL")) &&
                            !t.startsWith(kCard, Qt::CaseInsensitive))) {
            lines.append({line, false});
            continue;
        }
        if (card.match(t).hasMatch()) {
            ++r.removed;
            lines.append({QString(), true});
            if (!t.startsWith(kCard)) // lower-case variants are removed, never presented
                continue;
            QString payload = t.mid(kCard.size()).trimmed();
            if (payload.startsWith(QLatin1Char(':')))
                payload = payload.mid(1).trimmed();
            const QJsonDocument doc = payload.size() <= kMaxCardChars
                ? QJsonDocument::fromJson(payload.toUtf8()) : QJsonDocument();
            if (doc.isObject())
                r.cards.append(doc.object());
            else
                ++r.invalidCards;
            continue;
        }
        if (skillDelimiter.match(t).hasMatch()) {
            ++r.removed;
            lines.append({QString(), true});
            continue;
        }
        QString rest;
        bool matched = false;
        for (const QString &h : headers()) {
            if (t.startsWith(h)) {
                rest = t.mid(h.size()).trimmed();
                matched = true;
                break;
            }
        }
        if (!matched) {
            for (const QString &h : openHeaders()) {
                if (t.startsWith(h)) {
                    const qsizetype close = t.indexOf(QLatin1Char(']'));
                    rest = close < 0 ? QString() : t.mid(close + 1).trimmed();
                    matched = true;
                    break;
                }
            }
        }
        if (!matched) {
            lines.append({line, false});
            continue;
        }
        ++r.removed;
        // A header alone, or followed only by its own "(...)" note, goes; any
        // words after it are the model's and stay.
        if (rest.isEmpty() || (rest.startsWith(QLatin1Char('(')) && rest.endsWith(QLatin1Char(')'))))
            lines.append({QString(), true});
        else
            lines.append({rest, false});
    }
    if (r.removed == 0) {
        r.text = text;
        return r;
    }
    // A code fence that only held removed lines goes with them.
    static const QRegularExpression fenceOpen(QStringLiteral("^```[\\w+.-]*$"));
    for (int i = 0; i < lines.size(); ++i) {
        if (lines.at(i).removed || !fenceOpen.match(lines.at(i).text.trimmed()).hasMatch())
            continue;
        bool sawRemoved = false;
        int j = i + 1;
        for (; j < lines.size(); ++j) {
            if (lines.at(j).removed) {
                sawRemoved = true;
                continue;
            }
            if (!lines.at(j).text.trimmed().isEmpty())
                break;
        }
        if (sawRemoved && j < lines.size() && lines.at(j).text.trimmed() == QStringLiteral("```")) {
            for (int k = i; k <= j; ++k)
                lines[k].removed = true;
            i = j;
        }
    }
    QStringList kept;
    for (const Line &line : std::as_const(lines))
        if (!line.removed)
            kept.append(line.text);
    static const QRegularExpression blankRun(QStringLiteral("\\n[ \\t]*\\n(?:[ \\t]*\\n)+"));
    r.text = kept.join(QLatin1Char('\n')).replace(blankRun, QStringLiteral("\n\n")).trimmed();
    return r;
}

bool InternalMarkers::contains(const QString &text)
{
    return strip(text).removed > 0;
}

} // namespace jarvis
