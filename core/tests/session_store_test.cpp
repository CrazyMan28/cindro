// ctest: SessionStore events_fts search + goals/continuation columns + delete
// cleanup roundtrip against a temp DB (jarvis#76 items 1 + 9).

#include "jarvis/SessionStore.h"

#include <QCoreApplication>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSqlDatabase>
#include <QSqlQuery>
#include <QTemporaryDir>

#include <cstdio>

using jarvis::NormalizedBrainEvent;
using jarvis::SessionRow;
using jarvis::SessionSearchHit;
using jarvis::SessionStore;

namespace {
int g_failures = 0;
void check(bool cond, const char *msg)
{
    if (!cond) { std::fprintf(stderr, "FAIL: %s\n", msg); ++g_failures; }
    else { std::fprintf(stderr, "ok: %s\n", msg); }
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);

    QTemporaryDir tmp;
    check(tmp.isValid(), "temp dir created");
    const QString dbPath = tmp.path() + QStringLiteral("/sess_test.db");

    SessionStore store;
    check(store.open(dbPath, QStringLiteral("sess-test-conn")), "store open + migrate");
    {
        SessionStore closed;
        check(!closed.userMessageExists(QStringLiteral("missing"), QStringLiteral("id")).has_value(),
              "a failed message lookup is not treated as an absent message");
        check(!closed.listChecked().has_value(), "a closed session store cannot prove that there are no descendants");
    }

    // --- two sessions with searchable event streams -------------------------
    SessionRow a;
    a.id = QStringLiteral("sess-alpha");
    a.title = QStringLiteral("Postgres backup planning");
    a.profile = QStringLiteral("coworker");
    check(store.create(a), "session alpha created");

    SessionRow b;
    b.id = QStringLiteral("sess-beta");
    b.title = QStringLiteral("Weather widget");
    check(store.create(b), "session beta created");
    check(store.listChecked() && store.listChecked()->size() == 2, "checked session enumeration returns all persisted sessions");

    check(store.appendEvent(a.id, NormalizedBrainEvent::message(
              QStringLiteral("user"),
              QStringLiteral("please schedule the postgres backup for tuesday night"))) == 0,
          "alpha user turn appended at seq 0");
    check(store.appendEvent(a.id, NormalizedBrainEvent::toolCall(
              QStringLiteral("c1"), QStringLiteral("bg_start"),
              QJsonObject{{QStringLiteral("command"), QStringLiteral("pg_dump")}})) == 1,
          "alpha tool call appended at seq 1");
    check(store.appendEvent(a.id, NormalizedBrainEvent::toolResult(
              QStringLiteral("c1"), true,
              QStringLiteral("pg_dump finished: wrote 42MB to /backups/db.sql"),
              QStringLiteral("bg_start"))) == 2,
          "alpha tool result appended at seq 2");
    check(store.appendEvent(a.id, NormalizedBrainEvent::message(
              QStringLiteral("assistant"),
              QStringLiteral("Backup scheduled for Tuesday 02:00."))) == 3,
          "alpha assistant turn appended at seq 3");

    check(store.appendEvent(b.id, NormalizedBrainEvent::message(
              QStringLiteral("user"),
              QStringLiteral("draw a weather widget for tokyo"))) == 0,
          "beta user turn appended");

    // --- cross-session FTS search -------------------------------------------
    {
        const auto hits = store.searchEvents(QStringLiteral("postgres backup"));
        check(!hits.isEmpty(), "search finds the postgres turn");
        check(!hits.isEmpty() && hits.first().sessionId == a.id,
              "top hit is in session alpha");
        check(!hits.isEmpty() && hits.first().score > 0.0, "hit carries a score");
        check(!hits.isEmpty() && hits.first().sessionTitle == a.title,
              "hit carries the session title");
    }

    // Tool OUTPUT text is searchable too.
    {
        const auto hits = store.searchEvents(QStringLiteral("pg_dump 42MB"));
        check(!hits.isEmpty(), "search finds text inside a tool result");
    }

