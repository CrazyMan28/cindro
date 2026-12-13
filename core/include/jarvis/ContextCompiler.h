#pragma once

// E16 — the token-aware context compiler and its helpers.
//
//   TokenEstimator   conservative token counts (no tokenizer download needed)
//                    + per-provider context windows (E16.05 / E16.17)
//   ContextBudget    how much of a window memory may use, split per layer
//   MemoryLayer      the provider abstraction over the four layers (E16.13):
//                    working, episodic, semantic, procedural — each its own
//                    store, retrieve() and budget share
//   ContextCompiler  candidates -> one bounded block + usage records (E16.06):
//                    pinned first, then best score per layer, never past the
//                    budget, skipping what this brain thread already has (E16.07)
//   Compactor        the compaction contract (E16.15): decisions, constraints,
//                    unfinished work and evidence references kept VERBATIM
//   Embedder         optional local embeddings (E16.12): a dependency-free
//                    hashed char-trigram embedder + hybrid rerank
//   Handoff          the cross-model package on a brain switch (E16.11)

#include "jarvis/MemoryStore.h"

#include <QJsonArray>
#include <QJsonObject>
#include <QSet>
#include <QString>
#include <QStringList>
#include <QVector>
#include <functional>
#include <memory>

namespace jarvis {

class TokenEstimator {
public:
    // Conservative: ASCII text ~3.2 chars/token (real BPE is ~3.6-4.2 for
    // English prose and lower for code/JSON), any non-ASCII char counts 1.
    static int estimate(const QString &text);
    static int estimateMessages(const QJsonArray &messages); // + 4 per message
    // The model's context window in tokens (brain: claude | codex | api | ollama ...).
    static int contextWindow(const QString &brain, const QString &model);
};

struct ContextBudget {
    int window = 200000;
    int memoryTokens = 2000;  // total for the compiled memory block
    // Shares of memoryTokens per layer (sum 1.0).
    double working = 0.25, semantic = 0.35, procedural = 0.25, episodic = 0.15;
    // E16.17: from the window. Monotonic in the window (smaller model => smaller
    // block), clamped to [300, 6000] tokens.
    static ContextBudget forWindow(int window);
    int forLayer(const QString &layer) const;
    QJsonObject toJson() const;
};

struct ContextItem {
    QString id;               // memory id, "ep:<n>", "work:<n>", "skill:<name>", "goal"
    QString layer;            // working | episodic | semantic | procedural
    QString text;
    QString reason;           // pinned | match | recent | goal | task | life | skill
    double score = 0.0;
    bool pinned = false;
    bool always = false;      // re-sent every turn (goal / life model), never "already injected"
    int tokens = 0;
};

struct LayerQuery {
    QString sessionId;
    QString query;            // the user's turn text
    MemoryAccess access;
    int budgetTokens = 0;
};

class MemoryLayer {
public:
    virtual ~MemoryLayer() = default;
    virtual QString name() const = 0;
    virtual QVector<ContextItem> retrieve(const LayerQuery &q) = 0;
};

// Semantic + procedural layers over MemoryStore (kinds split by layer).
class StoreLayer : public MemoryLayer {
public:
    StoreLayer(MemoryStore *store, QString layer) : m_store(store), m_layer(std::move(layer)) {}
    QString name() const override { return m_layer; }
    QVector<ContextItem> retrieve(const LayerQuery &q) override;
    static QStringList kindsFor(const QString &layer);
    // Optional hybrid rerank (E16.12); null = FTS only.
    std::function<QVector<MemoryRow>(const QString &, const MemoryAccess &, int, const QStringList &)> hybrid;
private:
    MemoryStore *m_store;
    QString m_layer;
};

class EpisodicLayer : public MemoryLayer {
public:
    explicit EpisodicLayer(MemoryStore *store) : m_store(store) {}
    QString name() const override { return QStringLiteral("episodic"); }
    QVector<ContextItem> retrieve(const LayerQuery &q) override;
private:
    MemoryStore *m_store;
};

// Working memory comes from the daemon (goal, open tasks, inbox, life model).
class FunctionLayer : public MemoryLayer {
public:
    FunctionLayer(QString name, std::function<QVector<ContextItem>(const LayerQuery &)> fn)
        : m_name(std::move(name)), m_fn(std::move(fn)) {}
    QString name() const override { return m_name; }
    QVector<ContextItem> retrieve(const LayerQuery &q) override { return m_fn ? m_fn(q) : QVector<ContextItem>{}; }
private:
    QString m_name;
    std::function<QVector<ContextItem>(const LayerQuery &)> m_fn;
};

struct CompiledContext {
    QString block;                 // "" when nothing new to inject
    QVector<ContextItem> used;
    int tokens = 0;
    int skippedAlreadyInjected = 0;
    int droppedForBudget = 0;
    ContextBudget budget;
    QJsonArray usageJson() const;  // [{id, layer, reason, tokens}]
    QJsonObject toJson() const;
};

class ContextCompiler {
public:
    void addLayer(std::shared_ptr<MemoryLayer> l) { m_layers.push_back(std::move(l)); }
    CompiledContext compile(const LayerQuery &q, const ContextBudget &b,
                            const QSet<QString> &alreadyInjected) const;
    // Pure part (unit-tested): pick + render from already retrieved candidates.
    static CompiledContext select(const QVector<ContextItem> &candidates, const ContextBudget &b,
                                  const QSet<QString> &alreadyInjected);
private:
    QVector<std::shared_ptr<MemoryLayer>> m_layers;
};

// E16.15: the compaction contract.
struct CompactionResult {
    QStringList decisions, constraints, unfinished, evidence;
    QString digest;            // the full text that replaces the dropped turns
    int droppedMessages = 0;
    QJsonObject keptJson() const;
};

class Compactor {
public:
    // messages: [{role, content}] (OpenAI shape; non-string content ignored).
    static CompactionResult compact(const QJsonArray &messages, int maxDigestChars = 6000);
};

// E16.12: optional embeddings.
class Embedder {
public:
    virtual ~Embedder() = default;
    virtual QString name() const = 0;
    virtual QVector<float> embed(const QString &text) const = 0;
    static double cosine(const QVector<float> &a, const QVector<float> &b);
};

// Dependency-free local embedder: hashed character trigrams of word-normalised
// text (512 dims, L2-normalised). It is NOT a neural model: it buys typo and
// inflection tolerance ("deploying" ~ "deploy", "colision" ~ "collision"),
// which FTS5 alone lacks. A neural Embedder can replace it behind the same API.
class HashEmbedder : public Embedder {
public:
    QString name() const override { return QStringLiteral("hash-trigram-512"); }
    QVector<float> embed(const QString &text) const override;
};

// Hybrid retrieval: FTS hits + embedding neighbours, merged by reciprocal rank.
QVector<MemoryRow> hybridSearch(MemoryStore &store, const Embedder &e, const QString &query,
                                const MemoryAccess &a, int limit, const QStringList &kinds = {});

// E16.11: what the next model needs when the session's brain changes.
struct HandoffInputs {
    QString fromBrain, toBrain, goal;
    QJsonArray recentMessages;   // [{role, text}] newest last
    QStringList openTasks;
    CompactionResult compacted;  // decisions/constraints/unfinished from the whole history
};
QString buildHandoff(const HandoffInputs &in, int maxTokens);

// The tool hints these blocks carry. A session without the named tools gets
// them removed (ControlServer::compileTurnContext): prompts never name a tool
// the session does not have.
inline constexpr char kMemoryExpandHint[] = "; ask memory_expand / history_expand for the originals";
inline constexpr char kHistoryExpandHint[] = "(history_expand gives the exact earlier turns if you need them.)";

} // namespace jarvis
