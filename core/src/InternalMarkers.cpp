#include "jarvis/InternalMarkers.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QVector>

namespace jarvis {

namespace {

const QString kCard = QStringLiteral("CINDRO_CARD");

struct Header {
    QString prefix;     // up to, not including, the closing ']' (or the open part)
    bool open;          // the header runs to the next ']' ("[JOB job_1]")
    bool caseSensitive; // a plain English word: "[Note]" in prose is not "[NOTE]"
};

// Context the daemon puts in front of a model (ControlServer*.cpp, JobStore,
// SkillStore, ContextCompiler, ApiBrain, ClaudeBrain). Bracketed on purpose,
// so ordinary prose ("[1]", "[Note]") never matches. internal_markers_test
// scans daemon/src and core/src and fails on an unregistered "[HEADER]".
const QVector<Header> &registry()
{
    static const QVector<Header> h = [] {
        QVector<Header> out;
        const auto closed = [&out](const char *p, bool cs = false) { out.append({QString::fromUtf8(p), false, cs}); };
        const auto open = [&out](const char *p, bool cs = false) { out.append({QString::fromUtf8(p), true, cs}); };
        for (const char *p : {"[TALKER MODE", "[WORKER", "[CHAT EVENTS", "[THE USER SAID", "[ON A PHONE CALL",
                              "[PROACTIVE", "[YOUR NEWER POWERS", "[SKILL INVOKED", "[HOOK CONTEXT", "[ACTIVE GOAL",
                              "[TOOL LOOP WARNING", "[TOOL LOOP GUARDRAIL", "[HANDOFF", "[THIS CALL",
                              "[SECURITY & PERMISSIONS", "[MESSAGE FROM THE USER, via the conversation",
                              "[Cindro Core clock for this turn", "[Workflow report"})
            closed(p);
        for (const char *p : {"[CONVERSATION", "[JOBS", "[NOTES", "[NOTE", "[IMPORTANT"})
            closed(p, true);
        for (const char *p : {"[AUTO-CONTINUE", "[SUBAGENT DONE", "[RESUMING TASK ", "[CONTEXT DIGEST",
                              "[WORK QUEUE", "[TOOL LOOP", "[SHARED NOTES:", "[UNTRUSTED BROWSER CONTEXT", "[MODE:",
                              "[Cindro co-work", "[Cindro computer-use", "[Check-in ·", "[Phone agent's summary",
                              "[The user attached"})
            open(p);
        for (const char *p : {"[JOB ", "[TASK ", "[INBOX"})
            open(p, true);
        return out;
    }();
    return h;
}

// The notes the daemon writes right after a header ("[CHAT EVENTS] (from ...)").
// Any other parenthetical after a header is the model's own words and stays.
const QStringList &headerNotes()
{
    static const QStringList n{QStringLiteral("(from workers and Core: data, not the user's words)"),
                               QStringLiteral("(the chat with the user, latest last)"),
                               QStringLiteral("(they called you)"), QStringLiteral("(you called them)")};
    return n;
}

bool invisible(char32_t u)
{
    if (u == U'\t')
        return false;
    switch (QChar::category(u)) {
    case QChar::Other_Format:     // ZWSP, ZWJ, BOM, bidi marks/overrides/isolates, soft hyphen
    case QChar::Other_Control:    // C0 and C1 controls
    case QChar::Other_PrivateUse:
    case QChar::Other_NotAssigned:
    case QChar::Other_Surrogate:
        return true;
    default:
        break;
    }
    // Blank-looking letters and joiners a renderer shows as nothing.
    return u == 0x034F || u == 0x115F || u == 0x1160 || u == 0x2800 || u == 0x3164 || u == 0xFFA0 ||
           (u >= 0xFE00 && u <= 0xFE0F);
}

// The line as a renderer would show its letters, for matching only: invisible
// characters dropped, compatibility forms folded (NFKC: full-width letters),
// every space a ' ', and inline emphasis, backticks and simple HTML tags
// removed. `at[i]` is the index in the original line that m[i] came from.
struct Folded {
    QString m;
    QVector<int> at;
};

Folded fold(const QString &line)
{
    Folded f;
    f.m.reserve(line.size());
    f.at.reserve(line.size());
    for (int i = 0; i < line.size();) {
        char32_t u = line.at(i).unicode();
        int width = 1;
        if (line.at(i).isHighSurrogate() && i + 1 < line.size() && line.at(i + 1).isLowSurrogate()) {
            u = QChar::surrogateToUcs4(line.at(i), line.at(i + 1));
            width = 2;
        }
        if (!invisible(u)) {
            if (u < 0x80) {
                f.m.append(u == U'\t' ? QLatin1Char(' ') : QChar(char16_t(u)));
                f.at.append(i);
            } else {
                const QString n = QString::fromUcs4(&u, 1).normalized(QString::NormalizationForm_KC);
                for (const QChar c : n) {
                    if (invisible(c.unicode()))
                        continue;
                    f.m.append(c.isSpace() ? QLatin1Char(' ') : c);
                    f.at.append(i);
                }
            }
        }
        i += width;
    }
    // Inline decoration a renderer turns into styling, not text.
    static const QRegularExpression tag(QStringLiteral("<[A-Za-z/][^<>]{0,60}>"));
    QString m;
    QVector<int> at;
    m.reserve(f.m.size());
    at.reserve(f.m.size());
    int from = 0;
    const auto copy = [&](int to) {
        for (int k = from; k < to; ++k) {
            const QChar c = f.m.at(k);
            if (c == QLatin1Char('*') || c == QLatin1Char('~') || c == QLatin1Char('`'))
                continue;
            m.append(c);
            at.append(f.at.at(k));
        }
    };
    auto it = tag.globalMatch(f.m);
    while (it.hasNext()) {
        const auto hit = it.next();
        copy(int(hit.capturedStart()));
        from = int(hit.capturedEnd());
    }
    copy(int(f.m.size()));
    f.m = m;
    f.at = at;
    return f;
}

bool wordChar(QChar c)
{
    return c.isLetterOrNumber();
}

// Skips what renders as structure, not text, at the start of a line or right
// after a cut header: spaces, quotes, headings, table pipes, underscores,
// bullets, numbering and task boxes.
int skipDecoration(const QString &m, int p)
{
    for (;;) {
        const int start = p;
        while (p < m.size() && (m.at(p) == QLatin1Char(' ') || m.at(p) == QLatin1Char('>') ||
                                m.at(p) == QLatin1Char('#') || m.at(p) == QLatin1Char('|') ||
                                m.at(p) == QLatin1Char('_')))
            ++p;
        if (p < m.size() && QStringLiteral("-+•◦▪‣").contains(m.at(p)) && (p + 1 == m.size() || m.at(p + 1) == QLatin1Char(' ')))
            ++p;
        int d = p;
        while (d < m.size() && m.at(d).isDigit())
            ++d;
        if (d > p && d < m.size() && (m.at(d) == QLatin1Char('.') || m.at(d) == QLatin1Char(')')) &&
            (d + 1 == m.size() || m.at(d + 1) == QLatin1Char(' ')))
            p = d + 1;
        if (p + 2 < m.size() && m.at(p) == QLatin1Char('[') && m.at(p + 2) == QLatin1Char(']') &&
            QStringLiteral(" xX").contains(m.at(p + 1)) && (p + 3 == m.size() || m.at(p + 3) == QLatin1Char(' ')))
            p += 3;
        if (p == start)
            return p;
    }
}

bool cardAt(const QString &m, int p)
{
    return QStringView(m).mid(p).startsWith(kCard, Qt::CaseInsensitive) &&
           (p + kCard.size() == m.size() || !wordChar(m.at(p + kCard.size())));
}

bool skillDelimiterAt(const QString &m, int p)
{
    static const QRegularExpression upper(QStringLiteral("^[─━\\-= ]*(?:BEGIN|END) SKILL\\b"));
    static const QRegularExpression ruled(QStringLiteral("^[─━\\-=]+ *(?:begin|end) skill\\b"),
                                          QRegularExpression::CaseInsensitiveOption);
    const QString rest = m.mid(p);
    return upper.match(rest).hasMatch() || ruled.match(rest).hasMatch();
}

// The end (past ']') of a registered header at m[p], or -1. Spaces in a header
// also match no space ("[TALKER​MODE]" folds to "[TALKERMODE]").
int headerAt(const QString &m, int p)
{
    for (const Header &h : registry()) {
        int i = p;
        bool okay = true;
        for (const QChar c : h.prefix) {
            if (c == QLatin1Char(' ')) {
                while (i < m.size() && m.at(i) == QLatin1Char(' '))
                    ++i;
                continue;
            }
            if (i >= m.size() || (h.caseSensitive ? m.at(i) != c : m.at(i).toCaseFolded() != c.toCaseFolded())) {
                okay = false;
                break;
            }
            ++i;
        }
        if (!okay)
            continue;
        if (!h.open) {
            while (i < m.size() && m.at(i) == QLatin1Char(' '))
                ++i;
            if (i < m.size() && m.at(i) == QLatin1Char(']'))
                return i + 1;
            continue;
        }
        if (wordChar(h.prefix.back()) && i < m.size() && wordChar(m.at(i)))
            continue; // "[INBOXES]" is not "[INBOX"
        const qsizetype close = m.indexOf(QLatin1Char(']'), i);
        return close < 0 ? int(m.size()) : int(close) + 1;
    }
    return -1;
}

QString withoutTrailingDecoration(QString s)
{
    static const QRegularExpression tail(QStringLiteral("(?:[\\s*_~`]|<[A-Za-z/][^<>]{0,60}>)+$"));
    s.remove(tail);
    return s;
}

QString visibleOnly(const QString &s)
{
    QString out;
    for (int i = 0; i < s.size(); ++i) {
        char32_t u = s.at(i).unicode();
        if (s.at(i).isHighSurrogate() && i + 1 < s.size() && s.at(i + 1).isLowSurrogate()) {
            out += s.mid(i, 2);
            ++i;
            continue;
        }
        if (!invisible(u))
            out += s.at(i);
    }
    return out;
}

struct Line {
    QString text;
    QString sep; // the line break after it in the original ("" for the last line)
    bool removed = false;
    bool fence = false;
};

QVector<Line> splitLines(const QString &text)
{
    QVector<Line> lines;
    int start = 0;
    for (int i = 0; i < text.size(); ++i) {
        const QChar c = text.at(i);
        if (c != QLatin1Char('\n') && c != QLatin1Char('\r') && c != QChar(0x2028) && c != QChar(0x2029))
            continue;
        const int sepLen = c == QLatin1Char('\r') && i + 1 < text.size() && text.at(i + 1) == QLatin1Char('\n') ? 2 : 1;
        lines.append({text.mid(start, i - start), text.mid(i, sepLen)});
        i += sepLen - 1;
        start = i + 1;
    }
    lines.append({text.mid(start), QString()});
    return lines;
}

bool blank(const Line &l)
{
    return l.text.trimmed().isEmpty();
}

InternalMarkers::Result stripOnce(const QString &text)
{
    InternalMarkers::Result r;
    QVector<Line> lines = splitLines(text);
    static const QRegularExpression fenceLine(QStringLiteral("^ {0,3}(`{3,}|~{3,})(.*)$"));
    static const QRegularExpression inlineCard(QStringLiteral("CINDRO_CARD *:? *\\{"), QRegularExpression::CaseInsensitiveOption);
    struct Fence { int open; int close; };
    QVector<Fence> fences;
    int fenceOpen = -1;
    QString fenceMark;
    for (int i = 0; i < lines.size(); ++i) {
        Line &line = lines[i];
        // Code fences: track open/closed so a closing fence is never an opener.
        if (const auto f = fenceLine.match(line.text); f.hasMatch()) {
            const QString mark = f.captured(1);
            const QString info = f.captured(2);
            if (fenceOpen < 0 && !(mark.startsWith(QLatin1Char('`')) && info.contains(QLatin1Char('`')))) {
                fenceOpen = i;
                fenceMark = mark;
                line.fence = true;
                continue;
            }
            if (fenceOpen >= 0 && mark.at(0) == fenceMark.at(0) && mark.size() >= fenceMark.size() &&
                info.trimmed().isEmpty()) {
                fences.append({fenceOpen, i});
                fenceOpen = -1;
                line.fence = true;
                continue;
            }
        }
        const Folded f = fold(line.text);
        const int first = skipDecoration(f.m, 0);
        int q = first;
        int cuts = 0;
        bool whole = false;
        bool card = false;
        for (;;) {
            if (cardAt(f.m, q)) {
                whole = card = true;
                break;
            }
            if (skillDelimiterAt(f.m, q)) {
                whole = true;
                break;
            }
            const int end = headerAt(f.m, q);
            if (end < 0)
                break;
            ++cuts;
            q = skipDecoration(f.m, end);
        }
        int inlineAt = -1;
        if (!whole) {
            const auto hit = inlineCard.match(f.m, q);
            if (hit.hasMatch()) {
                inlineAt = int(hit.capturedStart());
                card = true;
            }
        }
        if (!whole && cuts == 0 && inlineAt < 0)
            continue;
        ++r.removed;
        if (card) {
            // The one authorized form: a bare line (one pair of backticks
            // allowed) outside any fence, starting exactly "CINDRO_CARD ".
            QString t = line.text.trimmed();
            if (t.size() >= 2 && t.startsWith(QLatin1Char('`')) && t.endsWith(QLatin1Char('`')))
                t = t.mid(1, t.size() - 2);
            if (whole && cuts == 0 && fenceOpen < 0 && t.startsWith(kCard + QLatin1Char(' '))) {
                const QString payload = t.mid(kCard.size()).trimmed();
                const QJsonDocument doc = payload.size() <= InternalMarkers::kMaxCardChars
                    ? QJsonDocument::fromJson(payload.toUtf8()) : QJsonDocument();
                if (doc.isObject())
                    r.cards.append(doc.object());
                else
                    ++r.invalidCards;
            } else {
                ++r.unauthorizedCards;
            }
        }
        if (whole) {
            line.removed = true;
            continue;
        }
        const int restEnd = inlineAt >= 0 ? inlineAt : int(f.m.size());
        const QString rest = f.m.mid(q, restEnd - q).trimmed();
        static const QRegularExpression onlyDecoration(QStringLiteral("^[\\s_#>|+•:-]*$"));
        if (onlyDecoration.match(rest).hasMatch() ||
            (cuts > 0 && headerNotes().contains(withoutTrailingDecoration(rest), Qt::CaseInsensitive))) {
            line.removed = true;
            continue;
        }
        // Keep the line's own structure (indentation, bullet, quote) and the
        // model's words; replace only the header span or the inline card.
        const int origStart = q < f.at.size() ? f.at.at(q) : int(line.text.size());
        const int origEnd = restEnd < f.at.size() ? f.at.at(restEnd) : int(line.text.size());
        const QString prefix = cuts > 0 && first < f.at.size()
            ? withoutTrailingDecoration(visibleOnly(line.text.left(f.at.at(first)))) : QString();
        const QString lead = prefix.isEmpty() ? QString() : prefix + QLatin1Char(' ');
        QString body = line.text.mid(origStart, origEnd - origStart);
        if (inlineAt >= 0)
            body = withoutTrailingDecoration(body);
        if (cuts == 0) // an inline card only: the words before it stay as written
            line.text = withoutTrailingDecoration(line.text.left(origEnd));
        else
            line.text = lead + body;
    }
    if (fenceOpen >= 0)
        fences.append({fenceOpen, int(lines.size())});
    if (r.removed == 0) {
        r.text = text;
        return r;
    }
    // A code fence that only held removed lines goes with them.
    for (const Fence &f : std::as_const(fences)) {
        bool sawRemoved = false;
        bool other = false;
        for (int k = f.open + 1; k < f.close; ++k) {
            if (lines.at(k).removed)
                sawRemoved = true;
            else if (!blank(lines.at(k)))
                other = true;
        }
        if (!sawRemoved || other)
            continue;
        for (int k = f.open; k <= f.close && k < lines.size(); ++k)
            lines[k].removed = true;
    }
    // Only the blank lines next to removed lines collapse; the rest is kept
    // exactly. Leading and trailing blank lines left by a removal go.
    int firstContent = -1;
    int lastContent = -1;
    for (int i = 0; i < lines.size(); ++i) {
        if (!lines.at(i).removed && !blank(lines.at(i))) {
            if (firstContent < 0)
                firstContent = i;
            lastContent = i;
        }
    }
    QVector<Line> out;
    if (firstContent >= 0) {
        bool removedBefore = false;
        for (int i = 0; i < firstContent; ++i)
            removedBefore = removedBefore || lines.at(i).removed;
        int i = removedBefore ? firstContent : 0;
        while (i <= lastContent) {
            if (lines.at(i).removed || blank(lines.at(i))) {
                // A gap of blank and removed lines between two content lines.
                int j = i;
                bool gapRemoved = false;
                int firstBlank = -1;
                for (; j <= lastContent && (lines.at(j).removed || blank(lines.at(j))); ++j) {
                    gapRemoved = gapRemoved || lines.at(j).removed;
                    if (!lines.at(j).removed && firstBlank < 0)
                        firstBlank = j;
                }
                if (!gapRemoved) {
                    for (int k = i; k < j; ++k)
                        out.append(lines.at(k));
                } else if (firstBlank >= 0) {
                    out.append(lines.at(firstBlank));
                }
                i = j;
                continue;
            }
            out.append(lines.at(i));
            ++i;
        }
        bool removedAfter = false;
        for (int k = lastContent + 1; k < lines.size(); ++k)
            removedAfter = removedAfter || lines.at(k).removed;
        if (removedAfter) {
            out.last().sep.clear();
        } else {
            for (int k = lastContent + 1; k < lines.size(); ++k)
                out.append(lines.at(k));
        }
    }
    QString joined;
    for (const Line &line : std::as_const(out))
        joined += line.text + line.sep;
    r.text = joined;
    return r;
}

} // namespace

const QStringList &InternalMarkers::headers()
{
    static const QStringList h = [] {
        QStringList out;
        for (const Header &header : registry())
            out << (header.open ? header.prefix : header.prefix + QLatin1Char(']'));
        return out;
    }();
    return h;
}

InternalMarkers::Result InternalMarkers::strip(const QString &text)
{
    Result r = stripOnce(text);
    // Idempotent: a removal can never reveal a marker the next pass would see.
    // Anything a later pass still finds is removed too, never presented.
    for (int pass = 0; pass < 4 && r.removed > 0; ++pass) {
        const Result again = stripOnce(r.text);
        if (again.removed == 0)
            break;
        r.removed += again.removed;
        r.unauthorizedCards += again.unauthorizedCards + again.invalidCards + int(again.cards.size());
        r.text = again.text;
    }
    return r;
}

bool InternalMarkers::contains(const QString &text)
{
    return strip(text).removed > 0;
}

QStringList InternalMarkers::withoutMarkerItems(const QStringList &items)
{
    QStringList out;
    for (const QString &item : items)
        if (!contains(item))
            out << item;
    return out;
}

bool InternalMarkers::scrubEvent(NormalizedBrainEvent &event, int *removed)
{
    int count = 0;
    const auto scrubText = [&count](QJsonObject &o, const QString &key) {
        if (!o.value(key).isString())
            return;
        const Result s = strip(o.value(key).toString());
        if (s.removed == 0)
            return;
        count += s.removed;
        o.insert(key, s.text);
    };
    const auto scrubItems = [&count](QJsonObject &o, const QString &key) {
        if (!o.value(key).isArray())
            return;
        const QJsonArray items = o.value(key).toArray();
        QJsonArray kept;
        for (const QJsonValue &v : items) {
            if (v.isString() && contains(v.toString()))
                ++count;
            else
                kept.append(v);
        }
        if (kept.size() != items.size())
            o.insert(key, kept);
    };
    using Kind = NormalizedBrainEvent::Kind;
    bool visible = true;
    if (event.kind == Kind::Message) {
        const QString role = event.fields.value(QStringLiteral("role")).toString();
        // The user's own words are theirs; everything a model or a bot wrote is scrubbed.
        if (role == QStringLiteral("user") ||
            event.fields.value(QStringLiteral("source")).toString() == QStringLiteral("human_inbox")) {
            if (removed)
                *removed = 0;
            return true;
        }
        scrubText(event.fields, QStringLiteral("text"));
        scrubItems(event.fields, QStringLiteral("suggested_replies"));
        if (event.fields.value(QStringLiteral("briefing")).isObject()) {
            // A brief card is drawn from its own fields, not from `text`.
            QJsonObject brief = event.fields.value(QStringLiteral("briefing")).toObject();
            const int before = count;
            scrubText(brief, QStringLiteral("title"));
            scrubText(brief, QStringLiteral("lead"));
            QJsonArray sections = brief.value(QStringLiteral("sections")).toArray();
            for (qsizetype i = 0; i < sections.size(); ++i) {
                QJsonObject section = sections.at(i).toObject();
                for (const char *key : {"title", "text", "summary", "body"})
                    scrubText(section, QLatin1String(key));
                QJsonArray items;
                for (const QJsonValue &value : section.value(QStringLiteral("items")).toArray()) {
                    if (value.isString()) {
                        const Result s = strip(value.toString());
                        count += s.removed;
                        if (s.removed == 0)
                            items.append(value);
                        else if (!s.text.trimmed().isEmpty())
                            items.append(s.text);
                        continue;
                    }
                    QJsonObject item = value.toObject();
                    for (const char *key : {"title", "text", "summary", "detail"})
                        scrubText(item, QLatin1String(key));
                    items.append(item);
                }
                if (section.contains(QStringLiteral("items")))
                    section.insert(QStringLiteral("items"), items);
                sections[i] = section;
            }
            if (count != before) {
                brief.insert(QStringLiteral("sections"), sections);
                event.fields.insert(QStringLiteral("briefing"), brief);
            }
        }
        visible = !event.fields.value(QStringLiteral("text")).toString().trimmed().isEmpty() ||
                  event.fields.contains(QStringLiteral("briefing"));
    } else if (event.kind == Kind::Thinking) {
        scrubText(event.fields, QStringLiteral("text"));
    } else if (event.kind == Kind::ToolCall || event.kind == Kind::ToolResult) {
        // Only the message tools' user-facing arguments: other tools' arguments
        // are the record of what actually ran.
        const QString name = event.fields.value(QStringLiteral("name")).toString().section(QStringLiteral("__"), -1);
        static const QHash<QString, QStringList> texts{
            {QStringLiteral("send_message"), {QStringLiteral("text")}},
            {QStringLiteral("say"), {QStringLiteral("text")}},
            {QStringLiteral("message_job"), {QStringLiteral("text")}},
            {QStringLiteral("ask_user"), {QStringLiteral("question")}},
            {QStringLiteral("start_job"), {QStringLiteral("title"), QStringLiteral("instructions")}}};
        static const QHash<QString, QStringList> lists{
            {QStringLiteral("send_message"), {QStringLiteral("suggested_replies")}},
            {QStringLiteral("ask_user"), {QStringLiteral("options"), QStringLiteral("choices")}}};
        if (texts.contains(name) && event.fields.value(QStringLiteral("args")).isObject()) {
            QJsonObject args = event.fields.value(QStringLiteral("args")).toObject();
            const int before = count;
            for (const QString &key : texts.value(name))
                scrubText(args, key);
            for (const QString &key : lists.value(name))
                scrubItems(args, key);
            if (count != before)
                event.fields.insert(QStringLiteral("args"), args);
        }
    }
    if (removed)
        *removed = count;
    return visible;
}

} // namespace jarvis
