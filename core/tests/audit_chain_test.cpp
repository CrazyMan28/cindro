// ctest: E07.01 audit hash chain, redaction and export.
//
// Writes a chain through AuditLog::record(), then tampers with the database
// behind the log's back (edit a summary, flip ok, delete a middle row, delete
// the first row, truncate the tail, reorder via id swap) and checks verify()
// catches each one at the right row. Exports to JSONL and checks the file
// verifies on its own and fails when a line is edited.

#include "jarvis/AuditLog.h"
#include "jarvis/Redactor.h"

#include <QBuffer>
#include <QCoreApplication>
#include <QFile>
#include <QSqlDatabase>
#include <QSqlQuery>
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

// Raw SQL against the DB file on a separate connection: the "attacker".
bool tamper(const QString &path, const QString &sql)
{
    bool ok = false;
    {
        QSqlDatabase db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), QStringLiteral("tamper"));
        db.setDatabaseName(path);
        if (db.open()) {
            QSqlQuery q(db);
            ok = q.exec(sql);
        }
        db.close();
    }
    QSqlDatabase::removeDatabase(QStringLiteral("tamper"));
    return ok;
}

// Fresh log with 5 chained rows; returns the db path.
QString freshChain(QTemporaryDir &tmp, const char *name, AuditLog &log)
{
    const QString path = tmp.filePath(QString::fromLatin1(name));
    log.open(path, QStringLiteral("audit-") + QString::fromLatin1(name));
    for (int i = 1; i <= 5; ++i)
        log.record(QStringLiteral("tool.%1").arg(i), i % 2, QStringLiteral("low"),
                   QStringLiteral("action number %1").arg(i), QStringLiteral("s1"), i == 3);
    return path;
}
} // namespace

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir tmp;

    // --- chain basics ------------------------------------------------------------
    {
        AuditLog log;
        const QString path = freshChain(tmp, "basic.db", log);
        const auto rows = log.list(10);
        check(rows.size() == 5, "5 rows recorded");
        check(rows.last().prevHash == AuditLog::genesisHash(), "first row links to genesis");
        check(rows[0].prevHash == rows[1].hash, "each row links to the previous one");
        check(rows[0].hash == AuditLog::rowHash(rows[0]), "row hash recomputes");
        check(rows[0].hash.size() == 64, "sha256 hex");
        const AuditVerifyResult v = log.verify();
        check(v.ok && v.rows == 5 && v.headId == 5 && v.headHash == rows[0].hash, "untouched chain verifies");
        check(log.verify(3, rows[2].hash).ok, "verify with a valid anchor");
        Q_UNUSED(path);
    }

    // --- known-answer vector (keeps the Python verifier in cindro-backup honest)
    {
        AuditRow r;
        r.id = 1; r.ts = 1700000000000; r.tool = QStringLiteral("mcp.add"); r.ok = true;
        r.risk = QStringLiteral("high"); r.summary = QStringLiteral("added server é");
        r.sessionId = QString(); r.remote = false; r.prevHash = AuditLog::genesisHash();
        const QString h = AuditLog::rowHash(r);
        std::fprintf(stderr, "known-answer hash: %s\n", qPrintable(h));
        check(h == QStringLiteral("6701971548491eea9ecf4647e05b84dbcd64d55805c31670c03b04b246feb468"),
              "known-answer hash matches the Python reimplementation");
    }

    // --- tamper: edit a summary ------------------------------------------------------
    {
        AuditLog log;
        const QString path = freshChain(tmp, "edit.db", log);
        check(tamper(path, QStringLiteral("UPDATE audit SET summary='nothing to see' WHERE id=3")), "tamper: edit row 3");
        const auto v = log.verify();
        check(!v.ok && v.firstBadId == 3 && v.reason.contains(QStringLiteral("edited")),
              "TAMPER DETECTED: edited summary caught at row 3");
    }
    // --- tamper: flip ok ------------------------------------------------------------
    {
        AuditLog log;
        const QString path = freshChain(tmp, "flip.db", log);
        tamper(path, QStringLiteral("UPDATE audit SET ok=1-ok WHERE id=2"));
        const auto v = log.verify();
        check(!v.ok && v.firstBadId == 2, "TAMPER DETECTED: flipped ok flag caught at row 2");
    }
    // --- tamper: edit AND re-hash the row (attacker knows the scheme) ------------------
    {
        AuditLog log;
        const QString path = freshChain(tmp, "rehash.db", log);
        auto rows = log.list(10);
        AuditRow r3 = rows[2];
        r3.summary = QStringLiteral("forged");
        const QString forged = AuditLog::rowHash(r3);
        tamper(path, QStringLiteral("UPDATE audit SET summary='forged', hash='%1' WHERE id=3").arg(forged));
        const auto v = log.verify();
        check(!v.ok && v.firstBadId == 4, "TAMPER DETECTED: re-hashed row breaks the link of row 4");
    }
    // --- tamper: rewrite WHO did it (E44.02 actor is under the hash) ---------------------
    {
        AuditLog log;
        const QString path = tmp.filePath(QStringLiteral("actor.db"));
        log.open(path, QStringLiteral("audit-actor"));
        log.recordAs(QStringLiteral("admin"), QStringLiteral("policy.set_default"), true,
                     QStringLiteral("high"), QStringLiteral("default -> allow"));
        log.recordAs(QStringLiteral("engine"), QStringLiteral("policy.set_default"), false,
                     QStringLiteral("high"), QStringLiteral("refused: engine token"));
        log.setActorProvider([] { return QStringLiteral("device:phone-1"); });
        log.record(QStringLiteral("emergency.stop"), true, QStringLiteral("high"), QStringLiteral("stop"));
        log.setActorProvider({});
        log.record(QStringLiteral("schedule.fire"), true, QStringLiteral("low"), QStringLiteral("tick"));
        const auto rows = log.list(10);
        check(rows[0].actor == QStringLiteral("daemon") && rows[1].actor == QStringLiteral("device:phone-1") &&
                  rows[2].actor == QStringLiteral("engine") && rows[3].actor == QStringLiteral("admin"),
              "actor recorded (explicit, provider, default daemon)");
        check(log.verify().ok, "actor rows verify");
        tamper(path, QStringLiteral("UPDATE audit SET actor='admin' WHERE id=2"));
        const auto v = log.verify();
        check(!v.ok && v.firstBadId == 2, "TAMPER DETECTED: rewritten actor caught at row 2");
    }

    // --- tamper: delete a middle row -------------------------------------------------
    {
        AuditLog log;
        const QString path = freshChain(tmp, "delete.db", log);
        tamper(path, QStringLiteral("DELETE FROM audit WHERE id=3"));
        const auto v = log.verify();
        check(!v.ok && v.firstBadId == 4 && v.reason.contains(QStringLiteral("removed")),
              "TAMPER DETECTED: deleted row 3 caught at row 4");
    }
    // --- tamper: delete the first row -------------------------------------------------
    {
        AuditLog log;
        const QString path = freshChain(tmp, "delfirst.db", log);
        tamper(path, QStringLiteral("DELETE FROM audit WHERE id=1"));
        const auto v = log.verify();
        check(!v.ok && v.firstBadId == 2, "TAMPER DETECTED: deleted first row caught at row 2");
    }
    // --- tamper: truncate the tail (needs the anchor) -----------------------------------
    {
        AuditLog log;
        const QString path = freshChain(tmp, "trunc.db", log);
        const auto head = log.verify();
        tamper(path, QStringLiteral("DELETE FROM audit WHERE id>=4"));
        check(log.verify().ok, "tail truncation alone still forms a valid (shorter) chain");
        const auto v = log.verify(head.headId, head.headHash);
        check(!v.ok && v.reason.contains(QStringLiteral("truncated")),
              "TAMPER DETECTED: truncated tail caught via the recorded head anchor");
    }
    // --- tamper: swap two rows' content ----------------------------------------------
    {
        AuditLog log;
        const QString path = freshChain(tmp, "swap.db", log);
        tamper(path, QStringLiteral("UPDATE audit SET id=100 WHERE id=2"));
        tamper(path, QStringLiteral("UPDATE audit SET id=2 WHERE id=4"));
        tamper(path, QStringLiteral("UPDATE audit SET id=4 WHERE id=100"));
        const auto v = log.verify();
        check(!v.ok && v.firstBadId == 2, "TAMPER DETECTED: reordered rows caught");
    }

    // --- redaction on record() ---------------------------------------------------------
    {
        AuditLog log;
        log.open(tmp.filePath(QStringLiteral("redact.db")), QStringLiteral("audit-redact"));
        Redactor::registerSecret(QStringLiteral("0123456789abcdefCONTROLTOKEN"));
        log.record(QStringLiteral("connectors.oauth"), true, QStringLiteral("medium"),
                   QStringLiteral("token exchange ok client_secret=abc123XYZsecret "
                                  "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlMTIz "
                                  "key sk-ant-api03-AAAABBBBCCCCDDDDEEEE ctl=0123456789abcdefCONTROLTOKEN"));
        const auto rows = log.list(1);
        const QString s = rows.value(0).summary;
        std::fprintf(stderr, "redacted summary: %s\n", qPrintable(s));
        check(!s.contains(QStringLiteral("abc123XYZsecret")), "client_secret value not stored");
        check(!s.contains(QStringLiteral("eyJhbGciOiJIUzI1NiJ9")), "bearer JWT not stored");
        check(!s.contains(QStringLiteral("sk-ant-api03")), "anthropic key not stored");
        check(!s.contains(QStringLiteral("CONTROLTOKEN")), "registered control token not stored");
        check(s.contains(QStringLiteral("token exchange ok")) && s.contains(QStringLiteral("[REDACTED]")),
              "summary stays readable with markers");
        check(log.verify().ok, "redacted rows still verify");
        Redactor::clearRegisteredSecrets();
    }

    // --- export to JSONL and verify the file standalone ----------------------------------
    {
        AuditLog log;
        freshChain(tmp, "export.db", log);
        const QString out = tmp.filePath(QStringLiteral("audit.jsonl"));
        const auto ex = log.exportJsonlFile(out);
        check(ex.ok && ex.rows == 5, "export wrote 5 verified rows");
        check((QFile(out).permissions() & (QFileDevice::ReadOther | QFileDevice::ReadGroup)) == 0,
              "export file is owner-only");
        const auto fv = AuditLog::verifyJsonlFile(out);
        check(fv.ok && fv.rows == 5 && fv.headHash == ex.headHash, "exported JSONL verifies standalone");

        QFile f(out);
        f.open(QIODevice::ReadOnly);
        QByteArray data = f.readAll();
        f.close();
        QByteArray bad = data;
        bad.replace("action number 2", "action number X");
        QBuffer b(&bad);
        b.open(QIODevice::ReadOnly);
        const auto tv = AuditLog::verifyJsonl(&b);
        check(!tv.ok && tv.firstBadId == 2, "TAMPER DETECTED: edited JSONL line caught at row 2");

        QList<QByteArray> lines = data.split('\n');
        lines.removeAt(1);
        QByteArray dropped = lines.join('\n');
        QBuffer b2(&dropped);
        b2.open(QIODevice::ReadOnly);
        check(!AuditLog::verifyJsonl(&b2).ok, "TAMPER DETECTED: dropped JSONL line caught");
    }

    if (g_failures) {
        std::fprintf(stderr, "\n%d check(s) FAILED\n", g_failures);
        return 1;
    }
    std::fprintf(stderr, "\nall audit chain checks passed\n");
    return 0;
}
