#include "jarvis/ToolStatus.h"

#include <QRegularExpression>
#include "jarvis/ToolLabeler.h"

namespace jarvis {

namespace {
const char *kDescription =
    "Required. What you are doing with this call, in a few plain words for the user, "
    "for example \"Reading your notes\" or \"Checking tomorrow's calendar\". Not passed to the tool.";
} // namespace

bool ToolStatus::ownsStatus(const QJsonObject &tool)
{
    const QJsonObject schema = tool.value(QStringLiteral("inputSchema")).toObject();
    const QJsonObject props = schema.value(QStringLiteral("properties")).toObject();
    const QJsonValue existing = props.value(field());
    // Ours is marked so a re-injected list is not mistaken for a tool's own field.
    return existing.isObject() && !existing.toObject().value(QStringLiteral("x-cindro-status")).toBool();
}

QJsonObject ToolStatus::inject(const QJsonObject &tool)
{
    if (ownsStatus(tool))
        return tool;
    QJsonObject out = tool;
    QJsonObject schema = tool.value(QStringLiteral("inputSchema")).toObject();
    if (!schema.contains(QStringLiteral("type")))
        schema.insert(QStringLiteral("type"), QStringLiteral("object"));
    QJsonObject props = schema.value(QStringLiteral("properties")).toObject();
    props.insert(field(), QJsonObject{
        {QStringLiteral("type"), QStringLiteral("string")},
        {QStringLiteral("description"), QString::fromLatin1(kDescription)},
        {QStringLiteral("maxLength"), kMaxChars},
        {QStringLiteral("x-cindro-status"), true},
    });
    schema.insert(QStringLiteral("properties"), props);
    QJsonArray required = schema.value(QStringLiteral("required")).toArray();
    if (!required.contains(field()))
        required.prepend(field());
    schema.insert(QStringLiteral("required"), required);
    out.insert(QStringLiteral("inputSchema"), schema);
    return out;
}

QJsonArray ToolStatus::injectAll(const QJsonArray &tools)
{
    QJsonArray out;
    for (const QJsonValue &t : tools)
        out.append(t.isObject() ? QJsonValue(inject(t.toObject())) : t);
    return out;
}

QString ToolStatus::take(QJsonObject &args)
{
    const QJsonValue v = args.value(field());
    args.remove(field());
    if (!v.isString())
        return QString();
    return v.toString().simplified().left(kMaxChars);
}

QString ToolStatus::phrase(const QString &status, const QString &tool, const QJsonObject &args)
{
    const QString s = status.simplified();
    if (!s.isEmpty())
        return s.left(kMaxChars);
    return ToolLabeler::label(tool, args);
}

QString ToolStatus::withoutSentences(const QString &description,
                                     const std::function<bool(const QString &)> &drop)
{
    // A sentence ends at . ! or ? followed by whitespace, unless the word is a
    // known abbreviation, and at a line break, unless the line is hard-wrapped
    // prose (it has not ended and the next line starts lower-case). Indentation
    // and a bullet or number at a line's start are layout, not sentence text.
    static const QRegularExpression abbreviation(QStringLiteral("(?:^|[\\s(])(?:e\\.g|i\\.e|etc|vs|cf|approx)\\.$"),
                                                 QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression lead(QStringLiteral("\\G[ \\t]*(?:(?:[-*+\\x{2022}]|\\d+[.)])[ \\t]+)?"));
    static const QRegularExpression bare(QStringLiteral("^[ \\t]*(?:[-*+\\x{2022}]|\\d+[.)])?[ \\t]*$"));
    const QChar removed(0x1);
    const QString &text = description;
    const int n = int(text.size());
    QString out;
    bool changed = false;
    int i = 0;
    const auto layoutAt = [&](int at) { return int(lead.match(text, at).capturedLength()); };
    const auto continues = [&](int newline) {
        int prev = newline - 1;
        while (prev >= 0 && (text.at(prev) == QLatin1Char(' ') || text.at(prev) == QLatin1Char('\t')))
            --prev;
        if (prev < 0 || text.at(prev) == QLatin1Char('\n') || QStringLiteral(".!?:").contains(text.at(prev)))
            return false;
        int next = newline + 1;
        while (next < n && (text.at(next) == QLatin1Char(' ') || text.at(next) == QLatin1Char('\t')))
            ++next;
        if (next >= n || !text.at(next).isLower())
            return false;
        return layoutAt(newline + 1) == next - newline - 1; // no bullet: plain wrapped text
    };
    while (i < n) {
        if (text.at(i) == QLatin1Char('\n')) {
            out += QLatin1Char('\n');
            ++i;
            continue;
        }
        // Layout at a line's start stays.
        if (i == 0 || text.at(i - 1) == QLatin1Char('\n')) {
            const int layout = layoutAt(i);
            out += text.mid(i, layout);
            i += layout;
            if (i >= n || text.at(i) == QLatin1Char('\n'))
                continue;
        }
        // One sentence: [i, stop), plus the spaces after it.
        int stop = i;
        while (stop < n) {
            const QChar c = text.at(stop);
            if (c == QLatin1Char('\n')) {
                if (continues(stop)) { ++stop; continue; }
                break;
            }
            ++stop;
            if ((c == QLatin1Char('.') || c == QLatin1Char('!') || c == QLatin1Char('?')) &&
                (stop >= n || text.at(stop).isSpace()) && !abbreviation.match(text.left(stop)).hasMatch())
                break;
        }
        int next = stop;
        while (next < n && (text.at(next) == QLatin1Char(' ') || text.at(next) == QLatin1Char('\t')))
            ++next;
        const QString sentence = text.mid(i, next - i);
        if (drop(sentence.trimmed())) {
            out += removed;
            changed = true;
        } else {
            out += sentence;
        }
        i = next;
    }
    if (!changed)
        return description;
    // Lines a removal touched lose their trailing space; one left with no
    // words (or only its bullet) goes whole.
    QStringList kept;
    for (QString line : out.split(QLatin1Char('\n'))) {
        if (!line.contains(removed)) {
            kept.append(line);
            continue;
        }
        line.remove(removed);
        while (!line.isEmpty() && line.back().isSpace())
            line.chop(1);
        if (!bare.match(line).hasMatch())
            kept.append(line);
    }
    return kept.join(QLatin1Char('\n'));
}

QString ToolStatus::withoutUnavailableTools(const QString &text, const QSet<QString> &tools,
                                            const QSet<QString> &known, const QSet<QString> &engine)
{
    QSet<QString> suffixes;
    for (const QString &name : tools)
        suffixes.insert(name.section(QStringLiteral("__"), -1));
    // `server__tool` (either part may be one word), or a bare snake_case word.
    static const QRegularExpression mention(QStringLiteral(
        "(?<![A-Za-z0-9_])(?:([a-z][a-z0-9]*(?:_[a-z0-9]+)*)__([a-z][a-z0-9]*(?:_[a-z0-9]+)*)"
        "|([a-z][a-z0-9]*(?:_[a-z0-9]+)+))(?![A-Za-z0-9_])"));
    const auto missing = [&](const QString &sentence) {
        auto it = mention.globalMatch(sentence);
        while (it.hasNext()) {
            const auto hit = it.next();
            if (!hit.captured(2).isEmpty()) {
                if (!tools.contains(hit.captured(0)))
                    return true;
                continue;
            }
            const QString bare = hit.captured(3);
            if (!known.contains(bare) && !suffixes.contains(bare))
                continue; // not a tool name: an ordinary word
            if (!suffixes.contains(bare) && !engine.contains(bare))
                return true;
        }
        return false;
    };
    return withoutSentences(text, missing);
}

} // namespace jarvis
