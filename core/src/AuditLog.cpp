#include "jarvis/AuditLog.h"
#include "jarvis/DataPaths.h"
#include "jarvis/Redactor.h"
#include "jarvis/SchemaMigrator.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QSaveFile>
#include <QSqlError>
#include <QSqlQuery>
#include <QVariant>

namespace jarvis {

namespace {

// Feeds rows oldest-first and checks each one links to the previous.
struct ChainChecker {
    AuditVerifyResult res;
    QString expectedPrev = AuditLog::genesisHash();
    qint64 lastId = 0;
    bool failed = false;

    void fail(qint64 id, const QString &why)
    {
        if (failed)
            return;
        failed = true;
        res.firstBadId = id;
        res.reason = why;
    }

    void feed(const AuditRow &r)
    {
        ++res.rows;
        if (failed)
            return;
        if (r.id <= lastId)
            fail(r.id, QStringLiteral("row ids are not strictly increasing"));
        else if (r.hash.isEmpty())
            fail(r.id, QStringLiteral("row has no chain hash"));
        else if (r.prevHash != expectedPrev)
            fail(r.id, QStringLiteral("prev_hash does not match the previous row "
                                      "(a row was removed, inserted or reordered)"));
        else if (AuditLog::rowHash(r) != r.hash)
            fail(r.id, QStringLiteral("row content does not match its hash (row was edited)"));
        lastId = r.id;
        expectedPrev = r.hash;
        res.headId = r.id;
        res.headHash = r.hash;
    }

    AuditVerifyResult finish()
    {
        res.ok = !failed;
        return res;
    }
};

AuditRow rowFromQuery(const QSqlQuery &q)
{
    AuditRow r;
    r.id = q.value(0).toLongLong();
    r.ts = q.value(1).toLongLong();
    r.tool = q.value(2).toString();
    r.ok = q.value(3).toInt() != 0;
    r.risk = q.value(4).toString();
    r.summary = q.value(5).toString();
    r.sessionId = q.value(6).toString();
    r.remote = q.value(7).toInt() != 0;
    r.prevHash = q.value(8).toString();
    r.hash = q.value(9).toString();
    r.actor = q.value(10).toString();
    if (r.actor.isEmpty())
        r.actor = QStringLiteral("daemon");
    return r;
}

const char *kSelectCols =
    "SELECT id,ts,tool,ok,risk,summary,session_id,remote,prev_hash,hash,actor FROM audit";

} // namespace

QJsonObject AuditRow::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("ts"), ts);
    o.insert(QStringLiteral("tool"), tool);
    o.insert(QStringLiteral("ok"), ok);
    o.insert(QStringLiteral("risk"), risk);
    o.insert(QStringLiteral("summary"), summary);
    if (!sessionId.isEmpty())
        o.insert(QStringLiteral("session_id"), sessionId);
    o.insert(QStringLiteral("remote"), remote);
    o.insert(QStringLiteral("actor"), actor.isEmpty() ? QStringLiteral("daemon") : actor);
    if (!hash.isEmpty()) {
        o.insert(QStringLiteral("prev_hash"), prevHash);
        o.insert(QStringLiteral("hash"), hash);
    }
    return o;
}

AuditRow AuditRow::fromJson(const QJsonObject &o)
{
    AuditRow r;
    r.id = o.value(QStringLiteral("id")).toInteger();
    r.ts = o.value(QStringLiteral("ts")).toInteger();
    r.tool = o.value(QStringLiteral("tool")).toString();
    r.ok = o.value(QStringLiteral("ok")).toBool();
    r.risk = o.value(QStringLiteral("risk")).toString();
    r.summary = o.value(QStringLiteral("summary")).toString();
    r.sessionId = o.value(QStringLiteral("session_id")).toString();
    r.remote = o.value(QStringLiteral("remote")).toBool();
    r.actor = o.value(QStringLiteral("actor")).toString(QStringLiteral("daemon"));
    r.prevHash = o.value(QStringLiteral("prev_hash")).toString();
    r.hash = o.value(QStringLiteral("hash")).toString();
    return r;
}

QJsonObject AuditVerifyResult::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("ok"), ok);
    o.insert(QStringLiteral("rows"), rows);
    o.insert(QStringLiteral("head_id"), headId);
    o.insert(QStringLiteral("head_hash"), headHash);
    if (!ok) {
        o.insert(QStringLiteral("first_bad_id"), firstBadId);
        o.insert(QStringLiteral("reason"), reason);
    }
    return o;
}

QString AuditLog::genesisHash()
{
    return QString(64, QLatin1Char('0'));
}