    // Session filter narrows results.
    {
        const auto all = store.searchEvents(QStringLiteral("widget tokyo"));
        check(!all.isEmpty() && all.first().sessionId == b.id,
              "unfiltered search reaches session beta");
        const auto onlyA = store.searchEvents(QStringLiteral("widget tokyo"), 20, 2, a.id);
        check(onlyA.isEmpty(), "session filter excludes other sessions");
    }

    // Context window: hit at seq 2 (tool result) brings seq 0..3 with ±2.
    {
        const auto hits = store.searchEvents(QStringLiteral("42MB"), 5, 2);
        check(!hits.isEmpty(), "context test hit found");
        if (!hits.isEmpty()) {
            const SessionSearchHit &h = hits.first();
            check(h.seq == 2, "hit is the tool-result event");
            check(h.context.size() == 4, "context spans the neighbouring events");
            check(!h.context.isEmpty() && h.context.first().seq == 0,
                  "context starts at seq 0");
            bool ascending = true;
            for (int i = 1; i < h.context.size(); ++i)
                ascending = ascending && h.context[i].seq > h.context[i - 1].seq;
            check(ascending, "context is seq-ascending");
        }
    }

    {
        const auto hits = store.searchEvents(QStringLiteral("42MB"), 5, 0);
        check(!hits.isEmpty() && hits.first().context.isEmpty(),
              "contextWindow=0 returns no context");
    }

    // --- goals / continuation columns (jarvis#76 item 9) ---------------------
    check(store.setGoals(a.id, QStringLiteral("finish the backup automation")),
          "setGoals succeeds");
    check(store.setContinuationCount(a.id, 2), "setContinuationCount succeeds");
    {
        const auto row = store.get(a.id);
        check(row && row->goals == QStringLiteral("finish the backup automation"),
              "goals round-trips");
        check(row && row->continuationCount == 2, "continuation count round-trips");
        check(row && row->toJson().value(QStringLiteral("goals")).toString()
                  == row->goals,
              "goals serialized in toJson");
    }
    check(!store.setGoals(QStringLiteral("nope"), QStringLiteral("x")),
          "setGoals on unknown session reports failure");

