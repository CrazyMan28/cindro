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
    return r;
}

const char *kSelectCols = "SELECT id,ts,tool,ok,risk,summary,session_id,remote,prev_hash,hash FROM audit";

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
    // it in Python):  "cindro-audit-v1\n" + for each field: "<len>:<utf8>\n".
    QByteArray buf("cindro-audit-v1\n");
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
    // E07.01: hash chain. Rows written before this step are redacted and then
    // chained in id order, so the whole history verifies from here on.
    mig.addStep(2, QStringLiteral("hash chain (prev_hash, hash) + redact and chain existing rows"),
                [](QSqlDatabase &db, QString *err) {
        if (!SchemaMigrator::exec(db, QStringLiteral("ALTER TABLE audit ADD COLUMN prev_hash TEXT"), err) ||
            !SchemaMigrator::exec(db, QStringLiteral("ALTER TABLE audit ADD COLUMN hash TEXT"), err))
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
            r.summary = Redactor::redact(r.summary);
            if (r.risk.isEmpty())
                r.risk = QStringLiteral("low");
            r.prevHash = prev;
            r.hash = AuditLog::rowHash(r);
            QSqlQuery u(db);
            u.prepare(QStringLiteral(
                "UPDATE audit SET summary=?, risk=?, prev_hash=?, hash=? WHERE id=?"));
            u.addBindValue(r.summary);
            u.addBindValue(r.risk);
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
    if (!isOpen())
        return -1;
    AuditRow r;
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
            "INSERT INTO audit (ts,tool,ok,risk,summary,session_id,remote,prev_hash)"
            " VALUES (?,?,?,?,?,?,?,?)"));
        q.addBindValue(r.ts);
        q.addBindValue(r.tool);
        q.addBindValue(r.ok ? 1 : 0);
        q.addBindValue(r.risk);
        q.addBindValue(r.summary);
        q.addBindValue(r.sessionId);
        q.addBindValue(r.remote ? 1 : 0);
        q.addBindValue(r.prevHash);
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