QString AuditLog::rowHash(const AuditRow &r)
{
    // Length-prefixed fields, so no separator or escaping ambiguity and the
    // encoding is trivial to reproduce elsewhere (packaging/cindro-backup does
    // it in Python):  "cindro-audit-v2\n" + for each field: "<len>:<utf8>\n".
    // v2 = v1 + the actor (E44.02), so who-did-it cannot be edited undetected.
    QByteArray buf("cindro-audit-v2\n");
    auto field = [&buf](const QByteArray &v) {
        buf += QByteArray::number(v.size());
        buf += ':';
        buf += v;
        buf += '\n';
    };
    field(QByteArray::number(r.id));
    field(QByteArray::number(r.ts));
    field(r.tool.toUtf8());
    field(r.ok ? "1" : "0");
    field(r.risk.toUtf8());
    field(r.summary.toUtf8());
    field(r.sessionId.toUtf8());
    field(r.remote ? "1" : "0");
    field((r.actor.isEmpty() ? QStringLiteral("daemon") : r.actor).toUtf8());
    field(r.prevHash.toUtf8());
    return QString::fromLatin1(QCryptographicHash::hash(buf, QCryptographicHash::Sha256).toHex());
}

AuditLog::~AuditLog()
{
    close();
}

QString AuditLog::defaultDbPath()
{
    return dataDir() + QStringLiteral("/jarvis.db");
}

bool AuditLog::open(const QString &dbPath, const QString &connectionName)
{
    const QString path = dbPath.isEmpty() ? defaultDbPath() : dbPath;

    const QFileInfo fi(path);
    QDir dir = fi.absoluteDir();
    if (!dir.exists() && !dir.mkpath(QStringLiteral("."))) {
        m_lastError = QStringLiteral("failed to create db directory: ") + dir.absolutePath();
        return false;
    }

    m_connectionName = connectionName;
    if (QSqlDatabase::contains(m_connectionName))
        QSqlDatabase::removeDatabase(m_connectionName);

    m_db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), m_connectionName);
    m_db.setDatabaseName(path);
    if (!m_db.open()) {
        m_lastError = m_db.lastError().text();
        return false;
    }

    exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    return migrate();
}

bool AuditLog::isOpen() const
{
    return m_db.isValid() && m_db.isOpen();
}

void AuditLog::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool AuditLog::exec(const QString &sql, QString *err)
{
    QSqlQuery q(m_db);
    if (!q.exec(sql)) {
        const QString e = q.lastError().text();
        m_lastError = e;
        if (err)
            *err = e;
        return false;
    }
    return true;
}