    // --- historyPage: windowed, compacted session open ------------------------
    {
        SessionRow h;
        h.id = QStringLiteral("sess-history");
        check(store.create(h), "history session created");
        // 30 turns: user msg, turn_started, 50 streamed thinking chunks, usage,
        // tool call/result (huge output), assistant msg, final.
        const QString bigOut(50000, QLatin1Char('x'));
        for (int t = 0; t < 30; ++t) {
            store.appendEvent(h.id, NormalizedBrainEvent::message(
                QStringLiteral("user"), QStringLiteral("question %1").arg(t)));
            store.appendEvent(h.id, NormalizedBrainEvent::turnStarted());
            for (int c = 0; c < 50; ++c)
                store.appendEvent(h.id, NormalizedBrainEvent::thinking(QStringLiteral("t%1.").arg(c)));
            store.appendEvent(h.id, NormalizedBrainEvent::usage(QJsonObject{{QStringLiteral("input_tokens"), 5}}));
            store.appendEvent(h.id, NormalizedBrainEvent::toolCall(
                QStringLiteral("call%1").arg(t), QStringLiteral("shell"), QJsonObject{}));
            store.appendEvent(h.id, NormalizedBrainEvent::toolResult(
                QStringLiteral("call%1").arg(t), true, bigOut));
            store.appendEvent(h.id, NormalizedBrainEvent::message(
                QStringLiteral("assistant"), QStringLiteral("answer %1").arg(t)));
            store.appendEvent(h.id, NormalizedBrainEvent::final_());
        }
        // Each turn compacts to 7 items: user, turn_started, thinking, call, result, answer, final.
        const auto p1 = store.historyPage(h.id, -1, 14, 1000);
        check(p1.events.size() == 14, "page 1 holds exactly maxItems items");
        check(p1.hasMore, "page 1 reports more history");
        check(!p1.events.isEmpty()
                  && p1.events.last().ev.kind == NormalizedBrainEvent::Kind::Final,
              "page 1 ends at the newest event");
        int thinkingRows = 0;
        bool sawUsage = false, capped = false, fullThought = false;
        for (const auto &se : p1.events) {
            if (se.ev.kind == NormalizedBrainEvent::Kind::Thinking) {
                ++thinkingRows;
                const QString txt = se.ev.fields.value(QStringLiteral("text")).toString();
                fullThought = txt.startsWith(QStringLiteral("t0.")) && txt.endsWith(QStringLiteral("t49."));
            }
            if (se.ev.kind == NormalizedBrainEvent::Kind::Usage)
                sawUsage = true;
            if (se.ev.kind == NormalizedBrainEvent::Kind::ToolResult)
                capped = se.ev.fields.value(QStringLiteral("output")).toString().size() == 1000
                         && se.ev.fields.value(QStringLiteral("truncated")).toBool()
                         && se.ev.fields.value(QStringLiteral("full_chars")).toInt() == 50000;
        }
        check(thinkingRows == 2, "50 thinking chunks per turn coalesce into one row");
        check(fullThought, "coalesced thinking keeps every chunk in order");
        check(!sawUsage, "usage events are dropped from the page");
        check(capped, "oversized tool output is capped + tagged truncated");

        // Walk every page back to the start; total must be 30 turns * 7 items.
        int total = p1.events.size();
        int cursor = p1.oldestSeq;
        bool more = p1.hasMore;
        int pages = 1;
        int prevFirstSeq = p1.events.first().seq;
        bool ordered = true;
        while (more && pages < 100) {
            const auto p = store.historyPage(h.id, cursor, 14, 1000);
            if (!p.events.isEmpty()) {
                ordered = ordered && p.events.last().seq < prevFirstSeq;
                prevFirstSeq = p.events.first().seq;
            }
            total += p.events.size();
            cursor = p.oldestSeq;
            more = p.hasMore;
            ++pages;
        }
        check(total == 30 * 7, "paging back visits every renderable item exactly once");
        check(ordered, "older pages strictly precede newer ones");
        check(cursor == 0, "last page reaches seq 0");

        const auto all = store.historyPage(h.id, -1, 100000, 0);
        check(!all.hasMore && all.events.size() == 30 * 7, "one big page = whole history, no more");
        bool uncapped = false;
        for (const auto &se : all.events)
            if (se.ev.kind == NormalizedBrainEvent::Kind::ToolResult)
                uncapped = se.ev.fields.value(QStringLiteral("output")).toString().size() == 50000;
        check(uncapped, "maxFieldChars=0 leaves outputs intact");
        check(store.historyPage(QStringLiteral("nope"), -1, 10).events.isEmpty(),
              "unknown session pages empty");
    }

    // --- E05.01 resume: eventsSince / lastSeq / seq+ts on the live frame -------
    {
        SessionRow r;
        r.id = QStringLiteral("sess-resume");
        check(store.create(r), "resume session created");
        check(store.lastSeq(r.id) == -1, "lastSeq is -1 for an empty session");
        for (int i = 0; i < 7; ++i) {
            qint64 ts = 0;
            const int seq = store.appendEvent(
                r.id, NormalizedBrainEvent::message(QStringLiteral("assistant"),
                                                    QStringLiteral("m%1").arg(i)), &ts);
            check(seq == i && ts > 0, "appendEvent returns seq and ts");
        }
        check(store.lastSeq(r.id) == 6, "lastSeq is the newest seq");
        bool more = true;
        auto rows = store.eventsSince(r.id, 3, 100, &more);
        check(rows.size() == 3 && rows.first().seq == 4 && rows.last().seq == 6 && !more,
              "eventsSince(3) returns exactly seq 4..6");
        rows = store.eventsSince(r.id, -1, 2, &more);
        check(rows.size() == 2 && rows.first().seq == 0 && more,
              "eventsSince pages with hasMore");
        rows = store.eventsSince(r.id, 6, 10, &more);
        check(rows.isEmpty() && !more, "eventsSince(last) is empty — nothing missed");

        NormalizedBrainEvent ev = NormalizedBrainEvent::message(QStringLiteral("assistant"),
                                                                QStringLiteral("x"));
        QJsonObject f = jarvis::makeSessionEventFrame(r.id, ev).value(QStringLiteral("data")).toObject();
        check(!f.contains(QStringLiteral("seq")), "unpersisted event frame carries no seq");
        ev.seq = 9;
        ev.ts = 1234;
        f = jarvis::makeSessionEventFrame(r.id, ev).value(QStringLiteral("data")).toObject();
        check(f.value(QStringLiteral("seq")).toInt() == 9
                  && f.value(QStringLiteral("ts")).toInteger() == 1234,
              "live frame carries seq + ts");
        check(!ev.toJson().contains(QStringLiteral("seq")),
              "seq stays out of the persisted event json");
    }

