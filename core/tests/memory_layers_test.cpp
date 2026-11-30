// E16 layered memory v1 — store, ACLs, compiler, compaction, embeddings,
// migration, deletion, and the two benchmarks (#643 tokens, #496 recall).
#include "jarvis/ContextCompiler.h"
#include "jarvis/MemoryStore.h"

#include <QCoreApplication>
#include <QSqlDatabase>
#include <QSqlQuery>
#include <QTemporaryDir>
#include <QElapsedTimer>
#include <cstdio>

using namespace jarvis;

static int g_fail = 0;
static void check(bool c, const char *what)
{
    std::fprintf(stderr, "%s: %s\n", c ? "ok" : "FAIL", what);
    if (!c)
        ++g_fail;
}

static MemoryAccess botAccess(const QString &bot, const QStringList &domains)
{
    MemoryAccess a;
    a.bot = bot;
    a.domains = domains;
    return a;
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir dir;

    // ---- #456 replace keeps scope; edits drop stale links; remove cleans links ------
    {
        MemoryStore s;
        check(s.open(dir.filePath("a.db"), QStringLiteral("t-a")), "open");
        const QString id = s.add(QStringLiteral("Pve Backup runs nightly"), {QStringLiteral("homelab")}, QString(),
                                 QStringLiteral("agent"), QStringLiteral("pve"));
        check(s.replace(id, QStringLiteral("The Backup Job runs at 2am"), {QStringLiteral("homelab")}), "replace ok");
        const auto r = s.get(id);
        check(r && r->scope == QStringLiteral("agent") && r->entityRef == QStringLiteral("pve"),
              "edited agent memory keeps its scope + entity_ref");
        bool stale = false;
        for (const EntityRow &e : s.listEntities())
            if (e.name == QStringLiteral("Pve Backup"))
                stale = true;
        check(!stale, "the entity it stopped mentioning is gone (no stale link, orphan pruned)");
        check(s.remove(id), "remove");
        check(s.traceCount(id) == 0, "deleted memory leaves 0 links / index rows");
        check(s.listEntities().isEmpty(), "orphan entities removed with it");
    }

    // ---- #457 typed facts, supersede, revisions, pin ------------------------------------
    MemoryStore st;
    check(st.open(dir.filePath("b.db"), QStringLiteral("t-b")), "open b");
    {
        MemoryWrite w;
        w.kind = QStringLiteral("preference");
        const QString a = st.addTyped(QStringLiteral("User prefers tea in the morning"), {}, w);
        const QString b = st.supersede(a, QStringLiteral("User prefers coffee in the morning"), {}, QStringLiteral("user"),
                                       QStringLiteral("correction"));
        check(!b.isEmpty() && b != a, "a correction makes a new fact");
        const auto old = st.get(a);
        check(old && old->state == QStringLiteral("superseded") && old->supersededBy == b, "old fact superseded, kept");
        check(st.searchFor(QStringLiteral("tea"), MemoryAccess::user()).isEmpty(), "superseded fact leaves search");
        const auto hit = st.searchFor(QStringLiteral("coffee"), MemoryAccess::user());
        check(hit.size() == 1 && hit[0].kind == QStringLiteral("preference"), "the new fact keeps its kind");
        const QJsonArray rev = st.revisions(b);
        check(!rev.isEmpty() && rev.at(0).toObject().value(QStringLiteral("text")).toString().contains(QStringLiteral("tea")),
              "revisions() shows the old fact in history");
        check(st.setPinned(b, true) && st.pinnedFor(MemoryAccess::user()).size() == 1, "pin");
    }

    // ---- #637 credential guard --------------------------------------------------------
    {
        check(st.add(QStringLiteral("my password is hunter22")).isEmpty(), "prose password refused");
        check(st.add(QStringLiteral("api_key=sk-ant-abcdefghijklmnopqrstuv")).isEmpty(), "api key refused");
        check(st.add(QStringLiteral("token: ghp_abcdefghijklmnopqrstuvwxyz0123")).isEmpty(), "github token refused");
        check(st.lastError().startsWith(QStringLiteral("credential")), "…with a credential error");
        check(!st.add(QStringLiteral("I reset my password on Tuesday")).isEmpty(), "talking about passwords is fine");
        const auto rows = st.searchFor(QStringLiteral("hunter22"), MemoryAccess::user());
        check(rows.isEmpty(), "nothing stored");
    }

    // ---- #463 / #630 ACLs: private per bot, shared by permission, domains --------------------
    {
        MemoryWrite biz;
        biz.domain = QStringLiteral("business");
        st.addTyped(QStringLiteral("Q3 invoice for Acme is overdue"), {}, biz);
        MemoryWrite school;
        school.domain = QStringLiteral("school");
        st.addTyped(QStringLiteral("Chemistry lab report due Friday"), {}, school);
        MemoryWrite priv;
        priv.owner = QStringLiteral("b_forge");
        priv.shared = false;
        priv.kind = QStringLiteral("engineering");
        st.addTyped(QStringLiteral("Forge private note: invoice parser flakes on UTF-16"), {}, priv);
        MemoryWrite shared = priv;
        shared.shared = true;
        st.addTyped(QStringLiteral("Forge shared: invoice CSV export uses semicolons"), {}, shared);

        const MemoryAccess sage = botAccess(QStringLiteral("b_sage"), {QStringLiteral("school")});
        int biz_rows = 0;
        for (const QString &q : {QStringLiteral("invoice"), QStringLiteral("Acme"), QStringLiteral("overdue"), QString()})
            for (const MemoryRow &r : st.searchFor(q, sage, 50))
                if (r.domain == QStringLiteral("business"))
                    ++biz_rows;
        for (const MemoryRow &r : st.listFor(sage, 0))
            if (r.domain == QStringLiteral("business"))
                ++biz_rows;
        check(biz_rows == 0, "school bot session gets 0 business rows");
        check(!st.searchFor(QStringLiteral("Chemistry"), sage).isEmpty(), "…but its own domain");
        const MemoryAccess forge = botAccess(QStringLiteral("b_forge"), {QStringLiteral("business")});
        check(st.searchFor(QStringLiteral("UTF-16"), forge).size() == 1, "a bot sees its private memory");
        const MemoryAccess other = botAccess(QStringLiteral("b_ledger"), {QStringLiteral("business")});
        check(st.searchFor(QStringLiteral("UTF-16"), other).isEmpty(), "another bot does not");
        check(st.searchFor(QStringLiteral("semicolons"), other).size() == 1, "…unless the owner shared it");
        check(st.searchFor(QStringLiteral("UTF-16"), MemoryAccess::user()).size() == 1, "the user sees everything");
    }

    // ---- #460 episodes -------------------------------------------------------------
    {
        MemoryEpisode e;
        e.sessionId = QStringLiteral("s1");
        e.kind = QStringLiteral("decision");
        e.title = QStringLiteral("Decided to use SQLite FTS5 for memory search");
        e.evidence = QJsonArray{QJsonObject{{QStringLiteral("type"), QStringLiteral("pr")}, {QStringLiteral("ref"), QStringLiteral("#681")}}};
        check(st.addEpisode(e) > 0, "episode stored");
        const auto tl = st.timeline(MemoryAccess::user(), QString(), QStringLiteral("decision"));
        check(tl.size() == 1 && !tl[0].evidence.isEmpty(), "timeline lists decisions with evidence links");
    }

    // ---- #474/#633 estimator + budgets -------------------------------------------------
    {
        check(TokenEstimator::estimate(QStringLiteral("hello world, this is a test")) >= 7, "estimator is conservative");
        check(TokenEstimator::estimate(QStringLiteral("日本語")) == 3, "non-ASCII counts one per char");
        const int big = ContextBudget::forWindow(TokenEstimator::contextWindow(QStringLiteral("claude"), QStringLiteral("opus"))).memoryTokens;
        const int small = ContextBudget::forWindow(TokenEstimator::contextWindow(QStringLiteral("api"), QStringLiteral("ollama/llama3"))).memoryTokens;
        check(TokenEstimator::contextWindow(QStringLiteral("claude"), QStringLiteral("claude-opus-4[1m]")) == 1000000, "1M variant");
        check(small < big && small >= 300, "switching to a smaller model shrinks the injected context");
    }

    // ---- #475/#476 compiler: usage records + only-new on turn N+1 ----------------------
    {
        ContextCompiler cc;
        cc.addLayer(std::make_shared<StoreLayer>(&st, QStringLiteral("semantic")));
        cc.addLayer(std::make_shared<StoreLayer>(&st, QStringLiteral("procedural")));
        cc.addLayer(std::make_shared<EpisodicLayer>(&st));
        cc.addLayer(std::make_shared<FunctionLayer>(QStringLiteral("working"), [](const LayerQuery &) {
            return QVector<ContextItem>{ContextItem{QStringLiteral("goal"), QStringLiteral("working"),
                                                    QStringLiteral("Goal: ship M3"), QStringLiteral("goal"), 1.0, false, true}};
        }));
        LayerQuery q;
        q.sessionId = QStringLiteral("s2");
        q.query = QStringLiteral("what do I drink in the morning, coffee?");
        q.access = MemoryAccess::user();
        const ContextBudget b = ContextBudget::forWindow(200000);
        const CompiledContext c1 = cc.compile(q, b, {});
        check(c1.block.contains(QStringLiteral("coffee")) && c1.block.contains(QStringLiteral("Goal: ship M3")),
              "turn 1 carries the matching fact + the goal");
        check(!c1.usageJson().isEmpty() && c1.usageJson().at(0).toObject().contains(QStringLiteral("reason")),
              "memory.usage returns injected IDs and reasons");
        st.recordUsage(q.sessionId, QStringLiteral("claude"), 1, c1.usageJson());
        const CompiledContext c2 = cc.compile(q, b, st.injectedIn(q.sessionId, QStringLiteral("claude")));
        check(!c2.block.contains(QStringLiteral("coffee")) && c2.block.contains(QStringLiteral("Goal")) && c2.skippedAlreadyInjected > 0,
              "turn N+1 carries only new memories (goal is re-sent)");
        const CompiledContext c3 = cc.compile(q, b, st.injectedIn(q.sessionId, QStringLiteral("codex")));
        check(c3.block.contains(QStringLiteral("coffee")), "a new brain epoch gets them again");
        check(c1.tokens <= b.memoryTokens, "never past the budget");
    }

    // ---- #631 compaction contract ---------------------------------------------------------
    {
        QJsonArray msgs;
        auto add = [&](const char *role, const QString &t) {
            msgs.append(QJsonObject{{QStringLiteral("role"), QString::fromLatin1(role)}, {QStringLiteral("content"), t}});
        };
        for (int i = 0; i < 60; ++i) {
            add("user", QStringLiteral("Filler question %1 about the weather and lunch options nearby").arg(i));
            add("assistant", QStringLiteral("Filler answer %1 with plenty of words that do not matter later on").arg(i));
            if (i == 7)
                add("assistant", QStringLiteral("We decided to use Postgres for the ledger service."));
            if (i == 19)
                add("user", QStringLiteral("You must never push directly to main."));
            if (i == 33)
                add("assistant", QStringLiteral("TODO: still need to migrate the invoices table. See daemon/src/Ledger.cpp:120 and PR #512."));
            if (i == 51)
                add("assistant", QStringLiteral("Agreed: the release goes out on Friday."));
        }
        const CompactionResult cr = Compactor::compact(msgs, 3000);
        check(cr.digest.contains(QStringLiteral("We decided to use Postgres for the ledger service.")), "decision kept verbatim");
        check(cr.digest.contains(QStringLiteral("You must never push directly to main.")), "constraint kept verbatim");
        check(cr.digest.contains(QStringLiteral("still need to migrate the invoices table")), "unfinished work kept");
        check(cr.digest.contains(QStringLiteral("Agreed: the release goes out on Friday.")), "late decision kept too");
        check(cr.evidence.contains(QStringLiteral("daemon/src/Ledger.cpp:120")) && cr.evidence.join(" ").contains(QStringLiteral("#512")),
              "evidence references kept");
        check(cr.digest.size() <= 3000 + 600, "digest bounded");
        st.recordCompaction(QStringLiteral("s3"), QJsonObject{{QStringLiteral("before_tokens"), 9000}, {QStringLiteral("after_tokens"), 1200},
                                                               {QStringLiteral("kept"), cr.keptJson()}, {QStringLiteral("summary"), cr.digest}});
        check(st.compactions(QStringLiteral("s3")).size() == 1, "compaction history recorded per session");
    }

    // ---- #638 deletion cascade -------------------------------------------------------------
    {
        const QString a = st.add(QStringLiteral("Cindro Server runs on Proxmox Host Alpha"), {QStringLiteral("homelab")});
        const QString b = st.supersede(a, QStringLiteral("Cindro Server runs on Proxmox Host Beta"), {}, QStringLiteral("user"), QString());
        MemoryWrite d;
        d.derivedFrom = b;
        const QString c = st.addTyped(QStringLiteral("Beta needs a UPS check monthly"), {}, d);
        st.setEmbedding(b, HashEmbedder().embed(QStringLiteral("server beta")));
        st.recordUsage(QStringLiteral("s9"), QString(), 1, QJsonArray{QJsonObject{{QStringLiteral("id"), b}}});
        check(st.remove(b), "delete");
        check(st.traceCount(a) + st.traceCount(b) + st.traceCount(c) == 0,
              "no trace remains in any index (fts, links, embeddings, usage, revisions, predecessors, derived)");
    }

    // ---- #639 migrate an old store ------------------------------------------------------
    {
        const QString path = dir.filePath("old.db");
        {
            QSqlDatabase db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), QStringLiteral("seed"));
            db.setDatabaseName(path);
            db.open();
            QSqlQuery q(db);
            q.exec(QStringLiteral("CREATE TABLE memories (id TEXT PRIMARY KEY, text TEXT NOT NULL, tags TEXT, created INTEGER, updated INTEGER)"));
            q.exec(QStringLiteral("INSERT INTO memories VALUES ('m1','Prefers dark mode','preference',1,1)"));
            q.exec(QStringLiteral("INSERT INTO memories VALUES ('m2','Collision bug: tunnelling at high speed','bug voidcraft',1,1)"));
            q.exec(QStringLiteral("INSERT INTO memories VALUES ('m3','Lives in Toronto','',1,1)"));
            db.close();
        }
        QSqlDatabase::removeDatabase(QStringLiteral("seed"));
        MemoryStore old;
        check(old.open(path, QStringLiteral("t-old")), "an old store opens + migrates");
        const auto rows = old.listFor(MemoryAccess::user(), 0);
        check(rows.size() == 3, "all current memories preserved");
        bool typed = true, imported = true;
        for (const MemoryRow &r : rows) {
            imported = imported && r.provenance == QStringLiteral("imported");
            if (r.id == QStringLiteral("m1"))
                typed = typed && r.kind == QStringLiteral("preference");
            if (r.id == QStringLiteral("m2"))
                typed = typed && r.kind == QStringLiteral("engineering");
            if (r.id == QStringLiteral("m3"))
                typed = typed && r.kind == QStringLiteral("fact");
        }
        check(typed && imported, "…and typed, with provenance 'imported'");
    }

    // ---- #643 token benchmark: compiled vs naive ------------------------------------------
    {
        MemoryStore bs;
        bs.open(dir.filePath("bench.db"), QStringLiteral("t-bench"));
        const QStringList topics = {QStringLiteral("homelab"), QStringLiteral("school"), QStringLiteral("game"),
                                    QStringLiteral("money"), QStringLiteral("health"), QStringLiteral("family")};
        QStringList facts;
        for (int i = 0; i < 240; ++i) {
            const QString t = topics[i % topics.size()];
            const QString f = QStringLiteral("Fact %1 about %2: detail number %3 that matters for %2 work").arg(i).arg(t).arg(i * 7);
            bs.add(f, {t});
            facts << f;
        }
        QJsonArray history;
        for (int i = 0; i < 40; ++i)
            history.append(QJsonObject{{QStringLiteral("role"), i % 2 ? QStringLiteral("assistant") : QStringLiteral("user")},
                                       {QStringLiteral("content"), QStringLiteral("turn %1 talking about plans and details at some length to look realistic").arg(i)}});
        const int naive = TokenEstimator::estimate(facts.join(QLatin1Char('\n'))) + TokenEstimator::estimateMessages(history);
        ContextCompiler cc;
        cc.addLayer(std::make_shared<StoreLayer>(&bs, QStringLiteral("semantic")));
        LayerQuery q;
        q.query = QStringLiteral("detail number 147 homelab");
        q.access = MemoryAccess::user();
        const CompiledContext c = cc.compile(q, ContextBudget::forWindow(200000), {});
        const int compiled = c.tokens;
        const bool recalled = c.block.contains(QStringLiteral("detail number 147 "));
        std::fprintf(stderr, "BENCH tokens: naive=%d compiled=%d (%.1f%%) recall=%s\n", naive, compiled,
                     100.0 * compiled / qMax(1, naive), recalled ? "yes" : "no");
        check(compiled < naive / 5 && recalled, "fewer tokens per turn with the needed fact recalled");
    }

    // ---- #496 hybrid recall >= FTS baseline --------------------------------------------------
    {
        MemoryStore es;
        es.open(dir.filePath("emb.db"), QStringLiteral("t-emb"));
        HashEmbedder emb;
        const QList<QPair<QString, QString>> corpus = {
            {QStringLiteral("The collision system tunnels at high speed in Voidcraft"), QStringLiteral("colision tunneling voidcraft")},
            {QStringLiteral("Deploy the website with the release script"), QStringLiteral("deploying website")},
            {QStringLiteral("Backups run nightly on the Proxmox host"), QStringLiteral("backup proxmox")},
            {QStringLiteral("Chemistry homework is due on Fridays"), QStringLiteral("chemestry homework")},
            {QStringLiteral("The invoice parser fails on UTF-16 files"), QStringLiteral("invoices parsing")},
            {QStringLiteral("Prefers concise answers without emojis"), QStringLiteral("concise answer")},
            {QStringLiteral("The CI runner lives on the build VM"), QStringLiteral("runners build vm")},
            {QStringLiteral("Mom's birthday is in March"), QStringLiteral("birthdays march")},
        };
        QStringList ids;
        for (const auto &p : corpus) {
            const QString id = es.add(p.first);
            es.setEmbedding(id, emb.embed(p.first));
            ids << id;
            for (int i = 0; i < 6; ++i) { // distractors
                const QString d = es.add(QStringLiteral("Unrelated note %1 on %2").arg(i).arg(p.second.split(' ').last() == QStringLiteral("march") ? QStringLiteral("gardening") : QStringLiteral("cooking")));
                es.setEmbedding(d, emb.embed(es.get(d)->text));
            }
        }
        int ftsHits = 0, hybHits = 0;
        for (int i = 0; i < corpus.size(); ++i) {
            for (const MemoryRow &r : es.searchFor(corpus[i].second, MemoryAccess::user(), 5))
                if (r.id == ids[i]) { ++ftsHits; break; }
            for (const MemoryRow &r : hybridSearch(es, emb, corpus[i].second, MemoryAccess::user(), 5))
                if (r.id == ids[i]) { ++hybHits; break; }
        }
        std::fprintf(stderr, "BENCH recall@5: fts=%d/%d hybrid=%d/%d\n", ftsHits, int(corpus.size()), hybHits, int(corpus.size()));
        check(hybHits >= ftsHits, "hybrid recall >= FTS-only baseline");
    }

    // ---- review fixes: compaction bounds, speed, provenance, no revive -------------
    {
        QJsonArray flood;
        QString grep;
        for (int i = 0; i < 400; ++i)
            grep += QStringLiteral("src/file%1.cpp:%1: // TODO pending cleanup decided later\n").arg(i);
        flood.append(QJsonObject{{QStringLiteral("role"), QStringLiteral("tool")}, {QStringLiteral("content"), grep}});
        flood.append(QJsonObject{{QStringLiteral("role"), QStringLiteral("assistant")}, {QStringLiteral("content"), QStringLiteral("We decided to keep the cache.")}});
        const CompactionResult a = Compactor::compact(flood, 6000);
        check(a.digest.size() <= 6000 + 200 && a.digest.contains(QStringLiteral("We decided to keep the cache.")),
              "tool output never becomes a decision; the digest stays bounded");
        // nested compaction doesn't grow
        QJsonArray again{QJsonObject{{QStringLiteral("role"), QStringLiteral("user")},
                                     {QStringLiteral("content"), QStringLiteral("[CONTEXT DIGEST — 9 earlier]\n") + a.digest}}};
        for (int i = 0; i < 30; ++i)
            again.append(QJsonObject{{QStringLiteral("role"), QStringLiteral("assistant")}, {QStringLiteral("content"), QStringLiteral("We decided step %1.").arg(i)}});
        const CompactionResult b = Compactor::compact(again, 6000);
        check(b.digest.size() <= 6000 + 200 && b.decisions.count(QStringLiteral("We decided to keep the cache.")) == 1,
              "re-compacting a digest keeps it bounded and deduped");
        QString hex;
        for (int i = 0; i < 12000; ++i)
            hex += QStringLiteral("deadbeef%1 ").arg(i % 10);
        QElapsedTimer t;
        t.start();
        Compactor::compact(QJsonArray{QJsonObject{{QStringLiteral("role"), QStringLiteral("assistant")}, {QStringLiteral("content"), hex}}}, 6000);
        check(t.elapsed() < 500, "a 100 KB hex line compacts in well under a second");

        MemoryWrite w;
        w.kind = QStringLiteral("project");
        const QString base = st.addTyped(QStringLiteral("Release train ships Fridays"), {}, w);
        const QString byBot = st.supersede(base, QStringLiteral("Release train ships Thursdays"), {}, QStringLiteral("b_forge"), QString());
        check(st.get(byBot)->provenance == QStringLiteral("model"), "a bot's correction is machine-written, not 'from you'");
        st.add(QStringLiteral("Release train ships Fridays"), {}, base); // a re-pull of the old version
        check(st.get(base)->state == QStringLiteral("superseded"), "re-adding an old id never revives a superseded fact");
        check(st.get(byBot)->kind == QStringLiteral("project"), "…and the typed row keeps its kind");
    }

    // ---- #494 handoff -----------------------------------------------------------------
    {
        HandoffInputs in;
        in.fromBrain = QStringLiteral("codex");
        in.toBrain = QStringLiteral("claude");
        in.goal = QStringLiteral("Fix the flaky login test");
        in.openTasks = {QStringLiteral("rerun CI")};
        in.recentMessages = QJsonArray{QJsonObject{{QStringLiteral("role"), QStringLiteral("assistant")},
                                                   {QStringLiteral("text"), QStringLiteral("The race is in SessionStore::open")}}};
        in.compacted.decisions = {QStringLiteral("We decided to retry the socket twice")};
        const QString h = buildHandoff(in, 2000);
        check(h.contains(QStringLiteral("Fix the flaky login test")) && h.contains(QStringLiteral("retry the socket")) &&
                  h.contains(QStringLiteral("SessionStore::open")) && h.contains(QStringLiteral("rerun CI")),
              "Codex -> Claude keeps task context");
    }

    if (g_fail) {
        std::fprintf(stderr, "%d check(s) FAILED\n", g_fail);
        return 1;
    }
    std::fprintf(stderr, "memory_layers_test: all checks passed\n");
    return 0;
}
