// ctest: E05.03 ApprovalStore (persisted, first-valid-wins, restart, expiry) and
// E05.02 EventLog (global gseq order, idempotency first-response-wins).

#include "jarvis/ApprovalStore.h"
#include "jarvis/EventLog.h"

#include <QCoreApplication>
#include <QTemporaryDir>

#include <cstdio>

using namespace jarvis;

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
    const QString db = tmp.path() + QStringLiteral("/j.db");
    const qint64 t0 = 1'700'000'000'000;

    {
        ApprovalStore st;
        check(st.open(db, QStringLiteral("a1")), "approval store opens + migrates");
        ApprovalRow r;
        r.id = QStringLiteral("ask-1");
        r.kind = QStringLiteral("ask");
        r.askKind = QStringLiteral("tool");
        r.sessionId = QStringLiteral("s1");
        r.question = QStringLiteral("Allow rm -rf build/?");
        r.options = QJsonArray{QStringLiteral("Allow"), QStringLiteral("Deny")};
        r.createdAt = t0;
        r.expiresAt = t0 + 60'000;
        check(st.insert(r), "insert pending ask");
        ApprovalRow r2 = r;
        r2.id = QStringLiteral("ask-2");
        r2.expiresAt = t0 + 1'000;
        check(st.insert(r2), "insert short-lived ask");
        check(!st.insert(r), "duplicate id refused");
        check(st.pending(t0).size() == 2, "two pending");
    }
    {
        // restart: a fresh connection sees what the previous daemon left
        ApprovalStore st;
        check(st.open(db, QStringLiteral("a2")), "reopen after restart");
        check(st.pending(t0 + 10).size() == 2, "restart keeps pending approvals");
        ApprovalRow winner;
        const auto first = st.resolve(QStringLiteral("ask-1"), QStringLiteral("allow"),
                                      QStringLiteral("device:phone"), QString(), t0 + 20, &winner);
        check(first == ApprovalStore::ResolveResult::Resolved, "first responder wins");
        const auto second = st.resolve(QStringLiteral("ask-1"), QStringLiteral("deny"),
                                       QStringLiteral("device:laptop"), QString(), t0 + 21, &winner);
        check(second == ApprovalStore::ResolveResult::Stale, "second responder gets stale");
        check(winner.state == QStringLiteral("allow")
                  && winner.resolvedBy == QStringLiteral("device:phone"),
              "stale result names the winner and decision");
        check(st.get(QStringLiteral("ask-1"))->state == QStringLiteral("allow"),
              "loser did not overwrite the decision");
        check(st.resolve(QStringLiteral("ask-2"), QStringLiteral("allow"), QStringLiteral("x"),
                         QString(), t0 + 5'000) == ApprovalStore::ResolveResult::Expired,
              "answering past expiry is refused as expired");
        check(st.get(QStringLiteral("ask-2"))->state == QStringLiteral("expired"),
              "expired row recorded");
        check(st.resolve(QStringLiteral("nope"), QStringLiteral("allow"), QStringLiteral("x"))
                  == ApprovalStore::ResolveResult::NotFound,
              "unknown id is not found");
        check(st.consume(QStringLiteral("ask-1")) && !st.consume(QStringLiteral("ask-1")),
              "allowed approval consumes exactly once");
        check(st.resolvedSince(t0).size() == 2, "resolvedSince lists answered + expired");
        ApprovalRow r3;
        r3.id = QStringLiteral("ask-3");
        r3.kind = QStringLiteral("ask");
        r3.createdAt = t0;
        r3.expiresAt = t0 + 100;
        st.insert(r3);
        check(st.expire(t0 + 200) == QStringList{QStringLiteral("ask-3")}, "expire() flips overdue rows");
        check(st.prune(t0 + 10'000'000) == 3, "prune drops old resolved rows");
        ApprovalRow continuation;
        continuation.id = QStringLiteral("ask-execution");
        continuation.kind = QStringLiteral("ask");
        continuation.sessionId = QStringLiteral("s1");
        continuation.execution = QStringLiteral("ready");
        continuation.createdAt = t0;
        continuation.expiresAt = t0 + 60'000;
        check(st.insert(continuation) && !st.claimExecution(continuation.id), "pending execution cannot be claimed");
        check(st.resolve(continuation.id, QStringLiteral("allow"), QStringLiteral("device:phone"), {}, t0 + 50)
                  == ApprovalStore::ResolveResult::Resolved, "signed decision is committed before execution");
    }
    {
        ApprovalStore st;
        const QString id = QStringLiteral("ask-execution");
        check(st.open(db, QStringLiteral("a3")), "reopen after approval before execution");
        check(st.executions(QStringLiteral("ready")).size() == 1 && !st.consume(id), "only Core can claim its continuation");
        check(st.claimExecution(id) && !st.claimExecution(id), "a single claim wins across duplicate dispatches");
        const QJsonObject result{{QStringLiteral("created"), true}};
        check(st.finishExecution(id, true, result) && !st.finishExecution(id, false, {}), "the first result is durable");
        const auto row = st.get(id);
        check(row && row->execution == QStringLiteral("completed") && row->executionResult == result,
              "completion is distinct from the approval decision");
    }
    {
        EventLog log;
        check(log.open(db, QStringLiteral("e1")), "event log opens");
        const qint64 a = log.append(QStringLiteral("session.event"), QStringLiteral("s1"), 0,
                                    QJsonObject{{QStringLiteral("kind"), QStringLiteral("message")}});
        const qint64 b = log.append(QStringLiteral("approval.resolved"), QStringLiteral("s1"));
        const qint64 c = log.append(QStringLiteral("session.event"), QStringLiteral("s2"), 3);
        check(a > 0 && b == a + 1 && c == b + 1, "gseq strictly increasing across topics");
        bool more = true;
        auto rows = log.since(a, 10, &more);
        check(rows.size() == 2 && rows[0].gseq == b && rows[1].refSeq == 3 && !more,
              "since(gseq) returns exactly the later rows");
        check(log.since(0, 1, &more).size() == 1 && more, "since pages");
        check(log.lastGseq() == c, "lastGseq");

        const QString key = EventLog::idempotencyKey(QStringLiteral("device:p"),
                                                     QStringLiteral("session.send"),
                                                     QStringLiteral("r-1"));
        check(!log.cachedResponse(key), "no cached response before the first run");
        check(log.storeResponse(key, QJsonObject{{QStringLiteral("accepted"), true},
                                                 {QStringLiteral("turn"), 1}}),
              "store first response");
        log.storeResponse(key, QJsonObject{{QStringLiteral("turn"), 2}});
        check(log.cachedResponse(key)->value(QStringLiteral("turn")).toInt() == 1,
              "first response wins; a racing duplicate never overwrites it");
        const QString other = EventLog::idempotencyKey(QStringLiteral("device:q"),
                                                       QStringLiteral("session.send"),
                                                       QStringLiteral("r-1"));
        check(!log.cachedResponse(other), "request ids are scoped per actor");
        check(log.trim(1) == 2 && log.since(0, 10).size() == 1, "trim keeps the newest rows");
    }

    if (g_failures == 0)
        std::fprintf(stderr, "approval_store_test: all checks passed\n");
    return g_failures == 0 ? 0 : 1;
}