bool AuditLog::migrate()
{
    SchemaMigrator mig(m_db, QStringLiteral("audit"));
    mig.setBaselineProbeTable(QStringLiteral("audit"));
    mig.addStep(1, QStringLiteral("baseline: audit table"), QStringList{QStringLiteral(
        "CREATE TABLE IF NOT EXISTS audit ("
        " id INTEGER PRIMARY KEY AUTOINCREMENT,"
        " ts INTEGER NOT NULL,"
        " tool TEXT NOT NULL,"
        " ok INTEGER NOT NULL,"
        " risk TEXT,"
        " summary TEXT,"
        " session_id TEXT,"
        " remote INTEGER NOT NULL DEFAULT 0)")});
    // E07.01: hash-chain columns. Rows written before the chain may hold
    // secrets in their summaries, so they are redacted here (risk NULL -> low);
    // they are chained by step 3 once the actor column exists too.
    mig.addStep(2, QStringLiteral("hash chain columns (prev_hash, hash) + redact existing rows"),
                [](QSqlDatabase &db, QString *err) {
        if (!SchemaMigrator::addColumnIfMissing(db, QStringLiteral("audit"), QStringLiteral("prev_hash"),
                                                QStringLiteral("TEXT"), err) ||
            !SchemaMigrator::addColumnIfMissing(db, QStringLiteral("audit"), QStringLiteral("hash"),
                                                QStringLiteral("TEXT"), err))
            return false;
        struct Legacy { qint64 id; QString summary; };
        QVector<Legacy> rows;
        {
            QSqlQuery q(db);
            if (!q.exec(QStringLiteral("SELECT id, summary FROM audit ORDER BY id ASC"))) {
                if (err)
                    *err = q.lastError().text();
                return false;
            }
            while (q.next())
                rows.push_back({q.value(0).toLongLong(), q.value(1).toString()});
        }
        for (const Legacy &l : std::as_const(rows)) {
            const QString red = Redactor::redact(l.summary);
            if (red == l.summary)
                continue;
            QSqlQuery u(db);
            u.prepare(QStringLiteral("UPDATE audit SET summary=? WHERE id=?"));
            u.addBindValue(red);
            u.addBindValue(l.id);
            if (!u.exec()) {
                if (err)
                    *err = u.lastError().text();
                return false;
            }
        }
        return SchemaMigrator::exec(db, QStringLiteral(
                   "UPDATE audit SET risk='low' WHERE risk IS NULL OR risk=''"), err);
    });
    // E44.02: the actor column (a DB from the E44 branch may already have it),
    // normalised to "daemon" where unknown, then the WHOLE chain is (re)built
    // with the actor-covering v2 encoding. From here on record() extends it.
    mig.addStep(3, QStringLiteral("actor column (E44.02) + chain every row over the actor"),
                [](QSqlDatabase &db, QString *err) {
        if (!SchemaMigrator::addColumnIfMissing(db, QStringLiteral("audit"), QStringLiteral("actor"),
                                                QStringLiteral("TEXT"), err) ||
            !SchemaMigrator::exec(db, QStringLiteral(
                "UPDATE audit SET actor='daemon' WHERE actor IS NULL OR actor=''"), err))
            return false;
        QVector<AuditRow> rows;
        {
            QSqlQuery q(db);
            if (!q.exec(QString::fromLatin1(kSelectCols) + QStringLiteral(" ORDER BY id ASC"))) {
                if (err)
                    *err = q.lastError().text();
                return false;
            }
            while (q.next())
                rows.push_back(rowFromQuery(q));
        }
        QString prev = AuditLog::genesisHash();
        for (AuditRow &r : rows) {
            r.prevHash = prev;
            r.hash = AuditLog::rowHash(r);
            QSqlQuery u(db);
            u.prepare(QStringLiteral("UPDATE audit SET prev_hash=?, hash=? WHERE id=?"));
            u.addBindValue(r.prevHash);
            u.addBindValue(r.hash);
            u.addBindValue(r.id);
            if (!u.exec()) {
                if (err)
                    *err = u.lastError().text();
                return false;
            }
            prev = r.hash;
        }
        return true;
    });
    const SchemaMigrator::Result r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

qint64 AuditLog::record(const QString &tool, bool ok, const QString &risk,
                        const QString &summary, const QString &sessionId, bool remote)
{
    return recordAs(m_actorProvider ? m_actorProvider() : QString(), tool, ok, risk,
                    summary, sessionId, remote);
}

qint64 AuditLog::recordAs(const QString &actor, const QString &tool, bool ok,
                          const QString &risk, const QString &summary,
                          const QString &sessionId, bool remote)
{
    if (!isOpen())
        return -1;
    AuditRow r;
    r.actor = actor.isEmpty() ? QStringLiteral("daemon") : actor;
    r.ts = QDateTime::currentMSecsSinceEpoch();
    r.tool = tool;
    r.ok = ok;
    r.risk = risk.isEmpty() ? QStringLiteral("low") : risk;
    r.summary = Redactor::redact(summary);
    r.sessionId = sessionId;
    r.remote = remote;

    // Read the head, insert, hash and link in ONE write transaction so two
    // writers can never both chain onto the same previous row.
    if (!exec(QStringLiteral("BEGIN IMMEDIATE")))
        return -1;
    auto rollback = [this](const QString &e) {
        m_lastError = e;
        exec(QStringLiteral("ROLLBACK"));
        return qint64(-1);
    };
    {
        QSqlQuery h(m_db);
        if (!h.exec(QStringLiteral("SELECT hash FROM audit ORDER BY id DESC LIMIT 1")))
            return rollback(h.lastError().text());
        r.prevHash = h.next() ? h.value(0).toString() : genesisHash();
        if (r.prevHash.isEmpty())
            r.prevHash = genesisHash();
    }
    {
        QSqlQuery q(m_db);
        q.prepare(QStringLiteral(
            "INSERT INTO audit (ts,tool,ok,risk,summary,session_id,remote,prev_hash,actor)"
            " VALUES (?,?,?,?,?,?,?,?,?)"));
        q.addBindValue(r.ts);
        q.addBindValue(r.tool);
        q.addBindValue(r.ok ? 1 : 0);
        q.addBindValue(r.risk);
        q.addBindValue(r.summary);
        q.addBindValue(r.sessionId);
        q.addBindValue(r.remote ? 1 : 0);
        q.addBindValue(r.prevHash);
        q.addBindValue(r.actor);
        if (!q.exec())
            return rollback(q.lastError().text());
        r.id = q.lastInsertId().toLongLong();
    }
    r.hash = rowHash(r);
    {
        QSqlQuery u(m_db);
        u.prepare(QStringLiteral("UPDATE audit SET hash=? WHERE id=?"));
        u.addBindValue(r.hash);
        u.addBindValue(r.id);
        if (!u.exec())
            return rollback(u.lastError().text());
    }
    if (!exec(QStringLiteral("COMMIT")))
        return rollback(m_lastError);
    return r.id;
}

QVector<AuditRow> AuditLog::list(int limit)
{
    QVector<AuditRow> out;
    if (limit <= 0)
        limit = 100;
    QSqlQuery q(m_db);
    q.prepare(QString::fromLatin1(kSelectCols) + QStringLiteral(" ORDER BY id DESC LIMIT ?"));
    q.addBindValue(limit);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next())
        out.push_back(rowFromQuery(q));
    return out;
}