    // Independent conversation delivery is correlated with the canonical
    // transcript transactionally; reopening does not replay the provider.
    {
        SessionRow r; r.id = QStringLiteral("sess-companion-turn");
        check(store.create(r), "companion turn session created");
        auto user = NormalizedBrainEvent::message(QStringLiteral("user"), QStringLiteral("What do you think?"));
        user.fields.insert(QStringLiteral("message_id"), QStringLiteral("request-1"));
        check(store.beginCompanionTurn(r.id, QStringLiteral("request-1"), QStringLiteral("admin"), QStringLiteral("signed-proof"), &user) &&
              user.seq == 0 && user.ts > 0, "companion request and user message commit together");
        auto duplicate = user;
        check(!store.beginCompanionTurn(r.id, QStringLiteral("request-1"), QStringLiteral("admin"), QStringLiteral("signed-proof"), &duplicate),
              "a duplicate request cannot append or dispatch twice");
        auto concurrent = NormalizedBrainEvent::message(QStringLiteral("user"), QStringLiteral("Another message"));
        concurrent.fields.insert(QStringLiteral("message_id"), QStringLiteral("request-2"));
        check(!store.beginCompanionTurn(r.id, QStringLiteral("request-2"), QStringLiteral("admin"), QStringLiteral("signed-proof"), &concurrent) &&
              store.listEvents(r.id).size() == 1 && store.searchEvents(QStringLiteral("Another message")).isEmpty(),
              "a second in-flight request rolls back its message and search index");
        auto reply = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("The request was interrupted."));
        reply.fields.insert(QStringLiteral("source"), QStringLiteral("companion_conversation"));
        reply.fields.insert(QStringLiteral("message_id"), QStringLiteral("companion-response:request-1"));
        check(!store.finishCompanionTurn(r.id, QStringLiteral("wrong"), QStringLiteral("completed"), &reply) &&
              store.listEvents(r.id).size() == 1, "a mismatched response cannot close another request");
        {
            SessionStore reopened;
            check(reopened.open(dbPath, QStringLiteral("companion-reopen")), "companion metadata reopens");
            const auto pending = reopened.runningCompanionTurns();
            check(pending && pending->size() == 1 && pending->first().requestId == QStringLiteral("request-1") &&
                  pending->first().proof == QStringLiteral("signed-proof") && pending->first().userSeq == 0,
                  "interrupted request metadata survives restart without another message");
            check(reopened.finishCompanionTurn(r.id, QStringLiteral("request-1"), QStringLiteral("interrupted"), &reply) &&
                  reply.seq == 1 && !reopened.finishCompanionTurn(r.id, QStringLiteral("request-1"), QStringLiteral("completed"), &reply) &&
                  reopened.runningCompanionTurns()->isEmpty(), "recovery publishes one correlated reply and closes once");
        }
        check(store.listEvents(r.id).size() == 2 && store.deleteSession(r.id), "companion transcript and metadata delete together");
        check(store.runningCompanionTurns()->isEmpty(), "deleted sessions leave no in-flight companion request");
        SessionRow removed; removed.id = QStringLiteral("sess-deleted-during-companion");
        check(store.create(removed), "second companion session created");
        auto pendingUser = NormalizedBrainEvent::message(QStringLiteral("user"), QStringLiteral("Another question"));
        pendingUser.fields.insert(QStringLiteral("message_id"), QStringLiteral("request-3"));
        auto late = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("Late result"));
        late.fields.insert(QStringLiteral("source"), QStringLiteral("companion_conversation"));
        late.fields.insert(QStringLiteral("message_id"), QStringLiteral("companion-response:request-3"));
        check(store.beginCompanionTurn(removed.id, QStringLiteral("request-3"), QStringLiteral("admin"), QStringLiteral("proof"), &pendingUser) &&
              store.deleteSession(removed.id) &&
              !store.finishCompanionTurn(removed.id, QStringLiteral("request-3"), QStringLiteral("completed"), &late) &&
              store.runningCompanionTurns()->isEmpty(), "deleting a session retires an in-flight request and rejects a late reply");
        bool limited = true;
        for (int i = 0; i < 33; ++i) {
            SessionRow session; session.id = QStringLiteral("companion-cap-%1").arg(i);
            auto message = NormalizedBrainEvent::message(QStringLiteral("user"), QStringLiteral("Question"));
            message.fields.insert(QStringLiteral("message_id"), QStringLiteral("cap-request"));
            limited = limited && store.create(session);
            const bool started = store.beginCompanionTurn(session.id, QStringLiteral("cap-request"), QStringLiteral("admin"),
                                                          QStringLiteral("proof"), &message);
            limited = limited && (started == (i < 32)) && (i < 32 || store.listEvents(session.id).isEmpty());
        }
        check(limited && store.runningCompanionTurns() && store.runningCompanionTurns()->size() == 32,
              "global in-flight cap rejects the extra request without a transcript entry");
        for (int i = 0; i < 33; ++i) store.deleteSession(QStringLiteral("companion-cap-%1").arg(i));
    }

    // The canonical mapping and transcript share one database write. A second
    // connection (or duplicate open) must never leave an extra session behind.
    {
        const QString exec = QStringLiteral("exec");
        const QString specialist = QStringLiteral("specialist");
        SessionRow duplicate; duplicate.id = QStringLiteral("duplicate");
        SessionRow worker; worker.id = QStringLiteral("worker"); worker.parentSessionId = a.id;
        check(store.create(worker), "worker session created");
        check(!store.adoptStandingSession(exec, worker.id), "worker cannot become a standing conversation");
        check(!store.adoptStandingSession(exec, QStringLiteral("missing")), "missing legacy row is skipped");
        check(store.adoptStandingSession(exec, a.id), "adopt existing executive without rewriting events");
        check(store.standingBot(a.id) == exec && store.standingSession(exec) == a.id,
              "standing relationship resolves in both directions");
        check(!store.adoptStandingSession(exec, b.id), "a second legacy transcript remains unmodified");
        check(store.standingBot(b.id).isEmpty() && store.listEvents(b.id).size() == 1,
              "the unadopted legacy transcript and its provenance remain accessible");
        check(store.adoptStandingSession(specialist, b.id), "another bot gets an independent conversation");

        SessionStore peer;
        check(peer.open(dbPath, QStringLiteral("canonical-peer")), "second connection opens existing database");
        check(peer.standingSession(exec) == a.id, "standing relationship survives opening a new store");
        check(!peer.create(duplicate, exec) && !store.get(duplicate.id), "duplicate insert leaves no orphan row");
        check(peer.updateBrain(a.id, QStringLiteral("api"), QStringLiteral("different-model")), "provider/model switch");
        check(store.standingSession(exec) == a.id && store.listEvents(a.id).size() == 4,
              "provider switch preserves the original session and transcript");
        check(store.get(a.id)->standingBotId == exec, "canonical metadata is available to clients");
    }

    {
        auto event = NormalizedBrainEvent::message(QStringLiteral("user"), QStringLiteral("queued request"));
        event.fields.insert(QStringLiteral("message_id"), QStringLiteral("queue:fixture"));
        check(store.appendEvent(a.id, event) >= 0, "queued request identity saved");
        check(store.userMessageExists(a.id, QStringLiteral("queue:fixture")) == std::optional<bool>(true) &&
              store.userMessageExists(b.id, QStringLiteral("queue:fixture")) == std::optional<bool>(false),
              "queued request identity lookup is scoped to the session");
        auto update = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("A useful update"));
        update.fields.insert(QStringLiteral("source"), QStringLiteral("worker_communication"));
        update.fields.insert(QStringLiteral("message_id"), QStringLiteral("comm:fixture"));
        check(store.appendEvent(a.id, update) >= 0 && store.appendEvent(a.id, update) < 0 &&
              store.userMessageExists(a.id, QStringLiteral("comm:fixture")) == std::optional<bool>(true),
              "worker communication identities are deduplicated per conversation");
        auto warning = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("Queued message needs review"));
        warning.fields.insert(QStringLiteral("source"), QStringLiteral("queue_recovery"));
        warning.fields.insert(QStringLiteral("message_id"), QStringLiteral("queue-unverified:fixture"));
        check(store.appendEvent(a.id, warning) >= 0 && store.appendEvent(a.id, warning) < 0 &&
              store.userMessageExists(a.id, QStringLiteral("queue-unverified:fixture")) == std::optional<bool>(true),
              "queued recovery warnings are deduplicated per conversation");
        auto proactiveWarning = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("Investigation outcome unconfirmed"));
        proactiveWarning.fields.insert(QStringLiteral("source"), QStringLiteral("proactive_recovery"));
        proactiveWarning.fields.insert(QStringLiteral("message_id"), QStringLiteral("proactive-recovery:fixture"));
        check(store.appendEvent(a.id, proactiveWarning) >= 0 && store.appendEvent(a.id, proactiveWarning) < 0,
              "interrupted investigation notices are deduplicated per conversation");
        auto question = NormalizedBrainEvent::message(QStringLiteral("user"), QStringLiteral("How's it going?"));
        question.fields.insert(QStringLiteral("message_id"), QStringLiteral("progress:fixture"));
        auto reply = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral("Still working."));
        reply.fields.insert(QStringLiteral("source"), QStringLiteral("worker_communication"));
        reply.fields.insert(QStringLiteral("message_id"), QStringLiteral("comm:fixture"));
        const int beforePair = store.lastSeq(a.id);
        check(!store.appendEventPair(a.id, &question, &reply) && store.lastSeq(a.id) == beforePair &&
              store.userMessageExists(a.id, QStringLiteral("progress:fixture")) == std::optional<bool>(false),
              "a failed second event rolls back the first event and its identity");
        reply.fields.remove(QStringLiteral("message_id"));
        reply.fields.insert(QStringLiteral("source"), QStringLiteral("progress_status"));
        check(store.appendEventPair(a.id, &question, &reply) && question.seq == beforePair + 1 &&
              reply.seq == question.seq + 1 && question.ts > 0 && reply.ts > 0,
              "a question and answer commit together with ordered live event identities");
    }

    // --- delete clears the FTS mirror ----------------------------------------
    check(store.deleteSession(a.id), "delete session alpha");
    check(store.standingSession(QStringLiteral("exec")).isEmpty(), "explicit deletion releases mapping");
    {
        const auto hits = store.searchEvents(QStringLiteral("postgres backup"));
        bool foundAlpha = false;
        for (const auto &h : hits)
            foundAlpha = foundAlpha || h.sessionId == a.id;
        check(!foundAlpha, "deleted session no longer searchable");
    }

    // --- backfill: a store reopened over an events table with no FTS rows ----
    {
        // Simulate a pre-FTS database: wipe events_fts, then reopen.
        {
            QSqlDatabase db = QSqlDatabase::database(QStringLiteral("sess-test-conn"));
            QSqlQuery q(db);
            q.exec(QStringLiteral("DELETE FROM events_fts"));
        }
        store.close();
        SessionStore re;
        check(re.open(dbPath, QStringLiteral("sess-test-conn2")), "store reopened");
        const auto hits = re.searchEvents(QStringLiteral("weather widget tokyo"));
        check(!hits.isEmpty() && hits.first().sessionId == b.id,
              "backfill re-indexed pre-existing events");
    }

    if (g_failures == 0)
        std::fprintf(stderr, "session_store_test: all checks passed\n");
    return g_failures == 0 ? 0 : 1;
}
