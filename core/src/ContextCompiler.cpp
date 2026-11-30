#include "jarvis/ContextCompiler.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QJsonDocument>
#include <QHash>
#include <QRegularExpression>
#include <algorithm>
#include <cmath>

namespace jarvis {

// ---- TokenEstimator -------------------------------------------------------------

int TokenEstimator::estimate(const QString &text)
{
    if (text.isEmpty())
        return 0;
    qint64 ascii = 0, other = 0;
    for (const QChar c : text) {
        if (c.unicode() < 128)
            ++ascii;
        else if (!c.isLowSurrogate())
            ++other;
    }
    return int(std::ceil(double(ascii) / 3.2)) + int(other);
}

int TokenEstimator::estimateMessages(const QJsonArray &messages)
{
    int n = 0;
    for (const QJsonValue &v : messages) {
        const QJsonObject m = v.toObject();
        n += 4;
        const QJsonValue c = m.value(QStringLiteral("content"));
        if (c.isString())
            n += estimate(c.toString());
        else if (c.isArray())
            for (const QJsonValue &part : c.toArray())
                n += part.toObject().contains(QStringLiteral("text"))
                         ? estimate(part.toObject().value(QStringLiteral("text")).toString())
                         : 800; // an image part
        if (m.contains(QStringLiteral("tool_calls")))
            n += estimate(QString::fromUtf8(QJsonDocument(m.value(QStringLiteral("tool_calls")).toArray()).toJson(QJsonDocument::Compact)));
    }
    return n;
}

int TokenEstimator::contextWindow(const QString &brain, const QString &model)
{
    const QString m = model.toLower();
    if (m.contains(QStringLiteral("[1m]")) || m.contains(QStringLiteral("-1m")))
        return 1000000;
    if (brain == QStringLiteral("claude") || m.startsWith(QStringLiteral("claude")) ||
        m.contains(QStringLiteral("opus")) || m.contains(QStringLiteral("sonnet")) || m.contains(QStringLiteral("haiku")))
        return 200000;
    if (brain == QStringLiteral("codex") || m.startsWith(QStringLiteral("gpt-5")))
        return 272000;
    if (m.startsWith(QStringLiteral("gpt-4.1")))
        return 1000000;
    if (m.startsWith(QStringLiteral("gpt-4o")) || m.startsWith(QStringLiteral("o3")) || m.startsWith(QStringLiteral("o4")))
        return 128000;
    if (m.startsWith(QStringLiteral("gemini")))
        return 1000000;
    if (m.startsWith(QStringLiteral("deepseek")))
        return 64000;
    if (m.startsWith(QStringLiteral("grok")))
        return 131072;
    if (brain == QStringLiteral("ollama") || m.startsWith(QStringLiteral("ollama/")) || m.contains(QStringLiteral("llama")) ||
        m.contains(QStringLiteral("qwen")) || m.contains(QStringLiteral("mistral")) || m.contains(QStringLiteral("phi")))
        return 8192;
    return 32000;
}

// ---- budget -----------------------------------------------------------------------

ContextBudget ContextBudget::forWindow(int window)
{
    ContextBudget b;
    b.window = window > 0 ? window : 32000;
    // ~2.5% of the window (an 8k local model gets the 300 floor; a 200k Claude
    // 5000; 1M windows cap at 6000 — more memory past that costs more than it saves).
    b.memoryTokens = std::clamp(int(b.window * 0.025), 300, 6000);
    if (b.window <= 16000) {
        // Small models: working memory (the task) first, little history.
        b.working = 0.40;
        b.semantic = 0.35;
        b.procedural = 0.15;
        b.episodic = 0.10;
    }
    return b;
}

int ContextBudget::forLayer(const QString &layer) const
{
    double s = 0.0;
    if (layer == QStringLiteral("working"))
        s = working;
    else if (layer == QStringLiteral("semantic"))
        s = semantic;
    else if (layer == QStringLiteral("procedural"))
        s = procedural;
    else if (layer == QStringLiteral("episodic"))
        s = episodic;
    return int(memoryTokens * s);
}

QJsonObject ContextBudget::toJson() const
{
    return QJsonObject{{QStringLiteral("window"), window}, {QStringLiteral("memory_tokens"), memoryTokens},
                       {QStringLiteral("working"), forLayer(QStringLiteral("working"))},
                       {QStringLiteral("semantic"), forLayer(QStringLiteral("semantic"))},
                       {QStringLiteral("procedural"), forLayer(QStringLiteral("procedural"))},
                       {QStringLiteral("episodic"), forLayer(QStringLiteral("episodic"))}};
}

// ---- layers -------------------------------------------------------------------------

QStringList StoreLayer::kindsFor(const QString &layer)
{
    if (layer == QStringLiteral("procedural"))
        return {QStringLiteral("procedure"), QStringLiteral("engineering"), QStringLiteral("instruction")};
    return {QStringLiteral("fact"), QStringLiteral("preference"), QStringLiteral("person"), QStringLiteral("project"),
            QStringLiteral("responsibility"), QStringLiteral("deadline"), QStringLiteral("goal")};
}

static QString memLine(const MemoryRow &r)
{
    QString t = r.text.simplified();
    if (r.kind == QStringLiteral("engineering"))
        t = (r.verified ? QStringLiteral("[verified] ") : QStringLiteral("[hypothesis] ")) + t;
    else if (r.kind != QStringLiteral("fact"))
        t = QStringLiteral("[%1] ").arg(r.kind) + t;
    if (r.provenance != QStringLiteral("user") && r.provenance != QStringLiteral("imported"))
        t += QStringLiteral(" (from %1)").arg(r.provenance);
    return t;
}

QVector<ContextItem> StoreLayer::retrieve(const LayerQuery &q)
{
    QVector<ContextItem> out;
    if (!m_store || !m_store->isOpen())
        return out;
    const QStringList kinds = kindsFor(m_layer);
    QSet<QString> have;
    for (const MemoryRow &r : m_store->pinnedFor(q.access, 12, kinds)) {
        have.insert(r.id);
        ContextItem it{r.id, m_layer, memLine(r), QStringLiteral("pinned"), 10.0, true};
        out.push_back(it);
    }
    QVector<MemoryRow> hits = hybrid ? hybrid(q.query, q.access, 12, kinds)
                                     : m_store->searchFor(q.query, q.access, 12, kinds);
    if (hits.isEmpty() && m_layer == QStringLiteral("semantic"))
        hits = m_store->listFor(q.access, 4, kinds); // nothing matched: a little recent context
    for (const MemoryRow &r : hits) {
        if (have.contains(r.id))
            continue;
        have.insert(r.id);
        ContextItem it{r.id, m_layer, memLine(r), q.query.trimmed().isEmpty() ? QStringLiteral("recent") : QStringLiteral("match"),
                       r.score > 0 ? r.score : 0.3};
        out.push_back(it);
    }
    return out;
}

QVector<ContextItem> EpisodicLayer::retrieve(const LayerQuery &q)
{
    QVector<ContextItem> out;
    if (!m_store || !m_store->isOpen())
        return out;
    // Decisions and finished tasks that match the turn (other sessions only —
    // this session's own turns are already in the model's history).
    QVector<MemoryEpisode> eps;
    if (!q.query.trimmed().isEmpty()) {
        for (const QString &w : q.query.split(QRegularExpression(QStringLiteral("\\W+")), Qt::SkipEmptyParts)) {
            if (w.size() < 5)
                continue;
            eps += m_store->timeline(q.access, QString(), QString(), 4, w);
            if (eps.size() >= 8)
                break;
        }
    }
    eps += m_store->timeline(q.access, QString(), QStringLiteral("decision"), 3);
    QSet<qint64> seen;
    for (const MemoryEpisode &e : eps) {
        if (seen.contains(e.id) || e.sessionId == q.sessionId || e.kind == QStringLiteral("turn"))
            continue;
        seen.insert(e.id);
        QString t = QStringLiteral("%1 %2: %3").arg(QDateTime::fromMSecsSinceEpoch(e.ts).toString(QStringLiteral("yyyy-MM-dd")),
                                                    e.kind, e.title);
        if (!e.summary.isEmpty() && e.summary != e.title)
            t += QStringLiteral(" — ") + e.summary.left(240);
        out.push_back(ContextItem{QStringLiteral("ep:%1").arg(e.id), QStringLiteral("episodic"), t.simplified(),
                                  e.kind == QStringLiteral("decision") ? QStringLiteral("decision") : QStringLiteral("match"),
                                  e.kind == QStringLiteral("decision") ? 0.8 : 0.5});
    }
    return out;
}

// ---- compiler --------------------------------------------------------------------------

QJsonArray CompiledContext::usageJson() const
{
    QJsonArray a;
    for (const ContextItem &i : used)
        a.append(QJsonObject{{QStringLiteral("id"), i.id}, {QStringLiteral("layer"), i.layer},
                             {QStringLiteral("reason"), i.reason}, {QStringLiteral("tokens"), i.tokens}});
    return a;
}

QJsonObject CompiledContext::toJson() const
{
    QJsonArray items;
    for (const ContextItem &i : used)
        items.append(QJsonObject{{QStringLiteral("id"), i.id}, {QStringLiteral("layer"), i.layer},
                                 {QStringLiteral("reason"), i.reason}, {QStringLiteral("tokens"), i.tokens},
                                 {QStringLiteral("text"), i.text}});
    return QJsonObject{{QStringLiteral("tokens"), tokens}, {QStringLiteral("items"), items},
                       {QStringLiteral("skipped_already_injected"), skippedAlreadyInjected},
                       {QStringLiteral("dropped_for_budget"), droppedForBudget},
                       {QStringLiteral("budget"), budget.toJson()}};
}

CompiledContext ContextCompiler::compile(const LayerQuery &q, const ContextBudget &b,
                                         const QSet<QString> &alreadyInjected) const
{
    QVector<ContextItem> all;
    for (const auto &l : m_layers) {
        LayerQuery lq = q;
        lq.budgetTokens = b.forLayer(l->name());
        all += l->retrieve(lq);
    }
    return select(all, b, alreadyInjected);
}

CompiledContext ContextCompiler::select(const QVector<ContextItem> &candidates, const ContextBudget &b,
                                        const QSet<QString> &alreadyInjected)
{
    CompiledContext out;
    out.budget = b;
    static const QStringList order = {QStringLiteral("working"), QStringLiteral("semantic"),
                                      QStringLiteral("procedural"), QStringLiteral("episodic")};
    QHash<QString, QVector<ContextItem>> byLayer;
    QSet<QString> seen;
    for (ContextItem c : candidates) {
        if (c.text.trimmed().isEmpty() || seen.contains(c.id))
            continue;
        seen.insert(c.id);
        if (!c.always && alreadyInjected.contains(c.id)) {
            ++out.skippedAlreadyInjected;
            continue;
        }
        c.tokens = TokenEstimator::estimate(c.text) + 2;
        byLayer[c.layer].push_back(c);
    }
    // Per layer: pinned/always first, then score. A layer's unused share flows
    // to the next layer (in order), so a quiet layer never wastes the budget.
    int carry = 0;
    QHash<QString, QVector<ContextItem>> chosen;
    for (const QString &layer : order) {
        QVector<ContextItem> &v = byLayer[layer];
        std::stable_sort(v.begin(), v.end(), [](const ContextItem &a, const ContextItem &b2) {
            if ((a.pinned || a.always) != (b2.pinned || b2.always))
                return a.pinned || a.always;
            return a.score > b2.score;
        });
        int room = b.forLayer(layer) + carry;
        for (const ContextItem &c : v) {
            if (c.tokens <= room) {
                chosen[layer].push_back(c);
                room -= c.tokens;
            } else {
                ++out.droppedForBudget;
            }
        }
        carry = room;
    }
    static const QHash<QString, QString> titles = {
        {QStringLiteral("working"), QStringLiteral("Now")},
        {QStringLiteral("semantic"), QStringLiteral("What you know")},
        {QStringLiteral("procedural"), QStringLiteral("How we do things here")},
        {QStringLiteral("episodic"), QStringLiteral("Earlier")}};
    QString block;
    for (const QString &layer : order) {
        const QVector<ContextItem> &v = chosen.value(layer);
        if (v.isEmpty())
            continue;
        block += QStringLiteral("### %1\n").arg(titles.value(layer));
        for (const ContextItem &c : v) {
            block += QStringLiteral("- ") + c.text + QLatin1Char('\n');
            out.used.push_back(c);
            out.tokens += c.tokens;
        }
    }
    if (!block.isEmpty())
        out.block = QStringLiteral("## Cindro memory (use if relevant; ask memory_expand / history_expand for the originals)\n") + block;
    return out;
}

// ---- compaction ----------------------------------------------------------------------------

QJsonObject CompactionResult::keptJson() const
{
    return QJsonObject{{QStringLiteral("decisions"), QJsonArray::fromStringList(decisions)},
                       {QStringLiteral("constraints"), QJsonArray::fromStringList(constraints)},
                       {QStringLiteral("unfinished"), QJsonArray::fromStringList(unfinished)},
                       {QStringLiteral("evidence"), QJsonArray::fromStringList(evidence)}};
}

CompactionResult Compactor::compact(const QJsonArray &messages, int maxDigestChars)
{
    CompactionResult r;
    static const QRegularExpression decision(QStringLiteral(
        "\\b(decided|decision|we(?:'ll| will) (?:use|go with)|going with|chose|agreed|settled on|let's use|picked)\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression constraint(QStringLiteral(
        "\\b(must(?:n't| not)?|never|always|do not|don't|required?|only|no more than|at most|at least|deadline|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow))\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression unfinished(QStringLiteral(
        "(\\b(todo|to-do|next step|still need|pending|follow[- ]?up|not yet|unfinished|blocked|remaining|left to do|open question)\\b|- \\[ \\])"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression evidenceRe(QStringLiteral(
        "(https?://\\S+|\\b[\\w./-]+\\.(?:cpp|h|hpp|py|kt|kts|qml|md|ts|tsx|js|json|go|rs|swift|yml|yaml|toml|sh)(?::\\d+)?\\b"
        "|(?<![\\w/])#\\d{2,6}\\b|\\bPR ?#?\\d+\\b)"),
        QRegularExpression::CaseInsensitiveOption);
    // A commit hash counts as evidence only on a line that talks about commits
    // (a plain check, not a look-ahead: that was quadratic on long lines).
    static const QRegularExpression hashRe(QStringLiteral("\\b[0-9a-f]{7,40}\\b"));
    static const QRegularExpression commitWord(QStringLiteral("\\b(?:commit|sha|fix|fixed|merged)\\b"),
                                               QRegularExpression::CaseInsensitiveOption);
    QStringList rest;
    QSet<QString> seen;
    auto keep = [&](QStringList &into, const QString &line) {
        const QString k = line.simplified();
        if (k.isEmpty() || seen.contains(k))
            return;
        seen.insert(k);
        into << k.left(500);
    };
    for (const QJsonValue &v : messages) {
        const QJsonObject m = v.toObject();
        const QString role = m.value(QStringLiteral("role")).toString();
        if (role == QStringLiteral("system"))
            continue;
        QString content = m.value(QStringLiteral("content")).toString();
        if (content.isEmpty())
            continue;
        ++r.droppedMessages;
        // Tool output is data, not the conversation: it never becomes a
        // "decision" (a grep full of TODOs, a web page saying "decided").
        if (role == QStringLiteral("tool")) {
            rest << QStringLiteral("tool: ") + content.simplified().left(120) + QStringLiteral("…");
            continue;
        }
        // A previous digest is re-read as plain lines (dedupe keeps it stable).
        if (content.startsWith(QStringLiteral("[CONTEXT DIGEST")))
            content = content.section(QLatin1Char('\n'), 1);
        bool any = false;
        for (const QString &raw : content.split(QRegularExpression(QStringLiteral("[\\n]|(?<=[.!?])\\s+")), Qt::SkipEmptyParts)) {
            QString line = raw.trimmed().left(2000);
            if (line.startsWith(QStringLiteral("- ")))
                line = line.mid(2); // a bullet from an earlier digest
            if (line.size() < 4 || line.endsWith(QStringLiteral("(verbatim):")) || line.startsWith(QStringLiteral("Evidence: ")))
                continue;
            if (decision.match(line).hasMatch()) {
                keep(r.decisions, line);
                any = true;
            } else if (unfinished.match(line).hasMatch()) {
                keep(r.unfinished, line);
                any = true;
            } else if (constraint.match(line).hasMatch() && role == QStringLiteral("user")) {
                keep(r.constraints, line);
                any = true;
            }
            auto addEv = [&](const QString &ev) {
                if (!seen.contains(ev)) {
                    seen.insert(ev);
                    r.evidence << ev;
                }
            };
            auto it = evidenceRe.globalMatch(line);
            while (it.hasNext())
                addEv(it.next().captured(0));
            if (commitWord.match(line).hasMatch()) {
                auto ht = hashRe.globalMatch(line);
                while (ht.hasNext())
                    addEv(ht.next().captured(0));
            }
        }
        if (!any) {
            QString t = content.simplified();
            if (t.size() > 160)
                t = t.left(160) + QStringLiteral("…");
            rest << role + QStringLiteral(": ") + t;
        }
    }
    // The whole digest stays within maxDigestChars: each verbatim section gets
    // a share and keeps its NEWEST entries (older ones remain in history_expand).
    auto capList = [](QStringList &l, int maxItems, int maxChars) {
        while (l.size() > maxItems)
            l.removeFirst();
        int total = 0;
        for (const QString &x : l)
            total += x.size() + 3;
        while (!l.isEmpty() && total > maxChars) {
            total -= l.first().size() + 3;
            l.removeFirst();
        }
    };
    capList(r.decisions, 40, maxDigestChars * 30 / 100);
    capList(r.constraints, 25, maxDigestChars * 20 / 100);
    capList(r.unfinished, 30, maxDigestChars * 25 / 100);
    while (r.evidence.size() > 40)
        r.evidence.removeFirst();
    QString d;
    auto sect = [&](const QString &title, const QStringList &items) {
        if (items.isEmpty())
            return;
        d += QStringLiteral("%1 (verbatim):\n").arg(title);
        for (const QString &i : items)
            d += QStringLiteral("- ") + i + QLatin1Char('\n');
    };
    sect(QStringLiteral("Decisions"), r.decisions);
    sect(QStringLiteral("Constraints"), r.constraints);
    sect(QStringLiteral("Unfinished"), r.unfinished);
    if (!r.evidence.isEmpty())
        d += QStringLiteral("Evidence: ") + r.evidence.join(QStringLiteral(", ")) + QLatin1Char('\n');
    // The verbatim sections are never cut; the gist of the rest fills what's left.
    QString gist;
    for (int i = rest.size() - 1; i >= 0; --i) {
        if (d.size() + gist.size() + rest[i].size() + 1 > maxDigestChars)
            break;
        gist.prepend(rest[i] + QLatin1Char('\n'));
    }
    if (!gist.isEmpty())
        d += QStringLiteral("Other turns (gist):\n") + gist;
    r.digest = d.trimmed();
    return r;
}

// ---- embeddings ---------------------------------------------------------------------------------

double Embedder::cosine(const QVector<float> &a, const QVector<float> &b)
{
    if (a.size() != b.size() || a.isEmpty())
        return 0.0;
    double dot = 0, na = 0, nb = 0;
    for (int i = 0; i < a.size(); ++i) {
        dot += double(a[i]) * b[i];
        na += double(a[i]) * a[i];
        nb += double(b[i]) * b[i];
    }
    return na > 0 && nb > 0 ? dot / std::sqrt(na * nb) : 0.0;
}

QVector<float> HashEmbedder::embed(const QString &text) const
{
    constexpr int kDims = 512;
    QVector<float> v(kDims, 0.0f);
    const QStringList words = text.toLower().split(QRegularExpression(QStringLiteral("[^\\p{L}\\p{N}]+")), Qt::SkipEmptyParts);
    for (const QString &w0 : words) {
        if (w0.size() < 2)
            continue;
        const QString w = QStringLiteral("^") + w0 + QStringLiteral("$");
        for (int i = 0; i + 3 <= w.size(); ++i) {
            const QByteArray g = w.mid(i, 3).toUtf8();
            const quint32 h = qHash(g, 0x9E3779B9u);
            v[int(h % kDims)] += (h & 0x80000000u) ? -1.0f : 1.0f;
        }
    }
    double n = 0;
    for (float x : v)
        n += double(x) * x;
    if (n > 0) {
        const float inv = float(1.0 / std::sqrt(n));
        for (float &x : v)
            x *= inv;
    }
    return v;
}

QVector<MemoryRow> hybridSearch(MemoryStore &store, const Embedder &e, const QString &query,
                                const MemoryAccess &a, int limit, const QStringList &kinds)
{
    const QVector<MemoryRow> fts = store.searchFor(query, a, limit * 2, kinds);
    if (query.trimmed().isEmpty())
        return fts.mid(0, limit);
    const QVector<float> qv = e.embed(query);
    const auto embs = store.embeddings();
    struct Cand { QString id; double sim; };
    QVector<Cand> nearest;
    for (auto it = embs.cbegin(); it != embs.cend(); ++it) {
        const double s = Embedder::cosine(qv, it.value());
        if (s >= 0.18)
            nearest.push_back({it.key(), s});
    }
    std::sort(nearest.begin(), nearest.end(), [](const Cand &x, const Cand &y) { return x.sim > y.sim; });
    // Reciprocal-rank fusion (k = 60).
    QHash<QString, double> score;
    QHash<QString, MemoryRow> rows;
    for (int i = 0; i < fts.size(); ++i) {
        score[fts[i].id] += 1.0 / (60 + i + 1);
        rows.insert(fts[i].id, fts[i]);
    }
    int taken = 0, looked = 0;
    for (int i = 0; i < nearest.size() && taken < limit * 2 && looked < limit * 8; ++i) {
        if (!rows.contains(nearest[i].id)) {
            ++looked;
            const auto r = store.get(nearest[i].id);
            if (!r || !store.canRead(*r, a) || (!kinds.isEmpty() && !kinds.contains(r->kind)))
                continue;
            rows.insert(r->id, *r);
        }
        score[nearest[i].id] += 1.0 / (60 + taken + 1);
        ++taken;
    }
    QVector<MemoryRow> out = rows.values().toVector();
    for (MemoryRow &r : out)
        r.score = score.value(r.id) * 30.0;
    std::sort(out.begin(), out.end(), [](const MemoryRow &x, const MemoryRow &y) {
        if (x.pinned != y.pinned)
            return x.pinned;
        return x.score > y.score;
    });
    if (out.size() > limit)
        out.resize(limit);
    return out;
}

// ---- handoff ---------------------------------------------------------------------------------------

QString buildHandoff(const HandoffInputs &in, int maxTokens)
{
    QString s = QStringLiteral("[HANDOFF] This conversation was running on %1 and continues on %2. "
                               "You have not seen the earlier turns; this package is what you need.\n")
                    .arg(in.fromBrain.isEmpty() ? QStringLiteral("another model") : in.fromBrain, in.toBrain);
    if (!in.goal.trimmed().isEmpty())
        s += QStringLiteral("Goal: %1\n").arg(in.goal.trimmed());
    auto list = [&](const QString &t, const QStringList &items) {
        if (items.isEmpty())
            return;
        s += t + QStringLiteral(":\n");
        for (const QString &i : items)
            s += QStringLiteral("- ") + i + QLatin1Char('\n');
    };
    list(QStringLiteral("Open tasks"), in.openTasks);
    list(QStringLiteral("Decisions so far"), in.compacted.decisions);
    list(QStringLiteral("Constraints"), in.compacted.constraints);
    list(QStringLiteral("Unfinished"), in.compacted.unfinished);
    if (!in.compacted.evidence.isEmpty())
        s += QStringLiteral("Evidence: ") + in.compacted.evidence.join(QStringLiteral(", ")) + QLatin1Char('\n');
    // Then the newest turns, as many as fit.
    QStringList recent;
    int used = TokenEstimator::estimate(s);
    for (int i = in.recentMessages.size() - 1; i >= 0; --i) {
        const QJsonObject m = in.recentMessages.at(i).toObject();
        QString line = QStringLiteral("%1: %2").arg(m.value(QStringLiteral("role")).toString(),
                                                    m.value(QStringLiteral("text")).toString().simplified().left(1200));
        const int t = TokenEstimator::estimate(line) + 2;
        if (used + t > maxTokens)
            break;
        used += t;
        recent.prepend(line);
    }
    if (!recent.isEmpty())
        s += QStringLiteral("Latest turns:\n") + recent.join(QLatin1Char('\n')) + QLatin1Char('\n');
    s += QStringLiteral("(history_expand gives the exact earlier turns if you need them.)");
    return s;
}

} // namespace jarvis