AuditVerifyResult AuditLog::verify(qint64 anchorId, const QString &anchorHash)
{
    ChainChecker c;
    if (!isOpen()) {
        c.fail(0, QStringLiteral("audit log is not open"));
        return c.finish();
    }
    QSqlQuery q(m_db);
    q.setForwardOnly(true);
    if (!q.exec(QString::fromLatin1(kSelectCols) + QStringLiteral(" ORDER BY id ASC"))) {
        c.fail(0, q.lastError().text());
        return c.finish();
    }
    bool anchorSeen = false;
    while (q.next()) {
        const AuditRow r = rowFromQuery(q);
        if (anchorId > 0 && r.id == anchorId) {
            anchorSeen = true;
            if (r.hash != anchorHash)
                c.fail(r.id, QStringLiteral("anchor row hash differs from the recorded head"));
        }
        c.feed(r);
    }
    if (anchorId > 0 && !anchorSeen)
        c.fail(anchorId, QStringLiteral("anchor row is missing (the log was truncated)"));
    return c.finish();
}

AuditVerifyResult AuditLog::exportJsonl(QIODevice *out)
{
    ChainChecker c;
    if (!isOpen() || !out || !out->isWritable()) {
        c.fail(0, QStringLiteral("audit log not open or output not writable"));
        return c.finish();
    }
    QSqlQuery q(m_db);
    q.setForwardOnly(true);
    if (!q.exec(QString::fromLatin1(kSelectCols) + QStringLiteral(" ORDER BY id ASC"))) {
        c.fail(0, q.lastError().text());
        return c.finish();
    }
    while (q.next()) {
        AuditRow r = rowFromQuery(q);
        QJsonObject o = r.toJson();
        // Always emit both hash fields and session_id so the line is complete.
        o.insert(QStringLiteral("session_id"), r.sessionId);
        o.insert(QStringLiteral("prev_hash"), r.prevHash);
        o.insert(QStringLiteral("hash"), r.hash);
        const QByteArray line = QJsonDocument(o).toJson(QJsonDocument::Compact) + '\n';
        if (out->write(line) != line.size()) {
            c.fail(r.id, QStringLiteral("write failed"));
            return c.finish();
        }
        c.feed(r);
    }
    return c.finish();
}

AuditVerifyResult AuditLog::exportJsonlFile(const QString &path)
{
    QSaveFile f(path);
    if (!f.open(QIODevice::WriteOnly)) {
        AuditVerifyResult r;
        r.reason = QStringLiteral("cannot write ") + path;
        return r;
    }
    f.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    AuditVerifyResult r = exportJsonl(&f);
    if (!f.commit() && r.ok) {
        r.ok = false;
        r.reason = QStringLiteral("cannot commit ") + path;
    }
    return r;
}

AuditVerifyResult AuditLog::verifyJsonl(QIODevice *in)
{
    ChainChecker c;
    if (!in || !in->isReadable()) {
        c.fail(0, QStringLiteral("input not readable"));
        return c.finish();
    }
    qint64 lineNo = 0;
    while (!in->atEnd()) {
        const QByteArray line = in->readLine().trimmed();
        ++lineNo;
        if (line.isEmpty())
            continue;
        QJsonParseError pe{};
        const QJsonDocument d = QJsonDocument::fromJson(line, &pe);
        if (pe.error != QJsonParseError::NoError || !d.isObject()) {
            c.fail(0, QStringLiteral("line %1 is not a JSON object").arg(lineNo));
            ++c.res.rows;
            continue;
        }
        c.feed(AuditRow::fromJson(d.object()));
    }
    return c.finish();
}

AuditVerifyResult AuditLog::verifyJsonlFile(const QString &path)
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) {
        AuditVerifyResult r;
        r.reason = QStringLiteral("cannot read ") + path;
        return r;
    }
    return verifyJsonl(&f);
}

} // namespace jarvis
