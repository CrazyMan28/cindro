// E16.26 benchmark on REAL sessions: compiled context vs naive history
// injection. Input: Claude Code session transcripts (JSONL, one event per line)
// or Cindro session exports. Prints NUMBERS ONLY (no content leaves).
//
//   memory_bench <file.jsonl>... [--keep 8] [--digest 6000]
//
// Per assistant turn t:
//   naive    = every earlier message re-sent (what a stateless re-injection costs)
//   compiled = Compactor digest of everything older than the last K messages
//              + the last K messages verbatim (what Cindro's ApiBrain sends)
// Evidence recall: of the exact identifiers (paths, issue numbers, URLs, commit
// hashes next to "commit"/"fix") that appeared before the compacted window, the
// share still present VERBATIM in the compiled context — the rest is one
// history_expand away.
#include "jarvis/ContextCompiler.h"

#include <QCoreApplication>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSet>
#include <cstdio>

using namespace jarvis;

static QString textOf(const QJsonValue &c)
{
    if (c.isString())
        return c.toString();
    QStringList parts;
    for (const QJsonValue &v : c.toArray()) {
        const QJsonObject o = v.toObject();
        const QString t = o.value(QStringLiteral("type")).toString();
        if (t == QStringLiteral("text"))
            parts << o.value(QStringLiteral("text")).toString();
        else if (t == QStringLiteral("tool_use"))
            parts << QString::fromUtf8(QJsonDocument(o.value(QStringLiteral("input")).toObject()).toJson(QJsonDocument::Compact));
        else if (t == QStringLiteral("tool_result"))
            parts << textOf(o.value(QStringLiteral("content")));
    }
    return parts.join(QLatin1Char('\n'));
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    int keep = 8, digestChars = 6000;
    QStringList files;
    for (int i = 1; i < argc; ++i) {
        const QString a = QString::fromLocal8Bit(argv[i]);
        if (a == QStringLiteral("--keep") && i + 1 < argc)
            keep = QString::fromLocal8Bit(argv[++i]).toInt();
        else if (a == QStringLiteral("--digest") && i + 1 < argc)
            digestChars = QString::fromLocal8Bit(argv[++i]).toInt();
        else
            files << a;
    }
    static const QRegularExpression idRe(QStringLiteral(
        "(https?://[^\\s\"')]+|\\b[\\w./-]+\\.(?:cpp|h|py|kt|qml|md|ts|json|go|sh|toml|yml)(?::\\d+)?\\b|(?<![\\w/])#\\d{2,6}\\b)"));
    qint64 allNaive = 0, allCompiled = 0;
    int allTurns = 0, allIds = 0, allKept = 0, sessions = 0;
    std::printf("%-6s %7s %9s %12s %12s %7s %9s\n", "file", "msgs", "turns", "naive_tok", "compiled_tok", "ratio", "id_recall");
    for (const QString &f : files) {
        QFile in(f);
        if (!in.open(QIODevice::ReadOnly))
            continue;
        QJsonArray msgs;
        while (!in.atEnd()) {
            const QJsonObject e = QJsonDocument::fromJson(in.readLine()).object();
            const QString type = e.value(QStringLiteral("type")).toString();
            if (type != QStringLiteral("user") && type != QStringLiteral("assistant"))
                continue;
            const QJsonObject m = e.value(QStringLiteral("message")).toObject();
            QString role = m.value(QStringLiteral("role")).toString(type);
            const QJsonValue c = m.value(QStringLiteral("content"));
            if (c.isArray() && !c.toArray().isEmpty() &&
                c.toArray().at(0).toObject().value(QStringLiteral("type")).toString() == QStringLiteral("tool_result"))
                role = QStringLiteral("tool");
            const QString t = textOf(c);
            if (!t.trimmed().isEmpty())
                msgs.append(QJsonObject{{QStringLiteral("role"), role}, {QStringLiteral("content"), t}});
        }
        if (msgs.size() < keep + 4)
            continue;
        ++sessions;
        qint64 naive = 0, compiled = 0;
        int turns = 0, ids = 0, keptIds = 0;
        // Sample every 10th assistant turn past the window (the Compactor is the
        // expensive part; a sample keeps the run short on big sessions).
        for (int t = keep + 1; t < msgs.size(); ++t) {
            if (msgs.at(t).toObject().value(QStringLiteral("role")).toString() != QStringLiteral("assistant"))
                continue;
            if (++turns % 10 != 0 && t != msgs.size() - 1)
                continue;
            QJsonArray before, tail;
            for (int i = 0; i < t; ++i)
                (i < t - keep ? before : tail).append(msgs.at(i));
            const int n = TokenEstimator::estimateMessages(before) + TokenEstimator::estimateMessages(tail);
            const CompactionResult cr = Compactor::compact(before, digestChars);
            const int c = TokenEstimator::estimate(cr.digest) + 4 + TokenEstimator::estimateMessages(tail);
            naive += n;
            compiled += c;
            QSet<QString> seen;
            for (const QJsonValue &v : before)
                if (v.toObject().value(QStringLiteral("role")).toString() != QStringLiteral("tool")) {
                    auto it = idRe.globalMatch(v.toObject().value(QStringLiteral("content")).toString());
                    while (it.hasNext())
                        seen.insert(it.next().captured(0));
                }
            QString ctx = cr.digest;
            for (const QJsonValue &v : tail)
                ctx += v.toObject().value(QStringLiteral("content")).toString();
            for (const QString &id : seen) {
                ++ids;
                if (ctx.contains(id))
                    ++keptIds;
            }
        }
        allNaive += naive;
        allCompiled += compiled;
        allTurns += turns;
        allIds += ids;
        allKept += keptIds;
        std::printf("%-6d %7lld %9d %12lld %12lld %6.1f%% %8.1f%%\n", sessions, qlonglong(msgs.size()), turns,
                    qlonglong(naive), qlonglong(compiled), naive ? 100.0 * compiled / naive : 0.0,
                    ids ? 100.0 * keptIds / ids : 100.0);
    }
    std::printf("TOTAL sessions=%d turns=%d naive=%lld compiled=%lld ratio=%.1f%% id_recall=%.1f%% (ids=%d)\n", sessions,
                allTurns, qlonglong(allNaive), qlonglong(allCompiled), allNaive ? 100.0 * allCompiled / allNaive : 0.0,
                allIds ? 100.0 * allKept / allIds : 100.0, allIds);
    return 0;
}
