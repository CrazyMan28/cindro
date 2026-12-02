// ctest: E05.05 ClientOutbox — held requests keep their request_id across a
// restart, leave only when answered, and the seq cursor builds since_seq.

#include "jarvis/ClientOutbox.h"

#include <QCoreApplication>
#include <QTemporaryDir>

#include <cstdio>

using jarvis::ClientOutbox;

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
    const QString path = tmp.path() + QStringLiteral("/sub/outbox.json");
    QString r1, r2;
    {
        ClientOutbox ob(path);
        check(ob.load() && ob.size() == 0, "empty outbox loads");
        r1 = ob.enqueue(QStringLiteral("session.send"),
                        QJsonObject{{QStringLiteral("session_id"), QStringLiteral("s1")},
                                    {QStringLiteral("text"), QStringLiteral("hello")}});
        r2 = ob.enqueue(QStringLiteral("session.send"),
                        QJsonObject{{QStringLiteral("session_id"), QStringLiteral("s1")},
                                    {QStringLiteral("text"), QStringLiteral("second")}});
        check(!r1.isEmpty() && r1 != r2, "each held request gets its own request_id");
        check(ob.items()[0].params.value(QStringLiteral("request_id")).toString() == r1,
              "request_id is written into the params that go on the wire");
        const QString again = ob.enqueue(
            QStringLiteral("session.send"),
            QJsonObject{{QStringLiteral("request_id"), r1}, {QStringLiteral("text"), QStringLiteral("hello")}});
        check(again == r1 && ob.size() == 2, "re-queueing the same request_id does not duplicate");
        ob.noteSeq(QStringLiteral("s1"), 7);
        ob.noteSeq(QStringLiteral("s1"), 5);
        check(ob.lastSeq(QStringLiteral("s1")) == 7, "seq cursor only moves forward");
        ob.save();
    }
    {
        ClientOutbox ob(path); // app restarted while offline
        check(ob.load() && ob.size() == 2, "held requests survive a restart");
        check(ob.items()[0].requestId == r1 && ob.items()[1].requestId == r2,
              "order and request_ids preserved");
        check(ob.lastSeq(QStringLiteral("s1")) == 7, "seq cursor survives a restart");
        const QJsonObject since = ob.sinceSeqFor({QStringLiteral("s1"), QStringLiteral("s2")});
        check(since.size() == 1 && since.value(QStringLiteral("s1")).toInt() == 7,
              "since_seq only for sessions with a cursor");
        check(ob.ack(r1) && !ob.ack(r1) && ob.size() == 1, "ack removes exactly once");
    }
    {
        ClientOutbox ob(path);
        ob.load();
        check(ob.size() == 1 && ob.items()[0].requestId == r2, "ack persisted");
    }
    if (g_failures == 0)
        std::fprintf(stderr, "client_outbox_test: all checks passed\n");
    return g_failures == 0 ? 0 : 1;
}
